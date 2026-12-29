//! Finished segments by content key. Everything here can be deleted at any time.
use crate::error::{Error, Result};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub struct Cache {
    pub root: PathBuf,
    lock: File,
    pub temp: PathBuf,
}

pub fn default_root() -> PathBuf {
    let var = |name| std::env::var_os(name).map(PathBuf::from);
    var("RAVEN_CACHE")
        .or_else(|| var("XDG_CACHE_HOME").map(|p| p.join("raven")))
        .or_else(|| var("HOME").map(|p| p.join(".cache/raven")))
        .unwrap_or_else(|| std::env::temp_dir().join("raven-cache"))
}

pub fn digest(path: &Path) -> Result<String> {
    let mut hash = blake3::Hasher::new();
    let mut file = File::open(path)?;
    let mut buffer = vec![0; 1 << 18];
    loop {
        match std::io::Read::read(&mut file, &mut buffer)? {
            0 => return Ok(hash.finalize().to_hex().to_string()),
            n => hash.update(&buffer[..n]),
        };
    }
}

impl Cache {
    /// Renders share the lock. Cleaning needs it alone, so it never removes a file in use.
    pub fn open(root: PathBuf) -> Result<Cache> {
        let fail = |e: std::io::Error| {
            Error::Resource(format!("cannot write cache {}: {e}", root.display()))
        };
        fs::create_dir_all(root.join("data")).map_err(fail)?;
        let root = root.canonicalize().map_err(fail)?;
        let tag = root.join("CACHEDIR.TAG");
        if !tag.exists() {
            fs::write(&tag, "Signature: 8a477f597d28d172789f06886806bc55\n").map_err(fail)?;
        }
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(root.join("lock"))
            .map_err(fail)?;
        lock.lock_shared()?;
        let temp = root.join(format!(
            "tmp-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos())
        ));
        fs::create_dir(&temp).map_err(fail)?;
        Ok(Cache { root, lock, temp })
    }

    fn path(&self, key: &str) -> PathBuf {
        self.root.join("data").join(key)
    }

    pub fn get(&self, key: &str) -> Option<PathBuf> {
        let path = self.path(key);
        let sum = path.with_extension("sum");
        if fs::read_to_string(&sum).ok()? != digest(&path).ok()? {
            return None;
        }
        for p in [&path, &sum] {
            let _ = File::options()
                .append(true)
                .open(p)
                .and_then(|f| f.set_modified(SystemTime::now()));
        }
        Some(path)
    }

    pub fn put(&self, key: &str, from: &Path) -> Result<PathBuf> {
        let path = self.path(key);
        let sum = from.with_extension("sum");
        fs::write(&sum, digest(from)?)?;
        fs::rename(from, &path)?;
        fs::rename(&sum, path.with_extension("sum"))?;
        Ok(path)
    }

    /// Content digest of a source, remembered while its size and times stay the same.
    pub fn source(&self, path: &Path) -> Result<String> {
        use std::os::unix::fs::MetadataExt;
        let m = path.metadata()?;
        let id = format!(
            "{}|{}|{}|{}|{}|{}|{}",
            path.display(),
            m.dev(),
            m.ino(),
            m.len(),
            m.mtime(),
            m.mtime_nsec(),
            m.ctime_nsec()
        );
        self.remember(&id, || digest(path))
    }

    /// A small derived text value.
    pub fn remember(&self, id: &str, make: impl FnOnce() -> Result<String>) -> Result<String> {
        let name = blake3::hash(id.as_bytes()).to_hex();
        let path = self.path(&format!("{name}.txt"));
        if let Ok(value) = fs::read_to_string(&path) {
            return Ok(value);
        }
        let value = make()?;
        let temp = self.temp.join(format!("{name}.txt"));
        fs::write(&temp, &value)?;
        fs::rename(temp, path)?;
        Ok(value)
    }

    /// Drops leftovers and the least recently used files. Skips when a render is active.
    pub fn clean(self, max: u64) -> Result<Option<(u64, u64)>> {
        let _ = fs::remove_dir_all(&self.temp);
        self.lock.unlock()?;
        if self.lock.try_lock().is_err() {
            return Ok(None);
        }
        for entry in fs::read_dir(&self.root)?.flatten() {
            if entry.file_name().to_string_lossy().starts_with("tmp-") {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
        let mut files = vec![];
        for entry in fs::read_dir(self.root.join("data"))?.flatten() {
            let m = entry.metadata()?;
            files.push((m.modified()?, m.len(), entry.path()));
        }
        files.sort();
        let mut kept: u64 = files.iter().map(|f| f.1).sum();
        let before = kept;
        for (_, len, path) in files {
            if kept <= max {
                break;
            }
            fs::remove_file(path)?;
            kept -= len;
        }
        Ok(Some((before - kept, kept)))
    }
}

impl Drop for Cache {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.temp);
    }
}
