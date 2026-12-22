const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const sample = {};
const src = fs.readFileSync('src/webview/rawSamples.ts','utf8');
new Function('exports',ts.transpile(src,{module:ts.ModuleKind.CommonJS}))(sample);
const common = {width:1,height:1,maxVal:65535,pixels:Uint8Array.of(127,0,255,255)};
const a = {...common,ppmType:'P3',sourceBytes:Buffer.from('P3\n1 1\n65535\n# preserve offsets\n+32768\v1 65535'),rawOffsets:Uint32Array.of(13)};
const b = {...common,ppmType:'P6',sourceBytes:Buffer.concat([Buffer.from('P6\n1 1\n65535\n'),Buffer.from([0x80,1,0,1,0xff,0xff])]),rasterOffset:13};

test('same display pixel can have different native samples',()=>{
    assert.deepEqual(sample.readRawRgb(a,0,0),[32768,1,65535]);
    assert.deepEqual(sample.readRawRgb(b,0,0),[32769,1,65535]);
    assert.deepEqual(sample.rawDelta(a,b,0,0),[1,0,0]);
    assert.match(sample.formatClipboardPixel(b,0,0,2.5,-1),/Display RGB: \(127, 0, 255\)[\s\S]*Raw RGB \(Maxval 65535\): \(32769, 1, 65535\)/);
    assert.match(sample.formatClipboardPixel(b,0,0,2.5,-1),/^Position: \(2.5, -1\)/);
});
test('different Maxval never produces a raw subtraction; 255 requires no raster copy',()=>{
    const display={...common,maxVal:255,ppmType:'P3'};
    assert.deepEqual(sample.readRawRgb(display,0,0),[127,0,255]);
    assert.equal(sample.rawDelta(a,display,0,0),null);
    assert.equal(sample.readRawRgb(a,-1,0),null);
    assert.equal(sample.readRawRgb(b,1,0),null);
    assert.equal(sample.readRawRgb({...b,sourceBytes:b.sourceBytes.subarray(0,-1)},0,0),null);
});
test('P3 sparse offsets bound rescan and work across the checkpoint',()=>{
    const prefix=Buffer.from('P3\n257 1\n65535\n');
    const block=Buffer.from('32768 1 65535\n'.repeat(256));
    const image={width:257,height:1,ppmType:'P3',maxVal:65535,
        sourceBytes:Buffer.concat([prefix,block,Buffer.from('# new block\n32769 2 65534\n')]),
        rawOffsets:Uint32Array.of(prefix.length,prefix.length+block.length)};
    assert.deepEqual(sample.readRawRgb(image,255,0),[32768,1,65535]);
    assert.deepEqual(sample.readRawRgb(image,256,0),[32769,2,65534]);
});

test('new grayscale, bitmap and PAM layouts preserve native values', () => {
    const { readRawRgb, rawDelta } = sample;
    const base = {width: 1, height: 1, maxVal:65535,pixels:Uint8Array.of(127,127,127,32),rasterOffset:0};
    assert.deepEqual(Array.from(readRawRgb({...base,ppmType:'P5',sourceBytes:Uint8Array.of(0x80,0x01)},0,0)),[32769,32769,32769]);
    assert.deepEqual(Array.from(readRawRgb({...base,ppmType:'P2',rawOffsets:Uint32Array.of(0),sourceBytes:Buffer.from('32770 # comment')},0,0)),[32770,32770,32770]);
    assert.deepEqual(Array.from(readRawRgb({...base,ppmType:'P7',rasterDepth:2,sourceBytes:Uint8Array.of(0x80,2,0x11,2)},0,0)),[32770,32770,32770]);
    assert.deepEqual(Array.from(readRawRgb({...base,ppmType:'P7',rasterDepth:4,sourceBytes:Uint8Array.of(0,1,0,2,0,3,0,4)},0,0)),[1,2,3]);
    const bitmap={...base,ppmType:'P4',maxVal:1,pixels:Uint8Array.of(0,0,0,255)};
    assert.deepEqual(Array.from(readRawRgb(bitmap,0,0)),[1,1,1]);
    assert.equal(rawDelta(bitmap,{...bitmap,ppmType:'P7'},0,0),null);
});

test('PAM high-bit alpha retains the exact sample despite equal display alpha',()=>{
    const {readRawAlpha, formatClipboardPixel}=sample;
    const image={width:1,height:1,ppmType:'P7',rasterDepth:4,rasterOffset:0,maxVal:65535,
        pixels:Uint8Array.of(240,80,32,127),sourceBytes:Uint8Array.of(0,0,0,0,0,0,128,0)};
    const adjacent={...image,sourceBytes:Uint8Array.of(0,0,0,0,0,0,128,1)};
    assert.equal(readRawAlpha(image,0,0),32768);
    assert.equal(readRawAlpha(adjacent,0,0),32769);
    assert.equal(readRawAlpha(adjacent,0,0)-readRawAlpha(image,0,0),1);
    assert.equal(readRawAlpha({...image,ppmType:'P6'},0,0),null);
    assert.equal(readRawAlpha({...image,rasterDepth:2,sourceBytes:Uint8Array.of(0,0,128,1)},0,0),32769);
    assert.match(formatClipboardPixel(adjacent,0,0,0,0),/Display Alpha: 127\nRaw Alpha \(Maxval 65535\): 32769/);
    assert.match(formatClipboardPixel({...image,maxVal:255,pixels:Uint8Array.of(240,80,32,255)},0,0,0,0),/\nAlpha: 255$/);
});

test('plain grayscale and RGB native values survive CR-only comments', () => {
    const pgm={width:2,height:1,maxVal:65535,ppmType:'P2',
        sourceBytes:Buffer.from('1 # comment\r65535\r'),rawOffsets:Uint32Array.of(0)};
    assert.deepEqual(sample.readRawRgb(pgm,1,0),[65535,65535,65535]);
    const ppm={width:1,height:1,maxVal:65535,ppmType:'P3',
        sourceBytes:Buffer.from('1 # comment\r32768 # next\r\n65535\n'),rawOffsets:Uint32Array.of(0)};
    assert.deepEqual(sample.readRawRgb(ppm,0,0),[1,32768,65535]);
});
