const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const projectRoot = path.resolve(__dirname, '..');
const extensionSource = fs.readFileSync(path.join(projectRoot, 'src', 'extension.ts'), 'utf8');
const webviewSource = fs.readFileSync(path.join(projectRoot, 'src', 'webview', 'main.ts'), 'utf8');

test('language selection is shared from extension storage with each new webview', () => {
    assert.match(extensionSource, /context\.globalState\.get<Lang>\(LANGUAGE_STORAGE_KEY\)/);
    assert.match(extensionSource, /case 'setLanguage':/);
    assert.match(extensionSource, /context\.globalState\.update\(LANGUAGE_STORAGE_KEY, language\)/);
    assert.match(extensionSource, /type: 'language'/);
    assert.match(webviewSource, /case 'language':/);
    assert.match(webviewSource, /type: 'setLanguage', language/);
});
