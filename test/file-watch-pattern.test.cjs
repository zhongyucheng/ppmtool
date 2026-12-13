const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = readFileSync('src/extension.ts', 'utf8');

function watchPattern(filename) {
    let watched;
    let provider;
    const uri = {
        scheme: 'vscode-remote',
        authority: 'ssh-remote+test-host',
        path: '/work/maps/' + filename,
        with(change) { return { ...this, ...change }; },
    };
    const watcher = {
        onDidChange() {}, onDidCreate() {}, onDidDelete() {},
    };
    const vscode = {
        EventEmitter: class {},
        window: { registerCustomEditorProvider(_id, value) { provider = value; } },
        commands: { registerCommand() {} },
        RelativePattern: class {
            constructor(base, pattern) { this.base = base; this.pattern = pattern; }
        },
        workspace: {
            createFileSystemWatcher(pattern) { watched = pattern; return watcher; },
        },
    };
    const modules = { vscode, './webview/coordinates': {} };
    const context = { require: name => modules[name] ?? require(name), exports: {} };
    vm.createContext(context);
    vm.runInContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS }), context);
    context.exports.activate({ extensionUri: {}, subscriptions: [] });
    provider.getHtmlContent = () => '';
    return provider.resolveCustomEditor({ uri }, {
        webview: { onDidReceiveMessage() {} }, onDidDispose() {},
    }).then(() => watched);
}

test('watches bracketed map names literally without changing the remote URI', async () => {
    const { base, pattern } = await watchPattern('map[floor1].ppm');
    assert.equal(pattern, 'map[[]floor1[]].ppm');
    assert.equal(base.path, '/work/maps');
    assert.equal(base.scheme, 'vscode-remote');
    assert.equal(base.authority, 'ssh-remote+test-host');
});

test('keeps a plain filename as a non-recursive exact watch', async () => {
    assert.equal((await watchPattern('普通图.ppm')).pattern, '普通图.ppm');
});

test('escapes wildcard and alternation characters without widening the watch', async () => {
    assert.equal((await watchPattern('map{left,right}?*.ppm')).pattern, 'map[{]left,right[}][?][*].ppm');
});
