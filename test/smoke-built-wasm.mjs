import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import init, { parse_ppm } from '../dist/pkg/ppm_parser.js';

const wasm = await readFile(new URL('../dist/pkg/ppm_parser_bg.wasm', import.meta.url));
await init({ module_or_path: wasm });

const samples = [
    ['P3', Buffer.from('P3\n1 1\n255\n255 128 0\n'), [255, 128, 0, 255]],
    ['P6', Buffer.concat([Buffer.from('P6\n1 1\n255\n'), Buffer.from([17, 34, 51])]), [17, 34, 51, 255]],
];

for (const [format, input, expected] of samples) {
    const image = parse_ppm(input);
    try {
        assert.equal(image.ppm_type, format);
        assert.equal(image.width, 1);
        assert.equal(image.height, 1);
        assert.deepEqual([...image.take_pixels()], expected);
    } finally {
        image.free();
    }
}
console.log('Built WASM decodes P3 and P6 with exact RGBA output');
