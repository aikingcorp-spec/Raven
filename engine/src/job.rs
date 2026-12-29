use crate::error::{Result, input};
use serde::Deserialize;
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Job {
    pub version: u32,
    pub size: [u32; 2],
    pub fps: u32,
    pub shots: Vec<Shot>,
    #[serde(default)]
    pub layers: Vec<Layer>,
    #[serde(default)]
    pub audio: Vec<Track>,
    #[serde(default)]
    pub fonts: Vec<PathBuf>,
}

/// One value, or a linear change from the first to the second over the shot.
#[derive(Deserialize, Clone, Copy)]
#[serde(untagged)]
pub enum Ramp {
    Hold(f64),
    Move([f64; 2]),
}

impl Ramp {
    pub fn ends(self) -> [f64; 2] {
        match self {
            Ramp::Hold(v) => [v, v],
            Ramp::Move(v) => v,
        }
    }
}

fn one() -> Ramp {
    Ramp::Hold(1.0)
}

fn center() -> [f64; 2] {
    [0.5, 0.5]
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Shot {
    pub src: Option<PathBuf>,
    pub color: Option<String>,
    #[serde(default, rename = "in")]
    pub start: f64,
    pub duration: f64,
    #[serde(default = "one")]
    pub speed: Ramp,
    #[serde(default = "one")]
    pub zoom: Ramp,
    #[serde(default = "center")]
    pub focus: [f64; 2],
    #[serde(default)]
    pub flip: bool,
    #[serde(default)]
    pub reverse: bool,
    #[serde(default)]
    pub look: Look,
    #[serde(default)]
    pub hit: Hit,
    pub transition: Option<Transition>,
}

#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub enum Look {
    #[default]
    None,
    Warm,
    Cool,
    Mono,
    Punch,
    Film,
}

#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub enum Hit {
    #[default]
    None,
    Flash,
    Glitch,
    Slam,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    #[serde(rename = "type")]
    pub kind: Kind,
    pub duration: f64,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Fade,
    FadeBlack,
    FadeWhite,
    WhipLeft,
    WhipRight,
    PushUp,
    WipeLeft,
    WipeRight,
    Circle,
    Zoom,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum Style {
    #[default]
    Title,
    Caption,
    LowerThird,
    Kicker,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Motion {
    None,
    Fade,
    Rise,
    Slide,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layer {
    pub text: Option<String>,
    pub image: Option<PathBuf>,
    pub at: f64,
    pub duration: f64,
    #[serde(default)]
    pub style: Style,
    /// Center of the layer as fractions of the frame.
    pub position: Option<[f64; 2]>,
    /// Text height or image width as a fraction of the short side.
    pub size: Option<f64>,
    #[serde(default = "white")]
    pub color: String,
    #[serde(default = "accent")]
    pub accent: String,
    pub font: Option<String>,
    #[serde(default = "rise")]
    pub enter: Motion,
    pub exit: Option<Motion>,
}

fn white() -> String {
    "#ffffff".into()
}
fn accent() -> String {
    "#ff5a36".into()
}
fn rise() -> Motion {
    Motion::Rise
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Track {
    pub src: PathBuf,
    #[serde(default, rename = "in")]
    pub start: f64,
    #[serde(default)]
    pub at: f64,
    pub duration: Option<f64>,
    #[serde(default)]
    pub gain_db: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
}

pub fn is_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn between(name: &str, value: f64, low: f64, high: f64) -> Result<()> {
    if value.is_finite() && (low..=high).contains(&value) {
        return Ok(());
    }
    input(format!("{name} is {value}, expected {low} to {high}"))
}

impl Job {
    pub fn read(path: &Path) -> Result<Job> {
        let text = std::fs::read_to_string(path)
            .or_else(|e| input(format!("cannot read {}: {e}", path.display())))?;
        let mut job: Job =
            serde_json::from_str(&text).or_else(|e| input(format!("invalid job: {e}")))?;
        let base = path.parent().unwrap_or(Path::new("."));
        let find = |what: String, p: &mut PathBuf| -> Result<()> {
            // Canonical paths cannot be read as FFmpeg options or protocols.
            let full = base
                .join(&*p)
                .canonicalize()
                .or_else(|e| input(format!("{what} {}: {e}", p.display())))?;
            if !full.is_file() {
                return input(format!("{what} {} is not a file", p.display()));
            }
            *p = full;
            Ok(())
        };
        for (i, shot) in job.shots.iter_mut().enumerate() {
            if let Some(p) = &mut shot.src {
                find(format!("shots[{i}].src"), p)?;
            }
        }
        for (i, layer) in job.layers.iter_mut().enumerate() {
            if let Some(p) = &mut layer.image {
                find(format!("layers[{i}].image"), p)?;
            }
        }
        for (i, track) in job.audio.iter_mut().enumerate() {
            find(format!("audio[{i}].src"), &mut track.src)?;
        }
        for (i, font) in job.fonts.iter_mut().enumerate() {
            find(format!("fonts[{i}]"), font)?;
        }
        job.check()?;
        Ok(job)
    }

    pub fn frames(&self, seconds: f64) -> u32 {
        (seconds * self.fps as f64).round() as u32
    }

    pub fn total(&self) -> u32 {
        self.shots.iter().map(|s| self.frames(s.duration)).sum()
    }

    /// Valid jobs that probably do not show what the editor meant.
    pub fn warnings(&self) -> Vec<String> {
        let mut out = vec![];
        let mut at = 0.0;
        for (i, shot) in self.shots.iter().enumerate() {
            let end = at + shot.duration;
            let plain = shot.speed.ends() == [1.0, 1.0] && !shot.reverse;
            for (n, track) in self.audio.iter().enumerate() {
                let stop = track.at + track.duration.unwrap_or(f64::MAX);
                let late = (track.start - track.at) - (shot.start - at);
                // A far offset is a cutaway from the same file.
                if plain
                    && shot.src.as_ref() == Some(&track.src)
                    && track.at < end
                    && stop > at
                    && (0.05..3.0).contains(&late.abs())
                {
                    let way = if late > 0.0 { "behind" } else { "ahead of" };
                    out.push(format!(
                        "shots[{i}] runs {:.2}s {way} audio[{n}] from the same file; set its in to {:.2} for lip sync",
                        late.abs(),
                        at + track.start - track.at
                    ));
                }
            }
            if let Some(last) = i.checked_sub(1).map(|p| &self.shots[p]) {
                let jump = last.start + last.duration - shot.start;
                let zoom = (last.zoom.ends()[1] - shot.zoom.ends()[0]).abs();
                if plain
                    && last.speed.ends() == [1.0, 1.0]
                    && !last.reverse
                    && last.src == shot.src
                    && shot.src.is_some()
                    && last.flip == shot.flip
                    && last.focus == shot.focus
                    && shot.transition.is_none()
                    && jump.abs() < 0.3
                    && zoom < 0.12
                {
                    out.push(format!(
                        "shots[{i}] continues shots[{}] at the same framing, so no cut is visible; change in, zoom or src, or join them",
                        i - 1
                    ));
                }
            }
            at = end;
        }
        out
    }

    fn check(&self) -> Result<()> {
        if self.version != 1 {
            return input("version must be 1");
        }
        let [w, h] = self.size;
        if !(64..=3840).contains(&w) || !(64..=3840).contains(&h) || w % 2 + h % 2 != 0 {
            return input("size must be even and between 64 and 3840");
        }
        if !(1..=60).contains(&self.fps) {
            return input("fps must be a whole number from 1 to 60");
        }
        if self.shots.is_empty() {
            return input("shots is empty");
        }
        for (i, s) in self.shots.iter().enumerate() {
            let at = |name: &str| format!("shots[{i}].{name}");
            if s.src.is_some() == s.color.is_some() {
                return input(at("src or color: give exactly one"));
            }
            if s.color.as_deref().is_some_and(|c| !is_color(c)) {
                return input(at("color must look like #112233"));
            }
            between(&at("in"), s.start, 0.0, 1e6)?;
            between(&at("duration"), s.duration, 1.0 / self.fps as f64, 3600.0)?;
            for v in s.speed.ends() {
                between(&at("speed"), v, 0.1, 16.0)?;
            }
            for v in s.zoom.ends() {
                between(&at("zoom"), v, 1.0, 4.0)?;
            }
            for v in s.focus {
                between(&at("focus"), v, 0.0, 1.0)?;
            }
            if let Some(t) = &s.transition {
                if i == 0 {
                    return input("shots[0].transition has no previous shot");
                }
                between(&at("transition.duration"), t.duration, 0.0, s.duration)?;
            }
        }
        let end = self.total() as f64 / self.fps as f64;
        for (i, l) in self.layers.iter().enumerate() {
            let at = |name: &str| format!("layers[{i}].{name}");
            if l.text.is_some() == l.image.is_some() {
                return input(at("text or image: give exactly one"));
            }
            between(&at("at"), l.at, 0.0, end)?;
            between(&at("duration"), l.duration, 1.0 / self.fps as f64, 3600.0)?;
            for v in l.position.iter().flatten() {
                between(&at("position"), *v, 0.0, 1.0)?;
            }
            if let Some(v) = l.size {
                between(&at("size"), v, 0.01, 4.0)?;
            }
            if !is_color(&l.color) || !is_color(&l.accent) {
                return input(at("color and accent must look like #112233"));
            }
        }
        for (i, t) in self.audio.iter().enumerate() {
            let at = |name: &str| format!("audio[{i}].{name}");
            between(&at("in"), t.start, 0.0, 1e6)?;
            between(&at("at"), t.at, 0.0, end)?;
            between(&at("gain_db"), t.gain_db, -60.0, 24.0)?;
            between(&at("fade_in"), t.fade_in, 0.0, 60.0)?;
            between(&at("fade_out"), t.fade_out, 0.0, 60.0)?;
            if let Some(v) = t.duration {
                between(&at("duration"), v, 0.01, 1e5)?;
            }
        }
        Ok(())
    }
}

#[test]
fn warns_about_lost_lip_sync_and_invisible_cuts() {
    let job: Job = serde_json::from_str(
        r#"{"version": 1, "size": [640, 360], "fps": 24,
        "shots": [{"src": "a", "in": 14, "duration": 4}, {"src": "b", "duration": 2},
            {"src": "a", "in": 19.5, "duration": 2}, {"src": "a", "in": 21.5, "duration": 1},
            {"src": "a", "in": 23, "duration": 1, "zoom": 1.3}],
        "audio": [{"src": "a", "in": 14}]}"#,
    )
    .unwrap();
    let found = job.warnings();
    assert_eq!(found.len(), 3, "{found:?}");
    assert!(found[0].starts_with("shots[2] runs 0.50s behind") && found[0].contains("20.00"));
    assert!(found[1].starts_with("shots[3] runs") && found[2].starts_with("shots[3] continues"));
}
