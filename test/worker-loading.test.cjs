const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
test('worker transfers decoded pixels and frees WASM objects even on transfer failure', async () => {
 for (const fail of [false,true]) {
  let freed=0; const messages=[]; const pixels=new Uint8Array([1,2,3,255]);
  const wasm={default:async()=>{},parse_ppm:()=>({width:1,height:1,ppm_type:'P6',max_val:255,take_pixels:()=>pixels,free(){freed++;}})};
  const self={postMessage(data,transfer){if(fail && !data.error) throw Error('transfer failed'); messages.push({data,transfer});}};
  let code=fs.readFileSync('src/webview/worker.ts','utf8').replace(/^import .*?;\r?\n/, 'const { default: initWasm, parse_ppm } = mockedWasm;\n');
  vm.runInNewContext(ts.transpile(code),{self,mockedWasm:wasm,Uint8Array,fetch:async()=>({ok:true,headers:{get:()=>4},arrayBuffer:async()=>new ArrayBuffer(4)})});
  await self.onmessage({data:{bytes:new ArrayBuffer(4),wasmBytes:new ArrayBuffer(4)}});
  assert.equal(freed,1);
  if(fail) assert.match(messages[0].data.error,/transfer failed/);
  else {assert.equal(messages[0].data.width,1);assert.equal(messages[0].transfer[0],pixels.buffer);}
 }
});
test('new parse cancels old worker, rejects pending promise and releases blob URLs',async()=>{
 const source=fs.readFileSync('src/webview/main.ts','utf8');
 const workers=[];let revoked=0;
 const c={workerSource:'code',wasmBytes:new ArrayBuffer(4),fetch:async()=>({ok:true,headers:{get:()=>4},arrayBuffer:async()=>new ArrayBuffer(4)}),primaryParse:{},AbortController,Blob,URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){revoked++;}},Worker:class {constructor(){workers.push(this);}terminate(){this.stopped=true;}postMessage(){}},window:{__WASM_JS_URL__:'wasm'},MAX_PPM_FILE_BYTES:100};
 vm.runInNewContext(ts.transpile(source.match(/async function parseInWorker\([^]*?\n\}/)[0]),c);
 const first=vm.runInNewContext("parseInWorker('first')",c);
 const rejected=assert.rejects(first,/Cancelled/);
 await new Promise(setImmediate);
 const second=vm.runInNewContext("parseInWorker('second')",c);
 await new Promise(setImmediate);
 workers[1].onmessage({data:{width:1}});
 await rejected;assert.equal((await second).width,1);assert.equal(workers[0].stopped,true);assert.equal(revoked,2);
});

test('worker marks a short raster as retryable, but not an invalid format', async () => {
    const code = fs.readFileSync('src/webview/worker.ts', 'utf8')
        .replace(/^import .*?;\r?\n/, 'const { default: initWasm, parse_ppm } = mockedWasm;\n');
    for (const [error, expected] of [
        ['Insufficient binary data: expected 3, got 1', true],
        ['Invalid pixel value: cannot parse integer from empty string', true],
        ['Unsupported PPM format: P5', false],
    ]) {
        const messages = [];
        const mockedWasm = { default: async () => {}, parse_ppm() { throw error; } };
        const self = { postMessage(message) { messages.push(message); } };
        vm.runInNewContext(ts.transpile(code), {
            self, mockedWasm, Uint8Array,
            fetch: async () => ({ ok: true, headers: { get: () => 4 }, arrayBuffer: async () => new ArrayBuffer(4) }),
        });
        await self.onmessage({ data: { bytes: new ArrayBuffer(4), wasmBytes: new ArrayBuffer(4) } });
        assert.equal(messages[0].retryable, expected, error);
    }
});


test('maxval other than 255 returns the original raster buffer and only sparse offsets', async () => {
    const wasmBytes = new ArrayBuffer(4);
    const bytes = new ArrayBuffer(32);
    const pixels = Uint8Array.of(127,0,255,255);
    const rawOffsets = Uint32Array.of(13);
    const mockedWasm = { default: async () => {}, parse_ppm(input) {
        assert.equal(input.buffer,bytes);
        return { width:1,height:1,ppm_type:'P3',max_val:65535,raster_offset:13,
            take_pixels:()=>pixels,take_raw_offsets:()=>rawOffsets,free(){} };
    } };
    const self = { postMessage(data,transfer) {
        assert.equal(data.sourceBytes.buffer, bytes);
        assert.equal(data.rasterOffset,13);
        assert.equal(data.rawOffsets,rawOffsets);
        assert.equal(transfer.length,3);
        assert.equal(transfer[0],pixels.buffer);
        assert.equal(transfer[1],bytes);
        assert.equal(transfer[2],rawOffsets.buffer);
    } };
    const code=fs.readFileSync('src/webview/worker.ts','utf8')
        .replace(/^import .*?;\r?\n/, 'const { default: initWasm, parse_ppm } = mockedWasm;\n');
    vm.runInNewContext(ts.transpile(code),{self,mockedWasm,Uint8Array});
    await self.onmessage({data:{bytes,wasmBytes}});
});
