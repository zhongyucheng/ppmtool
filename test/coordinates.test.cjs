const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const test = require('node:test');
const vm = require('node:vm');

function loadCoordinates() {
    const file = path.join(__dirname, '../src/webview/coordinates.ts');
    assert.ok(fs.existsSync(file), 'coordinate conversion module must exist');
    const module = { exports: {} };
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, { exports: module.exports });
    return module.exports;
}

test('all five origins and both independent axis signs transform pixel coordinates', () => {
    const { transformCoordinates } = loadCoordinates();
    const fixtures = [
        ['top-left', 2, 1], ['top-right', -4, 1],
        ['bottom-left', 2, -3], ['bottom-right', -4, -3], ['center', -1, -1],
    ];
    for (const [origin, x, y] of fixtures) {
        for (const xDirection of [1, -1]) {
            for (const yDirection of [1, -1]) {
                const actual = transformCoordinates({ x: 2, y: 1 }, 7, 5, { origin, xDirection, yDirection });
                assert.equal(actual.x, x * xDirection);
                assert.equal(actual.y, y * yDirection);
            }
        }
    }
});

test('even image centers use half pixels and one-pixel images have a zero origin', () => {
    const { transformCoordinates } = loadCoordinates();
    const settings = { origin: 'center', xDirection: 1, yDirection: -1 };
    const even = transformCoordinates({ x: 1, y: 1 }, 4, 2, settings);
    assert.equal(even.x, -0.5);
    assert.equal(even.y, -0.5);
    const single = transformCoordinates({ x: 0, y: 0 }, 1, 1, settings);
    assert.equal(single.x, 0);
    assert.ok(single.y === 0);
});

test('missing or invalid persisted settings restore compatible defaults', () => {
    const { normalizeCoordinateSettings } = loadCoordinates();
    for (const input of [undefined, null, 'bad', {}, { origin: 'bad', xDirection: 0, yDirection: 'up' }]) {
        const settings = normalizeCoordinateSettings(input);
        assert.equal(settings.origin, 'top-left');
        assert.equal(settings.xDirection, 1);
        assert.equal(settings.yDirection, 1);
    }
    const settings = normalizeCoordinateSettings({ origin: 'bottom-right', xDirection: -1, yDirection: -1 });
    assert.equal(settings.origin, 'bottom-right');
    assert.equal(settings.xDirection, -1);
    assert.equal(settings.yDirection, -1);
});


test('extension saves coordinate settings and restores them in a newly created preview', async () => {
    const coordinates = loadCoordinates();
    const stored = new Map();
    let provider;
    const disposable = { dispose() {} };
    const uri = { fsPath: 'D:/image.ppm', path: '/image.ppm', with() { return this; } };
    const vscode = {
        EventEmitter: class { event = () => disposable; },
        Uri: { file: () => uri, joinPath: () => uri },
        RelativePattern: class {},
        window: { registerCustomEditorProvider: (_id, value) => { provider = value; return disposable; } },
        commands: { registerCommand: () => disposable },
        workspace: {
            fs: { stat: async () => ({ size: 32 }) },
            createFileSystemWatcher: () => ({ ...disposable, onDidCreate: () => ({ dispose() {} }), onDidChange: () => disposable, onDidDelete: () => disposable }),
        },
    };
    const extension = { exports: {} };
    const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/extension.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, {
        exports: extension.exports, Buffer,
        require: name => name === 'vscode' ? vscode : name === 'path' ? path : coordinates,
    });
    const context = {
        subscriptions: [], extensionUri: uri,
        globalState: { get: key => stored.get(key), update: async (key, value) => stored.set(key, value) },
    };
    async function openPreview() {
        extension.exports.activate(context);
        let receive;
        const messages = [];
        await provider.resolveCustomEditor({ uri }, {
            webview: {
                asWebviewUri: () => ({ toString: () => 'preview-resource' }),
                onDidReceiveMessage: handler => receive = handler,
                postMessage: async message => messages.push(message),
            },
            onDidDispose() {},
        });
        return { receive: message => receive(message), messages };
    }
    const first = await openPreview();
    await first.receive({ type: 'ready' });
    assert.equal(first.messages.find(m => m.type === 'coordinates')?.settings.origin, 'top-left');
    await first.receive({ type: 'setCoordinates', settings: { origin: 'center', xDirection: -1, yDirection: -1 } });
    const second = await openPreview();
    await second.receive({ type: 'ready' });
    const restored = second.messages.find(m => m.type === 'coordinates').settings;
    assert.equal(restored.origin, 'center');
    assert.equal(restored.xDirection, -1);
    assert.equal(restored.yDirection, -1);
});

test('display and clipboard use transformed coordinates while RGB uses the original pixel', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/webview/main.ts'), 'utf8');
    const display = source.slice(source.indexOf('function updateCoordinateDisplay()'), source.indexOf('function applyCoordinateSettings'));
    const controls = source.slice(source.indexOf('function setupPanelControls('), source.indexOf('function setPipelineLoaded'));
    const elements = new Map();
    const rawSampleExports = {};
    new Function('exports', ts.transpile(fs.readFileSync(path.join(__dirname, '../src/webview/rawSamples.ts'), 'utf8'), {module: ts.ModuleKind.CommonJS}))(rawSampleExports);
    let copied;
    const pixels = new Uint8ClampedArray(4 * 4 * 4);
    pixels.set([21, 42, 63, 255], (1 * 4 + 2) * 4);
    const context = {
        ...loadCoordinates(),
        ...rawSampleExports,
        selectedPixel: { x: 2, y: 1 },
        imageData: { width: 4, height: 4, maxVal: 255, pixels },
        coordinateSettings: { origin: 'bottom-right', xDirection: -1, yDirection: -1 },
        pixelX: {}, pixelY: {},
        document: { getElementById: id => {
            if (!elements.has(id)) elements.set(id, { addEventListener: (_name, fn) => elements.get(id).click = fn });
            return elements.get(id);
        } },
        navigator: { clipboard: { writeText: async text => copied = text } },
        showToast() {}, t: key => key,
    };
    const code = ts.transpileModule(`${display}\n${controls}`, {}).outputText;
    vm.runInNewContext(`${code}; updateCoordinateDisplay(); setupPanelControls({});`, context);
    assert.equal(context.pixelX.textContent, '1');
    assert.equal(context.pixelY.textContent, '2');
    elements.get('btn-copy').click();
    assert.match(copied, /Position: \(1, 2\)/);
    assert.match(copied, /RGB: \(21, 42, 63\)/);
});
