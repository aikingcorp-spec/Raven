// RGB thumbnails come from FFmpeg in display order. Keep one frame per window
// so the review budget stays bounded even in continuous motion.
use std::io::{self, Read, Write};

const SIZE: usize = 320 * 180 * 3;

fn scan(
    mut input: impl Read,
    mut images: impl Write,
    mut report: impl Write,
    window: usize,
    size: usize,
) -> io::Result<()> {
    let mut prev = vec![0u8; size];
    let mut curr = prev.clone();
    let mut best = prev.clone();
    let mut peak = 0u64;
    let mut chosen = 0;
    let mut index = 0;
    loop {
        if input.read(&mut curr[..1])? == 0 {
            break;
        }
        input.read_exact(&mut curr[1..])?;
        let mut delta = 0u64;
        let (mut lo, mut hi) = (255u8, 0u8);
        for (p, q) in curr.chunks_exact(3).zip(prev.chunks_exact(3)) {
            let y = ((77 * p[0] as u32 + 150 * p[1] as u32 + 29 * p[2] as u32) >> 8) as u8;
            lo = lo.min(y);
            hi = hi.max(y);
            delta += p[0].abs_diff(q[0]) as u64
                + p[1].abs_diff(q[1]) as u64
                + p[2].abs_diff(q[2]) as u64;
        }
        if index == 0 {
            delta = 0;
        }
        if hi - lo < 12 {
            writeln!(report, "flat\t{}", index)?;
        }
        if index % window == 0 || delta > peak {
            best.copy_from_slice(&curr);
            peak = delta;
            chosen = index;
        }
        std::mem::swap(&mut curr, &mut prev);
        index += 1;
        if index % window == 0 {
            images.write_all(&best)?;
            writeln!(report, "review\t{}", chosen)?;
        }
    }
    if index == 0 {
        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "no frames"));
    }
    if index % window != 0 {
        images.write_all(&best)?;
        writeln!(report, "review\t{}", chosen)?;
    }
    writeln!(report, "frames\t{}", index)
}

fn main() -> io::Result<()> {
    let window = std::env::args()
        .nth(1)
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|&n| n > 0)
        .ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidInput, "expected positive window size")
        })?;
    scan(
        io::stdin().lock(),
        io::stdout().lock(),
        io::stderr().lock(),
        window,
        SIZE,
    )
}

#[test]
fn scores_across_windows_and_emits_partial_tail() {
    let pixels = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 254, 0, 0, 254, 0];
    let (mut out, mut report) = (vec![], vec![]);
    scan(&pixels[..], &mut out, &mut report, 2, 3).unwrap();
    assert_eq!(out, [255, 0, 0, 0, 255, 0, 0, 254, 0]);
    assert_eq!(
        String::from_utf8(report).unwrap(),
        "flat\t0\nflat\t1\nreview\t1\nflat\t2\nflat\t3\nreview\t2\nflat\t4\nreview\t4\nframes\t5\n"
    );
}

#[test]
fn rejects_partial_frames() {
    assert!(scan(&[1, 2, 3, 4][..], io::sink(), io::sink(), 1, 3).is_err());
}
