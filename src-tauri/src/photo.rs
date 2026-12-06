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
    Ok(Converted::Jpeg(encode_jpeg(&image)?))
}

/// JPEG has no alpha channel, so the image is flattened to RGB first.
fn encode_jpeg(image: &DynamicImage) -> Result<Vec<u8>, PhotoError> {
    let rgb = DynamicImage::ImageRgb8(image.to_rgb8());
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, QUALITY)
        .encode_image(&rgb)
        .map_err(|e| PhotoError::Encode(e.to_string()))?;
    Ok(out)
}

/// Resolution of a converted scan page.
pub const SCAN_DPI: f64 = 150.0;

/// What [`convert_scanned_pdf`] made of a PDF.
#[derive(Debug, PartialEq, Eq)]
pub enum ScanConverted {
    /// The PDF has a text layer; the caller keeps the file.
    Unchanged,
    /// One JPEG per page, in page order, with its file name.
    Pages(Vec<ScanPage>),
}

#[derive(Debug, PartialEq, Eq)]
pub struct ScanPage {
    /// `<name> – Seite 01.jpg`
    pub file_name: String,
    pub jpeg: Vec<u8>,
}

/// The word in a page name: `Seite` for German (`de`, `de-CH`, …), `Page` for any other language
/// and for none.
pub fn page_word(language: Option<&str>) -> &'static str {
    let german = language.is_some_and(|l| {
        let primary = l.split(['-', '_']).next().unwrap_or("");
        primary.eq_ignore_ascii_case("de")
    });
    if german {
        "Seite"
    } else {
        "Page"
    }
}

fn pdf_err(why: impl std::fmt::Display) -> PhotoError {
    PhotoError::Unsupported(format!("PDF: {why}"))
}

/// Converts a scanned PDF (pages that hold only images) to one JPEG per page at about
/// [`SCAN_DPI`], named `<stem> – <Seite|Page> NN.jpg`. A PDF with a text layer is
/// [`ScanConverted::Unchanged`]; an unreadable or encrypted one is an error.
pub fn convert_scanned_pdf(
    bytes: &[u8],
    stem: &str,
    language: Option<&str>,
) -> Result<ScanConverted, PhotoError> {
    let doc = lopdf::Document::load_mem(bytes).map_err(pdf_err)?;
    // `load_mem` opens a file with an empty user password and drops `/Encrypt`, so only
    // `was_encrypted` still tells.
    if doc.is_encrypted() || doc.was_encrypted() {
        return Err(pdf_err("encrypted"));
    }
    let pages = doc.get_pages();
    if pages.is_empty() {
        return Err(pdf_err("no pages"));
    }
    let word = page_word(language);
    // Every page is checked before anything is decoded: a text PDF with image-only or blank
    // pages in front stays unchanged and costs no conversion.
    for id in pages.values() {
        if has_text(&doc, *id)? {
            return Ok(ScanConverted::Unchanged);
        }
    }
    let mut out = Vec::new();
    for (number, id) in &pages {
        let image = page_image(&doc, *id)?;
        out.push(ScanPage {
            file_name: format!("{stem} – {word} {number:02}.jpg"),
            jpeg: encode_jpeg(&image)?,
        });
    }
    Ok(ScanConverted::Pages(out))
}

/// Whether the page may carry text: its content shows text (a text-showing operator), or its
/// resources hold a Form XObject, whose own content stream can show text. A page with a form
/// is not a pure scan, so the PDF stays as it is.
fn has_text(doc: &lopdf::Document, page: lopdf::ObjectId) -> Result<bool, PhotoError> {
    let content = doc.get_and_decode_page_content(page).map_err(pdf_err)?;
    if content
        .operations
        .iter()
        .any(|op| matches!(op.operator.as_str(), "Tj" | "TJ" | "'" | "\""))
    {
        return Ok(true);
    }
    let (resource_dict, resource_ids) = doc.get_page_resources(page).map_err(pdf_err)?;
    let dicts = resource_dict.into_iter().chain(
        resource_ids
            .into_iter()
            .filter_map(|id| doc.get_dictionary(id).ok()),
    );
    for resources in dicts {
        let Ok(xobjects) = resources
            .get(b"XObject")
            .and_then(|o| doc.dereference(o).map(|(_, o)| o))
            .and_then(|o| o.as_dict())
        else {
            continue;
        };
        for (_, entry) in xobjects.iter() {
            let is_form = doc
                .dereference(entry)
                .ok()
                .and_then(|(_, o)| o.as_stream().ok())
                .and_then(|s| s.dict.get(b"Subtype").ok())
                .and_then(|t| t.as_name().ok())
                == Some(b"Form".as_slice());
            if is_form {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// The image of a scanned page, scaled down to [`SCAN_DPI`] of the page size. A page must hold
/// exactly one image: a scan in strips or in layers (a background and a mask that carries the
/// writing) would lose content if one image stood for the page, so it is an error.
fn page_image(doc: &lopdf::Document, page: lopdf::ObjectId) -> Result<DynamicImage, PhotoError> {
    let images = doc.get_page_images(page).map_err(pdf_err)?;
    let best = match images.as_slice() {
        [one] => one,
        [] => return Err(pdf_err("page without an image")),
        _ => return Err(pdf_err("page with more than one image")),
    };
    let stream = doc
        .get_object(best.id)
        .and_then(|o| o.as_stream())
        .map_err(pdf_err)?;
    let mut image = if matches!(best.filters.as_deref(), Some([f]) if f == "DCTDecode") {
        image::load_from_memory_with_format(&stream.content, image::ImageFormat::Jpeg)
            .map_err(pdf_err)?
    } else {
        raw_image(stream, best)?
    };
    let rotate = inherited(doc, page, b"Rotate").and_then(|r| r.as_i64().ok());
    if let Some(rotate) = rotate {
        image = match rotate.rem_euclid(360) {
            90 => image.rotate90(),
            180 => image.rotate180(),
            270 => image.rotate270(),
            _ => image,
        };
    }
    if let Some((w, h)) = media_box(doc, page) {
        let (w, h) = if matches!(rotate.map(|r| r.rem_euclid(360)), Some(90 | 270)) {
            (h, w)
        } else {
            (w, h)
        };
        let target_w = (w / 72.0 * SCAN_DPI).round().max(1.0) as u32;
        let target_h = (h / 72.0 * SCAN_DPI).round().max(1.0) as u32;
        if image.width() > target_w || image.height() > target_h {
            image = image.resize(target_w, target_h, FilterType::Lanczos3);
        }
    }
    Ok(image)
}

/// A page attribute, looked up along the `/Parent` chain (PDF 32000-1, 7.7.3.4); a reference
/// is resolved.
fn inherited<'a>(
    doc: &'a lopdf::Document,
    page: lopdf::ObjectId,
    key: &[u8],
) -> Option<&'a lopdf::Object> {
    let mut id = page;
    // The depth limit guards against a cyclic `/Parent` chain.
    for _ in 0..64 {
        let dict = doc.get_dictionary(id).ok()?;
        if let Ok(value) = dict.get(key) {
            return doc.dereference(value).ok().map(|(_, o)| o);
        }
        id = dict.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

/// Width and height of the page in points.
fn media_box(doc: &lopdf::Document, page: lopdf::ObjectId) -> Option<(f64, f64)> {
    let numbers: Vec<f64> = inherited(doc, page, b"MediaBox")?
        .as_array()
        .ok()?
        .iter()
        .filter_map(|n| n.as_float().ok().map(f64::from))
        .collect();
    let [x0, y0, x1, y1] = numbers[..] else {
        return None;
    };
    let (w, h) = ((x1 - x0).abs(), (y1 - y0).abs());
    (w > 0.0 && h > 0.0).then_some((w, h))
}

/// An image stream without a JPEG: 8-bit gray or RGB samples (after the Flate filter).
fn raw_image(
    stream: &lopdf::Stream,
    info: &lopdf::xobject::PdfImage,
) -> Result<DynamicImage, PhotoError> {
    if info.bits_per_component.unwrap_or(8) != 8 {
        return Err(pdf_err("only 8-bit images are supported"));
    }
    let data = stream.decompressed_content().map_err(pdf_err)?;
    let (w, h) = (
        u32::try_from(info.width).map_err(pdf_err)?,
        u32::try_from(info.height).map_err(pdf_err)?,
    );
    match info.color_space.as_deref() {
        Some("DeviceGray") => image::GrayImage::from_raw(w, h, data)
            .map(DynamicImage::ImageLuma8)
            .ok_or_else(|| pdf_err("image data too short")),
        Some("DeviceRGB") => image::RgbImage::from_raw(w, h, data)
            .map(DynamicImage::ImageRgb8)
            .ok_or_else(|| pdf_err("image data too short")),
        other => Err(pdf_err(format!("unsupported color space {other:?}"))),
    }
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

    use lopdf::{dictionary, Document, Object, Stream};

    /// A PDF with one page per image (`w`×`h` points, `Rotate` as given); `text` adds a text
    /// layer, `flate` stores raw RGB instead of a JPEG.
    fn pdf(images: &[RgbImage], (w, h): (i64, i64), text: bool, flate: bool) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();
        for img in images {
            let (iw, ih) = (img.width() as i64, img.height() as i64);
            let stream = if flate {
                let mut s = Stream::new(
                    dictionary! {"Type"=>"XObject","Subtype"=>"Image","Width"=>iw,"Height"=>ih,
                    "ColorSpace"=>"DeviceRGB","BitsPerComponent"=>8},
                    img.as_raw().clone(),
                );
                s.compress().unwrap();
                s
            } else {
                Stream::new(
                    dictionary! {"Type"=>"XObject","Subtype"=>"Image","Width"=>iw,"Height"=>ih,
                    "ColorSpace"=>"DeviceRGB","BitsPerComponent"=>8,"Filter"=>"DCTDecode"},
                    jpeg(img, 90),
                )
            };
            let image_id = doc.add_object(stream);
            let mut ops = format!("q {w} 0 0 {h} 0 0 cm /Im0 Do Q");
            if text {
                ops.push_str(" BT /F1 12 Tf (hello) Tj ET");
            }
            let content_id = doc.add_object(Stream::new(dictionary! {}, ops.into_bytes()));
            let page_id = doc.add_object(dictionary! {
                "Type"=>"Page","Parent"=>pages_id,"Contents"=>content_id,
                "MediaBox"=>vec![0.into(),0.into(),w.into(),h.into()],
                "Resources"=>dictionary!{"XObject"=>dictionary!{"Im0"=>image_id}},
            });
            kids.push(Object::Reference(page_id));
        }
        let count = kids.len() as i64;
        doc.objects.insert(
            pages_id,
            dictionary! {"Type"=>"Pages","Kids"=>kids,"Count"=>count}.into(),
        );
        let catalog = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages_id});
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    /// Moves `MediaBox` and `Rotate` of every page to the `/Pages` node.
    fn inherit_page_attributes(bytes: &[u8], rotate: Option<i64>) -> Vec<u8> {
        let mut doc = Document::load_mem(bytes).unwrap();
        let ids: Vec<_> = doc.get_pages().values().copied().collect();
        let mut media_box = None;
        for id in ids {
            let page = doc.get_dictionary_mut(id).unwrap();
            media_box = page.remove(b"MediaBox");
        }
        let root = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();
        let pages = doc
            .get_dictionary(root)
            .unwrap()
            .get(b"Pages")
            .unwrap()
            .as_reference()
            .unwrap();
        let node = doc.get_dictionary_mut(pages).unwrap();
        node.set("MediaBox", media_box.unwrap());
        if let Some(r) = rotate {
            node.set("Rotate", r);
        }
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    #[test]
    fn inherited_media_box_scales_to_150_dpi() {
        let bytes = pdf(&[pattern(2480, 3508)], (595, 842), false, false);
        let bytes = inherit_page_attributes(&bytes, None);
        let out = pages(convert_scanned_pdf(&bytes, "I", None).unwrap());
        let (w, h) = decode(&out[0].jpeg).dimensions();
        assert!(
            (w as i64 - 1240).abs() <= 2 && (h as i64 - 1754).abs() <= 2,
            "{w}x{h}"
        );
    }

    #[test]
    fn inherited_rotate_turns_the_page() {
        let bytes = pdf(&[pattern(200, 400)], (100, 200), false, false);
        let bytes = inherit_page_attributes(&bytes, Some(90));
        let out = pages(convert_scanned_pdf(&bytes, "R", None).unwrap());
        assert_eq!(decode(&out[0].jpeg).dimensions(), (400, 200));
    }

    #[test]
    fn pdf_with_an_empty_user_password_is_an_error() {
        use lopdf::{EncryptionState, EncryptionVersion, Permissions};
        let mut doc = Document::load_mem(&pdf(&[pattern(50, 50)], (50, 50), false, false)).unwrap();
        doc.trailer.set(
            "ID",
            vec![
                Object::string_literal(vec![1u8; 16]),
                Object::string_literal(vec![1u8; 16]),
            ],
        );
        let state = EncryptionState::try_from(EncryptionVersion::V2 {
            document: &doc,
            owner_password: "owner",
            user_password: "",
            key_length: 128,
            permissions: Permissions::PRINTABLE,
        })
        .unwrap();
        doc.encrypt(&state).unwrap();
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        assert!(matches!(
            convert_scanned_pdf(&bytes, "E", None),
            Err(PhotoError::Unsupported(_))
        ));
    }

    fn pages(out: ScanConverted) -> Vec<ScanPage> {
        match out {
            ScanConverted::Pages(p) => p,
            ScanConverted::Unchanged => panic!("expected pages"),
        }
    }

    #[test]
    fn scan_becomes_one_jpeg_per_page_at_150_dpi() {
        // A4 in points; the scan has 300 dpi (2480 × 3508).
        let bytes = pdf(
            &[pattern(2480, 3508), pattern(2480, 3508)],
            (595, 842),
            false,
            false,
        );
        let out = pages(convert_scanned_pdf(&bytes, "Brief", Some("de")).unwrap());
        let names: Vec<_> = out.iter().map(|p| p.file_name.as_str()).collect();
        assert_eq!(names, ["Brief – Seite 01.jpg", "Brief – Seite 02.jpg"]);
        let (w, h) = decode(&out[0].jpeg).dimensions();
        assert!(
            (w as i64 - 1240).abs() <= 2 && (h as i64 - 1754).abs() <= 2,
            "{w}x{h}"
        );
    }

    #[test]
    fn raw_flate_image_is_converted() {
        let bytes = pdf(&[pattern(300, 400)], (595, 842), false, true);
        let out = pages(convert_scanned_pdf(&bytes, "Raw", None).unwrap());
        assert_eq!(out[0].file_name, "Raw – Page 01.jpg");
        assert_eq!(decode(&out[0].jpeg).dimensions(), (300, 400));
    }

    #[test]
    fn page_word_follows_the_language() {
        assert_eq!(page_word(Some("de")), "Seite");
        assert_eq!(page_word(Some("de-CH")), "Seite");
        assert_eq!(page_word(Some("en")), "Page");
        assert_eq!(page_word(Some("fr")), "Page");
        assert_eq!(page_word(None), "Page");
    }

    #[test]
    fn unset_language_names_pages_page() {
        let bytes = pdf(&[pattern(100, 100)], (100, 100), false, false);
        let out = pages(convert_scanned_pdf(&bytes, "A", None).unwrap());
        assert_eq!(out[0].file_name, "A – Page 01.jpg");
    }

    #[test]
    fn text_inside_a_form_next_to_an_image_is_unchanged() {
        let bytes = pdf(&[pattern(300, 400)], (595, 842), false, false);
        let mut doc = Document::load_mem(&bytes).unwrap();
        let form = doc.add_object(Stream::new(
            dictionary! {"Type"=>"XObject","Subtype"=>"Form",
            "BBox"=>vec![0.into(),0.into(),595.into(),842.into()]},
            b"BT /F1 12 Tf (hello) Tj ET".to_vec(),
        ));
        let page = *doc.get_pages().values().next().unwrap();
        let content = doc.get_page_contents(page)[0];
        doc.get_object_mut(content)
            .unwrap()
            .as_stream_mut()
            .unwrap()
            .set_plain_content(b"q 595 0 0 842 0 0 cm /Im0 Do Q /Fm0 Do".to_vec());
        let resources = doc
            .get_dictionary_mut(page)
            .unwrap()
            .get_mut(b"Resources")
            .unwrap();
        resources
            .as_dict_mut()
            .unwrap()
            .get_mut(b"XObject")
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("Fm0", form);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        assert!(matches!(
            convert_scanned_pdf(&out, "doc", Some("de")).unwrap(),
            ScanConverted::Unchanged
        ));
    }

    #[test]
    fn page_with_two_images_is_an_error() {
        let bytes = pdf(&[pattern(300, 200)], (595, 842), false, false);
        let mut doc = Document::load_mem(&bytes).unwrap();
        let strip = doc.add_object(Stream::new(
            dictionary! {"Type"=>"XObject","Subtype"=>"Image","Width"=>300,"Height"=>200,
            "ColorSpace"=>"DeviceRGB","BitsPerComponent"=>8,"Filter"=>"DCTDecode"},
            jpeg(&pattern(300, 200), 90),
        ));
        let page = *doc.get_pages().values().next().unwrap();
        let content = doc.get_page_contents(page)[0];
        doc.get_object_mut(content)
            .unwrap()
            .as_stream_mut()
            .unwrap()
            .set_plain_content(
                b"q 595 0 0 421 0 421 cm /Im0 Do Q q 595 0 0 421 0 0 cm /Im1 Do Q".to_vec(),
            );
        doc.get_dictionary_mut(page)
            .unwrap()
            .get_mut(b"Resources")
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .get_mut(b"XObject")
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("Im1", strip);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        assert!(matches!(
            convert_scanned_pdf(&out, "doc", None),
            Err(PhotoError::Unsupported(_))
        ));
    }

    #[test]
    fn text_pdf_with_a_blank_first_page_is_unchanged() {
        let bytes = pdf(
            &[pattern(300, 400), pattern(300, 400)],
            (595, 842),
            true,
            false,
        );
        let mut doc = Document::load_mem(&bytes).unwrap();
        let first = *doc.get_pages().values().next().unwrap();
        let content = doc.get_page_contents(first)[0];
        doc.get_object_mut(content)
            .unwrap()
            .as_stream_mut()
            .unwrap()
            .set_plain_content(Vec::new());
        doc.get_dictionary_mut(first).unwrap().remove(b"Resources");
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        assert!(matches!(
            convert_scanned_pdf(&out, "doc", None).unwrap(),
            ScanConverted::Unchanged
        ));
    }

    #[test]
    fn pdf_with_a_text_layer_is_unchanged() {
        let bytes = pdf(&[pattern(100, 100)], (100, 100), true, false);
        assert_eq!(
            convert_scanned_pdf(&bytes, "T", Some("en")).unwrap(),
            ScanConverted::Unchanged
        );
    }

    #[test]
    fn unreadable_pdf_is_an_error() {
        assert!(matches!(
            convert_scanned_pdf(b"%PDF-1.4 garbage", "X", None),
            Err(PhotoError::Unsupported(_))
        ));
    }

    #[test]
    fn encrypted_pdf_is_an_error() {
        let mut doc = Document::load_mem(&pdf(&[pattern(50, 50)], (50, 50), false, false)).unwrap();
        let encrypt = doc.add_object(dictionary! {
            "Filter"=>"Standard","V"=>1,"R"=>2,"Length"=>40,
            "O"=>Object::string_literal(vec![0u8; 32]),"U"=>Object::string_literal(vec![0u8; 32]),
            "P"=>-4,
        });
        doc.trailer.set("Encrypt", encrypt);
        doc.trailer.set(
            "ID",
            vec![
                Object::string_literal(vec![1u8; 16]),
                Object::string_literal(vec![1u8; 16]),
            ],
        );
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        assert!(matches!(
            convert_scanned_pdf(&bytes, "E", None),
            Err(PhotoError::Unsupported(_))
        ));
    }
}
