const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('src/webview/main.ts', 'utf8');
const code = ['paneWidth', 'localPaneX', 'screenToImage', 'updateComparisonSample']
    .map(name => source.match(new RegExp('function ' + name + '\\([^]*?\\n\\}'))[0])
    .join('\n');

test('both panes map to the same pixel with odd viewport width and nontrivial pan and zoom', () => {
    const context = {
        comparison: {}, canvas: { width: 801 }, offsetX: 9, offsetY: -6,
        scale: 2.5, imageData: { width: 30, height: 50 },
    };
    vm.runInNewContext(ts.transpile(code), context);
    const serialize = (x, y) => JSON.stringify(context.screenToImage(x, y));
    assert.equal(serialize(26, 14), '{"x":6,"y":8}');
    assert.equal(serialize(426, 14), serialize(26, 14));
    assert.equal(serialize(400, 14), 'null');
    assert.equal(serialize(-1, 0), 'null');
});

test('comparison uses original indices and signed display RGB differences', () => {
    const readout = {};
    const context = {
        document: { getElementById: id => id === 'comparison-values' ? readout : {} },
        imageData: { width: 2, height: 1, maxVal: 255, pixels: new Uint8Array([0,0,0,255,5,200,22,255]) },
        comparison: { data: { width: 2, height: 1, maxVal: 255, pixels: new Uint8Array([0,0,0,255,2,221,22,255]) } },
    };
    vm.runInNewContext(ts.transpile(code), context);
    context.updateComparisonSample({ x: 1, y: 0 });
    assert.equal(readout.textContent, '2 221 22  ·  Δ(B−A) -3 21 0');
    context.updateComparisonSample(null);
    assert.equal(readout.textContent, '—');
});


test('comparison distinguishes 16-bit native values from display and forbids unlike raw units', () => {
    const helper = {};
    new Function('exports', ts.transpile(fs.readFileSync('src/webview/rawSamples.ts', 'utf8'), {module:ts.ModuleKind.CommonJS}))(helper);
    const elements = new Map();
    const data = raw => ({
        width:1,height:1,ppmType:'P6',maxVal:65535,rasterOffset:0,
        sourceBytes:Uint8Array.of(0x80,raw,0,1,0xff,0xff),
        pixels:Uint8Array.of(127,0,255,255),
    });
    const context = {
        ...helper,
        document:{getElementById(id) { if (!elements.has(id)) elements.set(id,{}); return elements.get(id); }},
        imageData:data(0), comparison:{data:data(1)}, t:key=>key,
    };
    vm.runInNewContext(ts.transpile(code),context);
    context.updateComparisonSample({x:0,y:0});
    assert.equal(elements.get('comparison-values').textContent, '127 0 255  ·  Δ(B−A) 0 0 0');
    assert.equal(elements.get('comparison-raw-values').textContent, '32769 1 65535 / 65535  ·  Δ(B−A) 1 0 0');
    context.imageData.maxVal = 255;
    context.updateComparisonSample({x:0,y:0});
    assert.equal(elements.get('comparison-raw-values').textContent, '32769 1 65535 / 65535  ·  differentMaxval');
});

test('PAM comparison reports exact alpha difference even when displayed delta is zero', () => {
    const helper={};
    new Function('exports',ts.transpile(fs.readFileSync('src/webview/rawSamples.ts','utf8'),{module:ts.ModuleKind.CommonJS}))(helper);
    const elements=new Map();
    const img=low=>({width:1,height:1,ppmType:'P7',maxVal:65535,rasterDepth:2,rasterOffset:0,
        pixels:Uint8Array.of(0,0,0,127),sourceBytes:Uint8Array.of(0,0,128,low)});
    const context={...helper,imageData:img(0),comparison:{data:img(1)},t:key=>key,
        document:{getElementById(id){if(!elements.has(id))elements.set(id,{});return elements.get(id);}}};
    vm.runInNewContext(ts.transpile(code),context);
    context.updateComparisonSample({x:0,y:0});
    assert.match(elements.get('comparison-values').textContent,/α 127 → 127  ·  Δα 0/);
    assert.match(elements.get('comparison-raw-values').textContent,/α 32768 → 32769  ·  Δα 1/);
    context.comparison.data={...img(1),maxVal:32769};
    context.updateComparisonSample({x:0,y:0});
    assert.doesNotMatch(elements.get('comparison-raw-values').textContent,/Δα/);
});
