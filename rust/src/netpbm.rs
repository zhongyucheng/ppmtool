use super::{
    is_ppm_whitespace, read_ascii_u32, read_token_bytes, PpmImageInner, MAX_PIXELS, RAW_P3_STRIDE,
};

pub(super) fn parse(
    data: &[u8],
    magic: String,
    mut cursor: usize,
) -> Result<PpmImageInner, String> {
    let pam = magic == "P7";
    let bitmap = matches!(magic.as_str(), "P1" | "P4");
    let ascii = matches!(magic.as_str(), "P1" | "P2");
    let mut read = || {
        read_token_bytes(data, &mut cursor)?
            .parse::<u32>()
            .map_err(|_| "Invalid Netpbm header number".to_string())
    };
    let (width, height, max_val, depth) = if pam {
        pam_header(data, &mut cursor)?
    } else {
        let (w, h) = (read()?, read()?);
        let max = if bitmap { 1 } else { read()? };
        if !ascii {
            // A directly attached comment precedes the required separator.
            // A '#' after the separator belongs to the raster instead.
            if data.get(cursor) == Some(&b'#') {
                while data
                    .get(cursor)
                    .is_some_and(|b| !matches!(b, b'\r' | b'\n'))
                {
                    cursor += 1;
                }
            }
            match data.get(cursor) {
                Some(b'\r') if data.get(cursor + 1) == Some(&b'\n') => cursor += 2,
                Some(b) if is_ppm_whitespace(*b) => cursor += 1,
                _ => return Err("Missing Netpbm raster separator".into()),
            }
        }
        (w, h, max, 1)
    };
    let count = (width as usize)
        .checked_mul(height as usize)
        .filter(|&n| n > 0 && n <= MAX_PIXELS)
        .ok_or("Invalid Netpbm dimensions or pixel limit exceeded")?;
    if !(1..=65535).contains(&max_val) {
        return Err("Invalid Netpbm Maxval".into());
    }
    let mut offsets = Vec::new();
    let mut pixels;
    let raster = &data[cursor..];
    let scale = |v| (v * 255 / max_val) as u8;
    if ascii {
        // Every plain pixel needs at least one byte. Reject the obvious short
        // case before allocating a potentially large decoded buffer.
        if raster.len() < count {
            return Err("Insufficient plain bitmap/graymap data".into());
        }
        let text = std::str::from_utf8(raster).map_err(|_| "Invalid UTF-8 in Netpbm raster")?;
        let mut i = 0;
        pixels = Vec::with_capacity(count * 4);
        for n in 0..count {
            if !bitmap && max_val != 255 && n % RAW_P3_STRIDE == 0 {
                offsets
                    .push(u32::try_from(cursor + i).map_err(|_| "Netpbm raster offset overflow")?);
            }
            let value = if bitmap {
                loop {
                    match raster.get(i) {
                        Some(b'#') => {
                            while raster.get(i).is_some_and(|b| !matches!(b, b'\r' | b'\n')) {
                                i += 1;
                            }
                        }
                        Some(b) if is_ppm_whitespace(*b) => i += 1,
                        _ => break,
                    }
                }
                let bit = match raster.get(i) {
                    Some(b'0') => 0,
                    Some(b'1') => 1,
                    None => return Err("Insufficient plain bitmap data".into()),
                    _ => return Err("Invalid plain bitmap bit".into()),
                };
                i += 1;
                bit
            } else {
                read_ascii_u32(text, &mut i)?
            };
            if value > max_val {
                return Err("Pixel value exceeds max_val".into());
            }
            let gray = scale(if bitmap { 1 - value } else { value });
            pixels.extend_from_slice(&[gray, gray, gray, 255]);
        }
    } else if bitmap {
        let stride = (width as usize).div_ceil(8);
        let length = stride
            .checked_mul(height as usize)
            .ok_or("Netpbm raster length overflow")?;
        if raster.len() < length {
            return Err(format!(
                "Insufficient binary data: expected {}, got {}",
                length,
                raster.len()
            ));
        }
        pixels = Vec::with_capacity(count * 4);
        for row in raster[..length].chunks_exact(stride) {
            for x in 0..width as usize {
                let gray = if row[x / 8] & (0x80 >> (x % 8)) != 0 {
                    0
                } else {
                    255
                };
                pixels.extend_from_slice(&[gray, gray, gray, 255]);
            }
        }
    } else {
        let sample_bytes = if max_val > 255 { 2 } else { 1 };
        let pixel_bytes = depth as usize * sample_bytes;
        let length = count
            .checked_mul(pixel_bytes)
            .ok_or("Netpbm raster length overflow")?;
        if raster.len() < length {
            return Err(format!(
                "Insufficient binary data: expected {}, got {}",
                length,
                raster.len()
            ));
        }
        pixels = Vec::with_capacity(count * 4);
        for pixel in raster[..length].chunks_exact(pixel_bytes) {
            let mut channels = [255; 4];
            for (i, s) in pixel.chunks_exact(sample_bytes).enumerate() {
                let value = if sample_bytes == 1 {
                    u32::from(s[0])
                } else {
                    u32::from(u16::from_be_bytes([s[0], s[1]]))
                };
                if value > max_val {
                    return Err("Pixel value exceeds max_val".into());
                }
                channels[i] = scale(value);
            }
            if depth < 3 {
                pixels.extend_from_slice(&[channels[0], channels[0], channels[0], channels[1]]);
            } else {
                pixels.extend_from_slice(&channels);
            }
        }
    }
    Ok(PpmImageInner {
        width,
        height,
        pixels,
        ppm_type: magic,
        max_val,
        raster_offset: cursor,
        raw_offsets: offsets,
        raster_depth: depth,
    })
}

fn pam_header(data: &[u8], cursor: &mut usize) -> Result<(u32, u32, u32, u32), String> {
    let mut number = [None; 4];
    let mut tuple = None;
    let mut first = true;
    loop {
        let start = *cursor;
        let size = data[start..]
            .iter()
            .take(4097)
            .position(|&b| b == b'\n')
            .ok_or("Invalid PAM header: missing newline or line too long")?;
        *cursor += size + 1;
        if *cursor > 64 * 1024 {
            return Err("PAM header too long".into());
        }
        let line = std::str::from_utf8(&data[start..start + size])
            .map_err(|_| "Invalid PAM header text")?;
        let mut tokens = line
            .split('#')
            .next()
            .unwrap_or_default()
            .split_ascii_whitespace();
        let Some(key) = tokens.next() else {
            first = false;
            continue;
        };
        if first {
            return Err("Invalid PAM magic separator".into());
        }
        if key == "ENDHDR" && tokens.next().is_none() {
            break;
        }
        let v = tokens.next().ok_or("Missing PAM header value")?;
        if tokens.next().is_some() {
            return Err("Unexpected PAM header values".into());
        }
        let index = match key {
            "WIDTH" => 0,
            "HEIGHT" => 1,
            "MAXVAL" => 2,
            "DEPTH" => 3,
            "TUPLTYPE" => {
                if tuple.replace(v).is_some() {
                    return Err("Multiple PAM tuple types are unsupported".into());
                }
                continue;
            }
            _ => return Err(format!("Unsupported PAM header field: {key}")),
        };
        if number[index]
            .replace(v.parse::<u32>().map_err(|_| "Invalid PAM header number")?)
            .is_some()
        {
            return Err("Duplicate PAM header field".into());
        }
    }
    let [Some(w), Some(h), Some(max), Some(depth)] = number else {
        return Err("Missing PAM header fields".into());
    };
    let (expected, bw) = match tuple {
        Some("BLACKANDWHITE") => (1, true),
        Some("BLACKANDWHITE_ALPHA") => (2, true),
        Some("GRAYSCALE") => (1, false),
        Some("GRAYSCALE_ALPHA") => (2, false),
        Some("RGB") => (3, false),
        Some("RGB_ALPHA") => (4, false),
        _ => {
            return Err(format!(
                "Unsupported PAM tuple type: {}",
                tuple.unwrap_or("(missing)")
            ))
        }
    };
    if depth != expected || (bw && max != 1) {
        return Err("Invalid PAM depth or Maxval for tuple type".into());
    }
    Ok((w, h, max, depth))
}

#[cfg(test)]
mod tests {
    use super::super::parse_ppm_inner;

    fn p7(tuple: &str, depth: usize, max: usize, bytes: &[u8]) -> Vec<u8> {
        let mut b=format!("P7\r\n# PAM\r\nWIDTH 1\r\nHEIGHT 1\r\nDEPTH {depth}\r\nMAXVAL {max}\r\nTUPLTYPE {tuple}\r\nENDHDR\r\n").into_bytes();
        b.extend(bytes);
        b
    }

    #[test]
    fn pbm_polarity_and_padding_match_across_rows() {
        let p1 = parse_ppm_inner(b"P1\n9 2\n1 0 0 0 0 0 0 0 1\n0 1 0 0 0 0 0 1 0").unwrap();
        let p4 = parse_ppm_inner(b"P4\n9 2\n\x80\xff\x41\x7f").unwrap();
        assert_eq!(p1.pixels, p4.pixels);
        assert_eq!(&p4.pixels[..8], &[0, 0, 0, 255, 255, 255, 255, 255]);
    }

    #[test]
    fn plain_pbm_accepts_adjacent_bits_and_raw_comments_stop_before_raster() {
        let a = parse_ppm_inner(b"P1\n3 1\n10# comment\r1").unwrap();
        assert_eq!(a.pixels, [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
        let raw = parse_ppm_inner(b"P4\n8 1# end header\n#").unwrap();
        assert_eq!(raw.pixels[2 * 4], 0);
    }

    #[test]
    fn pgm_keeps_binary_whitespace_hash_and_msb() {
        let p = parse_ppm_inner(b"P5\n2 1\n65535\n\x0a\x23\x23\xff").unwrap();
        assert_eq!(p.raster_offset, 13);
        assert_eq!(&p.pixels, &[10, 10, 10, 255, 35, 35, 35, 255]);
        let q = parse_ppm_inner(b"P2\n2 1\n65535\n2595 # value\n9215").unwrap();
        assert_eq!(p.pixels, q.pixels);
        assert_eq!(q.raw_offsets.len(), 1);
    }

    #[test]
    fn pam_tuple_polarity_alpha_and_bounds() {
        assert_eq!(
            parse_ppm_inner(&p7("BLACKANDWHITE", 1, 1, &[1]))
                .unwrap()
                .pixels,
            [255; 4]
        );
        assert_eq!(
            parse_ppm_inner(&p7("BLACKANDWHITE_ALPHA", 2, 1, &[0, 1]))
                .unwrap()
                .pixels,
            [0, 0, 0, 255]
        );
        assert_eq!(
            parse_ppm_inner(&p7("GRAYSCALE_ALPHA", 2, 255, &[35, 10]))
                .unwrap()
                .pixels,
            [35, 35, 35, 10]
        );
        let i =
            parse_ppm_inner(&p7("RGB_ALPHA", 4, 65535, &[255, 255, 0, 0, 128, 0, 64, 0])).unwrap();
        assert_eq!(i.pixels, [255, 0, 127, 63]);
        assert_eq!(i.raster_depth, 4);
        for bytes in [
            p7("CMYK", 4, 255, &[0; 4]),
            p7("RGB", 4, 255, &[0; 4]),
            p7("BLACKANDWHITE", 1, 2, &[1]),
            p7("RGB", 3, 10, &[0, 11, 1]),
            p7("RGB_ALPHA", 4, 255, &[0; 3]),
            b"P4\n9 2\n\x00".to_vec(),
            b"P2\n0 1\n255\n".to_vec(),
            b"P5\n1 1\n1\n\xff".to_vec(),
        ] {
            assert!(parse_ppm_inner(&bytes).is_err(), "{:?}", bytes);
        }
    }
}
