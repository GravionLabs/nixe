//! Photo conversion (#947, Feature #591): a photo becomes a small, upright JPEG.
//!
//! Longest side at most [`MAX_SIDE`] px, quality [`QUALITY`], EXIF orientation applied. HEIC is
//! decoded by the operating system behind [`HeicDecoder`]; no HEIC codec is bundled. A photo that
//! is already small enough is left alone ([`Converted::Unchanged`]).

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageReader};

/// Longest side of the result in pixels.
pub const MAX_SIDE: u32 = 2000;
/// JPEG quality of the result.
pub const QUALITY: u8 = 80;
/// A photo up to this size (and [`MAX_SIDE`]) is kept as it is.
pub const MAX_BYTES: usize = 1024 * 1024;

/// Decodes a HEIC photo; the implementation is the decoder of the operating system.
pub trait HeicDecoder {
    /// The upright pixels of the photo, or why they are not available.
    fn decode(&self, bytes: &[u8]) -> Result<DynamicImage, String>;
}

/// The decoder of a platform without one: every HEIC photo is refused.
pub struct NoHeicDecoder;

impl HeicDecoder for NoHeicDecoder {
    fn decode(&self, _bytes: &[u8]) -> Result<DynamicImage, String> {
        Err("no HEIC decoder on this platform".to_string())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Converted {
    /// The input is small enough; the caller keeps the file.
    Unchanged,
    /// The converted JPEG.
    Jpeg(Vec<u8>),
}

#[derive(Debug, PartialEq, Eq)]
pub enum PhotoError {
    /// HEIC input and the platform decoder failed or is missing; the file stays unchanged.
    HeicUnavailable(String),
    /// The bytes are no image the core can read.
    Unsupported(String),
    Encode(String),
}

impl std::fmt::Display for PhotoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::HeicUnavailable(why) => write!(f, "HEIC photo cannot be decoded: {why}"),
            Self::Unsupported(why) => write!(f, "not a supported photo: {why}"),
            Self::Encode(why) => write!(f, "JPEG encoding failed: {why}"),
        }
    }
}

impl std::error::Error for PhotoError {}

/// Whether the bytes are a HEIC/HEIF file (an ISO base media `ftyp` box with a HEIF brand).
pub fn is_heic(bytes: &[u8]) -> bool {
    if bytes.len() < 12 || &bytes[4..8] != b"ftyp" {
        return false;
    }
    matches!(
        &bytes[8..12],
        b"heic" | b"heix" | b"hevc" | b"hevx" | b"heim" | b"heis" | b"mif1" | b"msf1"
    )
}

/// Converts a photo. HEIC is always converted; any other photo only when it is too large,
/// too heavy or not upright.
pub fn convert_photo(bytes: &[u8], heic: &dyn HeicDecoder) -> Result<Converted, PhotoError> {
    let image = if is_heic(bytes) {
        heic.decode(bytes).map_err(PhotoError::HeicUnavailable)?
    } else {
        let reader = ImageReader::new(Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|e| PhotoError::Unsupported(e.to_string()))?;
        let mut decoder = reader
            .into_decoder()
            .map_err(|e| PhotoError::Unsupported(e.to_string()))?;
        let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
        let (w, h) = decoder.dimensions();
        if orientation == Orientation::NoTransforms
            && w.max(h) <= MAX_SIDE
            && bytes.len() <= MAX_BYTES
        {
            return Ok(Converted::Unchanged);
        }
        let mut image = DynamicImage::from_decoder(decoder)
            .map_err(|e| PhotoError::Unsupported(e.to_string()))?;
        image.apply_orientation(orientation);
        image
    };
    let image = if image.width().max(image.height()) > MAX_SIDE {
        image.resize(MAX_SIDE, MAX_SIDE, FilterType::Lanczos3)
    } else {
        image
    };
    // JPEG has no alpha channel.
    let rgb = DynamicImage::ImageRgb8(image.to_rgb8());
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, QUALITY)
        .encode_image(&rgb)
        .map_err(|e| PhotoError::Encode(e.to_string()))?;
    Ok(Converted::Jpeg(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    /// A photo-like image: smooth gradients with a little noise, so it compresses like a photo.
    fn pattern(w: u32, h: u32) -> RgbImage {
        let mut seed = 12345u32;
        RgbImage::from_fn(w, h, |x, y| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let n = (seed >> 28) as u8; // 0..15
            Rgb([
                ((x * 255 / w) as u8).saturating_add(n),
                ((y * 255 / h) as u8).saturating_add(n),
                (((x + y) * 255 / (w + h)) as u8).saturating_add(n),
            ])
        })
    }

    fn jpeg(img: &RgbImage, quality: u8) -> Vec<u8> {
        let mut out = Vec::new();
        JpegEncoder::new_with_quality(&mut out, quality)
            .encode_image(&DynamicImage::ImageRgb8(img.clone()))
            .unwrap();
        out
    }

    /// Inserts an EXIF APP1 segment with the given orientation after the SOI marker.
    fn with_orientation(jpeg: &[u8], orientation: u16) -> Vec<u8> {
        let mut tiff = b"II*\0\x08\0\0\0".to_vec();
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&0x0112u16.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&orientation.to_le_bytes());
        tiff.extend_from_slice(&[0, 0]);
        tiff.extend_from_slice(&0u32.to_le_bytes());
        let mut payload = b"Exif\0\0".to_vec();
        payload.extend_from_slice(&tiff);
        let mut out = jpeg[..2].to_vec();
        out.extend_from_slice(&[0xFF, 0xE1]);
        out.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
        out.extend_from_slice(&payload);
        out.extend_from_slice(&jpeg[2..]);
        out
    }

    fn decode(bytes: &[u8]) -> RgbImage {
        image::load_from_memory(bytes).unwrap().to_rgb8()
    }

    struct Fake(RgbImage);
    impl HeicDecoder for Fake {
        fn decode(&self, _: &[u8]) -> Result<DynamicImage, String> {
            Ok(DynamicImage::ImageRgb8(self.0.clone()))
        }
    }

    fn heic_bytes() -> Vec<u8> {
        let mut b = vec![0, 0, 0, 24];
        b.extend_from_slice(b"ftypheic");
        b.extend_from_slice(&[0; 12]);
        b
    }

    #[test]
    fn large_photo_is_scaled_and_much_smaller() {
        let original = jpeg(&pattern(4000, 3000), 98);
        assert!(original.len() > 4_000_000, "fixture is {}", original.len());
        let Converted::Jpeg(out) = convert_photo(&original, &NoHeicDecoder).unwrap() else {
            panic!("expected a conversion");
        };
        assert!(out.len() < 1_000_000, "result is {}", out.len());
        let img = decode(&out);
        assert_eq!((img.width(), img.height()), (2000, 1500));
        // Still readable: the gradient survives (left is darker red than right).
        assert!(img.get_pixel(10, 750)[0] + 100 < img.get_pixel(1990, 750)[0]);
    }

    #[test]
    fn small_photo_is_unchanged() {
        let small = jpeg(&pattern(800, 600), 80);
        assert!(small.len() <= MAX_BYTES);
        assert_eq!(
            convert_photo(&small, &NoHeicDecoder).unwrap(),
            Converted::Unchanged
        );
    }

    #[test]
    fn heavy_photo_with_small_pixel_size_is_converted() {
        let heavy = jpeg(&pattern(1900, 1900), 100);
        assert!(heavy.len() > MAX_BYTES, "fixture is {}", heavy.len());
        assert!(matches!(
            convert_photo(&heavy, &NoHeicDecoder).unwrap(),
            Converted::Jpeg(_)
        ));
    }

    #[test]
    fn exif_orientation_is_applied() {
        // Orientation 6: rotate 90° clockwise, so a 40x20 photo becomes 20x40.
        let tagged = with_orientation(&jpeg(&pattern(40, 20), 90), 6);
        let Converted::Jpeg(out) = convert_photo(&tagged, &NoHeicDecoder).unwrap() else {
            panic!("an upright-needed photo is converted");
        };
        let img = decode(&out);
        assert_eq!((img.width(), img.height()), (20, 40));
    }

    #[test]
    fn heic_goes_through_the_decoder() {
        let out = convert_photo(&heic_bytes(), &Fake(pattern(64, 48))).unwrap();
        let Converted::Jpeg(bytes) = out else {
            panic!("HEIC is always converted");
        };
        assert_eq!(decode(&bytes).dimensions(), (64, 48));
    }

    #[test]
    fn large_heic_is_scaled() {
        let out = convert_photo(&heic_bytes(), &Fake(pattern(3000, 1000))).unwrap();
        let Converted::Jpeg(bytes) = out else {
            panic!("HEIC is always converted");
        };
        assert_eq!(decode(&bytes).dimensions(), (2000, 667));
    }

    #[test]
    fn missing_heic_decoder_is_a_clear_error() {
        let err = convert_photo(&heic_bytes(), &NoHeicDecoder).unwrap_err();
        assert!(matches!(err, PhotoError::HeicUnavailable(_)));
        assert!(err.to_string().contains("no HEIC decoder"));
    }

    #[test]
    fn garbage_is_unsupported() {
        assert!(matches!(
            convert_photo(b"not an image at all", &NoHeicDecoder),
            Err(PhotoError::Unsupported(_))
        ));
    }

    #[test]
    fn detects_heic_brands() {
        assert!(is_heic(&heic_bytes()));
        assert!(!is_heic(&jpeg(&pattern(8, 8), 80)));
        assert!(!is_heic(b"short"));
    }
}
