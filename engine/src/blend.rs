//! Averages the pictures of one film frame. Each is decoded once, however many it has.
use crate::error::{Error, Result};
use std::io::{self, ErrorKind, Read, Write};
use zune_jpeg::JpegDecoder;
use zune_jpeg::zune_core::{colorspace::ColorSpace, options::DecoderOptions};

fn number(input: &mut impl Read) -> io::Result<u32> {
    let mut b = [0; 4];
    input.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b))
}

/// Input repeats: picture count, then for each picture its length and JPEG data, all as
/// little-endian u32. Output is raw RGB frames.
pub fn blend(mut input: impl Read, mut output: impl Write) -> Result<()> {
    let bad = |m: &str| Error::Input(format!("blend: {m}"));
    let (mut sum, mut line, mut jpeg) = (vec![], vec![], vec![]);
    let mut size = None;
    loop {
        let count = match number(&mut input) {
            Ok(n) if (1..=64).contains(&n) => n,
            Ok(_) => return Err(bad("expected 1 to 64 pictures")),
            Err(e) if e.kind() == ErrorKind::UnexpectedEof => return Ok(output.flush()?),
            Err(e) => return Err(e.into()),
        };
        for i in 0..count {
            let length = number(&mut input)? as usize;
            if length > 1 << 28 {
                return Err(bad("picture is too large"));
            }
            jpeg.resize(length, 0);
            input.read_exact(&mut jpeg)?;
            let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::RGB);
            let mut picture = JpegDecoder::new_with_options(io::Cursor::new(&jpeg), options);
            let data = picture.decode().map_err(|e| bad(&e.to_string()))?;
            if *size.get_or_insert(data.len()) != data.len() {
                return Err(bad("pictures differ in size"));
            }
            if count == 1 {
                output.write_all(&data)?;
                continue;
            }
            let pixels = &data[..];
            if i == 0 {
                sum.clear();
                sum.resize(pixels.len(), 0u16);
            }
            for (s, p) in sum.iter_mut().zip(pixels) {
                *s += *p as u16;
            }
        }
        if count == 1 {
            continue;
        }
        line.clear();
        let n = count as u16;
        line.extend(sum.iter().map(|v| ((v + n / 2) / n) as u8));
        output.write_all(&line)?;
    }
}

#[test]
fn averages_each_group() {
    // Grey 8x8 pictures at full quality.
    let dark = include_bytes!("../assets/grey-40.jpg");
    let light = include_bytes!("../assets/grey-80.jpg");
    let mut input = vec![];
    for group in [&[&dark[..], &light[..]][..], &[&light[..]][..]] {
        input.extend((group.len() as u32).to_le_bytes());
        for data in group {
            input.extend((data.len() as u32).to_le_bytes());
            input.extend(*data);
        }
    }
    let mut out = vec![];
    blend(&input[..], &mut out).unwrap();
    assert_eq!(out.len(), 2 * 8 * 8 * 3);
    assert!(out[..192].iter().all(|v| v.abs_diff(60) < 3));
    assert!(out[192..].iter().all(|v| v.abs_diff(80) < 3));
    assert!(blend(&[1, 0, 0, 0, 5, 0, 0, 0, 1][..], io::sink()).is_err());
}
