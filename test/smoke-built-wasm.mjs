import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import init, { parse_ppm } from '../dist/pkg/ppm_parser.js';

const wasm = await readFile(new URL('../dist/pkg/ppm_parser_bg.wasm', import.meta.url));
const exports = await init({ module_or_path: wasm });

// Half-written images may be retried by the preview worker. Reject obviously
// short rasters before reserving a full-sized RGBA buffer.
const before = exports.memory.buffer.byteLength;
for (const [input, expected] of [
    [Buffer.from('P3\n8192 4096\n255\n1 2'), /Invalid pixel value: cannot parse integer from empty string/],
    [Buffer.from('P6\n8192 4096\n255\n1'), /Insufficient binary data/],
    [Buffer.from('P6\n8192 4096\n65535\n1'), /Insufficient binary data/],
]) {
    assert.throws(() => parse_ppm(input), expected);
    assert.ok(exports.memory.buffer.byteLength - before <= 1024 * 1024,
        'Tiny truncated PPM must not reserve a full-sized RGBA buffer');
}

const samples = [
    ['P3', 255, Buffer.from('P3\n1 1\n255\n255 128 0\n'), [255, 128, 0, 255]],
    ['P6', 255, Buffer.concat([Buffer.from('P6\n1 1\n255\n'), Buffer.from([17, 34, 51])]), [17, 34, 51, 255]],
    ['P3', 65535, Buffer.from('P3\x0b1 1\n65535\n32768\x0b65535\x0b0\n'), [127, 255, 0, 255]],
    ['P6', 256, Buffer.concat([Buffer.from('P6\r\n1 1\r\n256\r\n'), Buffer.from([0x00, 0xff, 0x01, 0x00, 0x00, 0x00])]), [254, 255, 0, 255]],
    ['P6', 65535, Buffer.concat([Buffer.from('P6\n1 1\n65535\x0b'), Buffer.from([0x0b, 0x00, 0x80, 0x00, 0xff, 0xff])]), [10, 127, 255, 255]],
];

for (const [format, maxVal, input, expected] of samples) {
    const image = parse_ppm(input);
    try {
        assert.equal(image.ppm_type, format);
        assert.equal(image.width, 1);
        assert.equal(image.height, 1);
        assert.equal(image.max_val, maxVal);
        assert.deepEqual([...image.take_pixels()], expected);
    } finally {
        image.free();
    }
}
console.log('Built WASM decodes P3 and P6 with exact RGBA output');

// Exercise the actual generated WASM offsets together with the same sampling
// code used in the Webview. Both displayed reds are 127 but raw differs by 1.
const ts = (await import('typescript')).default;
const helper = {};
new Function('exports', ts.transpile(await readFile(new URL('../src/webview/rawSamples.ts', import.meta.url), 'utf8'), {
    module: ts.ModuleKind.CommonJS,
}))(helper);
function imageWithSource(input) {
    const image = parse_ppm(input);
    try {
        return {
            width: image.width, height: image.height, ppmType: image.ppm_type,
            maxVal: image.max_val, rasterOffset: image.raster_offset,
            pixels: image.take_pixels(), sourceBytes: input, rawOffsets: image.take_raw_offsets(),
        };
    } finally { image.free(); }
}
const p3 = imageWithSource(Buffer.from('P3\n1 1\n65535\n# a comment\n32768\v1 65535'));
const p6 = imageWithSource(Buffer.concat([Buffer.from('P6\r\n1 1\r\n65535\r\n'),Buffer.from([0x80,1,0,1,0xff,0xff])]));
assert.deepEqual([...p3.pixels], [127,0,255,255]);
assert.deepEqual([...p6.pixels], [127,0,255,255]);
assert.deepEqual(helper.rawDelta(p3,p6,0,0), [1,0,0]);
const checkpoint = imageWithSource(Buffer.from('P3\n257 1\n17\n' + '17 0 1\n'.repeat(256) + '# boundary\n0 1 17'));
assert.equal(checkpoint.rawOffsets.length, 2);
assert.deepEqual(helper.readRawRgb(checkpoint,255,0), [17,0,1]);
assert.deepEqual(helper.readRawRgb(checkpoint,256,0), [0,1,17]);
const eight = imageWithSource(Buffer.from('P3\n1 1\n255\n255 1 0'));
assert.equal(eight.rawOffsets.length, 0);
assert.equal(helper.rawDelta(eight,p6,0,0), null);
console.log('Built WASM and Webview helper preserve native P3/P6 samples and checkpoint boundaries');

const netpbm = [
    ['P1', Buffer.from('P1\n2 1\n1 0'), [0,0,0,255,255,255,255,255]],
    ['P4', Buffer.concat([Buffer.from('P4\n2 1\n'),Buffer.of(0x80)]), [0,0,0,255,255,255,255,255]],
    ['P2', Buffer.from('P2\n1 1\n1023\n512'), [127,127,127,255]],
    ['P5', Buffer.concat([Buffer.from('P5\n1 1\n1023\n'),Buffer.of(2,0)]), [127,127,127,255]],
    ['P7', Buffer.concat([Buffer.from('P7\nWIDTH 1\nHEIGHT 1\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'),Buffer.of(240,80,32,70)]), [240,80,32,70]],
];
for (const [magic, bytes, expected] of netpbm) {
    const parsed = parse_ppm(bytes);
    if (parsed.ppm_type !== magic || String(parsed.take_pixels()) !== String(expected)) {
        throw new Error('Incorrect packaged WASM decode: ' + magic);
    }
    parsed.free();
}
console.log('Packaged WASM PBM / PGM / PAM and alpha verified');
