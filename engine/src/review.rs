//! Picks two frames in each window, the middle one and the one with the biggest change,
//! so a reviewer sees both the settled picture and the cuts on a few labelled sheets.
use crate::error::{Error, Result, input};
use crate::layers::label;
use crate::run::Ffmpeg;
use resvg::tiny_skia::Pixmap;
use serde_json::{Value, json};
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::Stdio;

const GRID: u32 = 4;
const GAP: u32 = 4;

#[derive(Default)]
struct Scan {
    picks: Vec<(u32, Vec<u8>)>,
    flat: Vec<u32>,
    frames: u32,
}

impl Scan {
    fn keep(&mut self, a: (u32, &[u8]), b: (u32, &[u8])) {
        let (first, second) = if a.0 <= b.0 { (a, b) } else { (b, a) };
        self.picks.push((first.0, first.1.to_vec()));
        if second.0 != first.0 {
            self.picks.push((second.0, second.1.to_vec()));
        }
    }
}

fn is_flat(frame: &[u8]) -> bool {
    let (mut lo, mut hi) = (255u8, 0u8);
    for p in frame.as_chunks::<3>().0 {
        let y = ((77 * p[0] as u32 + 150 * p[1] as u32 + 29 * p[2] as u32) >> 8) as u8;
        lo = lo.min(y);
        hi = hi.max(y);
        if hi - lo >= 12 {
            return false;
        }
    }
    true
}

fn scan(mut input: impl Read, window: u32, size: usize) -> io::Result<Scan> {
    let mut out = Scan::default();
    let (mut prev, mut curr, mut best) = (vec![0u8; size], vec![0u8; size], vec![0u8; size]);
    let (mut peak, mut chosen) = (0u32, 0);
    let mut middle = (0, vec![0u8; size]);
    loop {
        if input.read(&mut curr[..1])? == 0 {
            break;
        }
        input.read_exact(&mut curr[1..])?;
        let index = out.frames;
        let delta = if index == 0 {
            0
        } else {
            curr.iter()
                .zip(&prev)
                .map(|(p, q)| p.abs_diff(*q) as u32)
                .sum()
        };
        if is_flat(&curr) {
            out.flat.push(index);
        }
        if index % window == 0 || delta > peak {
            best.copy_from_slice(&curr);
            (peak, chosen) = (delta, index);
        }
        // A short last window keeps its first frame here.
        if index % window == 0 || index % window == window / 2 {
            middle.0 = index;
            middle.1.copy_from_slice(&curr);
        }
        std::mem::swap(&mut curr, &mut prev);
        out.frames += 1;
        if out.frames % window == 0 {
            out.keep((chosen, &best), (middle.0, &middle.1));
        }
    }
    if out.frames % window != 0 {
        out.keep((chosen, &best), (middle.0, &middle.1));
    }
    Ok(out)
}

pub fn review(ffmpeg: &Ffmpeg, video: &Path, dir: &Path, window: u32) -> Result<Value> {
    let video = video
        .canonicalize()
        .or_else(|e| input(format!("{}: {e}", video.display())))?;
    let [w, h] = ffmpeg
        .probe(&video)?
        .size
        .ok_or(Error::Input("no picture to review".into()))?;
    let fit = 320.0 / w.max(h) as f64;
    let [cw, ch] = [w, h].map(|v| ((v as f64 * fit / 2.0).round() as u32 * 2).max(2));
    std::fs::create_dir(dir).or_else(|e| input(format!("{}: {e}", dir.display())))?;
    let mut args: Vec<String> = ["-v", "error", "-protocol_whitelist", "file", "-i"]
        .map(String::from)
        .into();
    args.push(video.to_string_lossy().into_owned());
    let filter = format!("scale={cw}:{ch}:flags=fast_bilinear");
    args.extend(
        [
            "-map",
            "0:v:0",
            "-fps_mode",
            "passthrough",
            "-vf",
            &filter,
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "-",
        ]
        .map(String::from),
    );
    let mut child = ffmpeg.spawn(&args, Stdio::piped())?;
    let pipe = child.inner.stdout.take().unwrap();
    let result = scan(io::BufReader::new(pipe), window, (cw * ch * 3) as usize);
    child.finish()?;
    let result = result?;
    if result.frames == 0 {
        return input("the video has no frames");
    }
    let mut sheets = vec![];
    for (page, picks) in result.picks.chunks((GRID * GRID) as usize).enumerate() {
        let rows = (picks.len() as u32).div_ceil(GRID);
        let (step_x, step_y) = (cw + GAP, ch + GAP);
        let mut sheet = Pixmap::new(step_x * GRID, step_y * rows).unwrap();
        let mut marks = vec![];
        for (cell, (frame, pixels)) in picks.iter().enumerate() {
            let (x, y) = (cell as u32 % GRID * step_x, cell as u32 / GRID * step_y);
            for (row, line) in pixels.chunks_exact(cw as usize * 3).enumerate() {
                let at = (((y + row as u32) * step_x * GRID + x) * 4) as usize;
                let to = &mut sheet.data_mut()[at..at + cw as usize * 4];
                for (p, q) in line
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .zip(to.as_chunks_mut::<4>().0)
                {
                    q.copy_from_slice(&[p[0], p[1], p[2], 255]);
                }
            }
            marks.push((x, y, frame.to_string()));
        }
        label(&mut sheet, &marks)?;
        let path = dir.join(format!("sheet-{:03}.png", page + 1));
        sheet
            .save_png(&path)
            .map_err(|e| Error::Render(e.to_string()))?;
        sheets.push(path);
    }
    let picks: Vec<u32> = result.picks.iter().map(|p| p.0).collect();
    // The browser renderer reads this list for full resolution stills.
    let mut list = std::fs::File::create(dir.join("frames.tsv"))?;
    for frame in &picks {
        writeln!(list, "review\t{frame}")?;
    }
    for frame in &result.flat {
        writeln!(list, "flat\t{frame}")?;
    }
    writeln!(list, "frames\t{}", result.frames)?;
    Ok(json!({"frames": result.frames, "picks": picks, "flat": result.flat, "sheets": sheets}))
}

#[test]
fn picks_the_middle_and_the_largest_change_and_keeps_a_partial_window() {
    let pixels: Vec<u8> = [0, 200, 200, 200, 200, 200, 200, 90]
        .iter()
        .flat_map(|v| [*v; 3])
        .collect();
    let out = scan(&pixels[..], 6, 3).unwrap();
    let picks: Vec<_> = out.picks.iter().map(|p| p.0).collect();
    assert_eq!((picks, out.frames), (vec![1, 3, 6, 7], 8));
    assert!(scan(&[1, 2, 3, 4][..], 1, 3).is_err());
}
