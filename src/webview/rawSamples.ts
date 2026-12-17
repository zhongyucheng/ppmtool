type Rgb = [number, number, number];

export interface SampleImage {
    width: number;
    height: number;
    ppmType: string;
    maxVal: number;
    pixels: Uint8Array | Uint8ClampedArray;
    sourceBytes?: Uint8Array;
    rasterOffset?: number;
    rasterDepth?: number;
    rawOffsets?: Uint32Array;
}

function whitespace(byte: number) {
    return byte === 32 || (byte >= 9 && byte <= 13);
}

export function readRawRgb(image: SampleImage, x: number, y: number): Rgb | null {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
        x >= image.width || y >= image.height) return null;
    const pixel = y * image.width + x;
    if (image.maxVal === 255) {
        const i = pixel * 4;
        return i + 2 < image.pixels.length ? [image.pixels[i], image.pixels[i + 1], image.pixels[i + 2]] : null;
    }
    if (image.ppmType === 'P1' || image.ppmType === 'P4') {
        const i = pixel * 4;
        if (i >= image.pixels.length) return null;
        const bit = image.pixels[i] === 0 ? 1 : 0;
        return [bit, bit, bit];
    }
    const bytes = image.sourceBytes;
    if (!bytes) return null;
    if (['P5', 'P6', 'P7'].includes(image.ppmType) && image.rasterOffset !== undefined) {
        const channelBytes = image.maxVal > 255 ? 2 : 1;
        const depth = image.rasterDepth ?? (image.ppmType === 'P5' ? 1 : 3);
        const i = image.rasterOffset + pixel * depth * channelBytes;
        if (i < 0 || i + depth * channelBytes > bytes.length) return null;
        const sample = (j: number) => channelBytes === 1 ? bytes[i + j] : bytes[i + j * 2] * 256 + bytes[i + j * 2 + 1];
        return depth < 3 ? [sample(0), sample(0), sample(0)] : [sample(0), sample(1), sample(2)];
    }

    // P3 offsets record the cursor before every 256th pixel, from the
    // already validated raster; no second RGB-sized allocation is needed.
    const offset = image.rawOffsets?.[Math.floor(pixel / 256)];
    const channels = image.ppmType === 'P2' ? 1 : 3;
    if (!['P2', 'P3'].includes(image.ppmType) || offset === undefined) return null;
    let i = offset;
    const count = (pixel % 256) * channels;
    const rgb: Rgb = [0, 0, 0];
    for (let token = 0; token < count + channels; token++) {
        while (i < bytes.length) {
            if (whitespace(bytes[i])) i++;
            else if (bytes[i] === 35) {
                const newline = bytes.indexOf(10, i + 1);
                i = newline === -1 ? bytes.length : newline + 1;
            } else break;
        }
        if (bytes[i] === 43) i++; // Rust u32 syntax permits a leading plus.
        const start = i;
        let value = 0;
        while (i < bytes.length && bytes[i] >= 48 && bytes[i] <= 57) {
            value = value * 10 + bytes[i++] - 48;
            if (value > image.maxVal) return null;
        }
        if (i === start || (i < bytes.length && !whitespace(bytes[i]) && bytes[i] !== 35)) return null;
        if (token >= count) rgb[token - count] = value;
    }
    return channels === 1 ? [rgb[0], rgb[0], rgb[0]] : rgb;
}

/** Exact PAM alpha sample, before 8-bit display/PNG normalization. */
export function readRawAlpha(image: SampleImage, x: number, y: number): number | null {
    const depth = image.rasterDepth;
    if (image.ppmType !== 'P7' || (depth !== 2 && depth !== 4) ||
        !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
        x >= image.width || y >= image.height) return null;
    const pixel = y * image.width + x;
    if (image.maxVal === 255) return image.pixels[pixel * 4 + 3] ?? null;
    const bytes = image.sourceBytes;
    if (!bytes || image.rasterOffset === undefined) return null;
    const sampleBytes = image.maxVal > 255 ? 2 : 1;
    const i = image.rasterOffset + (pixel * depth + depth - 1) * sampleBytes;
    if (i < 0 || i + sampleBytes > bytes.length) return null;
    return sampleBytes === 1 ? bytes[i] : bytes[i] * 256 + bytes[i + 1];
}

export function rawDelta(a: SampleImage, b: SampleImage, x: number, y: number): Rgb | null {
    const pbm = (x: SampleImage) => x.ppmType === 'P1' || x.ppmType === 'P4';
    if (a.maxVal !== b.maxVal || pbm(a) !== pbm(b)) return null;
    const left = readRawRgb(a, x, y);
    const right = readRawRgb(b, x, y);
    if (!left || !right) return null;
    return [right[0] - left[0], right[1] - left[1], right[2] - left[2]];
}

export function formatClipboardPixel(image: SampleImage, x: number, y: number, displayX: number, displayY: number) {
    const i = (y * image.width + x) * 4;
    const display = [image.pixels[i], image.pixels[i + 1], image.pixels[i + 2]];
    const hex = '#' + display.map(v => v.toString(16).padStart(2, '0')).join('');
    const position = `Position: (${displayX}, ${displayY})`;
    const raw = image.maxVal !== 255 ? readRawRgb(image, x, y) : null;
    const alpha = readRawAlpha(image, x, y);
    const alphaLine = alpha === null ? '' : image.maxVal === 255
        ? `\nAlpha: ${alpha}`
        : `\nDisplay Alpha: ${image.pixels[i + 3]}\nRaw Alpha (Maxval ${image.maxVal}): ${alpha}`;
    return (raw
        ? `${position}\nDisplay RGB: (${display.join(', ')})\nHex: ${hex}\nRaw RGB (Maxval ${image.maxVal}): (${raw.join(', ')})`
        : `${position}\nRGB: (${display.join(', ')})\nHex: ${hex}`) + alphaLine;
}
