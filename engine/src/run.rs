//! Child processes, signals and host limits.
use crate::error::{Error, Result};
use std::io::Read;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicI32, Ordering};

static STOP: AtomicI32 = AtomicI32::new(0);
static LIVE: Mutex<Vec<i32>> = Mutex::new(vec![]);

#[derive(Default, Clone, Copy)]
pub struct Usage {
    pub cpu_ms: u64,
    pub rss_mb: u64,
}

impl Usage {
    pub fn add(&mut self, other: Usage) {
        self.cpu_ms += other.cpu_ms;
        self.rss_mb = self.rss_mb.max(other.rss_mb);
    }
}

pub fn watch_signals() -> Result<()> {
    use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
    let mut signals = signal_hook::iterator::Signals::new([SIGHUP, SIGINT, SIGTERM])?;
    std::thread::spawn(move || {
        for signal in signals.forever() {
            let live = LIVE.lock().unwrap();
            STOP.store(signal, Ordering::SeqCst);
            for pid in live.iter() {
                unsafe { libc::kill(*pid, libc::SIGKILL) };
            }
        }
    });
    Ok(())
}

pub fn stopped() -> Result<()> {
    match STOP.load(Ordering::SeqCst) {
        0 => Ok(()),
        signal => Err(Error::Stopped(signal)),
    }
}

pub struct Ffmpeg {
    pub path: PathBuf,
    pub version: String,
}

pub struct Probe {
    pub seconds: Option<f64>,
    pub size: Option<[u32; 2]>,
    pub fps: Option<f64>,
}

pub struct Child {
    pub inner: std::process::Child,
}

impl Ffmpeg {
    pub fn find(given: Option<PathBuf>) -> Result<Ffmpeg> {
        let beside = std::env::current_exe()
            .ok()
            .and_then(|p| Some(p.parent()?.join("ffmpeg")))
            .filter(|p| p.is_file());
        let path = given
            .or_else(|| std::env::var_os("RAVEN_FFMPEG").map(PathBuf::from))
            .or(beside)
            .unwrap_or("ffmpeg".into());
        let text = std::process::Command::new(&path)
            .arg("-version")
            .output()
            .map_err(|e| Error::Dependency(format!("cannot run {}: {e}", path.display())))?
            .stdout;
        let version = String::from_utf8_lossy(&text)
            .lines()
            .next()
            .unwrap_or("")
            .to_string();
        Ok(Ffmpeg { path, version })
    }

    pub fn spawn(&self, args: &[String], stdout: Stdio) -> Result<Child> {
        let mut command = std::process::Command::new(&self.path);
        command
            .args(["-hide_banner", "-nostdin", "-y"])
            .args(args)
            .stdin(Stdio::null())
            .stdout(stdout)
            .stderr(Stdio::piped());
        #[cfg(target_os = "linux")]
        unsafe {
            // A killed parent must not leave encoders running.
            command.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                Ok(())
            });
        }
        let mut live = LIVE.lock().unwrap();
        stopped()?;
        let inner = command
            .spawn()
            .map_err(|e| Error::Dependency(format!("cannot run ffmpeg: {e}")))?;
        live.push(inner.id() as i32);
        Ok(Child { inner })
    }

    pub fn run(&self, args: &[String]) -> Result<Usage> {
        let mut all = vec!["-v".to_string(), "error".into()];
        all.extend_from_slice(args);
        self.spawn(&all, Stdio::null())?.finish()
    }

    /// Duration, picture size and nominal frame rate, read from the FFmpeg input banner.
    pub fn probe(&self, path: &Path) -> Result<Probe> {
        let out = std::process::Command::new(&self.path)
            .args(["-hide_banner", "-nostdin", "-protocol_whitelist", "file"])
            .arg("-i")
            .arg(path)
            .output()?;
        let text = String::from_utf8_lossy(&out.stderr);
        let duration = text
            .split("Duration: ")
            .nth(1)
            .and_then(|s| s.split(',').next())
            .and_then(|s| {
                let mut total = 0.0;
                for part in s.split(':') {
                    total = total * 60.0 + part.trim().parse::<f64>().ok()?;
                }
                Some(total)
            });
        let video = text
            .lines()
            .find(|l| l.contains("Stream #") && l.contains("Video:"));
        let fps = video.and_then(|line| {
            let rate = line.split_once(" tbr")?.0.split_whitespace().last()?;
            match rate {
                "23.98" => Some(24000.0 / 1001.0),
                "29.97" => Some(30000.0 / 1001.0),
                "59.94" => Some(60000.0 / 1001.0),
                _ => rate.parse().ok(),
            }
        });
        let size = video.and_then(|l| {
            l.split([' ', ',']).find_map(|word| {
                let (w, h) = word.split_once('x')?;
                Some([w.parse().ok()?, h.parse().ok()?]).filter(|[w, _]| *w > 0)
            })
        });
        if duration.is_none() && size.is_none() {
            return Err(Error::Input(format!(
                "{} is not readable media",
                path.display()
            )));
        }
        Ok(Probe {
            seconds: duration,
            size,
            fps,
        })
    }
}

impl Child {
    pub fn finish(mut self) -> Result<Usage> {
        let mut log = vec![];
        if let Some(mut pipe) = self.inner.stderr.take() {
            pipe.read_to_end(&mut log)?;
        }
        let pid = self.inner.id() as i32;
        let (mut status, mut usage) = (0, unsafe { std::mem::zeroed::<libc::rusage>() });
        {
            // Reap under the lock so a signal never reaches a recycled PID.
            let mut live = LIVE.lock().unwrap();
            while unsafe { libc::wait4(pid, &mut status, 0, &mut usage) } < 0 {
                let e = std::io::Error::last_os_error();
                if e.kind() != std::io::ErrorKind::Interrupted {
                    return Err(e.into());
                }
            }
            live.retain(|p| *p != pid);
        }
        stopped()?;
        let status = ExitStatus::from_raw(status);
        if !status.success() {
            let log = String::from_utf8_lossy(&log);
            let tail: Vec<_> = log.lines().rev().take(6).collect();
            let tail = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
            if tail.contains("No space left") {
                return Err(Error::Resource("no space left on disk".into()));
            }
            if status.signal() == Some(libc::SIGKILL) {
                return Err(Error::Resource(
                    "ffmpeg was killed, probably out of memory; lower --memory or --jobs".into(),
                ));
            }
            return Err(Error::Render(format!("ffmpeg failed: {tail}")));
        }
        let ms = |t: libc::timeval| t.tv_sec as u64 * 1000 + t.tv_usec as u64 / 1000;
        let unit = if cfg!(target_os = "macos") {
            1 << 20
        } else {
            1 << 10
        };
        Ok(Usage {
            cpu_ms: ms(usage.ru_utime) + ms(usage.ru_stime),
            rss_mb: usage.ru_maxrss as u64 / unit,
        })
    }
}

/// Memory this process may plan with, from the container limit and free memory.
pub fn memory_mb() -> u64 {
    let limit = std::fs::read_to_string("/sys/fs/cgroup/memory.max")
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|limit| {
            let used = std::fs::read_to_string("/sys/fs/cgroup/memory.current");
            let used: u64 = used.ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
            // Page cache counts as used but can be reclaimed.
            let cache = std::fs::read_to_string("/sys/fs/cgroup/memory.stat")
                .ok()
                .and_then(|s| {
                    let line = s.lines().find(|l| l.starts_with("inactive_file "))?;
                    line.split(' ').nth(1)?.parse::<u64>().ok()
                })
                .unwrap_or(0);
            limit.saturating_sub(used.saturating_sub(cache)) >> 20
        });
    let free = std::fs::read_to_string("/proc/meminfo")
        .ok()
        .and_then(|s| {
            let line = s.lines().find(|l| l.starts_with("MemAvailable:"))?;
            line.split_whitespace().nth(1)?.parse::<u64>().ok()
        })
        .map(|kb| kb >> 10);
    limit.into_iter().chain(free).min().unwrap_or(2048)
}

pub fn free_disk_mb(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut s = unsafe { std::mem::zeroed::<libc::statvfs>() };
    (unsafe { libc::statvfs(path.as_ptr(), &mut s) } == 0)
        .then(|| (s.f_bavail as u64).saturating_mul(s.f_frsize as u64) >> 20)
}
