const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = readFileSync('src/webview/main.ts', 'utf8');

function makeHarness(parseInWorker, wait = async () => {}) {
    const el = () => ({ disabled: false, textContent: '', classList: { add() {}, remove() {} }, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } });
    const els = new Map();
    const previous = { width: 1, height: 1, maxVal: 255, pixels: new Uint8Array([1, 2, 3, 255]) };
    const c = {
        loadVersion: 0, loadingEl: el(), pipelineStatus: el(), t: key => key,
        parseInWorker, waitForRetry: wait, primaryParse: {}, comparison: null,
        imageData: previous, canvas: {}, offscreenCanvas: {}, offscreenCtx: {},
        Uint8ClampedArray, ImageData: function () {}, infoType: {}, infoWidth: {}, infoHeight: {},
        selectedPixel: { x: 0, y: 0 }, pixelLocked: true, updatePixelInfo() {}, updateLockButton() {}, fitImageToView() {}, requestRender() {},
        document: {
            getElementById: id => { if (!els.has(id)) els.set(id, el()); return els.get(id); },
            createElement: () => ({ getContext: () => ({ putImageData() {} }) }),
        },
        console: { error() {} },
    };
    vm.createContext(c);
    for (const name of ['setPipelineLoaded', 'updateRawVisibility', 'setLoadState', 'invalidateImage', 'handlePpmUri']) {
        const code = source.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\n\\}`));
        if (code) vm.runInContext(ts.transpile(code[0]), c);
    }
    return { c, previous, els };
}

function pixels(value) {
    return { width: 1, height: 1, ppmType: 'P6', pixels: new Uint8Array([value, 2, 3, 255]) };
}

test('incomplete input retries then publishes a new frame without unlocking the pixel', async () => {
    let attempts = 0;
    const { c, previous, els } = makeHarness(async () => {
        if (++attempts < 3) throw Object.assign(new Error('truncated'), { retryable: true });
        return pixels(42);
    }, async () => {
        assert.equal(c.imageData, previous);
        assert.equal(c.loadingEl.attributes['data-i18n'], 'refreshingPrevious');
        assert.equal(els.get('btn-copy').disabled, true);
        assert.equal(els.get('btn-save').disabled, true);
    });
    await c.handlePpmUri('file', 'image.ppm');
    assert.equal(attempts, 3);
    assert.equal(c.imageData.pixels[0], 42);
    assert.equal(c.pixelLocked, true);
    assert.equal(els.get('btn-copy').disabled, false);
    assert.equal(els.get('btn-save').disabled, false);
});

test('refresh hides raw samples from stale frame then publishes exact new buffer', async () => {
    let resolve;
    const { c, previous, els } = makeHarness(() => new Promise(r => { resolve = r; }));
    previous.maxVal = 65535;
    previous.sourceBytes = Uint8Array.of(0x80,0,0,1,0xff,0xff);
    c.setLoadState('loaded');
    assert.equal(els.get('raw-pixel').hidden, false);
    const refresh = c.handlePpmUri('file', 'image.ppm');
    assert.equal(els.get('raw-pixel').hidden, true);
    assert.equal(els.get('btn-copy').disabled, true);
    const next = {...pixels(127),maxVal:65535,sourceBytes:Uint8Array.of(0x80,1,0,1,0xff,0xff)};
    resolve(next);
    await refresh;
    assert.equal(els.get('raw-pixel').hidden, false);
    assert.equal(c.imageData.sourceBytes, next.sourceBytes);
    assert.equal(els.get('info-maxval').textContent, '65535');
});

test('permanent failure keeps the old image, labels it stale and disables its actions', async () => {
    let attempts = 0;
    const { c, previous, els } = makeHarness(async () => {
        attempts++;
        throw new Error('invalid format');
    });
    await c.handlePpmUri('file', 'image.ppm');
    assert.equal(attempts, 1);
    assert.equal(c.imageData, previous);
    assert.match(c.loadingEl.textContent, /previousFrameError.*invalid format/);
    assert.equal(els.get('btn-copy').disabled, true);
    assert.equal(els.get('btn-save').disabled, true);
});

test('new file generation wins over a delayed retry of the old generation', async () => {
    let unblock;
    let enterRetry;
    const retryStarted = new Promise(resolve => { enterRetry = resolve; });
    let attempts = 0;
    const { c } = makeHarness(async uri => {
        if (uri === 'old') {
            attempts++;
            throw Object.assign(new Error('truncated'), { retryable: true });
        }
        return pixels(99);
    }, () => new Promise(resolve => { unblock = resolve; enterRetry(); }));
    const old = c.handlePpmUri('old', 'image.ppm');
    await retryStarted;
    await c.handlePpmUri('new', 'image.ppm');
    unblock();
    await old;
    assert.equal(attempts, 1);
    assert.equal(c.imageData.pixels[0], 99);
});

test('a permanently incomplete file retries exactly twice and stays stale', async () => {
    let attempts = 0;
    const delays = [];
    const { c, previous, els } = makeHarness(async () => {
        attempts++;
        throw Object.assign(new Error('still truncated'), { retryable: true });
    }, async delay => { delays.push(delay); });
    await c.handlePpmUri('file', 'image.ppm');
    assert.equal(attempts, 3);
    assert.deepEqual(delays, [150, 350]);
    assert.equal(c.imageData, previous);
    assert.equal(els.get('btn-save').disabled, true);
});

test('file invalidation cancels work and disables stale image actions immediately', () => {
    const { c, previous, els } = makeHarness(async () => pixels(42));
    let cancelled = false;
    let aborted = false;
    c.primaryParse.cancel = () => { cancelled = true; };
    c.primaryParse.controller = { abort() { aborted = true; } };
    c.invalidateImage();
    assert.equal(c.loadVersion, 1);
    assert.equal(cancelled, true);
    assert.equal(aborted, true);
    assert.equal(c.imageData, previous);
    assert.equal(els.get('btn-copy').disabled, true);
    assert.equal(els.get('btn-save').disabled, true);
});
