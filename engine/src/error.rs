use std::fmt;

/// Each variant maps to a stable exit status that callers can branch on.
#[derive(Debug, Clone)]
pub enum Error {
    Input(String),
    Dependency(String),
    Resource(String),
    Render(String),
    Stopped(i32),
}

impl Error {
    pub fn code(&self) -> i32 {
        match self {
            Error::Input(_) => 2,
            Error::Dependency(_) => 3,
            Error::Resource(_) => 4,
            Error::Render(_) => 5,
            Error::Stopped(signal) => 128 + signal,
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            Error::Input(_) => "input",
            Error::Dependency(_) => "dependency",
            Error::Resource(_) => "resource",
            Error::Render(_) => "render",
            Error::Stopped(_) => "stopped",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Error::Input(m) | Error::Dependency(m) | Error::Resource(m) | Error::Render(m) => {
                f.write_str(m)
            }
            Error::Stopped(signal) => write!(f, "stopped by signal {signal}"),
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::StorageFull {
            Error::Resource(e.to_string())
        } else {
            Error::Render(e.to_string())
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

pub fn input<T>(message: impl Into<String>) -> Result<T> {
    Err(Error::Input(message.into()))
}
