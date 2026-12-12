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
        document: { getElementById: () => readout },
        imageData: { width: 2, height: 1, pixels: new Uint8Array([0,0,0,255,5,200,22,255]) },
        comparison: { data: { width: 2, height: 1, pixels: new Uint8Array([0,0,0,255,2,221,22,255]) } },
    };
    vm.runInNewContext(ts.transpile(code), context);
    context.updateComparisonSample({ x: 1, y: 0 });
    assert.equal(readout.textContent, '2 221 22  ·  Δ(B−A) -3 21 0');
    context.updateComparisonSample(null);
    assert.equal(readout.textContent, '—');
});

