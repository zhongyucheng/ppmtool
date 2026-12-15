const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function makeHarness() {
    const handlers = {};
    const c = {
        canvas: {
            addEventListener(name, fn) { handlers[name] = fn; },
            getBoundingClientRect() { return { left: 0, top: 0 }; },
        },
        imageData: {}, isDragging: false, offsetX: 0, offsetY: 0, scale: 1,
        localPaneX: x => x, updateScaleDisplay() {}, requestRender() {},
    };
    vm.createContext(c);
    const source = readFileSync('src/webview/main.ts', 'utf8');
    const code = source.match(/function setupCanvasEvents\([^]*?\n\}/)[0];
    vm.runInContext(ts.transpile(code) + '\nsetupCanvasEvents();', c);
    return {
        c,
        event(name, ...coords) {
            handlers[name]?.({
                touches: coords.map(([clientX, clientY]) => ({ clientX, clientY })),
                preventDefault() {},
            });
        },
    };
}

test('a remaining finger immediately continues panning after a pinch without jumping', () => {
    const { c, event } = makeHarness();
    event('touchstart', [20, 20]);
    event('touchmove', [24, 25]);
    event('touchstart', [24, 25], [40, 25]);
    event('touchmove', [20, 25], [44, 25]);
    assert.equal(c.scale, 1.5);
    const { offsetX, offsetY } = c;

    event('touchend', [20, 25]);
    assert.equal(c.offsetX, offsetX);
    assert.equal(c.offsetY, offsetY);
    event('touchmove', [30, 29]);
    assert.equal(c.offsetX, offsetX + 10);
    assert.equal(c.offsetY, offsetY + 4);
    assert.equal(c.scale, 1.5);
});

test('cancelled touch does not leave a stale pan gesture active', () => {
    const { c, event } = makeHarness();
    event('touchstart', [20, 20]);
    event('touchmove', [24, 25]);
    event('touchcancel');
    event('touchmove', [40, 40]);
    assert.equal(c.offsetX, 4);
    assert.equal(c.offsetY, 5);
});

test('a zero-distance pinch does not poison the canvas transform', () => {
    const { c, event } = makeHarness();
    event('touchstart', [20, 20], [20, 20]);
    event('touchmove', [20, 20], [20, 20]);
    assert.equal(c.scale, 1);
    assert.equal(c.offsetX, 0);
    assert.equal(c.offsetY, 0);
    event('touchmove', [20, 20], [30, 20]);
    event('touchmove', [15, 20], [35, 20]);
    assert.equal(c.scale, 2);
});
