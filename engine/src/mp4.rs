//! Reads frame counts and durations from MP4 headers, so results can be checked
//! without shipping ffprobe or decoding the file again.
use std::fs::File;
use std::io::{Error, ErrorKind, Read, Result, Seek, SeekFrom};
use std::path::Path;

#[derive(Default, Debug)]
pub struct Info {
    pub frames: u32,
    pub audio_seconds: Option<f64>,
}

fn bad() -> Error {
    Error::new(ErrorKind::InvalidData, "incomplete MP4")
}

fn u32_at(b: &[u8], i: usize) -> Result<u32> {
    let bytes = b.get(i..i + 4).ok_or_else(bad)?;
    Ok(u32::from_be_bytes(bytes.try_into().unwrap()))
}

fn boxes(mut b: &[u8]) -> Result<Vec<(&[u8], &[u8])>> {
    let mut out = vec![];
    while !b.is_empty() {
        let size = u32_at(b, 0)? as usize;
        let body = b.get(8..size).ok_or_else(bad)?;
        out.push((&b[4..8], body));
        b = &b[size..];
    }
    Ok(out)
}

fn child<'a>(b: &'a [u8], path: &[&[u8; 4]]) -> Result<&'a [u8]> {
    let mut b = b;
    for name in path {
        b = boxes(b)?
            .into_iter()
            .find(|(n, _)| n == name)
            .ok_or_else(bad)?
            .1;
    }
    Ok(b)
}

pub fn read(path: &Path) -> Result<Info> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut at = 0;
    let moov = loop {
        let mut head = [0u8; 16];
        file.seek(SeekFrom::Start(at))?;
        file.read_exact(&mut head[..8])?;
        let mut size = u32_at(&head, 0)? as u64;
        let mut skip = 8;
        if size == 1 {
            file.read_exact(&mut head[8..])?;
            size = u64::from_be_bytes(head[8..].try_into().unwrap());
            skip = 16;
        }
        if size < skip || at + size > len {
            return Err(bad());
        }
        if &head[4..8] == b"moov" {
            let mut body = vec![0; (size - skip) as usize];
            file.read_exact(&mut body)?;
            break body;
        }
        at += size;
    };
    let mut info = Info::default();
    for (_, track) in boxes(&moov)?.into_iter().filter(|(n, _)| *n == b"trak") {
        let media = child(track, &[b"mdia"])?;
        match child(media, &[b"hdlr"])?.get(8..12) {
            Some(b"vide") => {
                info.frames = u32_at(child(media, &[b"minf", b"stbl", b"stsz"])?, 8)?;
            }
            Some(b"soun") => {
                let head = child(media, &[b"mdhd"])?;
                let long = head.first() == Some(&1);
                let scale = u32_at(head, if long { 20 } else { 12 })?;
                let ticks = u32_at(head, if long { 28 } else { 16 })?;
                info.audio_seconds = Some(ticks as f64 / scale.max(1) as f64);
            }
            _ => {}
        }
    }
    Ok(info)
}
