//! Splits a job into short segments. Each one is a single FFmpeg command that
//! depends only on its own shots and layers, so an edit re-encodes only what it touches.
use crate::cache::Cache;
use crate::error::{Error, Result, input};
use crate::job::{Hit, Job, Kind, Look, Motion, Shot};
use crate::layers;
use crate::run::Ffmpeg;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Bump when the same job should produce different pixels or samples.
const ENGINE: &str = "raven-2";
const CHUNK_SECONDS: u32 = 5;
const PREROLL: f64 = 0.2;

pub enum Arg {
    Text(String),
    /// Hashed by content, so moving a file keeps the cache.
    File(PathBuf, String),
}

pub struct Task {
    pub key: String,
    pub args: Vec<String>,
    /// Zero for the audio track.
    pub frames: u32,
    pub memory_mb: u64,
}

pub struct Plan {
    pub video: Vec<Task>,
    pub audio: Option<Task>,
    pub frames: u32,
    pub size: [u32; 2],
}

struct Source {
    digest: String,
    seconds: Option<f64>,
    size: [u32; 2],
    still: bool,
}

struct Layer {
    start: u32,
    end: u32,
    file: PathBuf,
    digest: String,
    x: u32,
    y: u32,
    travel: f64,
    enter: Motion,
    exit: Motion,
}

pub struct Planner<'a> {
    pub job: &'a Job,
    pub ffmpeg: &'a Ffmpeg,
    pub cache: &'a Cache,
    pub preview: bool,
}

struct Command {
    args: Vec<Arg>,
    inputs: usize,
    memory: u64,
}

impl Command {
    fn text(&mut self, args: &[&str]) {
        self.args
            .extend(args.iter().map(|a| Arg::Text(a.to_string())));
    }

    fn file(&mut self, path: PathBuf, digest: String) -> usize {
        self.text(&["-i"]);
        self.args.push(Arg::File(path, digest));
        self.inputs += 1;
        self.inputs - 1
    }

    fn done(self, version: &str, frames: u32) -> Task {
        let mut hash = blake3::Hasher::new();
        for part in [ENGINE, version] {
            hash.update(part.as_bytes()).update(&[0]);
        }
        let mut args = vec![];
        for arg in self.args {
            match arg {
                Arg::Text(s) => {
                    hash.update(b"t").update(s.as_bytes()).update(&[0]);
                    args.push(s);
                }
                Arg::File(path, digest) => {
                    hash.update(b"f").update(digest.as_bytes()).update(&[0]);
                    args.push(path.to_string_lossy().into_owned());
                }
            }
        }
        Task {
            key: hash.finalize().to_hex().to_string(),
            args,
            frames,
            memory_mb: self.memory,
        }
    }
}

/// Fixed precision keeps commands, and so cache keys, stable.
fn n(v: f64) -> String {
    let s = format!("{v:.6}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn lerp([a, b]: [f64; 2], t: f64) -> f64 {
    a + (b - a) * t.clamp(0.0, 1.0)
}

/// Source seconds consumed after `t` output seconds of a linear speed ramp.
fn consumed([a, b]: [f64; 2], length: f64, t: f64) -> f64 {
    let inside = t.min(length);
    a * inside + (b - a) * inside * inside / (2.0 * length) + b * (t - inside)
}

/// Looks stay in YUV as one table lookup, which avoids a round trip through RGB.
fn look(look: Look) -> String {
    let grade = |contrast: f64, lift: f64, saturation: f64, blue: f64, red: f64| {
        let chroma = |shift: f64| format!("(val-128)*{}+{}", n(saturation), n(128.0 + shift));
        format!(
            "lutyuv=y=(val-128)*{}+{}:u={}:v={}",
            n(contrast),
            n(128.0 + lift),
            chroma(blue),
            chroma(red)
        )
    };
    match look {
        Look::None => String::new(),
        Look::Warm => grade(1.03, 1.0, 1.08, -6.0, 5.0),
        Look::Cool => grade(1.06, 0.0, 1.0, 5.0, -4.0),
        Look::Mono => grade(1.14, 0.0, 0.0, 0.0, 0.0),
        Look::Punch => grade(1.12, 0.0, 1.25, 0.0, 0.0),
        Look::Film => format!("{},vignette=PI/5", grade(0.92, 3.0, 0.88, -2.0, 2.0)),
    }
}

fn hit(hit: Hit, from: u32) -> String {
    let split = |px: u32, frames: u32| {
        format!("chromashift=cbh={px}:crh=-{px}:enable='lt(n+{from},{frames})'")
    };
    let flash =
        format!("eq=eval=frame:brightness='0.45*max(0,1-(n+{from})/6)':enable='lt(n+{from},6)'");
    match hit {
        _ if from >= 6 => String::new(),
        Hit::None => String::new(),
        Hit::Flash => flash,
        Hit::Glitch => split(12, 3),
        Hit::Slam => format!("{flash},{}", split(8, 3)),
    }
}

fn transition(kind: Kind) -> (&'static str, &'static str) {
    match kind {
        Kind::Fade => ("fade", ""),
        Kind::FadeBlack => ("fadeblack", ""),
        Kind::FadeWhite => ("fadewhite", ""),
        Kind::WhipLeft => ("smoothleft", ",gblur=sigma=18:sigmaV=0.1:steps=2"),
        Kind::WhipRight => ("smoothright", ",gblur=sigma=18:sigmaV=0.1:steps=2"),
        Kind::PushUp => ("slideup", ""),
        Kind::WipeLeft => ("wipeleft", ""),
        Kind::WipeRight => ("wiperight", ""),
        Kind::Circle => ("circleopen", ""),
        Kind::Zoom => ("zoomin", ""),
    }
}

impl Planner<'_> {
    fn seconds(&self, frames: u32) -> f64 {
        frames as f64 / self.job.fps as f64
    }

    fn size(&self) -> [u32; 2] {
        let [w, h] = self.job.size;
        let short = w.min(h);
        if !self.preview || short <= 360 {
            return [w, h];
        }
        [w, h].map(|v| (v as f64 * 180.0 / short as f64).round() as u32 * 2)
    }

    fn source(&self, path: &Path) -> Result<Source> {
        let digest = self.cache.source(path)?;
        let facts = self.cache.remember(&format!("probe|{digest}"), || {
            let probe = self.ffmpeg.probe(path)?;
            serde_json::to_string(&(probe.seconds, probe.size))
                .map_err(|e| Error::Render(e.to_string()))
        })?;
        let (seconds, size): (Option<f64>, Option<[u32; 2]>) =
            serde_json::from_str(&facts).map_err(|e| Error::Render(e.to_string()))?;
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        let still = ["png", "jpg", "jpeg", "webp"].contains(&ext.to_lowercase().as_str());
        Ok(Source {
            digest,
            seconds,
            size: size.unwrap_or_default(),
            still,
        })
    }

    pub fn plan(&self) -> Result<Plan> {
        let mut sources = HashMap::new();
        let paths = self.job.shots.iter().filter_map(|s| s.src.as_ref());
        for path in paths.chain(self.job.audio.iter().map(|t| &t.src)) {
            if !sources.contains_key(path) {
                sources.insert(path.clone(), self.source(path)?);
            }
        }
        for (i, shot) in self.job.shots.iter().enumerate() {
            let Some(path) = &shot.src else { continue };
            let source = &sources[path];
            if path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("svg"))
            {
                return input(format!(
                    "shots[{i}].src is an SVG; put it in layers as an image over a color shot"
                ));
            }
            if source.size[0] == 0 {
                return input(format!("shots[{i}].src has no picture"));
            }
            let end = shot.start + consumed(shot.speed.ends(), shot.duration, shot.duration);
            if let Some(have) = source.seconds.filter(|s| !source.still && end > s + 0.25) {
                return input(format!(
                    "shots[{i}] needs source until {end:.2}s but {} ends at {have:.2}s",
                    path.file_name().unwrap_or_default().to_string_lossy()
                ));
            }
        }
        let layers = self.layers()?;
        let mut video = vec![];
        let mut at = 0;
        for (i, shot) in self.job.shots.iter().enumerate() {
            let length = self.job.frames(shot.duration);
            let blend = shot
                .transition
                .as_ref()
                .map_or(0, |t| self.job.frames(t.duration).min(length));
            if blend > 0 {
                video.push(self.segment(&sources, &layers, i, 0, blend, at, true)?);
            }
            let mut from = blend;
            while from < length {
                let to = (from + CHUNK_SECONDS * self.job.fps).min(length);
                video.push(self.segment(&sources, &layers, i, from, to, at, false)?);
                from = to;
            }
            at += length;
        }
        Ok(Plan {
            video,
            audio: self.audio(&sources)?,
            frames: at,
            size: self.size(),
        })
    }

    fn layers(&self) -> Result<Vec<Layer>> {
        if self.job.layers.is_empty() {
            return Ok(vec![]);
        }
        let fonts = layers::fonts(Some(self.job))?;
        let total = self.job.total();
        let mut out = vec![];
        for (i, layer) in self.job.layers.iter().enumerate() {
            let art = layers::draw(layer, self.size(), &fonts).map_err(|e| match e {
                Error::Input(m) => Error::Input(format!("layers[{i}]: {m}")),
                e => e,
            })?;
            let digest = blake3::hash(&art.png).to_hex().to_string();
            let file = self.cache.temp.join(format!("layer-{i}.png"));
            std::fs::write(&file, &art.png)?;
            let start = self.job.frames(layer.at);
            out.push(Layer {
                start,
                end: (start + self.job.frames(layer.duration)).min(total),
                file,
                digest,
                x: art.x,
                y: art.y,
                travel: (art.height as f64 * 0.35).min(self.size()[1] as f64 * 0.06),
                enter: layer.enter,
                // A closing title or logo stays to the last frame.
                exit: layer
                    .exit
                    .unwrap_or(if start + self.job.frames(layer.duration) >= total {
                        Motion::None
                    } else {
                        Motion::Fade
                    }),
            });
        }
        Ok(out)
    }

    /// Adds one shot's frames `[from, to)`. `to` may pass the end of the shot, where the
    /// next shot blends in over it.
    fn clip(
        &self,
        command: &mut Command,
        sources: &HashMap<PathBuf, Source>,
        shot: &Shot,
        from: u32,
        to: u32,
    ) -> Result<String> {
        let [w, h] = self.size();
        let fps = self.job.fps;
        let count = to - from;
        let length = self.seconds(self.job.frames(shot.duration));
        let (t0, t1) = (self.seconds(from), self.seconds(to));
        let span = t1 - t0;
        let mut chain: Vec<String> = vec![];
        let [z0, z1] = [t0, t1].map(|t| lerp(shot.zoom.ends(), t / length));
        let index;
        if let Some(path) = &shot.src {
            let source = &sources[path];
            let speed = shot.speed.ends();
            let mut retime = format!("fps={fps}:start_time=0");
            if source.still {
                command.text(&["-loop", "1", "-framerate", &fps.to_string()]);
                command.text(&["-t", &n(span)]);
            } else {
                let (s0, s1) = (consumed(speed, length, t0), consumed(speed, length, t1));
                let (mut a, mut b) = (shot.start + s0, shot.start + s1);
                if shot.reverse {
                    let end = shot.start + consumed(speed, length, length);
                    (a, b) = ((end - s1).max(0.0), (end - s0).max(0.05));
                }
                let pre = if shot.reverse { 0.0 } else { PREROLL.min(a) };
                let [v0, v1] = [t0, t1].map(|t| lerp(speed, t / length));
                let x = format!("(PTS*TB-{})", n(pre));
                retime = if v0 == v1 {
                    format!("setpts={x}/{}/TB,{retime}", n(v0))
                } else {
                    format!(
                        "setpts=2*{x}/({}+sqrt(max(0\\,{}+{}*{x})))/TB,{retime}",
                        n(v0),
                        n(v0 * v0),
                        n(2.0 * (v1 - v0) / span)
                    )
                };
                // Enough whole source frames to fill the last output frame.
                command.text(&["-ss", &n(a - pre), "-t", &n(b - a + pre + 0.1)]);
                command.text(&["-threads", "1"]);
                if self.preview {
                    command.text(&["-skip_loop_filter", "all"]);
                }
            }
            command.text(&["-protocol_whitelist", "file"]);
            index = command.file(path.clone(), source.digest.clone());
            // Decoder references, scaler and queue frames, rounded up from measured peaks.
            let pixels = (source.size[0] * source.size[1]) as u64;
            command.memory += 40 + pixels * 3 / 2 * 24 / 1_000_000;
            let fit = z0.min(z1);
            let cover = [w, h].map(|v| (v as f64 * fit / 2.0).ceil() as u32 * 2);
            let quality = if self.preview {
                ":flags=fast_bilinear"
            } else {
                ""
            };
            let scale = format!(
                "scale={}:{}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv{quality},crop={w}:{h}:(iw-ow)*{}:(ih-oh)*{},setsar=1,format=yuv420p",
                cover[0],
                cover[1],
                n(shot.focus[0]),
                n(shot.focus[1])
            );
            if shot.reverse {
                chain.extend([scale, "reverse".into(), retime]);
                let v = speed[0].max(speed[1]);
                let held = span * v * 60.0 * (w * h) as f64 * 1.5;
                command.memory += (held / 1e6) as u64;
            } else {
                chain.extend([retime, scale]);
            }
            chain.push(format!("tpad=stop_mode=clone:stop={fps}"));
            if shot.flip {
                chain.push("hflip".into());
            }
            if z0 != z1 {
                // Sub-pixel sampling keeps slow pushes from shaking.
                let z = format!("({}+{}*on/{count})", n(z0 / fit), n((z1 - z0) / fit));
                let edge = |side: &str, focus: f64, far: bool| {
                    let start = format!("{side}*(1-1/{z})*{}", n(focus));
                    if far {
                        format!("{start}+{side}/{z}")
                    } else {
                        start
                    }
                };
                let [fx, fy] = shot.focus;
                let (l, r) = (edge("W", fx, false), edge("W", fx, true));
                let (t, b) = (edge("H", fy, false), edge("H", fy, true));
                chain.push(format!("perspective=x0='{l}':y0='{t}':x1='{r}':y1='{t}':x2='{l}':y2='{b}':x3='{r}':y3='{b}':eval=frame:interpolation=linear"));
            }
        } else {
            let color = shot.color.as_deref().unwrap_or("#000000");
            command.text(&["-f", "lavfi", "-i"]);
            command.args.push(Arg::Text(format!(
                "color=c=0x{}:s={w}x{h}:r={fps}:d={}",
                &color[1..],
                n(span + 1.0)
            )));
            index = command.inputs;
            command.inputs += 1;
            chain.push("scale=out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p".into());
        }
        chain.extend([look(shot.look), hit(shot.hit, from)]);
        chain.push(format!(
            "trim=end_frame={count},setpts=N/({fps}*TB),settb=1/{fps},format=yuv420p"
        ));
        chain.retain(|f| !f.is_empty());
        Ok(format!("[{index}:v]{}", chain.join(",")))
    }

    #[allow(clippy::too_many_arguments)]
    fn segment(
        &self,
        sources: &HashMap<PathBuf, Source>,
        layers: &[Layer],
        i: usize,
        from: u32,
        to: u32,
        shot_at: u32,
        blend: bool,
    ) -> Result<Task> {
        let [w, h] = self.size();
        let fps = self.job.fps;
        let count = to - from;
        let mut command = Command {
            args: vec![],
            inputs: 0,
            // Encoder lookahead and references plus process overhead.
            memory: 60 + (w * h) as u64 * 3 / 2 * 40 / 1_000_000,
        };
        let shot = &self.job.shots[i];
        let mut graph = vec![];
        if let Some(t) = shot.transition.as_ref().filter(|_| blend) {
            let last = &self.job.shots[i - 1];
            let end = self.job.frames(last.duration);
            let a = self.clip(&mut command, sources, last, end, end + count)?;
            let b = self.clip(&mut command, sources, shot, 0, count)?;
            let (name, after) = transition(t.kind);
            graph.push(format!(
                "{a}[a];{b}[b];[a][b]xfade=transition={name}:duration={}:offset=0{after}[v0]",
                n(self.seconds(count))
            ));
        } else {
            let clip = self.clip(&mut command, sources, shot, from, to)?;
            graph.push(format!("{clip}[v0]"));
        }
        let (start, end) = (shot_at + from, shot_at + to);
        let mut top = 0;
        for layer in layers.iter().filter(|l| l.start < end && l.end > start) {
            let index = command.file(layer.file.clone(), layer.digest.clone());
            let frames = layer.end - layer.start;
            let passed = start as i64 - layer.start as i64;
            // Frames this segment never shows are not drawn.
            // The picture runs on past the end: FFmpeg drops an overlay on its last frame,
            // so `enable` decides when it leaves. It also decides when it comes: rounded
            // times would let some layers in one frame early.
            let (skip, stop) = (passed.max(0) as u32, frames.min(end - layer.start) + 2);
            let until = layer.end - start.min(layer.end);
            let wait = (-passed).max(0);
            let ease = (0.4_f64).min(self.seconds(frames) / 2.0);
            let leave = self.seconds(frames) - ease;
            let mut art = format!("[{index}:v]format=rgba,loop=loop=-1:size=1,setpts=N/({fps}*TB)");
            if layer.enter != Motion::None {
                art += &format!(",fade=t=in:st=0:d={}:alpha=1", n(ease));
            }
            if layer.exit != Motion::None {
                art += &format!(",fade=t=out:st={}:d={}:alpha=1", n(leave), n(ease));
            }
            art += &format!(
                ",trim=start_frame={skip}:end_frame={stop},setpts=(N+{wait})/({fps}*TB)[l{top}]"
            );
            graph.push(art);
            let clock = format!("(t+{})", n(passed as f64 / fps as f64));
            let into = format!("pow(1-min({clock}/{}\\,1)\\,3)", n(ease));
            let away = format!("pow(max(({clock}-{})/{}\\,0)\\,3)", n(leave), n(ease));
            let shift = |motion: Motion, sign: &str| {
                let rows = |m| if motion == m { layer.travel } else { 0.0 };
                (
                    format!("{sign}{}", n(rows(Motion::Slide) * 2.0)),
                    format!("{sign}{}", n(rows(Motion::Rise))),
                )
            };
            let ((ix, iy), (ox, oy)) = (shift(layer.enter, "-"), shift(layer.exit, "-"));
            let axis = |base: u32, a: String, b: String, flip: &str| {
                let mut s = base.to_string();
                if a != "-0" {
                    s += &format!("{flip}{}*{into}", &a[1..]);
                }
                if b != "-0" {
                    s += &format!("-{}*{away}", &b[1..]);
                }
                s
            };
            graph.push(format!(
                "[v{top}][l{top}]overlay=x='{}':y='{}':enable='gte(n,{wait})*lt(n,{until})'[v{}]",
                axis(layer.x, ix, ox, "-"),
                axis(layer.y, iy, oy, "+"),
                top + 1
            ));
            top += 1;
        }
        command.text(&["-filter_complex", &graph.join(";")]);
        command.text(&["-filter_threads", "1", "-filter_complex_threads", "1"]);
        command.text(&["-map", &format!("[v{top}]"), "-an"]);
        command.text(&["-frames:v", &count.to_string()]);
        let (preset, crf) = if self.preview {
            ("ultrafast", "24")
        } else {
            ("veryfast", "18")
        };
        command.text(&["-c:v", "libx264", "-preset", preset, "-crf", crf]);
        // One thread per segment: cores are filled by running segments side by side.
        command.text(&["-threads", "1", "-x264-params", "stitchable=1"]);
        command.text(&["-pix_fmt", "yuv420p", "-colorspace", "bt709"]);
        command.text(&["-color_primaries", "bt709", "-color_trc", "bt709"]);
        command.text(&["-color_range", "tv", "-bitexact"]);
        command.text(&["-video_track_timescale", &(fps * 512).to_string()]);
        Ok(command.done(&self.ffmpeg.version, count))
    }

    fn audio(&self, sources: &HashMap<PathBuf, Source>) -> Result<Option<Task>> {
        if self.job.audio.is_empty() {
            return Ok(None);
        }
        let total = self.seconds(self.job.total());
        let mut command = Command {
            args: vec![],
            inputs: 0,
            memory: 80,
        };
        let mut graph = String::new();
        for (i, track) in self.job.audio.iter().enumerate() {
            let source = &sources[&track.src];
            let have = source.seconds.map_or(f64::MAX, |s| s - track.start);
            if have <= 0.0 {
                return input(format!("audio[{i}].in is past the end of the file"));
            }
            let play = track
                .duration
                .unwrap_or(f64::MAX)
                .min(have)
                .min(total - track.at);
            command.text(&["-ss", &n(track.start), "-t", &n(play)]);
            command.text(&["-protocol_whitelist", "file"]);
            let index = command.file(track.src.clone(), source.digest.clone());
            graph += &format!(
                "[{index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume={}dB",
                n(track.gain_db)
            );
            if track.fade_in > 0.0 {
                graph += &format!(",afade=t=in:st=0:d={}", n(track.fade_in));
            }
            if track.fade_out > 0.0 {
                let d = track.fade_out.min(play);
                graph += &format!(",afade=t=out:st={}:d={}", n(play - d), n(d));
            }
            graph += &format!(",adelay={}:all=1[a{i}];", (track.at * 1000.0).round());
        }
        for i in 0..self.job.audio.len() {
            graph += &format!("[a{i}]");
        }
        // Endless padding makes FFmpeg 9.1 spin forever now and then.
        graph += &format!(
            "amix=inputs={}:normalize=0:duration=longest,alimiter=limit=0.95:level=0,apad=whole_dur={1},atrim=0:{1}[out]",
            self.job.audio.len(),
            n(total)
        );
        command.text(&["-filter_complex", &graph, "-map", "[out]", "-vn"]);
        command.text(&["-c:a", "aac", "-b:a", "160k", "-bitexact"]);
        Ok(Some(command.done(&self.ffmpeg.version, 0)))
    }
}
