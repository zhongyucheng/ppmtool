const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const test = require('node:test');
const source = fs.readFileSync('src/webview/main.ts', 'utf8');
function runFunction(name, context) {
 const code = source.match(new RegExp(`function ${name}\\([^]*?\\n\\}`))[0];
 vm.runInNewContext(ts.transpile(code), context);
}
test('100% preserves the image point at the viewport center', () => {
 const handlers = {};
 const c = { document: { getElementById: id => ({addEventListener: (_, fn) => handlers[id] = fn}) }, imageData: {}, canvas: {width:800,height:600}, paneWidth:()=>800, scale:2,offsetX:100,offsetY:50,updateScaleDisplay(){},requestRender(){} };
 runFunction('setupPanelControls', c);
 vm.runInNewContext('setupPanelControls({})', c);
 handlers['btn-actual-size']();
 assert.equal(c.scale,1); assert.equal(c.offsetX,250); assert.equal(c.offsetY,175);
});
test('locking holds the sampled pixel and can be released', () => {
 const c = {pixelLocked:false,selectedPixel:null,updatePixelInfo(x,y){c.selectedPixel={x,y};},updateLockButton(){},requestRender(){}};
 runFunction('togglePixelLock', c);
 vm.runInNewContext('togglePixelLock(3, 4)', c);
 assert.equal(c.pixelLocked,true); assert.equal(c.selectedPixel.x,3);
 vm.runInNewContext('togglePixelLock(9, 9)', c);
 assert.equal(c.pixelLocked,false); assert.equal(c.selectedPixel.x,3);
});
test('refresh retains scale, pan and locked sample while updating pixels', async () => {
 const pixels = new Uint8Array([50,60,70,255]);
 const c = {comparison:null, loadVersion:0,loadingEl:{textContent:'',classList:{remove(){},add(){}}},t:k=>k,setPipelineLoaded(){},parseInWorker:async()=>({width:1,height:1,ppmType:"P6",maxVal:255,pixels}), loadWasm:async()=>({parse_ppm:()=>({width:1,height:1,ppm_type:'P6',max_val:255,take_pixels:()=>pixels,free(){}})}),fetch:async()=>({ok:true,headers:{get:()=>4},arrayBuffer:async()=>new ArrayBuffer(4)}),MAX_PPM_FILE_BYTES:100,Uint8Array,Uint8ClampedArray,ImageData:function(){},imageData:{width:1,height:1},scale:3,offsetX:12,offsetY:34,selectedPixel:{x:0,y:0},pixelLocked:true,document:{getElementById:()=>({}),createElement:()=>({getContext:()=>({putImageData(){}})})},infoType:{},infoWidth:{},infoHeight:{},fitImageToView(){throw Error('refresh must not fit');},updatePixelInfo(x,y,p){assert.equal(p.x,0);},updateLockButton(){},requestRender(){}};
 const fn=source.match(/async function handlePpmUri\([^]*?\n\}/)[0];
 c.setLoadState=()=>{};
 vm.runInNewContext(ts.transpile(fn),c);
 await vm.runInNewContext("handlePpmUri('file', 'test.ppm')",c);
 assert.equal(c.scale,3); assert.equal(c.offsetX,12); assert.equal(c.offsetY,34);
 assert.equal(c.pixelLocked,true); assert.equal(c.imageData.pixels[0],50);
});


test('same-pixel hover skips redraw but a new frame resamples the retained pixel', () => {
 const preview = { clears: 0, draws: 0, clearRect(){ this.clears++; }, drawImage(){ this.draws++; }, strokeRect(){} };
 const c = { comparison:null, selectedPixel:null, pixelLocked:false, imageData:{width:2,maxVal:255,pixels:[1,2,3,255,4,5,6,255]},
  screenToImage:x=>x<0?null:{x:Math.floor(x/10),y:0}, updateCoordinateDisplay(){},
  pixelX:{},pixelY:{},pixelR:{},pixelG:{},pixelB:{},colorSwatch:{style:{}},
  pixelPreview:{getContext:()=>preview},offscreenCanvas:{} };
 runFunction('updatePixelInfo', c);
 const run = js => vm.runInNewContext(js,c);
 run('updatePixelInfo(1, 0); for(let x=2;x<10;x++) updatePixelInfo(x, 0)');
 assert.equal(preview.draws,1);
 run('pixelLocked = true; updatePixelInfo(11, 0)');
 assert.equal(preview.draws,1);
 assert.equal(c.pixelR.textContent,'1');
 c.imageData.pixels[0] = 90;
 run('updatePixelInfo(-1, -1, selectedPixel)');
 assert.equal(c.pixelR.textContent,'90');
 assert.equal(preview.draws,2);
 run('pixelLocked = false; updatePixelInfo(11, 0); updatePixelInfo(-1, 0); updatePixelInfo(-2, 0)');
 assert.equal(preview.draws,3);
 assert.equal(preview.clears,4);
});

test('PNG export selects straight alpha encoding for A, but keeps the opaque canvas path', async () => {
 const handlers = {}, posts = [], calls = [];
 const pixels = new Uint8ClampedArray([17,91,201,1]);
 const c = {
  document:{getElementById:id=>({addEventListener:(_,fn)=>handlers[id]=fn})},
  loadVersion:1,imageData:{ppmType:'P7',rasterDepth:4,width:1,height:1,pixels},
  offscreenCanvas:{toBlob:cb=>{calls.push('canvas');cb({size:10});}},
  encodeStraightRgbaPng:async(w,h,p,limit,current)=>{calls.push([w,h,p,limit,current()]);return {size:10};},
  FileReader:class { readAsDataURL(){this.result='data:image/png;base64,AAAA';this.onload();}},
  showToast(){throw Error('unexpected toast');}
 };
 runFunction('setupPanelControls',c);
 c.setupPanelControls({postMessage:m=>posts.push(m)});
 await handlers['btn-save']();
 assert.equal(calls.length,1);
 assert.deepEqual(Array.from(calls[0]),[1,1,pixels,128*1024*1024,true]);
 assert.equal(posts[0].type,'savePng');
 assert.equal(posts[0].data,'AAAA');
 c.imageData={ppmType:'P6',width:1,height:1,pixels};
 await handlers['btn-save']();
 assert.equal(calls[1],'canvas');
 assert.equal(posts.length,2);
});

test('PNG export drops a previous generation during encoding or Base64 conversion', async () => {
 const handlers={}, posts=[];
 let resolve, lastReader;
 const c={
  document:{getElementById:id=>({addEventListener:(_,fn)=>handlers[id]=fn})},
  loadVersion:1,imageData:{ppmType:'P7',rasterDepth:2,width:1,height:1,pixels:new Uint8ClampedArray(4)},
  offscreenCanvas:{},encodeStraightRgbaPng:()=>new Promise(r=>{resolve=r;}),
  FileReader:class {constructor(){lastReader=this}readAsDataURL(){this.result='data:image/png;base64,AAAA';}},
  showToast(){throw Error('unexpected toast');}
 };
 runFunction('setupPanelControls',c);c.setupPanelControls({postMessage:m=>posts.push(m)});
 const pending=handlers['btn-save']();c.loadVersion++;resolve({size:10});await pending;
 assert.equal(lastReader,undefined);
 const retry=handlers['btn-save']();resolve({size:10});await retry;
 c.loadVersion++;lastReader.onload();
 assert.equal(posts.length,0);
});
