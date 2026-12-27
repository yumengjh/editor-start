//! Cuts, turns and mirrors a picture, as the editor does it on its page. The
//! editor says which part it is ([`Script::cut`](crate::script::Script::cut)).

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngDecoder;
use image::codecs::webp::WebPDecoder;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageFormat, ImageReader, Limits};
use serde::Deserialize;

/// Of memory for one picture: more than 50 million dots.
const MOST_MEMORY: u64 = 256 << 20;
const QUALITY: u8 = 90;

const DAMAGED: &str = "This picture is damaged, or of a kind that cannot be cut.";
const FIXED: &str =
    "This is a GIF, a drawing (SVG) or another moving picture. Those cannot be cut, turned or mirrored.";

/// A part of a picture, in dots, and how it is turned then.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct Cut {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    /// Quarter turns to the right.
    pub turns: u8,
    /// Left to right, after that.
    pub flip: bool,
}

/// One that was read, as it is seen: cameras only note how they were held.
pub struct Picture {
    dots: DynamicImage,
    format: ImageFormat,
}

impl Picture {
    pub fn read(bytes: &[u8]) -> Result<Self, &'static str> {
        let format = image::guess_format(bytes).map_err(|_| FIXED)?;
        let moves = match format {
            ImageFormat::Jpeg => false,
            ImageFormat::Png => {
                PngDecoder::new(Cursor::new(bytes)).and_then(|it| it.is_apng()).map_err(|_| DAMAGED)?
            }
            ImageFormat::WebP => WebPDecoder::new(Cursor::new(bytes)).map_err(|_| DAMAGED)?.has_animation(),
            _ => true,
        };
        if moves {
            return Err(FIXED);
        }
        let mut limits = Limits::default();
        limits.max_alloc = Some(MOST_MEMORY);
        let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
        reader.limits(limits);
        let mut decoder = reader.into_decoder().map_err(|_| DAMAGED)?;
        let orientation = decoder.orientation().map_err(|_| DAMAGED)?;
        let mut dots = DynamicImage::from_decoder(decoder).map_err(|_| DAMAGED)?;
        dots.apply_orientation(orientation);
        Ok(Self { dots, format })
    }

    pub fn size(&self) -> (u32, u32) {
        self.dots.dimensions()
    }

    /// The part of it as a file, with its media type. A photo stays a JPEG, and
    /// what is drawn or lets something through is a PNG. What the camera wrote
    /// beside it, such as where it was, is not in it any more.
    pub fn cut(&self, cut: Cut) -> Result<(&'static str, Vec<u8>), &'static str> {
        let part = self.dots.crop_imm(cut.x, cut.y, cut.width, cut.height);
        let part = match cut.turns {
            1 => part.rotate90(),
            2 => part.rotate180(),
            3 => part.rotate270(),
            _ => part,
        };
        let part = if cut.flip { part.fliph() } else { part };
        let mut bytes = Vec::new();
        let clear = part.color().has_alpha() && part.to_rgba8().pixels().any(|dot| dot.0[3] < 255);
        let written = if self.format == ImageFormat::Png || clear {
            part.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png).map(|()| "image/png")
        } else {
            let part = part.to_rgb8();
            part.write_with_encoder(JpegEncoder::new_with_quality(&mut bytes, QUALITY)).map(|()| "image/jpeg")
        };
        Ok((written.map_err(|_| "The picture could not be cut.")?, bytes))
    }
}

/// Width by height, as far as the head of the file says it.
pub fn ratio(bytes: &[u8]) -> Option<f64> {
    let (width, height) = match bytes {
        [b'G', b'I', b'F', _, _, _, a, b, c, d, ..] => {
            (u16::from_le_bytes([*a, *b]).into(), u16::from_le_bytes([*c, *d]).into())
        }
        _ => ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?.into_dimensions().ok()?,
    };
    (width > 0 && height > 0).then(|| f64::from(width) / f64::from(height))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    /// Red on the left, blue on the right.
    fn halves(width: u32, height: u32) -> DynamicImage {
        let dot = |x, _| if x < width / 2 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) };
        RgbImage::from_fn(width, height, dot).into()
    }

    fn file(picture: &DynamicImage, format: ImageFormat) -> Vec<u8> {
        let mut bytes = Vec::new();
        picture.write_to(&mut Cursor::new(&mut bytes), format).unwrap();
        bytes
    }

    const WHOLE: Cut = Cut { x: 0, y: 0, width: 40, height: 20, turns: 0, flip: false };

    fn cut(bytes: &[u8], cut: Cut) -> (&'static str, DynamicImage) {
        let (kind, bytes) = Picture::read(bytes).unwrap().cut(cut).unwrap();
        (kind, image::load_from_memory(&bytes).unwrap())
    }

    #[test]
    fn cuts_then_turns_then_mirrors() {
        let png = file(&halves(40, 20), ImageFormat::Png);
        let (kind, right) = cut(&png, Cut { x: 20, width: 20, ..WHOLE });
        assert_eq!((kind, right.dimensions()), ("image/png", (20, 20)));
        assert_eq!(right.get_pixel(0, 0), Rgba([0, 0, 255, 255]));
        // To the right: what was on the left is at the top.
        let (_, turned) = cut(&png, Cut { turns: 1, ..WHOLE });
        assert_eq!(turned.dimensions(), (20, 40));
        assert_eq!(turned.get_pixel(5, 0), Rgba([255, 0, 0, 255]));
        assert_eq!(turned.get_pixel(5, 39), Rgba([0, 0, 255, 255]));
        let (_, mirrored) = cut(&png, Cut { flip: true, ..WHOLE });
        assert_eq!(mirrored.get_pixel(0, 0), Rgba([0, 0, 255, 255]));
    }

    #[test]
    fn a_photo_stays_one_and_what_lets_through_does_too() {
        let jpeg = file(&halves(40, 20), ImageFormat::Jpeg);
        assert_eq!(cut(&jpeg, Cut { width: 16, ..WHOLE }).0, "image/jpeg");
        assert_eq!(cut(&file(&halves(40, 20), ImageFormat::WebP), Cut { width: 16, ..WHOLE }).0, "image/jpeg");
        let glass = RgbaImage::from_pixel(40, 20, Rgba([9, 9, 9, 0])).into();
        assert_eq!(cut(&file(&glass, ImageFormat::WebP), Cut { width: 16, ..WHOLE }).0, "image/png");
    }

    #[test]
    fn what_moves_or_is_none_stays() {
        assert_eq!(Picture::read(b"GIF89a\x02\0\x01\0").err(), Some(FIXED));
        assert_eq!(Picture::read(b"<svg/>").err(), Some(FIXED));
        assert_eq!(Picture::read(b"\x89PNG\r\n\x1a\nno").err(), Some(DAMAGED));
        assert_eq!(ratio(b"GIF89a\x02\0\x01\0"), Some(2.0));
        assert_eq!(ratio(&file(&halves(40, 20), ImageFormat::Png)), Some(2.0));
        assert_eq!(ratio(b"<svg/>"), None);
    }
}
