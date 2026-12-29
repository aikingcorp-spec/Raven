use crate::error::{Error, Result, input};
use crate::run::Ffmpeg;
use serde::Serialize;
use serde_json::{Value, json};
use std::io::Read;
use std::path::Path;
use std::process::Stdio;

type Color = [u8; 3];

struct Column {
    mean: Color,
    spread: u8,
}

struct Sample {
    columns: Vec<Column>,
    delta: f64,
}

impl Sample {
    fn extent(&self, color: Color, left: bool) -> f64 {
        let n = self.columns.len();
        let count = (0..n)
            .take_while(|&i| {
                let col = &self.columns[if left { i } else { n - 1 - i }];
                col.spread <= 16 && col.mean.iter().zip(color).all(|(a, b)| a.abs_diff(b) <= 8)
            })
            .count();
        count as f64 / n as f64
    }
}

#[derive(Serialize)]
struct Key {
    frame: usize,
    coverage: f64,
    left: bool,
}

#[derive(Serialize)]
struct Wipe {
    full_first: usize,
    full_last: usize,
    color_yuv: Color,
    keys: Vec<Key>,
}

#[derive(Default)]
struct Detector {
    frames: Vec<Sample>,
    previous: Vec<u8>,
}

impl Detector {
    fn push(&mut self, width: usize, height: usize, pixel: impl Fn(usize, usize) -> Color) {
        let n = width.min(240);
        let mut columns = Vec::with_capacity(n);
        let mut delta = 0;
        self.previous.resize(n * 36, 0);
        for i in 0..n {
            let x = (2 * i + 1) * width / (2 * n);
            let mut lo = [255; 3];
            let mut hi = [0; 3];
            let mut sum = [0u16; 3];
            for j in 0..36 {
                let color = pixel(x, (2 * j + 1) * height / 72);
                for k in 0..3 {
                    lo[k] = lo[k].min(color[k]);
                    hi[k] = hi[k].max(color[k]);
                    sum[k] += u16::from(color[k]);
                }
                let prev = &mut self.previous[i * 36 + j];
                delta += u32::from(prev.abs_diff(color[0]));
                *prev = color[0];
            }
            columns.push(Column {
                mean: sum.map(|v| (v / 36) as u8),
                spread: (0..3).map(|k| hi[k] - lo[k]).max().unwrap(),
            });
        }
        self.frames.push(Sample {
            columns,
            delta: if self.frames.is_empty() {
                0.0
            } else {
                delta as f64 / self.previous.len() as f64
            },
        });
    }

    fn wipes(&self, radius: usize) -> Vec<Wipe> {
        let frames = &self.frames;
        let mut wipes = vec![];
        let mut first = 1;
        while first + 1 < frames.len() {
            let cols = &frames[first].columns;
            let color = cols[cols.len() / 2].mean;
            if frames[first].extent(color, true) < 0.985 {
                first += 1;
                continue;
            }
            let mut last = first;
            while last + 1 < frames.len() && frames[last + 1].extent(color, true) >= 0.985 {
                last += 1;
            }
            if last - first <= radius {
                wipes.extend(self.wipe(first, last, color, radius));
            }
            first = last + 1;
        }
        wipes
    }

    fn wipe(&self, first: usize, last: usize, color: Color, radius: usize) -> Option<Wipe> {
        let mut best = None;
        let mut best_score = 0.0;
        for left in [false, true] {
            let mut keys = vec![];
            let mut score = 0.0;
            let mut trace = |frames: &mut dyn Iterator<Item = usize>, edge| {
                let mut support = 0;
                let mut prev = 1.0;
                for frame in frames.take(radius) {
                    let coverage = self.frames[frame].extent(color, edge);
                    if coverage < 0.015 || prev - coverage < 0.003 {
                        break;
                    }
                    if coverage > 0.04 && coverage < 0.96 {
                        support += 1;
                        score += 1.0 - coverage;
                    }
                    keys.push(Key {
                        frame,
                        coverage,
                        left: edge,
                    });
                    prev = coverage;
                }
                support >= 2
            };
            if !trace(&mut (0..first).rev(), left)
                || !trace(&mut (last + 1..self.frames.len()), !left)
                || score <= best_score
            {
                continue;
            }
            keys.extend((first..=last).map(|frame| Key {
                frame,
                coverage: 1.0,
                left,
            }));
            keys.sort_unstable_by_key(|k| k.frame);
            best = Some(Wipe {
                full_first: first,
                full_last: last,
                color_yuv: color,
                keys,
            });
            best_score = score;
        }
        best
    }

    fn result(&self, fps: f64) -> Value {
        let wipes = self.wipes(((fps * 0.45) as usize).clamp(4, 90));
        let mut cuts = vec![];
        let mut graphics = vec![];
        for i in 1..self.frames.len() {
            let prev = self.frames[i - 1].delta;
            let delta = self.frames[i].delta;
            let next = self.frames.get(i + 1).map(|s| s.delta);
            if delta > 32.0
                && delta > 2.0 * prev
                && next.is_none_or(|n| delta > 2.0 * n)
                && !wipes
                    .iter()
                    .any(|w| i + 1 >= w.keys[0].frame && i <= w.keys.last().unwrap().frame + 1)
            {
                cuts.push(i);
            }
            if i >= 2
                && (1.0..=32.0).contains(&delta)
                && prev < 0.25
                && next.is_some_and(|n| n < 0.25)
            {
                graphics.push(i);
            }
        }
        json!({"version":1,"frames":self.frames.len(),"fps":fps,"wipes":wipes,
            "cut_candidates":cuts,"graphic_change_candidates":graphics,"rects":[]})
    }
}

pub fn analyze(ffmpeg: &Ffmpeg, video: &Path) -> Result<Value> {
    let video = video
        .canonicalize()
        .or_else(|e| input(format!("{}: {e}", video.display())))?;
    let probe = ffmpeg.probe(&video)?;
    let [w, h] = probe
        .size
        .ok_or(Error::Input("no picture to analyze".into()))?
        .map(|v| v as usize);
    let fps = probe
        .fps
        .filter(|&v| v > 0.0 && v <= 240.0)
        .ok_or(Error::Input("unsupported frame rate".into()))?;
    let args = [
        "-v",
        "fatal",
        "-xerror",
        "-protocol_whitelist",
        "file",
        "-noautorotate",
        "-i",
        &video.to_string_lossy(),
        "-map",
        "0:v:0",
        "-fps_mode",
        "passthrough",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "rawvideo",
        "-",
    ]
    .map(String::from);
    let mut child = ffmpeg.spawn(&args, Stdio::piped())?;
    let mut pipe = child.inner.stdout.take().unwrap();
    let chroma = w.div_ceil(2) * h.div_ceil(2);
    let mut buf = vec![0; w * h + 2 * chroma];
    let mut detector = Detector::default();
    let read = (|| -> std::io::Result<()> {
        while pipe.read(&mut buf[..1])? != 0 {
            pipe.read_exact(&mut buf[1..])?;
            detector.push(w, h, |x, y| {
                let uv = w * h + y / 2 * w.div_ceil(2) + x / 2;
                [buf[y * w + x], buf[uv], buf[uv + chroma]]
            });
        }
        Ok(())
    })();
    drop(pipe);
    child.finish()?;
    read?;
    if detector.frames.is_empty() {
        return input("the video has no frames");
    }
    Ok(detector.result(fps))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wipes_in_both_directions() {
        for left in [true, false] {
            let mut d = Detector::default();
            for i in 0usize..61 {
                let width = 10usize.saturating_sub(i.abs_diff(30)) * 24;
                d.push(240, 90, |x, y| {
                    let covered = if (i <= 30) == left {
                        x < width
                    } else {
                        x >= 240 - width
                    };
                    if covered {
                        [100, 120, 140]
                    } else {
                        [(y * 2) as u8, 128, 128]
                    }
                });
            }
            let result = d.result(30.0);
            let wipes = result["wipes"].as_array().unwrap();
            assert_eq!(wipes.len(), 1);
            assert_eq!(wipes[0]["full_first"], 30);
            assert_eq!(wipes[0]["keys"].as_array().unwrap().len(), 19);
            assert_eq!(wipes[0]["keys"][0]["left"], left);
        }
    }

    #[test]
    fn cut_between_holds() {
        let mut d = Detector::default();
        for i in 0..40 {
            d.push(320, 180, |_, _| [if i < 20 { 30 } else { 210 }, 128, 128]);
        }
        let result = d.result(30.0);
        assert_eq!(result["wipes"], json!([]));
        assert_eq!(result["cut_candidates"], json!([20]));
    }
}
