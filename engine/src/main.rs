mod analyze;
mod blend;
mod cache;
mod error;
mod job;
mod layers;
mod mp4;
mod plan;
mod review;
mod run;

use cache::Cache;
use error::{Error, Result, input};
use plan::{Plan, Planner, Task};
use run::{Ffmpeg, Usage};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::time::Instant;

const HELP: &str = "raven: segment-cached video editing on FFmpeg

  raven render JOB.json OUT.mp4   render a job, reusing unchanged segments
  raven check JOB.json            validate a job and show what would be encoded
  raven analyze VIDEO             detect wipes, cuts and graphic changes
  raven review VIDEO.mp4 NEW_DIR  labelled contact sheets of the busiest frames
  raven probe FILE                duration and picture size
  raven doctor                    check FFmpeg, cache, CPU and memory
  raven gc                        shrink the cache to its limit

  --preview          360p draft with fast settings
  --force            replace OUT.mp4
  --max-bytes N      re-encode to fit a file size limit, such as 10M
  --jobs N           segments encoded at once (default: available CPUs)
  --memory MB        planning limit (default: 70% of what is free)
  --cache DIR        cache folder (default: RAVEN_CACHE or ~/.cache/raven)
  --cache-max SIZE   kept after each render (default: 2G)
  --ffmpeg PATH      FFmpeg binary (default: RAVEN_FFMPEG, beside raven, PATH)
  --window N         frames per reviewed pick (default: 24)

stdout has one JSON result. stderr has one JSON event per line.
Exit: 0 done, 2 invalid input, 3 missing dependency, 4 resource limit,
5 render failure, 128+N stopped by signal N.";

struct Options {
    words: Vec<PathBuf>,
    preview: bool,
    force: bool,
    max_bytes: Option<u64>,
    jobs: usize,
    memory: u64,
    cache: PathBuf,
    cache_max: u64,
    ffmpeg: Option<PathBuf>,
    window: u32,
}

fn size(text: &str) -> Result<u64> {
    let digits = text.trim_end_matches(['K', 'M', 'G']);
    let shift = match &text[digits.len()..] {
        "" => 0,
        "K" => 10,
        "M" => 20,
        "G" => 30,
        _ => 64,
    };
    match digits.parse::<u64>() {
        Ok(v) if shift < 64 && v <= u64::MAX >> shift => Ok(v << shift),
        _ => input(format!("bad size {text}")),
    }
}

fn options() -> Result<Options> {
    use lexopt::prelude::*;
    let mut o = Options {
        words: vec![],
        preview: false,
        force: false,
        max_bytes: None,
        jobs: std::thread::available_parallelism().map_or(1, |n| n.get()),
        memory: run::memory_mb() * 7 / 10,
        cache: cache::default_root(),
        cache_max: 2 << 30,
        ffmpeg: None,
        window: 24,
    };
    let bad = |e: lexopt::Error| Error::Input(e.to_string());
    let mut args = lexopt::Parser::from_env();
    while let Some(arg) = args.next().map_err(bad)? {
        let text = |args: &mut lexopt::Parser| args.value().and_then(|v| v.string()).map_err(bad);
        match arg {
            Value(word) => o.words.push(word.into()),
            Long("preview") => o.preview = true,
            Long("force") => o.force = true,
            Long("max-bytes") => o.max_bytes = Some(size(&text(&mut args)?)?),
            Long("jobs") => o.jobs = args.value().and_then(|v| v.parse()).map_err(bad)?,
            Long("memory") => o.memory = args.value().and_then(|v| v.parse()).map_err(bad)?,
            Long("cache") => o.cache = args.value().map_err(bad)?.into(),
            Long("cache-max") => o.cache_max = size(&text(&mut args)?)?,
            Long("ffmpeg") => o.ffmpeg = Some(args.value().map_err(bad)?.into()),
            Long("window") => o.window = args.value().and_then(|v| v.parse()).map_err(bad)?,
            Long("help") | Short('h') => o.words = vec!["help".into()],
            Long("version") => o.words = vec!["version".into()],
            other => return Err(bad(other.unexpected())),
        }
        if o.words
            .first()
            .is_some_and(|w| w == "help" || w == "version")
        {
            break;
        }
    }
    if o.jobs == 0 || o.window == 0 {
        return input("--jobs and --window must be at least 1");
    }
    Ok(o)
}

fn event(value: Value) {
    eprintln!("{value}");
}

struct Pool<'a> {
    ffmpeg: &'a Ffmpeg,
    cache: &'a Cache,
    jobs: usize,
    memory: u64,
}

struct Work<'a> {
    waiting: Vec<&'a Task>,
    used: u64,
    running: usize,
    ready: HashMap<String, PathBuf>,
    usage: Usage,
    failed: Option<Error>,
    done: usize,
}

impl Pool<'_> {
    fn make(&self, task: &Task) -> Result<(PathBuf, Usage)> {
        let out = self.cache.temp.join(format!("{}.mp4", task.key));
        let mut args = task.args.clone();
        args.push(out.to_string_lossy().into_owned());
        let usage = self.ffmpeg.run(&args)?;
        let info = mp4::read(&out)?;
        if info.frames != task.frames || (task.frames == 0 && info.audio_seconds.is_none()) {
            return Err(Error::Render(format!(
                "segment has {} of {} frames",
                info.frames, task.frames
            )));
        }
        Ok((self.cache.put(&format!("{}.mp4", task.key), &out)?, usage))
    }

    /// Runs tasks side by side while their estimated memory fits.
    fn run(&self, tasks: &[&Task]) -> Result<(HashMap<String, PathBuf>, Usage, usize)> {
        let mut waiting: Vec<&Task> = vec![];
        let mut ready = HashMap::new();
        for task in tasks {
            if ready.contains_key(&task.key) || waiting.iter().any(|t| t.key == task.key) {
                continue;
            }
            match self.cache.get(&format!("{}.mp4", task.key)) {
                Some(path) => {
                    ready.insert(task.key.clone(), path);
                }
                None => waiting.push(task),
            }
        }
        if let Some(task) = waiting.iter().find(|t| t.memory_mb > self.memory) {
            return Err(Error::Resource(format!(
                "a segment needs about {} MB but {} MB is allowed; use smaller sources, shorter reversed shots or --memory",
                task.memory_mb, self.memory
            )));
        }
        let total = waiting.len();
        event(json!({"event": "plan", "segments": tasks.len(), "encode": total}));
        waiting.reverse();
        let state = Mutex::new(Work {
            waiting,
            used: 0,
            running: 0,
            ready,
            usage: Usage::default(),
            failed: None,
            done: 0,
        });
        let changed = Condvar::new();
        std::thread::scope(|scope| {
            for _ in 0..self.jobs.min(total) {
                scope.spawn(|| {
                    loop {
                        let task = {
                            let mut s = state.lock().unwrap();
                            loop {
                                if s.failed.is_some() {
                                    return;
                                }
                                let Some(next) = s.waiting.last() else {
                                    return;
                                };
                                if s.running == 0 || s.used + next.memory_mb <= self.memory {
                                    break;
                                }
                                s = changed.wait(s).unwrap();
                            }
                            let task = s.waiting.pop().unwrap();
                            s.used += task.memory_mb;
                            s.running += 1;
                            task
                        };
                        let result = self.make(task);
                        let mut s = state.lock().unwrap();
                        s.used -= task.memory_mb;
                        s.running -= 1;
                        match result {
                            Ok((path, usage)) => {
                                s.ready.insert(task.key.clone(), path);
                                s.usage.add(usage);
                                s.done += 1;
                                event(json!({"event": "progress", "done": s.done, "of": total}));
                            }
                            Err(e) => {
                                s.failed.get_or_insert(e);
                            }
                        }
                        changed.notify_all();
                    }
                });
            }
        });
        let state = state.into_inner().unwrap();
        run::stopped()?;
        match state.failed {
            Some(e) => Err(e),
            None => Ok((state.ready, state.usage, total)),
        }
    }
}

fn strings(args: &[&str]) -> Vec<String> {
    args.iter().map(|s| s.to_string()).collect()
}

fn join(
    ffmpeg: &Ffmpeg,
    plan: &Plan,
    ready: &HashMap<String, PathBuf>,
    list: &Path,
    out: &Path,
) -> Result<Usage> {
    let quote = |p: &Path| p.to_string_lossy().replace('\'', "'\\''");
    let text: String = plan
        .video
        .iter()
        .map(|t| format!("file '{}'\n", quote(&ready[&t.key])))
        .collect();
    std::fs::write(list, text)?;
    let mut args = strings(&["-f", "concat", "-safe", "0", "-i"]);
    args.push(list.to_string_lossy().into_owned());
    if let Some(audio) = &plan.audio {
        args.push("-i".into());
        args.push(ready[&audio.key].to_string_lossy().into_owned());
        args.extend(strings(&["-map", "0:v", "-map", "1:a"]));
    }
    args.extend(strings(&[
        "-c",
        "copy",
        "-bitexact",
        "-movflags",
        "+faststart",
    ]));
    args.push(out.to_string_lossy().into_owned());
    ffmpeg.run(&args)
}

/// Lowers the bitrate until the file fits, for chat and upload limits.
fn squeeze(ffmpeg: &Ffmpeg, file: &Path, seconds: f64, audio: bool, max: u64) -> Result<Usage> {
    let small = file.with_extension("small.mp4");
    let sound = if audio { 96_000.0 } else { 0.0 };
    let mut usage = Usage::default();
    for share in [0.93, 0.8] {
        let rate = max as f64 * 8.0 * share / seconds - sound;
        if rate < 80_000.0 {
            break;
        }
        let rate = |k: f64| ((rate * k) as u64).to_string();
        let mut args = strings(&["-i"]);
        args.push(file.to_string_lossy().into_owned());
        args.extend(strings(&["-c:v", "libx264", "-preset", "veryfast", "-b:v"]));
        args.extend([
            rate(1.0),
            "-maxrate".into(),
            rate(1.3),
            "-bufsize".into(),
            rate(2.0),
        ]);
        args.extend(strings(&["-c:a", "aac", "-b:a", "96k", "-bitexact"]));
        args.extend(strings(&["-movflags", "+faststart"]));
        args.push(small.to_string_lossy().into_owned());
        usage.add(ffmpeg.run(&args)?);
        if small.metadata()?.len() <= max {
            std::fs::rename(&small, file)?;
            return Ok(usage);
        }
    }
    let _ = std::fs::remove_file(&small);
    Err(Error::Resource(format!(
        "{seconds:.0}s of video does not fit in {max} bytes; shorten it or lower size"
    )))
}

fn render(o: &Options, job: &Path, out: &Path) -> Result<Value> {
    let start = Instant::now();
    if out.extension().is_none_or(|e| e != "mp4") {
        return input("the output must end in .mp4");
    }
    if out.exists() && !o.force {
        return input(format!(
            "{} exists; pass --force to replace it",
            out.display()
        ));
    }
    let folder = out
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
        .canonicalize()
        .or_else(|e| input(format!("output folder: {e}")))?;
    let job = job::Job::read(job)?;
    let ffmpeg = Ffmpeg::find(o.ffmpeg.clone())?;
    let cache = Cache::open(o.cache.clone())?;
    let result = (|| {
        let plan = Planner {
            job: &job,
            ffmpeg: &ffmpeg,
            cache: &cache,
            preview: o.preview,
        }
        .plan()?;
        let pool = Pool {
            ffmpeg: &ffmpeg,
            cache: &cache,
            jobs: o.jobs,
            memory: o.memory,
        };
        let tasks: Vec<&Task> = plan.video.iter().chain(&plan.audio).collect();
        let (ready, mut usage, encoded) = pool.run(&tasks)?;
        let file = cache.temp.join("joined.mp4");
        usage.add(join(
            &ffmpeg,
            &plan,
            &ready,
            &cache.temp.join("list.txt"),
            &file,
        )?);
        let seconds = plan.frames as f64 / job.fps as f64;
        if let Some(max) = o
            .max_bytes
            .filter(|m| file.metadata().is_ok_and(|f| f.len() > *m))
        {
            event(json!({"event": "fit", "max_bytes": max}));
            usage.add(squeeze(&ffmpeg, &file, seconds, plan.audio.is_some(), max)?);
        }
        let info = mp4::read(&file)?;
        let audio_ok = match (&plan.audio, info.audio_seconds) {
            (None, None) => true,
            (Some(_), Some(s)) => (s - seconds).abs() < 0.06,
            _ => false,
        };
        if info.frames != plan.frames || !audio_ok {
            return Err(Error::Render(format!(
                "joined file has {} of {} frames, audio {:?} of {seconds}s",
                info.frames, plan.frames, info.audio_seconds
            )));
        }
        publish(&file, &folder.join(out.file_name().unwrap()), o.force)?;
        Ok(json!({
            "version": 1,
            "output": out,
            "size": plan.size,
            "fps": job.fps,
            "warnings": job.warnings(),
            "frames": plan.frames,
            "seconds": seconds,
            "bytes": out.metadata()?.len(),
            "segments": tasks.len(),
            "encoded": encoded,
            "elapsed_ms": start.elapsed().as_millis() as u64,
            "cpu_ms": usage.cpu_ms,
            "peak_process_mb": usage.rss_mb,
        }))
    })();
    // Cleaning is best effort: another render may be using the cache.
    let cleaned = cache.clean(o.cache_max);
    let mut result = result?;
    if let Ok(Some((freed, kept))) = cleaned {
        result["cache"] = json!({"freed": freed, "bytes": kept});
    }
    Ok(result)
}

/// The finished file appears in one step, also when the cache is on another disk.
fn publish(from: &Path, to: &Path, force: bool) -> Result<()> {
    run::stopped()?;
    let near = to.with_file_name(format!(".raven-{}.part", std::process::id()));
    let moved = std::fs::rename(from, &near)
        .or_else(|_| std::fs::copy(from, &near).map(|_| ()))
        .and_then(|_| {
            if force {
                std::fs::rename(&near, to)
            } else {
                std::fs::hard_link(&near, to)
            }
        });
    let _ = std::fs::remove_file(&near);
    Ok(moved?)
}

fn check(o: &Options, job: &Path) -> Result<Value> {
    let job = job::Job::read(job)?;
    let ffmpeg = Ffmpeg::find(o.ffmpeg.clone())?;
    let cache = Cache::open(o.cache.clone())?;
    let plan = Planner {
        job: &job,
        ffmpeg: &ffmpeg,
        cache: &cache,
        preview: o.preview,
    }
    .plan()?;
    let all: Vec<&Task> = plan.video.iter().chain(&plan.audio).collect();
    let cached = |t: &&&Task| cache.get(&format!("{}.mp4", t.key)).is_some();
    Ok(json!({
        "version": 1,
        "warnings": job.warnings(),
        "frames": plan.frames,
        "seconds": plan.frames as f64 / job.fps as f64,
        "size": plan.size,
        "segments": all.len(),
        "cached": all.iter().filter(cached).count(),
        "largest_segment_mb": all.iter().map(|t| t.memory_mb).max(),
    }))
}

fn doctor(o: &Options) -> Result<Value> {
    let ffmpeg = Ffmpeg::find(o.ffmpeg.clone())?;
    let list = |flag: &str| -> Result<String> {
        let out = std::process::Command::new(&ffmpeg.path)
            .args(["-hide_banner", flag])
            .output()?;
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    };
    let have = |text: &str, name: &str| {
        text.lines()
            .any(|l| l.split_whitespace().nth(1) == Some(name))
    };
    let (filters, encoders) = (list("-filters")?, list("-encoders")?);
    let mut missing: Vec<&str> = include_str!("filters.txt")
        .split_whitespace()
        .filter(|f| !have(&filters, f))
        .collect();
    missing.extend(["libx264", "aac"].iter().filter(|e| !have(&encoders, e)));
    if !missing.is_empty() {
        return Err(Error::Dependency(format!(
            "{} lacks {}",
            ffmpeg.version,
            missing.join(", ")
        )));
    }
    let cache = Cache::open(o.cache.clone())?;
    Ok(json!({
        "version": env!("CARGO_PKG_VERSION"),
        "ffmpeg": ffmpeg.version,
        "ffmpeg_path": ffmpeg.path,
        "jobs": o.jobs,
        "memory_mb": o.memory,
        "cache": cache.root,
        "free_disk_mb": run::free_disk_mb(&cache.root),
    }))
}

fn go() -> Result<Value> {
    let o = options()?;
    run::watch_signals()?;
    let words: Vec<&Path> = o.words.iter().map(|w| w.as_path()).collect();
    let name = words.first().and_then(|w| w.to_str()).unwrap_or("help");
    match (name, &words[words.len().min(1)..]) {
        ("render", [job, out]) => render(&o, job, out),
        ("check", [job]) => check(&o, job),
        ("analyze", [video]) => analyze::analyze(&Ffmpeg::find(o.ffmpeg.clone())?, video),
        ("review", [video, dir]) => {
            review::review(&Ffmpeg::find(o.ffmpeg.clone())?, video, dir, o.window)
        }
        ("probe", [file]) => {
            let file = file
                .canonicalize()
                .or_else(|e| input(format!("{}: {e}", file.display())))?;
            let probe = Ffmpeg::find(o.ffmpeg.clone())?.probe(&file)?;
            let mut result = json!({"seconds": probe.seconds, "size": probe.size});
            // Exact counts come from the MP4 header.
            if let Ok(info) = mp4::read(&file) {
                result["frames"] = json!(info.frames);
                result["audio_seconds"] = json!(info.audio_seconds);
            }
            Ok(result)
        }
        ("blend", []) => {
            blend::blend(
                std::io::stdin().lock(),
                std::io::BufWriter::with_capacity(1 << 20, std::io::stdout().lock()),
            )?;
            std::process::exit(0);
        }
        ("doctor", []) => doctor(&o),
        ("gc", []) => match Cache::open(o.cache)?.clean(o.cache_max)? {
            Some((freed, kept)) => Ok(json!({"freed": freed, "bytes": kept})),
            None => Ok(json!({"busy": true})),
        },
        ("version", _) => Ok(json!({"version": env!("CARGO_PKG_VERSION")})),
        ("help", _) => {
            println!("{HELP}");
            std::process::exit(0);
        }
        _ => input("unknown command or wrong arguments; see raven --help"),
    }
}

fn main() {
    match go() {
        Ok(value) => println!("{value}"),
        Err(e) => {
            println!(
                "{}",
                json!({"version": 1, "error": {"kind": e.kind(), "message": e.to_string()}})
            );
            std::process::exit(e.code());
        }
    }
}
