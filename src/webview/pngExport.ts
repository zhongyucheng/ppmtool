// Canvas backing stores use premultiplied alpha and can irreversibly round RGB,
// including zeroing transparent pixels. Encode the validated straight RGBA
// bytes directly for PAM images with alpha, without a second full RGBA buffer.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
});

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(data.length + 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i);
    bytes.set(data, 8);
    let crc = 0xffffffff;
    for (let i = 4; i < bytes.length - 4; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    view.setUint32(bytes.length - 4, crc ^ 0xffffffff);
    return bytes;
}

export async function encodeStraightRgbaPng(width: number, height: number, pixels: Uint8ClampedArray,
    maxBytes: number, isCurrent: () => boolean): Promise<Blob> {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        width > 0x7fffffff || height > 0x7fffffff || width * height * 4 !== pixels.length) {
        throw new Error('Invalid PNG dimensions');
    }
    if (!isCurrent()) throw new Error('Cancelled');
    const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, deflate, no interlace
    const ihdr = chunk('IHDR', header);
    const parts: BlobPart[] = [signature, ihdr];
    const end = chunk('IEND', new Uint8Array(0));
    let size = signature.length + ihdr.length + end.length;
    const stride = width * 4;
    let column = 0, offset = 0, remaining = (stride + 1) * height;
    let filterPending = true;
    let sinceYield = 0;
    // PNG Sub filter, in bounded blocks even when a row is very wide. A
    // single zlib stream is split into adjacent IDAT chunks by the browser.
    const scanlines = new ReadableStream<Uint8Array<ArrayBuffer>>({
        async pull(controller) {
            // Let renderer tasks (including file invalidation) run during large exports.
            if (sinceYield >= 1024 * 1024) {
                sinceYield = 0;
                await new Promise<void>(resolve => setTimeout(resolve, 0));
            }
            if (!isCurrent()) { controller.error(new Error('Cancelled')); return; }
            const block = new Uint8Array(Math.min(64 * 1024, remaining));
            let out = 0;
            while (out < block.length) {
                if (filterPending) { block[out++] = 1; filterPending = false; }
                const count = Math.min(stride - column, block.length - out);
                for (let i = 0; i < count; i++) {
                    const index = offset + i;
                    block[out + i] = pixels[index] - (column + i < 4 ? 0 : pixels[index - 4]);
                }
                out += count;
                offset += count;
                column += count;
                if (column === stride) { column = 0; filterPending = true; }
            }
            remaining -= block.length;
            sinceYield += block.length;
            controller.enqueue(block);
            if (remaining === 0) controller.close();
        },
    });
    const reader = scanlines.pipeThrough(new CompressionStream('deflate')).getReader();
    // Limit Blob part count and CRC framing overhead for noisy large files.
    const idat = new Uint8Array(256 * 1024);
    let used = 0;
    const flush = () => {
        if (used === 0) return;
        size += used + 12;
        parts.push(new Blob([chunk('IDAT', idat.subarray(0, used))]));
        used = 0;
    };
    try {
        for (;;) {
            if (!isCurrent()) throw new Error('Cancelled');
            const { done, value } = await reader.read();
            if (!isCurrent()) throw new Error('Cancelled');
            if (done) break;
            for (let offset = 0; offset < value.length;) {
                const count = Math.min(idat.length - used, value.length - offset);
                if (size + used + count + 12 > maxBytes) throw new Error('PNG export exceeds size limit');
                idat.set(value.subarray(offset, offset + count), used);
                used += count;
                offset += count;
                if (used === idat.length) flush();
            }
        }
        flush();
        parts.push(end);
        return new Blob(parts, { type: 'image/png' });
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
}
