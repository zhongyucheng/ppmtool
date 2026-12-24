use wasm_bindgen::prelude::*;

mod netpbm;

/// Prevent hostile dimensions from allocating excessive memory in the browser.
/// 32 Mi pixels require 128 MiB for the RGBA output before canvas overhead.
const MAX_PIXELS: usize = 32 * 1024 * 1024;
const RAW_P3_STRIDE: usize = 256;

// Netpbm includes vertical tabs; Rust's ASCII whitespace predicate does not.
fn is_ppm_whitespace(byte: u8) -> bool {
    byte.is_ascii_whitespace() || byte == b'\x0b'
}

/// Skip whitespace and comments in raw byte data, advancing the cursor.
fn skip_ws_comments_bytes(data: &[u8], cursor: &mut usize) {
    while *cursor < data.len() {
        let ch = data[*cursor];
        if ch == b'#' {
            while *cursor < data.len() && !matches!(data[*cursor], b'\r' | b'\n') {
                *cursor += 1;
            }
            if *cursor < data.len() {
                *cursor += 1;
            }
        } else if is_ppm_whitespace(ch) {
            *cursor += 1;
        } else {
            break;
        }
    }
}

/// Skip whitespace and comments in text data, advancing the cursor.
fn skip_ws_comments(text: &str, cursor: &mut usize) {
    while *cursor < text.len() {
        let ch = text.as_bytes()[*cursor];
        if ch == b'#' {
            while *cursor < text.len() && !matches!(text.as_bytes()[*cursor], b'\r' | b'\n') {
                *cursor += 1;
            }
            if *cursor < text.len() {
                *cursor += 1;
            }
        } else if is_ppm_whitespace(ch) {
            *cursor += 1;
        } else {
            break;
        }
    }
}

/// Read a whitespace-delimited token from raw byte data (for header parsing).
fn read_token_bytes(data: &[u8], cursor: &mut usize) -> Result<String, String> {
    skip_ws_comments_bytes(data, cursor);
    let start = *cursor;
    while *cursor < data.len()
        && !is_ppm_whitespace(data[*cursor])
        && data[*cursor] != b'#'
    {
        *cursor += 1;
    }
    std::str::from_utf8(&data[start..*cursor])
        .map(|s| s.to_string())
        .map_err(|e| format!("Invalid UTF-8 in token: {}", e))
}

/// Read a u32 token from PPM ASCII data, skipping whitespace and comments.
fn read_ascii_u32(text: &str, cursor: &mut usize) -> Result<u32, String> {
    skip_ws_comments(text, cursor);
    let start = *cursor;
    while *cursor < text.len()
        && !is_ppm_whitespace(text.as_bytes()[*cursor])
        && text.as_bytes()[*cursor] != b'#'
    {
        *cursor += 1;
    }
    text[start..*cursor]
        .parse::<u32>()
        .map_err(|e| format!("Invalid pixel value: {}", e))
}

/// Internal PPM image data (not bound to wasm).
struct PpmImageInner {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
    ppm_type: String,
    max_val: u32,
    raster_offset: usize,
    raw_offsets: Vec<u32>,
    raster_depth: u32,
}

/// Core parse logic returning Result<String> for testability on native targets.
fn parse_ppm_inner(data: &[u8]) -> Result<PpmImageInner, String> {
    let mut cursor = 0;

    // Read magic number - scan for it in raw bytes
    let magic = read_token_bytes(data, &mut cursor)?;
    let is_binary = match magic.as_str() {
        "P6" => true,
        "P3" => false,
        "P1" | "P2" | "P4" | "P5" | "P7" => return netpbm::parse(data, magic, cursor),
        other => return Err(format!("Unsupported PPM format: {}", other)),
    };

    // Read width, height, max_val
    let width: u32 = read_token_bytes(data, &mut cursor)?
        .parse()
        .map_err(|e| format!("Invalid width: {}", e))?;
    let height: u32 = read_token_bytes(data, &mut cursor)?
        .parse()
        .map_err(|e| format!("Invalid height: {}", e))?;
    let max_val: u32 = read_token_bytes(data, &mut cursor)?
        .parse()
        .map_err(|e| format!("Invalid max value: {}", e))?;

    if width == 0 || height == 0 {
        return Err("Image dimensions must be positive".to_string());
    }

    if max_val == 0 || max_val > 65535 {
        return Err(format!("Invalid max value: {}", max_val));
    }

    // A comment attached to Maxval ends before the raster separator.
    // Do not skip comments after the separator: '#' can be a binary sample.
    if data.get(cursor) == Some(&b'#') {
        while data.get(cursor).is_some_and(|b| !matches!(b, b'\r' | b'\n')) {
            cursor += 1;
        }
    }

    // Skip the required separator after max_val. Treat CRLF as one separator;
    // do not consume arbitrary whitespace because a P6 pixel may begin with it.
    if cursor < data.len() {
        if data[cursor] == b'\r' && data.get(cursor + 1) == Some(&b'\n') {
            cursor += 2;
        } else if is_ppm_whitespace(data[cursor]) {
            cursor += 1;
        } else {
            return Err("Missing whitespace after max value".to_string());
        }
    }

    let pixel_count = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| "Image dimensions overflow".to_string())?;
    if pixel_count > MAX_PIXELS {
        return Err(format!("Image has too many pixels: {} (maximum {})", pixel_count, MAX_PIXELS));
    }
    let rgba_bytes = pixel_count
        .checked_mul(4)
        .ok_or_else(|| "RGBA buffer size overflow".to_string())?;
    let mut pixels;
    let mut raw_offsets = Vec::new();

    if is_binary {
        // P6: binary pixel data (raw bytes, not UTF-8)
        let remaining = &data[cursor..];

        let expected = pixel_count * if max_val <= 255 { 3 } else { 6 };
        if remaining.len() < expected {
            return Err(format!(
                "Insufficient binary data: expected {}, got {}",
                expected,
                remaining.len()
            ));
        }
        pixels = Vec::with_capacity(rgba_bytes);

        if max_val <= 255 {
            // 1 byte per channel
            if max_val == 255 {
                // Every input byte is already a display channel; no rescaling or
                // per-pixel bounds check is needed after validating the raster length.
                for rgb in remaining[..expected].chunks_exact(3) {
                    pixels.extend_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
                }
            } else {
                for i in 0..pixel_count {
                    let r = remaining[i * 3];
                    let g = remaining[i * 3 + 1];
                    let b = remaining[i * 3 + 2];
                    if u32::from(r.max(g).max(b)) > max_val {
                        return Err("Pixel value exceeds max_val".to_string());
                    }
                    pixels.push((r as u32 * 255 / max_val) as u8);
                    pixels.push((g as u32 * 255 / max_val) as u8);
                    pixels.push((b as u32 * 255 / max_val) as u8);
                    pixels.push(255); // alpha
                }
            }
        } else {
            // 2 bytes per channel (big-endian)
            for i in 0..pixel_count {
                let r = u16::from_be_bytes([remaining[i * 6], remaining[i * 6 + 1]]);
                let g = u16::from_be_bytes([remaining[i * 6 + 2], remaining[i * 6 + 3]]);
                let b = u16::from_be_bytes([remaining[i * 6 + 4], remaining[i * 6 + 5]]);
                if u32::from(r.max(g).max(b)) > max_val {
                    return Err("Pixel value exceeds max_val".to_string());
                }
                pixels.push((r as f64 / max_val as f64 * 255.0) as u8);
                pixels.push((g as f64 / max_val as f64 * 255.0) as u8);
                pixels.push((b as f64 / max_val as f64 * 255.0) as u8);
                pixels.push(255);
            }
        }
    } else {
        // P3: ASCII pixel data - decode remaining as UTF-8
        let text = std::str::from_utf8(&data[cursor..])
            .map_err(|e| format!("Invalid UTF-8 in pixel data: {}", e))?;
        // Each pixel needs at least three digit bytes. Bound the reservation
        // by the available input; retain the normal capacity for complete
        // files without changing malformed/truncated token diagnostics.
        pixels = Vec::with_capacity(pixel_count.min(text.len() / 3) * 4);
        let mut acursor = 0;

        for pixel in 0..pixel_count {
            if max_val != 255 && pixel % RAW_P3_STRIDE == 0 {
                raw_offsets.push(u32::try_from(cursor + acursor)
                    .map_err(|_| "P3 raster offset exceeds supported range".to_string())?);
            }
            let r = read_ascii_u32(text, &mut acursor)?;
            let g = read_ascii_u32(text, &mut acursor)?;
            let b = read_ascii_u32(text, &mut acursor)?;

            if r > max_val || g > max_val || b > max_val {
                return Err(format!(
                    "Pixel value exceeds max_val ({})",
                    max_val
                ));
            }

            if max_val <= 255 {
                pixels.push((r * 255 / max_val) as u8);
                pixels.push((g * 255 / max_val) as u8);
                pixels.push((b * 255 / max_val) as u8);
            } else {
                pixels.push((r as f64 / max_val as f64 * 255.0) as u8);
                pixels.push((g as f64 / max_val as f64 * 255.0) as u8);
                pixels.push((b as f64 / max_val as f64 * 255.0) as u8);
            }
            pixels.push(255); // alpha
        }
    }

    Ok(PpmImageInner {
        width,
        height,
        pixels,
        ppm_type: magic,
        max_val,
        raster_offset: cursor,
        raw_offsets,
        raster_depth: 3,
    })
}

/// Represents a parsed PPM image with RGBA pixel data.
#[wasm_bindgen]
pub struct PpmImage {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
    ppm_type: String,
    max_val: u32,
    raster_offset: usize,
    raw_offsets: Vec<u32>,
    raster_depth: u32,
}

#[wasm_bindgen]
impl PpmImage {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.height
    }

    #[wasm_bindgen(getter)]
    pub fn pixels(&self) -> Vec<u8> {
        self.pixels.clone()
    }

    /// Take ownership of the pixel data, leaving an empty Vec in its place.
    /// This enables zero-copy transfer to JavaScript.
    #[wasm_bindgen]
    pub fn take_pixels(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.pixels)
    }

    #[wasm_bindgen(getter)]
    pub fn raster_depth(&self) -> u32 { self.raster_depth }

    #[wasm_bindgen(getter)]
    pub fn raster_offset(&self) -> usize {
        self.raster_offset
    }

    /// Sparse cursors into the original P3 buffer, not a second pixel array.
    #[wasm_bindgen]
    pub fn take_raw_offsets(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.raw_offsets)
    }

    #[wasm_bindgen(getter)]
    pub fn ppm_type(&self) -> String {
        self.ppm_type.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn max_val(&self) -> u32 {
        self.max_val
    }
}

impl PpmImage {
    fn from_inner(inner: PpmImageInner) -> Self {
        PpmImage {
            width: inner.width,
            height: inner.height,
            pixels: inner.pixels,
            ppm_type: inner.ppm_type,
            max_val: inner.max_val,
            raster_offset: inner.raster_offset,
            raw_offsets: inner.raw_offsets,
            raster_depth: inner.raster_depth,
        }
    }
}

/// Parse PPM image data (P3 ASCII or P6 binary) and return a PpmImage.
///
/// # Arguments
/// * `data` - Raw bytes of the PPM file
///
/// # Returns
/// A `PpmImage` on success, or throws a JS error on failure.
#[wasm_bindgen]
pub fn parse_ppm(data: &[u8]) -> Result<PpmImage, JsValue> {
    parse_ppm_inner(data)
        .map(PpmImage::from_inner)
        .map_err(|e| JsValue::from_str(&e))
}

/// Get the RGBA value of a specific pixel.
/// Returns [r, g, b, a] as a JsValue array.
#[wasm_bindgen]
pub fn get_pixel(img: &PpmImage, x: u32, y: u32) -> Result<Vec<u8>, JsValue> {
    get_pixel_inner(img, x, y).map_err(|e| JsValue::from_str(&e))
}

/// Core get_pixel logic returning Result<String> for testability.
fn get_pixel_inner(img: &PpmImage, x: u32, y: u32) -> Result<Vec<u8>, String> {
    if x >= img.width || y >= img.height {
        return Err(format!(
            "Pixel ({}, {}) out of bounds ({}x{})",
            x, y, img.width, img.height
        ));
    }
    let idx = ((y * img.width + x) * 4) as usize;
    Ok(img.pixels[idx..idx + 4].to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---- P3 ASCII format tests ----

    #[test]
    fn accepts_netpbm_vertical_tab_as_whitespace() {
        let p3 = b"P3\x0b1\x0b1\x0b255\x0b10\x0b20\x0b30\x0b";
        assert_eq!(parse_ppm_inner(p3).unwrap().pixels, [10, 20, 30, 255]);

        // The separator is VT; the first channel is also VT and must stay in the raster.
        let p6 = b"P6\x0b1 1\n255\x0b\x0b\x14\x1e";
        assert_eq!(parse_ppm_inner(p6).unwrap().pixels, [11, 20, 30, 255]);
    }

    #[test]
    fn comment_ends_at_cr_or_lf_and_attached_header_comment_preserves_raster() {
        let p3 = b"P3\r# header comment\r1 1\r65535# maxval note\r1 # raster note\r32768 65535\n";
        let image = parse_ppm_inner(p3).unwrap();
        assert_eq!(image.pixels, [0, 127, 255, 255]);

        let p2 = b"P2\r2 1\r65535\r1 # comment\r65535\r";
        assert_eq!(parse_ppm_inner(p2).unwrap().pixels, [0, 0, 0, 255, 255, 255, 255, 255]);

        for sep in [b"\r".as_slice(), b"\n", b"\r\n"] {
            let mut bytes = b"P6\n1 1\n255# header".to_vec();
            bytes.extend_from_slice(sep);
            bytes.extend_from_slice(&[b'#', b'\n', b' ']);
            let image = parse_ppm_inner(&bytes).unwrap();
            assert_eq!(image.pixels, [35, 10, 32, 255]);
            assert_eq!(image.raster_offset, bytes.len() - 3);
        }

        // The comment ends at the raster delimiter, but a '#' after the
        // delimiter must be treated as a channel, not another comment.
        let p6 = b"P6\n1 1\n255\n#\n ";
        assert_eq!(parse_ppm_inner(p6).unwrap().pixels, [35, 10, 32, 255]);
    }

    #[test]
    fn test_p3_basic_2x2() {
        // 2x2 P3 image: red, green, blue, white
        let data = b"P3\n2 2\n255\n255 0 0\n0 255 0\n0 0 255\n255 255 255\n";
        let img = parse_ppm_inner(data).unwrap();
        assert_eq!(img.width, 2);
        assert_eq!(img.height, 2);
        assert_eq!(img.ppm_type, "P3");
        assert_eq!(img.max_val, 255);

        // Row 0: red, green
        assert_eq!(&img.pixels[0..4], &[255, 0, 0, 255]);
        assert_eq!(&img.pixels[4..8], &[0, 255, 0, 255]);
        // Row 1: blue, white
        assert_eq!(&img.pixels[8..12], &[0, 0, 255, 255]);
        assert_eq!(&img.pixels[12..16], &[255, 255, 255, 255]);
    }

    #[test]
    fn test_p3_with_comments() {
        let data = b"P3\n# This is a comment\n2 1\n255\n# Another comment\n128 64 32\n10 20 30\n";
        let img = parse_ppm_inner(data).unwrap();
        assert_eq!(img.width, 2);
        assert_eq!(img.height, 1);

        assert_eq!(&img.pixels[0..4], &[128, 64, 32, 255]);
        assert_eq!(&img.pixels[4..8], &[10, 20, 30, 255]);
    }

    #[test]
    fn test_p3_16bit_scaling() {
        // max_val=65535, pixel value 32767 should scale to ~127
        let data = b"P3\n1 1\n65535\n32767 65535 0\n";
        let img = parse_ppm_inner(data).unwrap();
        assert_eq!(img.width, 1);
        assert_eq!(img.height, 1);

        // 32767/65535*255 ≈ 127.5 -> 127
        assert_eq!(img.pixels[0], 127);
        // 65535/65535*255 = 255
        assert_eq!(img.pixels[1], 255);
        // 0/65535*255 = 0
        assert_eq!(img.pixels[2], 0);
        assert_eq!(img.pixels[3], 255);
    }

    #[test]
    fn test_p3_single_pixel() {
        let data = b"P3 1 1 255 42 84 126";
        let img = parse_ppm_inner(data).unwrap();
        assert_eq!(&img.pixels[0..4], &[42, 84, 126, 255]);
    }

    // ---- P6 binary format tests ----

    #[test]
    fn test_p6_full_range_preserves_each_channel_and_ignores_a_trailer() {
        let mut data = Vec::from(&b"P6\n257 1\n255\n"[..]);
        let mut expected = Vec::new();
        for i in 0..257 {
            let rgb = [i as u8, (i as u8).wrapping_mul(37), 255 - i as u8];
            data.extend_from_slice(&rgb);
            expected.extend_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
        }
        data.extend_from_slice(b"ignored trailer");
        assert_eq!(parse_ppm_inner(&data).unwrap().pixels, expected);
    }

    #[test]
    fn test_p6_basic_2x2() {
        // Header + 4 pixels of binary RGB data
        let mut data = Vec::new();
        data.extend_from_slice(b"P6\n2 2\n255\n");
        // Pixel (0,0): red
        data.extend_from_slice(&[255, 0, 0]);
        // Pixel (1,0): green
        data.extend_from_slice(&[0, 255, 0]);
        // Pixel (0,1): blue
        data.extend_from_slice(&[0, 0, 255]);
        // Pixel (1,1): white
        data.extend_from_slice(&[255, 255, 255]);

        let img = parse_ppm_inner(&data).unwrap();
        assert_eq!(img.width, 2);
        assert_eq!(img.height, 2);
        assert_eq!(img.ppm_type, "P6");

        assert_eq!(&img.pixels[0..4], &[255, 0, 0, 255]);
        assert_eq!(&img.pixels[4..8], &[0, 255, 0, 255]);
        assert_eq!(&img.pixels[8..12], &[0, 0, 255, 255]);
        assert_eq!(&img.pixels[12..16], &[255, 255, 255, 255]);
    }

    #[test]
    fn test_p6_with_comment_in_header() {
        let mut data = Vec::new();
        data.extend_from_slice(b"P6\n# comment\n1 1\n255\n");
        data.extend_from_slice(&[100, 150, 200]);

        let img = parse_ppm_inner(&data).unwrap();
        assert_eq!(&img.pixels[0..4], &[100, 150, 200, 255]);
    }

    #[test]
    fn test_p6_crlf_header_preserves_first_pixel_byte() {
        let mut data = Vec::new();
        data.extend_from_slice(b"P6\r\n1 1\r\n255\r\n");
        data.extend_from_slice(&[10, 20, 30]);

        let img = parse_ppm_inner(&data).unwrap();
        assert_eq!(&img.pixels[0..4], &[10, 20, 30, 255]);
    }

    #[test]
    fn test_p6_16bit_big_endian() {
        // max_val=1000, 1x1 pixel, 2 bytes per channel (big-endian)
        let mut data = Vec::new();
        data.extend_from_slice(b"P6\n1 1\n1000\n");
        // R=500 -> 0x01F4, G=1000 -> 0x03E8, B=0 -> 0x0000
        data.extend_from_slice(&[0x01, 0xF4]); // R = 500
        data.extend_from_slice(&[0x03, 0xE8]); // G = 1000
        data.extend_from_slice(&[0x00, 0x00]); // B = 0

        let img = parse_ppm_inner(&data).unwrap();
        // R: 500/1000*255 = 127.5 -> 127
        assert_eq!(img.pixels[0], 127);
        // G: 1000/1000*255 = 255
        assert_eq!(img.pixels[1], 255);
        // B: 0
        assert_eq!(img.pixels[2], 0);
        assert_eq!(img.pixels[3], 255);
    }

    // ---- get_pixel tests ----

    #[test]
    fn test_get_pixel_valid() {
        let data = b"P3\n2 2\n255\n255 0 0\n0 255 0\n0 0 255\n255 255 255\n";
        let img = PpmImage::from_inner(parse_ppm_inner(data).unwrap());

        assert_eq!(get_pixel_inner(&img, 0, 0).unwrap(), vec![255, 0, 0, 255]);
        assert_eq!(get_pixel_inner(&img, 1, 0).unwrap(), vec![0, 255, 0, 255]);
        assert_eq!(get_pixel_inner(&img, 0, 1).unwrap(), vec![0, 0, 255, 255]);
        assert_eq!(get_pixel_inner(&img, 1, 1).unwrap(), vec![255, 255, 255, 255]);
    }

    #[test]
    fn test_get_pixel_out_of_bounds() {
        let data = b"P3\n1 1\n255\n100 100 100\n";
        let img = PpmImage::from_inner(parse_ppm_inner(data).unwrap());

        assert!(get_pixel_inner(&img, 1, 0).is_err());
        assert!(get_pixel_inner(&img, 0, 1).is_err());
        assert!(get_pixel_inner(&img, 1, 1).is_err());
    }

    // ---- Error handling tests ----

    #[test]
    fn test_unsupported_magic_number() {
        let data = b"P2\n2 2\n255\n0 0 0\n";
        assert!(parse_ppm_inner(data).is_err());
    }

    #[test]
    fn test_p6_insufficient_data() {
        let mut data = Vec::new();
        data.extend_from_slice(b"P6\n2 2\n255\n");
        // Only 2 pixels worth of data instead of 4
        data.extend_from_slice(&[255, 0, 0, 0, 255, 0]);

        assert!(parse_ppm_inner(&data).is_err());
    }

    #[test]
    fn test_invalid_utf8() {
        let data = &[0xFF, 0xFE, 0x00];
        assert!(parse_ppm_inner(data).is_err());
    }

    #[test]
    fn test_p3_pixel_exceeds_max_val() {
        let data = b"P3\n1 1\n100\n200 50 50\n";
        assert!(parse_ppm_inner(data).is_err());
    }

    #[test]
    fn test_zero_max_val_rejected() {
        let data = b"P3\n1 1\n0\n0 0 0\n";
        assert!(parse_ppm_inner(data).is_err());
    }

    #[test]
    fn test_excessive_dimensions_rejected_before_allocation() {
        let data = b"P6\n65536 65536\n255\n";
        match parse_ppm_inner(data) {
            Err(error) => assert!(error.contains("too many pixels")),
            Ok(_) => panic!("oversized image must be rejected"),
        }
    }
}

#[cfg(test)]
mod boundary_tests {
    use super::*;
    #[test]
    fn scales_small_maxval_in_both_formats() {
        for data in [b"P3\n1 1\n100\n100 50 0".as_slice(), b"P6\n1 1\n100\n\x64\x32\x00".as_slice()] {
            assert_eq!(parse_ppm_inner(data).unwrap().pixels, vec![255,127,0,255]);
        }
    }
    #[test]
    fn rejects_invalid_dimensions_and_samples() {
        for data in [b"P3\n0 1\n255\n".as_slice(), b"P6\n1 0\n255\n".as_slice(), b"P6\n1 1\n100\n\x65\x00\x00".as_slice(), b"P6\n1 1\n256\n\x01\x01\x00\x00\x00\x00".as_slice(), b"P3\n1 1\n255\n1 2".as_slice()] {
            assert!(parse_ppm_inner(data).is_err());
        }
    }
}
