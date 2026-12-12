const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '../src/webview/main.ts'), 'utf8');

test('canvas resizing uses the remaining layout area and keeps the image centered', () => {
    const resizeFunction = source.match(/function resizeCanvas\(\) \{[\s\S]*?\n\}/)[0];
    const context = {
        canvas: { width: 800, height: 600, clientWidth: 400, clientHeight: 360 },
        comparison: null,
        paneWidth() { return 800; },
        offsetX: 200,
        offsetY: 180,
    };
    vm.runInNewContext(`${resizeFunction}; resizeCanvas();`, context);
    assert.equal(context.canvas.width, 400);
    assert.equal(context.canvas.height, 360);
    assert.equal(context.offsetX, 0);
    assert.equal(context.offsetY, 60);
    context.paneWidth = () => 400;
    vm.runInNewContext(`${resizeFunction}; resizeCanvas();`, context);
    assert.equal(context.offsetX, 0);
    assert.equal(context.offsetY, 60);
});
