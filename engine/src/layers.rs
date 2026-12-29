//! Draws titles, captions and logos to PNG once. FFmpeg only moves and fades them.
use crate::error::{Error, Result, input};
use crate::job::{Job, Layer, Style};
use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg::{self, fontdb};
use std::fmt::Write;
use std::path::Path;

const FAMILY: &str = "Be Vietnam Pro";

pub struct Art {
    pub png: Vec<u8>,
    pub x: u32,
    pub y: u32,
    pub height: u32,
}

pub fn fonts(job: Option<&Job>) -> Result<usvg::FontdbResolver> {
    let mut db = fontdb::Database::new();
    db.load_font_data(include_bytes!("../assets/BeVietnamPro-Bold.ttf").to_vec());
    db.load_font_data(include_bytes!("../assets/BeVietnamPro-Medium.ttf").to_vec());
    db.set_sans_serif_family(FAMILY);
    for path in job.iter().flat_map(|j| &j.fonts) {
        let before = db.len();
        db.load_font_data(std::fs::read(path)?);
        if db.len() == before {
            return input(format!("{} is not a font", path.display()));
        }
    }
    Ok(usvg::FontdbResolver::new(|| db))
}

fn parse(svg: &[u8], fonts: &usvg::FontdbResolver) -> Result<usvg::Tree> {
    let options = usvg::Options {
        font_family: FAMILY.into(),
        ..Default::default()
    };
    let resolvers = usvg::Resolvers {
        image_href: usvg::ImageHrefResolver {
            // An SVG must not pull other local files into the video.
            resolve_string: Box::new(|_, _, _| None),
            ..Default::default()
        },
        font: fonts,
    };
    usvg::Tree::from_data(svg, &options, &resolvers)
        .or_else(|e| input(format!("cannot draw layer: {e}")))
}

pub fn escape(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

struct Type<'a> {
    family: String,
    weight: u32,
    size: f32,
    fonts: &'a usvg::FontdbResolver,
}

impl Type<'_> {
    fn attrs(&self) -> String {
        format!(
            r#"font-family="{}" font-weight="{}" font-size="{}""#,
            escape(&self.family),
            self.weight,
            self.size
        )
    }

    fn width(&self, text: &str) -> Result<f32> {
        let svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><text {}>{}</text></svg>"#,
            self.attrs(),
            escape(text)
        );
        Ok(parse(svg.as_bytes(), self.fonts)?
            .root()
            .abs_bounding_box()
            .map_or(0.0, |b| b.width()))
    }

    fn wrap(&self, text: &str, max: f32) -> Result<Vec<String>> {
        let mut lines = vec![];
        for given in text.lines() {
            let mut line = String::new();
            for word in given.split_whitespace() {
                let next = if line.is_empty() {
                    word.to_string()
                } else {
                    format!("{line} {word}")
                };
                if !line.is_empty() && self.width(&next)? > max {
                    lines.push(std::mem::replace(&mut line, word.to_string()));
                } else {
                    line = next;
                }
            }
            if !line.is_empty() {
                lines.push(line);
            }
        }
        Ok(lines)
    }

    /// Narrows the block while it keeps the same number of lines, so no word is left alone.
    fn balance(&self, text: &str, max: f32) -> Result<Vec<String>> {
        let mut best = self.wrap(text, max)?;
        if best.len() == text.lines().filter(|l| !l.trim().is_empty()).count() {
            return Ok(best);
        }
        let (mut low, mut high) = (max / 3.0, max);
        for _ in 0..5 {
            let middle = (low + high) / 2.0;
            let lines = self.wrap(text, middle)?;
            if lines.len() == best.len() {
                (best, high) = (lines, middle);
            } else {
                low = middle;
            }
        }
        Ok(best)
    }
}

fn is_light(color: &str) -> bool {
    let at = |i| u32::from_str_radix(&color[i..i + 2], 16).unwrap_or(0);
    299 * at(1) + 587 * at(3) + 114 * at(5) > 150_000
}

fn text_svg(
    layer: &Layer,
    text: &str,
    w: f32,
    h: f32,
    fonts: &usvg::FontdbResolver,
) -> Result<String> {
    let short = w.min(h);
    let (size, weight, max, place) = match layer.style {
        Style::Title => (0.1, 700, 0.86, [0.5, 0.5]),
        Style::Caption => (0.05, 500, 0.8, [0.5, 0.86]),
        Style::LowerThird => (0.055, 700, 0.6, [0.0, 0.8]),
        Style::Kicker => (0.036, 700, 0.8, [0.5, 0.14]),
    };
    let size = layer.size.unwrap_or(size) as f32 * short;
    let face = |scale: f32, weight| Type {
        family: layer.font.clone().unwrap_or(FAMILY.into()),
        weight,
        size: size * scale,
        fonts,
    };
    let main = face(1.0, weight);
    let [px, py] = layer.position.unwrap_or(place).map(|v| v as f32);
    let (cx, cy) = (px * w, py * h);
    let mut lines = main.balance(text, max * w)?;
    if lines.is_empty() {
        return input("a text layer is empty");
    }
    let leading = size * 1.2;
    let mut out = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}"><defs><filter id="s" x="-20%" y="-40%" width="140%" height="180%"><feDropShadow dx="0" dy="{}" stdDeviation="{}" flood-color="black" flood-opacity="0.55"/></filter></defs>"#,
        size * 0.04,
        size * 0.12
    );
    let mut row = |kind: &Type, x: f32, y: f32, anchor: &str, fill: &str, extra: &str, s: &str| {
        write!(
            out,
            r#"<text x="{x}" y="{y}" text-anchor="{anchor}" fill="{fill}" {} {extra}>{}</text>"#,
            kind.attrs(),
            escape(s)
        )
        .unwrap();
    };
    // Baseline of the first line in a block centered on cy.
    let first = cy - leading * (lines.len() as f32 - 1.0) / 2.0 + size * 0.36;
    let mut widest = 0f32;
    match layer.style {
        Style::Title => {
            for (i, line) in lines.iter().enumerate() {
                let y = first + i as f32 * leading;
                row(
                    &main,
                    cx,
                    y,
                    "middle",
                    &layer.color,
                    r#"filter="url(#s)" letter-spacing="-0.02em""#,
                    line,
                );
            }
        }
        Style::Caption | Style::Kicker => {
            if layer.style == Style::Kicker {
                for line in &mut lines {
                    *line = line.to_uppercase();
                }
            }
            for line in &lines {
                widest = widest.max(main.width(line)?);
            }
            let bw = widest + size * 1.4;
            let bh = leading * lines.len() as f32 + size * 0.6;
            let (fill, opacity, ink) = if layer.style == Style::Kicker {
                let ink = if is_light(&layer.accent) {
                    "#111111"
                } else {
                    "#ffffff"
                };
                (layer.accent.as_str(), 1.0, ink)
            } else {
                ("#0b0b0d", 0.72, layer.color.as_str())
            };
            let radius = if layer.style == Style::Kicker {
                bh / 2.0
            } else {
                size * 0.42
            };
            for (i, line) in lines.iter().enumerate() {
                row(
                    &main,
                    cx,
                    first + i as f32 * leading,
                    "middle",
                    ink,
                    "",
                    line,
                );
            }
            let plate = format!(
                r#"<rect x="{}" y="{}" width="{bw}" height="{bh}" rx="{radius}" fill="{fill}" fill-opacity="{opacity}"/>"#,
                cx - bw / 2.0,
                cy - bh / 2.0
            );
            let at = out.find("</defs>").unwrap() + 7;
            out.insert_str(at, &plate);
        }
        Style::LowerThird => {
            // The first line is the name, the rest is the role.
            let small = face(0.62, 500);
            let x = if layer.position.is_some() {
                cx
            } else {
                w * 0.06
            };
            let pad = size * 0.5;
            for (i, line) in lines.iter().enumerate() {
                let kind = if i == 0 { &main } else { &small };
                widest = widest.max(kind.width(line)?);
            }
            let rows = lines.len() as f32 - 1.0;
            let bh = size * 1.7 + rows * size * 0.85;
            let top = cy - bh / 2.0;
            for (i, line) in lines.iter().enumerate() {
                let kind = if i == 0 { &main } else { &small };
                let y = top + size * 1.2 + i as f32 * size * 0.85;
                let fill = if i == 0 { &layer.color } else { "#d6d6dc" };
                row(kind, x + pad * 1.3, y, "start", fill, "", line);
            }
            let plate = format!(
                r##"<rect x="{x}" y="{top}" width="{}" height="{bh}" rx="{}" fill="#0b0b0d" fill-opacity="0.78"/><rect x="{x}" y="{top}" width="{}" height="{bh}" rx="{}" fill="{}"/>"##,
                widest + pad * 2.4,
                size * 0.16,
                size * 0.16,
                size * 0.08,
                layer.accent
            );
            let at = out.find("</defs>").unwrap() + 7;
            out.insert_str(at, &plate);
        }
    }
    out.push_str("</svg>");
    Ok(out)
}

/// Draws onto a full frame, then keeps only the painted rectangle.
pub fn draw(layer: &Layer, size: [u32; 2], fonts: &usvg::FontdbResolver) -> Result<Art> {
    let [w, h] = size;
    let mut frame = Pixmap::new(w, h).ok_or(Error::Input("bad size".into()))?;
    if let Some(text) = &layer.text {
        let svg = text_svg(layer, text, w as f32, h as f32, fonts)?;
        resvg::render(
            &parse(svg.as_bytes(), fonts)?,
            Transform::identity(),
            &mut frame.as_mut(),
        );
    } else if let Some(path) = &layer.image {
        image(layer, path, &mut frame, fonts)?;
    }
    crop(&frame)
}

fn image(
    layer: &Layer,
    path: &Path,
    frame: &mut Pixmap,
    fonts: &usvg::FontdbResolver,
) -> Result<()> {
    let data = std::fs::read(path)?;
    let (w, h) = (frame.width() as f32, frame.height() as f32);
    let want = layer.size.unwrap_or(0.3) as f32 * w.min(h);
    let [px, py] = layer.position.unwrap_or([0.5, 0.5]).map(|v| v as f32);
    let place = |iw: f32, ih: f32| {
        let s = want / iw;
        Transform::from_row(s, 0.0, 0.0, s, px * w - want / 2.0, py * h - ih * s / 2.0)
    };
    if data.starts_with(b"\x89PNG") {
        let picture =
            Pixmap::decode_png(&data).or_else(|e| input(format!("{}: {e}", path.display())))?;
        let paint = resvg::tiny_skia::PixmapPaint {
            quality: resvg::tiny_skia::FilterQuality::Bicubic,
            ..Default::default()
        };
        let at = place(picture.width() as f32, picture.height() as f32);
        frame.draw_pixmap(0, 0, picture.as_ref(), &paint, at, None);
    } else {
        let tree = parse(&data, fonts)?;
        let at = place(tree.size().width(), tree.size().height());
        resvg::render(&tree, at, &mut frame.as_mut());
    }
    Ok(())
}

fn crop(frame: &Pixmap) -> Result<Art> {
    let (w, h) = (frame.width() as usize, frame.height() as usize);
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
    for (y, row) in frame.data().chunks_exact(w * 4).enumerate() {
        let Some(left) = row.as_chunks::<4>().0.iter().position(|p| p[3] > 0) else {
            continue;
        };
        let right = row
            .as_chunks::<4>()
            .0
            .iter()
            .rposition(|p| p[3] > 0)
            .unwrap();
        (x0, x1) = (x0.min(left), x1.max(right + 1));
        (y0, y1) = (y0.min(y), y + 1);
    }
    if x1 == 0 {
        return input("a layer draws nothing inside the frame");
    }
    // Even offsets keep the overlay aligned with subsampled chroma.
    (x0, y0) = (x0 & !1, y0 & !1);
    let rect = resvg::tiny_skia::IntRect::from_xywh(
        x0 as i32,
        y0 as i32,
        (x1 - x0) as u32,
        (y1 - y0) as u32,
    );
    let part = rect.and_then(|r| frame.clone_rect(r)).unwrap();
    Ok(Art {
        png: part
            .encode_png()
            .map_err(|e| Error::Render(e.to_string()))?,
        x: x0 as u32,
        y: y0 as u32,
        height: part.height(),
    })
}

/// Writes frame numbers on a contact sheet.
pub fn label(sheet: &mut Pixmap, marks: &[(u32, u32, String)]) -> Result<()> {
    let mut svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{}" height="{}">"#,
        sheet.width(),
        sheet.height()
    );
    for (x, y, text) in marks {
        write!(
            svg,
            r#"<text x="{}" y="{}" font-size="18" font-weight="700" fill="white" stroke="black" stroke-width="4" paint-order="stroke">{}</text>"#,
            x + 8,
            y + 22,
            escape(text)
        )
        .unwrap();
    }
    svg.push_str("</svg>");
    let tree = parse(svg.as_bytes(), &fonts(None)?)?;
    resvg::render(&tree, Transform::identity(), &mut sheet.as_mut());
    Ok(())
}
