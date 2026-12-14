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
