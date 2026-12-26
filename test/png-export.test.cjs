const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { inflateSync, crc32 } = require('node:zlib');
const ts = require('typescript');

const helper = {};
new Function('exports', ts.transpile(readFileSync('src/webview/pngExport.ts', 'utf8'), {
    module: ts.ModuleKind.CommonJS,
}))(helper);
const { encodeStraightRgbaPng } = helper;

// Independent PNG reader for the encoder's 8-bit RGBA, filter 0 and Sub rows.
async function decode(blob) {
    assert.equal(blob.type, 'image/png');
    const bytes = Buffer.from(await blob.arrayBuffer());
    assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    let width, height, ended = false;
    const data = [];
    for (let i = 8; i < bytes.length;) {
        const length = bytes.readUInt32BE(i);
        const type = bytes.toString('ascii', i + 4, i + 8);
        const payload = bytes.subarray(i + 8, i + 8 + length);
        assert.equal(payload.length, length);
        assert.equal(bytes.readUInt32BE(i + 8 + length), crc32(bytes.subarray(i + 4, i + 8 + length)));
        if (type === 'IHDR') {
            width = payload.readUInt32BE(0);
            height = payload.readUInt32BE(4);
            assert.deepEqual([...payload.subarray(8)], [8, 6, 0, 0, 0]);
        }
        if (type === 'IDAT') data.push(payload);
        if (type === 'IEND') ended = true;
        i += length + 12;
        if (ended) assert.equal(i, bytes.length);
    }
    assert.equal(ended, true);
    const raster = inflateSync(Buffer.concat(data)), stride = width * 4;
    assert.equal(raster.length, (stride + 1) * height);
    const pixels = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
        const filter = raster[y * (stride + 1)];
        assert.ok(filter === 0 || filter === 1);
        for (let x = 0; x < stride; x++) {
            const i = y * stride + x;
            pixels[i] = (raster[y * (stride + 1) + 1 + x] +
                (filter === 1 && x >= 4 ? pixels[i - 4] : 0)) & 255;
        }
    }
    return { width, height, pixels };
}

test('PNG preserves straight RGB even at alpha 0 and 1', async () => {
    const rgba = new Uint8ClampedArray([17,91,201,0,17,91,201,1,17,91,201,127,17,91,201,255]);
    const image = await decode(await encodeStraightRgbaPng(4, 1, rgba, 1024, () => true));
    assert.equal(image.width, 4);
    assert.equal(image.height, 1);
    assert.deepEqual(image.pixels, Buffer.from(rgba));
});

test('row filters and stream chunks preserve row boundaries', async () => {
    for (const [width, height] of [[1, 20000], [16385, 2], [21845, 3], [1024, 17]]) {
        const rgba = Uint8ClampedArray.from({length: width * height * 4}, (_, i) => (i * 41 + (i >> 8)) % 256);
        const image = await decode(await encodeStraightRgbaPng(width, height, rgba, 2 * 1024 * 1024, () => true));
        assert.deepEqual(image.pixels, Buffer.from(rgba));
    }
});

test('PNG encoder rejects invalid dimensions, output limit and obsolete generation', async () => {
    const pixels = new Uint8ClampedArray(4);
    await assert.rejects(encodeStraightRgbaPng(2, 1, pixels, 1024, () => true), /dimensions/i);
    await assert.rejects(encodeStraightRgbaPng(1, 1, pixels, 57, () => true), /limit/i);
    await assert.rejects(encodeStraightRgbaPng(1, 1, pixels, 1024, () => false), /cancel/i);
    let calls = 0;
    await assert.rejects(encodeStraightRgbaPng(1024, 1024, new Uint8ClampedArray(4194304), 1024 * 1024, () => ++calls < 4), /cancel/i);
});

test('output cap includes PNG chunk overhead and permits exactly the cap', async () => {
    const pixels = Uint8ClampedArray.from({length: 257 * 2 * 4}, (_, i) => (i * 67) & 255);
    const blob = await encodeStraightRgbaPng(257, 2, pixels, 65536, () => true);
    assert.equal((await encodeStraightRgbaPng(257, 2, pixels, blob.size, () => true)).size, blob.size);
    await assert.rejects(encodeStraightRgbaPng(257, 2, pixels, blob.size - 1, () => true), /limit/i);
});
