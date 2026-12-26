import { encodeStraightRgbaPng } from './pngExport';
import { normalizeCoordinateSettings, transformCoordinates } from './coordinates';
import { formatClipboardPixel, rawDelta, readRawAlpha, readRawRgb, type SampleImage } from './rawSamples';

// PPM Preview Webview - Main Logic
// Handles WASM loading, Canvas rendering, zoom/pan, crosshair, pixel info, i18n, and compact inspector

interface PpmImageData extends SampleImage {
    pixels: Uint8ClampedArray;
}

// ===== i18n Translations =====
type Lang = 'zh' | 'en';

const translations: Record<Lang, Record<string, string>> = {
    en: {
        compare: 'Compare Netpbm…', closeComparison: 'Close comparison', comparisonLoading: 'Loading comparison…', comparisonError: 'Could not load comparison', comparisonSize: 'Comparison requires the same pixel dimensions as the original.',
        coordinates: 'Coordinate system', origin: 'Origin',
        topLeft: 'Top left', topRight: 'Top right', bottomLeft: 'Bottom left', bottomRight: 'Bottom right', center: 'Center',
        xPositive: 'Positive X', yPositive: 'Positive Y', right: 'Right →', left: 'Left ←', down: 'Down ↓', up: 'Up ↑',
        coordinateHint: 'Automatically saved for all images. Even-sized centers use half-pixel coordinates.',
        coordinateSaveError: 'Failed to save coordinate settings. Please try again.',

        details: 'Details',
        copyShort: 'Copy pixel',
        saveShort: 'Export PNG',
        imageInfo: 'Image Info',
        type: 'Type:',
        displayRgb: 'Display RGB', rawRgb: 'Raw RGB', comparisonDisplayRgb: 'B Display RGB', comparisonRawRgb: 'B Raw RGB', differentMaxval: 'Different Maxval; no raw Δ',
        width: 'Width:',
        height: 'Height:',
        scale: 'Scale:',
        mousePixel: 'Mouse Pixel',
        exportFailed: 'PNG export failed or exceeds 128 MiB', reset: 'Fit', lock: 'Lock pixel', unlock: 'Unlock pixel',
        copyToClipboard: 'Copy to Clipboard',
        saveAsPng: 'Save as PNG',
        loading: 'Loading PPM Preview...',
        refreshingPrevious: 'Refreshing… showing the previous frame',
        previousFrameError: 'Refresh failed; showing the previous frame',
        imageLoadError: 'Could not load the image',
        fileMissing: 'File no longer exists',
        modelLoaded: 'Model loaded',
        scaleLabel: 'Scale',
        magnifiedPreview: 'Pixel preview',
        zoomControls: 'Zoom Controls',
        pipeline: 'Processing Pipeline',
        loadImage: 'Load image',
        pixelAnalysis: 'Pixel analysis',
        featureExtract: 'Feature extract',
        aiEnhance: 'AI enhance',
        done: 'Done',
        pipelineIdle: 'Waiting',
        pipelineLoaded: 'Loaded successfully',
        noPixelSelected: 'No pixel selected',
        copiedToClipboard: 'Copied to clipboard!',
        failedToCopy: 'Failed to copy',
    },
    zh: {
        compare: '对比 Netpbm…', closeComparison: '关闭对比', comparisonLoading: '正在加载对比图…', comparisonError: '无法加载对比图', comparisonSize: '对比图须与原图像素尺寸一致。',
        coordinates: '坐标参考系', origin: '参考原点',
        topLeft: '左上角', topRight: '右上角', bottomLeft: '左下角', bottomRight: '右下角', center: '中心',
        xPositive: 'X 正方向', yPositive: 'Y 正方向', right: '向右 →', left: '向左 ←', down: '向下 ↓', up: '向上 ↑',
        coordinateHint: '自动保存，适用于所有图片。偶数尺寸的中心坐标含半像素。',
        coordinateSaveError: '坐标配置保存失败，请重试。',

        details: '详情',
        copyShort: '复制像素',
        saveShort: '导出 PNG',
        imageInfo: '图像信息',
        type: '类型:',
        displayRgb: '显示 RGB', rawRgb: '原始 RGB', comparisonDisplayRgb: 'B 显示 RGB', comparisonRawRgb: 'B 原始 RGB', differentMaxval: 'Maxval 不同，不计算原始差值',
        width: '宽度:',
        height: '高度:',
        scale: '缩放:',
        mousePixel: '像素坐标',
        exportFailed: 'PNG 导出失败或超过 128 MiB', reset: '适应窗口', lock: '锁定像素', unlock: '解锁像素',
        copyToClipboard: '复制到剪贴板',
        saveAsPng: '保存为 PNG',
        loading: '正在加载 PPM 预览...',
        refreshingPrevious: '正在刷新… 当前显示上一帧',
        previousFrameError: '刷新失败，当前显示上一帧',
        imageLoadError: '无法加载图像',
        fileMissing: '文件已不存在',
        modelLoaded: '模型已加载',
        scaleLabel: '缩放',
        magnifiedPreview: '像素放大预览',
        zoomControls: '缩放控制',
        pipeline: '处理流水线',
        loadImage: '加载图像',
        pixelAnalysis: '像素分析',
        featureExtract: '特征提取',
        aiEnhance: 'AI增强',
        done: '完成',
        pipelineIdle: '等待加载',
        pipelineLoaded: '加载成功',
        noPixelSelected: '未选择像素',
        copiedToClipboard: '已复制到剪贴板!',
        failedToCopy: '复制失败',
    },
};

let currentLang: Lang = 'zh';
let coordinateSettings = normalizeCoordinateSettings(undefined);

function t(key: string): string {
    return translations[currentLang][key] ?? key;
}

function applyTranslations() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n')!;
        const detail = el.getAttribute('data-error-detail');
        const detailKey = el.getAttribute('data-error-key');
        el.textContent = t(key) + (detailKey ? `: ${t(detailKey)}` : detail ? `: ${detail}` : '');
    });
}

function setLanguage(lang: Lang) {
    currentLang = lang;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    applyTranslations();
    if (comparison) updateComparisonSample(selectedPixel);
    // Update toggle button states
    document.querySelectorAll('.lang-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-lang') === lang);
    });
}

// ===== State =====
let imageData: PpmImageData | null = null;
let scale = 1.0;
let offsetX = 0;
let offsetY = 0;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragOffsetX = 0;
let dragOffsetY = 0;
let mouseX = -1;
let mouseY = -1;
let selectedPixel: { x: number; y: number } | null = null;
let pixelLocked = false;
let needsRender = false;
interface ParseSlot {
    controller?: AbortController;
    cancel?: () => void;
}
const primaryParse: ParseSlot = {};
const comparisonParse: ParseSlot = {};
let comparisonVersion = 0;
let comparison: { data: PpmImageData; frame: HTMLCanvasElement } | null = null;
let workerSource: string | null = null;
let wasmBytes: ArrayBuffer | null = null;
let loadVersion = 0;
const MAX_PPM_FILE_BYTES = 256 * 1024 * 1024;

const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { alpha: false })!;
const loadingEl = document.getElementById('loading')!;

// Info panel elements
const infoType = document.getElementById('info-type')!;
const infoWidth = document.getElementById('info-width')!;
const infoHeight = document.getElementById('info-height')!;
const infoScale = document.getElementById('info-scale')!;
const pixelX = document.getElementById('pixel-x')!;
const pixelY = document.getElementById('pixel-y')!;
const pixelR = document.getElementById('pixel-r')!;
const pixelG = document.getElementById('pixel-g')!;
const pixelB = document.getElementById('pixel-b')!;
const colorSwatch = document.getElementById('color-swatch') as HTMLElement;
const pixelPreview = document.getElementById('pixel-preview') as HTMLCanvasElement;
const pipelineStatus = document.getElementById('pipeline-status')!;

// Offscreen canvas for pre-rendered image
let offscreenCanvas: HTMLCanvasElement | null = null;

// ===== Initialize =====
async function init() {
    resizeCanvas();
    window.addEventListener('resize', () => {
        resizeCanvas();
        requestRender();
    });

    // Listen for messages from extension
    const vscode = acquireVsCodeApi();
    window.addEventListener('message', (event) => {
        const message = event.data;
        switch (message.type) {
            case 'ppmUri':
                void handlePpmUri(message.uri, message.fileName);
                break;
            case 'fileChanging':
                invalidateImage();
                break;
            case 'language':
                if (message.language === 'zh' || message.language === 'en') {
                    setLanguage(message.language);
                }
                break;
            case 'coordinates':
                applyCoordinateSettings(message.settings);
                vscode.setState({ ...vscode.getState(), coordinates: coordinateSettings });
                break;
            case 'coordinateSaveError':
                showToast(t('coordinateSaveError'));
                break;
            case 'error':
                invalidateImage();
                setLoadState('error', message.message, message.reason === 'missing' ? 'fileMissing' : undefined);
                break;
        }
    });

    // Tell extension we're ready
    vscode.postMessage({ type: 'ready' });

    // Setup event listeners
    setupCanvasEvents();
    setupPanelControls(vscode);
    setupComparison();
    setupLanguageToggle(vscode);
    setupCoordinateSettings(vscode);
    // Observe the available canvas area as the toolbar wraps or details open.
    new ResizeObserver(() => {
        resizeCanvas();
        requestRender();
    }).observe(canvas);

    // VS Code restores webview state when this page is recreated, so retain
    // the user's last language instead of falling back to Chinese on reload.
    const savedLanguage = (vscode.getState() as { language?: unknown } | undefined)?.language;
    if (savedLanguage === 'zh' || savedLanguage === 'en') {
        currentLang = savedLanguage;
    }
    setLanguage(currentLang);
    applyCoordinateSettings(vscode.getState()?.coordinates);
    setLoadState('loading');

    // Start render loop
    requestRender();
}

// ===== Canvas Sizing =====
function resizeCanvas() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    offsetX += ((comparison ? Math.floor(width / 2) : width) - paneWidth()) / 2;
    offsetY += (height - canvas.height) / 2;
    canvas.width = width;
    canvas.height = height;
}

// ===== PPM Loading =====
function setLoadState(state: 'loading' | 'loaded' | 'error', detail = '', detailKey = '') {
    const loaded = state === 'loaded';
    const key = state === 'loading' ? (imageData ? 'refreshingPrevious' : 'loading')
        : state === 'error' ? (imageData ? 'previousFrameError' : 'imageLoadError') : 'pipelineLoaded';
    loadingEl.setAttribute('data-i18n', key);
    loadingEl.setAttribute('data-error-detail', detail);
    loadingEl.setAttribute('data-error-key', detailKey);
    loadingEl.textContent = t(key) + (detailKey ? `: ${t(detailKey)}` : detail ? `: ${detail}` : '');
    if (loaded) loadingEl.classList.add('hidden');
    else loadingEl.classList.remove('hidden');
    (document.getElementById('btn-copy') as HTMLButtonElement).disabled = !loaded;
    (document.getElementById('btn-save') as HTMLButtonElement).disabled = !loaded;
    setPipelineLoaded(loaded);
    document.getElementById('comparison-rgb')!.hidden = !loaded || !comparison;
    updateRawVisibility(loaded);
    (document.getElementById('btn-compare') as HTMLButtonElement).disabled = !loaded;
}

function invalidateImage() {
    ++loadVersion;
    primaryParse.cancel?.();
    primaryParse.controller?.abort();
    setLoadState('loading');
}

function waitForRetry(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function handlePpmUri(uri: string, fileName: string) {
    const requestVersion = ++loadVersion;
    setLoadState('loading');

    const retryDelays = [150, 350];
    let parsed: PpmImageData;
    for (let attempt = 0; ; attempt++) {
        try {
            parsed = await parseInWorker(uri);
            break;
        } catch (err: unknown) {
            if (requestVersion !== loadVersion) return;
            if ((err as { retryable?: boolean } | null)?.retryable && attempt < retryDelays.length) {
                await waitForRetry(retryDelays[attempt]);
                if (requestVersion !== loadVersion) return;
                continue;
            }
            setLoadState('error', err instanceof Error ? err.message : String(err));
            return;
        }
    }
    if (requestVersion !== loadVersion) return;

    try {
        const hadImage = imageData !== null;
        const pixels = new Uint8ClampedArray(parsed.pixels.buffer as ArrayBuffer, parsed.pixels.byteOffset, parsed.pixels.byteLength);
        const nextCanvas = document.createElement('canvas');
        nextCanvas.width = parsed.width;
        nextCanvas.height = parsed.height;
        const nextCtx = nextCanvas.getContext('2d', { alpha: true });
        if (!nextCtx) throw new Error('Unable to create the image canvas');
        nextCtx.putImageData(new ImageData(pixels, parsed.width, parsed.height), 0, 0);
        imageData = { ...parsed, pixels };
        offscreenCanvas = nextCanvas;
        if (comparison && (parsed.width !== comparison.data.width || parsed.height !== comparison.data.height)) {
            clearComparison();
            showToast(t('comparisonSize'));
        }

        infoType.textContent = imageData.ppmType;
        document.getElementById('info-maxval')!.textContent = String(imageData.maxVal);
        infoWidth.textContent = `${imageData.width}px`;
        infoHeight.textContent = `${imageData.height}px`;
        if (!hadImage) fitImageToView();
        if (selectedPixel && (selectedPixel.x >= imageData.width || selectedPixel.y >= imageData.height)) {
            selectedPixel = null;
            pixelLocked = false;
        }
        updatePixelInfo(-1, -1, selectedPixel);
        updateLockButton();
        setLoadState('loaded');
        requestRender();
    } catch (err: unknown) {
        setLoadState('error', err instanceof Error ? err.message : String(err));
        console.error('PPM Parse Error:', err);
    }
}

async function parseInWorker(source: string | File, slot: ParseSlot = primaryParse): Promise<PpmImageData> {
    slot.cancel?.();
    slot.controller?.abort();
    const controller = new AbortController();
    slot.controller = controller;
    if (!workerSource) {
        const response = await fetch((window as any).__WORKER_URL__, { signal: controller.signal });
        if (!response.ok) throw new Error(`Worker load failed: ${response.status}`);
        workerSource = await response.text();
    }
    // VS Code serves webview resources through its service worker. Fetch them
    // from the webview itself, not from the blob worker.
    const read = async (url: string, isImage: boolean): Promise<ArrayBuffer> => {
        const response = await fetch(url, { signal: controller.signal, cache: isImage ? 'no-store' : 'default' });
        if (!response.ok) throw Object.assign(new Error(`Failed to read ${isImage ? 'file' : 'WASM'}: ${response.status}`), {
            retryable: isImage && (response.status === 404 || response.status === 503),
        });
        if (isImage && Number(response.headers.get('content-length')) > MAX_PPM_FILE_BYTES) throw new Error('PPM file exceeds size limit');
        const bytes = await response.arrayBuffer();
        if (isImage && bytes.byteLength > MAX_PPM_FILE_BYTES) throw new Error('PPM file exceeds size limit');
        return bytes;
    };
    const [bytes, binary] = await Promise.all([
        typeof source === 'string' ? read(source, true) : source.arrayBuffer(),
        wasmBytes ?? read((window as any).__WASM_BINARY_URL__, false),
    ]);
    if (controller.signal.aborted) throw new Error('Cancelled');
    wasmBytes = binary;
    const blobUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    return new Promise((resolve, reject) => {
        let worker: Worker;
        try { worker = new Worker(blobUrl, { type: 'module' }); }
        catch (error) { URL.revokeObjectURL(blobUrl); reject(error); return; }
        const cleanup = () => {
            worker.terminate();
            URL.revokeObjectURL(blobUrl);
            if (slot.cancel === cancel) slot.cancel = undefined;
        };
        const cancel = () => { cleanup(); reject(new Error('Cancelled')); };
        slot.cancel = cancel;
        worker.onmessage = ({ data }) => {
            cleanup();
            if (data.error) reject(Object.assign(new Error(data.error), { retryable: data.retryable === true }));
            else resolve(data);
        };
        worker.onerror = (event) => { cleanup(); reject(new Error(event.message)); };
        try { worker.postMessage({ bytes, wasmBytes }, [bytes]); }
        catch (error) { cleanup(); reject(error); }
    });
}

window.addEventListener('pagehide', () => {
    ++loadVersion;
    ++comparisonVersion;
    primaryParse.cancel?.();
    primaryParse.controller?.abort();
    comparisonParse.cancel?.();
    comparisonParse.controller?.abort();
});

// Local file input keeps the second image inside the webview. It never grants
// new extension-host filesystem roots and has no watcher or implicit upload.
function paneWidth(): number {
    return comparison ? Math.floor(canvas.width / 2) : canvas.width;
}

function localPaneX(x: number): number {
    const half = paneWidth();
    return comparison && x >= half ? x - half : x;
}

function clearComparison() {
    ++comparisonVersion;
    comparisonParse.cancel?.();
    comparisonParse.controller?.abort();
    const wasSplit = !!comparison;
    comparison = null;
    document.getElementById('comparison-rgb')!.hidden = true;
    updateRawVisibility(!(document.getElementById('btn-copy') as HTMLButtonElement).disabled);
    document.getElementById('comparison-close')!.hidden = true;
    document.getElementById('comparison-labels')!.hidden = true;
    document.getElementById('comparison-status')!.textContent = '';
    if (wasSplit) {
        fitImageToView();
        requestRender();
    }
}

function updateRawVisibility(loaded: boolean) {
    const distinctScale = Boolean(imageData && (imageData.maxVal !== 255 ||
        (comparison && comparison.data.maxVal !== 255)));
    const alpha = document.getElementById('pixel-alpha');
    if (alpha) alpha.hidden = !loaded || imageData?.ppmType !== 'P7' ||
        (imageData.rasterDepth !== 2 && imageData.rasterDepth !== 4);
    document.getElementById('raw-pixel')!.hidden = !loaded || !distinctScale;
    document.getElementById('comparison-raw')!.hidden = !loaded || !comparison || !distinctScale;
}

function updateRawPrimary(pos: { x: number; y: number } | null) {
    const raw = imageData && pos ? readRawRgb(imageData, pos.x, pos.y) : null;
    document.getElementById('raw-values')!.textContent = raw && imageData
        ? raw.join(' ') + ' / ' + imageData.maxVal : '—';
}

function updateComparisonSample(pos: { x: number; y: number } | null) {
    const readout = document.getElementById('comparison-values')!;
    const rawReadout = document.getElementById('comparison-raw-values')!;
    if (!pos || !comparison || !imageData) {
        readout.textContent = '—';
        rawReadout.textContent = '—';
        return;
    }
    const a = imageData;
    const b = comparison.data;
    if (a.width !== b.width || a.height !== b.height) {
        readout.textContent = '—';
        rawReadout.textContent = '—';
        return;
    }
    const index = (pos.y * a.width + pos.x) * 4;
    const left = a.pixels.subarray(index, index + 3);
    const right = b.pixels.subarray(index, index + 3);
    const delta = Array.from(right, (v, i) => v - left[i]);
    readout.textContent = '' + Array.from(right).join(' ') + '  ·  Δ(B−A) ' + delta.join(' ');
    const leftAlpha = a.pixels[index + 3];
    const rightAlpha = b.pixels[index + 3];
    const aHasAlpha = a.ppmType === 'P7' && (a.rasterDepth === 2 || a.rasterDepth === 4);
    const bHasAlpha = b.ppmType === 'P7' && (b.rasterDepth === 2 || b.rasterDepth === 4);
    if (aHasAlpha || bHasAlpha || leftAlpha !== 255 || rightAlpha !== 255) {
        readout.textContent += '  ·  α ' + leftAlpha + ' → ' + rightAlpha + '  ·  Δα ' + (rightAlpha - leftAlpha);
    }
    if (a.maxVal !== 255 || b.maxVal !== 255) {
        const raw = readRawRgb(b, pos.x, pos.y);
        const difference = rawDelta(a, b, pos.x, pos.y);
        rawReadout.textContent = raw ? raw.join(' ') + ' / ' + b.maxVal +
            (difference ? '  ·  Δ(B−A) ' + difference.join(' ')
                : a.maxVal !== b.maxVal ? '  ·  ' + t('differentMaxval') : '') : '—';
        const leftRawAlpha = aHasAlpha ? readRawAlpha(a, pos.x, pos.y) : null;
        const rightRawAlpha = bHasAlpha ? readRawAlpha(b, pos.x, pos.y) : null;
        if (leftRawAlpha !== null || rightRawAlpha !== null) {
            rawReadout.textContent += '  ·  α ' + (leftRawAlpha ?? '—') + ' → ' + (rightRawAlpha ?? '—');
            if (a.maxVal === b.maxVal && leftRawAlpha !== null && rightRawAlpha !== null) {
                rawReadout.textContent += '  ·  Δα ' + (rightRawAlpha - leftRawAlpha);
            }
        }
    }
}

function setupComparison() {
    const input = document.getElementById('comparison-input') as HTMLInputElement;
    const status = document.getElementById('comparison-status')!;
    const close = document.getElementById('comparison-close')!;
    document.getElementById('btn-compare')!.addEventListener('click', () => input.click());
    close.addEventListener('click', clearComparison);
    input.addEventListener('change', async () => {
        const file = input.files?.[0];
        input.value = '';
        if (!file || !imageData) return;
        clearComparison();
        if (file.size > MAX_PPM_FILE_BYTES) {
            showToast(t('comparisonError'));
            return;
        }
        const version = comparisonVersion;
        close.hidden = false;
        status.textContent = t('comparisonLoading');
        try {
            const data = await parseInWorker(file, comparisonParse);
            if (version !== comparisonVersion) return;
            if (!imageData || data.width !== imageData.width || data.height !== imageData.height) {
                clearComparison();
                showToast(t('comparisonSize'));
                return;
            }
            const frame = document.createElement('canvas');
            frame.width = data.width;
            frame.height = data.height;
            const frameCtx = frame.getContext('2d');
            if (!frameCtx) throw new Error('Unable to create the comparison canvas');
            const pixels = new Uint8ClampedArray(data.pixels.buffer as ArrayBuffer, data.pixels.byteOffset, data.pixels.byteLength);
            frameCtx.putImageData(new ImageData(pixels, data.width, data.height), 0, 0);
            comparison = { data: { ...data, pixels }, frame };
            document.getElementById('comparison-name')!.textContent = 'B · ' + file.name;
            document.getElementById('comparison-labels')!.hidden = false;
            document.getElementById('comparison-rgb')!.hidden = (document.getElementById('btn-copy') as HTMLButtonElement).disabled;
            status.textContent = '';
            updateRawVisibility(!(document.getElementById('btn-copy') as HTMLButtonElement).disabled);
            updateRawPrimary(selectedPixel);
            updateComparisonSample(selectedPixel);
            fitImageToView();
            requestRender();
        } catch {
            if (version !== comparisonVersion) return;
            clearComparison();
            showToast(t('comparisonError'));
        }
    });
}

// ===== Zoom & Fit =====
function fitImageToView() {
    if (!imageData) return;
    const padding = 40;
    const availW = Math.max(1, paneWidth() - padding * 2);
    const availH = Math.max(1, canvas.height - padding * 2);
    scale = Math.min(availW / imageData.width, availH / imageData.height, 1.0);
    offsetX = (paneWidth() - imageData.width * scale) / 2;
    offsetY = (canvas.height - imageData.height * scale) / 2;
    updateScaleDisplay();
}

function updateScaleDisplay() {
    const scalePercent = Math.round(scale * 100);
    const displayValue = `${scalePercent}%`;
    infoScale.textContent = displayValue;
}

// ===== Rendering =====
function render() {
    needsRender = false;

    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (!imageData || !offscreenCanvas) return;

    if (!comparison) {
        drawPane(offscreenCanvas, 0, canvas.width);
        return;
    }
    const half = paneWidth();
    drawPane(offscreenCanvas, 0, half);
    drawPane(comparison.frame, half, canvas.width - half);
    ctx.fillStyle = '#6b7788';
    ctx.fillRect(half - 1, 0, 2, canvas.height);
}

function drawPane(frame: HTMLCanvasElement, x: number, width: number) {
    ctx.save();
    if (comparison) {
        ctx.beginPath();
        ctx.rect(x, 0, width, canvas.height);
        ctx.clip();
    }
    ctx.imageSmoothingEnabled = scale < 1.0;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(frame, x + offsetX, offsetY, frame.width * scale, frame.height * scale);
    if (pixelLocked && selectedPixel) {
        ctx.strokeStyle = '#ffcc00';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + offsetX + selectedPixel.x * scale, offsetY + selectedPixel.y * scale, Math.max(scale, 3), Math.max(scale, 3));
    } else if (mouseX >= 0 && mouseY >= 0) {
        drawCrosshair(x + localPaneX(mouseX), x, width);
    }
    ctx.restore();
}

function drawCrosshair(atX: number, x: number, width: number) {
    ctx.save();
    ctx.strokeStyle = 'rgba(88, 166, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    ctx.beginPath();
    ctx.moveTo(x, mouseY);
    ctx.lineTo(x + width, mouseY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(atX, 0);
    ctx.lineTo(atX, canvas.height);
    ctx.stroke();

    ctx.restore();
}

function requestRender() {
    if (!needsRender) {
        needsRender = true;
        requestAnimationFrame(render);
    }
}

// ===== Coordinate Conversion =====
function screenToImage(sx: number, sy: number): { x: number; y: number } | null {
    if (!imageData) return null;
    if (sx < 0 || sy < 0) return null;
    const ix = Math.floor((localPaneX(sx) - offsetX) / scale);
    const iy = Math.floor((sy - offsetY) / scale);
    if (ix >= 0 && ix < imageData.width && iy >= 0 && iy < imageData.height) {
        return { x: ix, y: iy };
    }
    return null;
}

function updatePixelInfo(sx: number, sy: number, retained?: { x: number; y: number } | null) {
    const pos = retained !== undefined ? retained : pixelLocked ? selectedPixel : screenToImage(sx, sy);
    // An explicit retained position belongs to a new frame and must be resampled.
    if (retained === undefined && (pos === selectedPixel ||
        (pos && selectedPixel && pos.x === selectedPixel.x && pos.y === selectedPixel.y))) return;
    selectedPixel = pos;
    if (imageData?.ppmType === 'P7') {
        const alpha = document.getElementById('pixel-alpha');
        if (alpha) {
            const raw = pos ? readRawAlpha(imageData, pos.x, pos.y) : null;
            alpha.textContent = raw === null || !pos ? 'α —' : 'α ' +
                imageData.pixels[(pos.y * imageData.width + pos.x) * 4 + 3] +
                (imageData.maxVal === 255 ? '' : '  ·  α ' + raw + ' / ' + imageData.maxVal);
        }
    }
    if (imageData?.maxVal !== 255 || (comparison && comparison.data.maxVal !== 255)) updateRawPrimary(pos);
    if (comparison) updateComparisonSample(pos);
    if (pos && imageData) {
        const idx = (pos.y * imageData.width + pos.x) * 4;
        const r = imageData.pixels[idx];
        const g = imageData.pixels[idx + 1];
        const b = imageData.pixels[idx + 2];

        updateCoordinateDisplay();
        pixelR.textContent = `${r}`;
        pixelG.textContent = `${g}`;
        pixelB.textContent = `${b}`;

        colorSwatch.style.background = `rgb(${r}, ${g}, ${b})`;
        const previewCtx = pixelPreview.getContext('2d')!;
        previewCtx.clearRect(0, 0, 144, 144);
        previewCtx.imageSmoothingEnabled = false;
        if (offscreenCanvas) {
            previewCtx.drawImage(offscreenCanvas, pos.x - 4, pos.y - 4, 9, 9, 0, 0, 144, 144);
            previewCtx.strokeStyle = r + g + b > 382 ? '#000' : '#fff';
            previewCtx.lineWidth = 1;
            previewCtx.strokeRect(64.5, 64.5, 15, 15);
        }
    } else {
        pixelX.textContent = '-';
        pixelY.textContent = '-';
        pixelR.textContent = '-';
        pixelG.textContent = '-';
        pixelB.textContent = '-';
        colorSwatch.style.background = '';
        pixelPreview.getContext('2d')!.clearRect(0, 0, 144, 144);
    }
}

// Pixel lookup always uses image indices. Only the displayed/copied position is transformed.
function updateCoordinateDisplay() {
    if (!selectedPixel || !imageData) return;
    const coordinates = transformCoordinates(selectedPixel, imageData.width, imageData.height, coordinateSettings);
    pixelX.textContent = `${coordinates.x}`;
    pixelY.textContent = `${coordinates.y}`;
}

function applyCoordinateSettings(value: unknown) {
    coordinateSettings = normalizeCoordinateSettings(value);
    (document.getElementById('coordinate-origin') as HTMLSelectElement).value = coordinateSettings.origin;
    (document.getElementById('coordinate-x') as HTMLSelectElement).value = `${coordinateSettings.xDirection}`;
    (document.getElementById('coordinate-y') as HTMLSelectElement).value = `${coordinateSettings.yDirection}`;
    updateCoordinateDisplay();
}

function setupCoordinateSettings(vscode: ReturnType<typeof acquireVsCodeApi>) {
    const origin = document.getElementById('coordinate-origin') as HTMLSelectElement;
    const xDirection = document.getElementById('coordinate-x') as HTMLSelectElement;
    const yDirection = document.getElementById('coordinate-y') as HTMLSelectElement;
    for (const select of [origin, xDirection, yDirection]) {
        select.addEventListener('change', () => {
            applyCoordinateSettings({
                origin: origin.value,
                xDirection: Number(xDirection.value),
                yDirection: Number(yDirection.value),
            });
            vscode.setState({ ...vscode.getState(), coordinates: coordinateSettings });
            vscode.postMessage({ type: 'setCoordinates', settings: coordinateSettings });
        });
    }
}

// ===== Canvas Events =====
function setupCanvasEvents() {
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (!imageData) return;

        const rect = canvas.getBoundingClientRect();
        const mx = localPaneX(e.clientX - rect.left);
        const my = e.clientY - rect.top;

        const zoomFactor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        const newScale = Math.max(0.01, Math.min(100, scale * zoomFactor));

        offsetX = mx - (mx - offsetX) * (newScale / scale);
        offsetY = my - (my - offsetY) * (newScale / scale);
        scale = newScale;

        updateScaleDisplay();
        requestRender();
    }, { passive: false });

    canvas.addEventListener('mousedown', (e) => {
        if (e.button === 0) {
            isDragging = true;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            dragOffsetX = offsetX;
            dragOffsetY = offsetY;
        }
    });

    canvas.addEventListener('mousemove', (e) => {
        const rect = canvas.getBoundingClientRect();
        mouseX = e.clientX - rect.left;
        mouseY = e.clientY - rect.top;

        if (isDragging) {
            offsetX = dragOffsetX + (e.clientX - dragStartX);
            offsetY = dragOffsetY + (e.clientY - dragStartY);
        }

        updatePixelInfo(mouseX, mouseY);
        requestRender();
    });

    canvas.addEventListener('mouseup', (e) => {
        if (e.button === 0 && isDragging && Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) < 4) {
            const rect = canvas.getBoundingClientRect();
            togglePixelLock(e.clientX - rect.left, e.clientY - rect.top);
        }
        isDragging = false;
    });

    canvas.addEventListener('mouseleave', () => {
        isDragging = false;
        mouseX = -1;
        mouseY = -1;
        requestRender();
    });

    // Touch support
    let lastTouchDist = 0;
    const beginTouchGesture = (touches: TouchList) => {
        isDragging = touches.length === 1;
        lastTouchDist = 0;
        if (isDragging) {
            // Rebase at the current transform, including when a pinch loses a finger.
            dragStartX = touches[0].clientX;
            dragStartY = touches[0].clientY;
            dragOffsetX = offsetX;
            dragOffsetY = offsetY;
        } else if (touches.length === 2) {
            lastTouchDist = Math.hypot(touches[0].clientX - touches[1].clientX,
                touches[0].clientY - touches[1].clientY);
        }
    };
    canvas.addEventListener('touchstart', (e) => {
        beginTouchGesture(e.targetTouches);
        e.preventDefault();
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
        if (e.targetTouches.length === 1 && isDragging) {
            offsetX = dragOffsetX + (e.targetTouches[0].clientX - dragStartX);
            offsetY = dragOffsetY + (e.targetTouches[0].clientY - dragStartY);
            requestRender();
        } else if (e.targetTouches.length === 2 && imageData) {
            const dx = e.targetTouches[0].clientX - e.targetTouches[1].clientX;
            const dy = e.targetTouches[0].clientY - e.targetTouches[1].clientY;
            const dist = Math.hypot(dx, dy);
            if (dist === 0 || lastTouchDist === 0) {
                lastTouchDist = dist;
                e.preventDefault();
                return;
            }
            const zoomFactor = dist / lastTouchDist;
            const newScale = Math.max(0.01, Math.min(100, scale * zoomFactor));

            const rect = canvas.getBoundingClientRect();
            const cx = localPaneX((e.targetTouches[0].clientX + e.targetTouches[1].clientX) / 2 - rect.left);
            const cy = (e.targetTouches[0].clientY + e.targetTouches[1].clientY) / 2 - rect.top;

            offsetX = cx - (cx - offsetX) * (newScale / scale);
            offsetY = cy - (cy - offsetY) * (newScale / scale);
            scale = newScale;
            lastTouchDist = dist;

            updateScaleDisplay();
            requestRender();
        }
        e.preventDefault();
    }, { passive: false });

    canvas.addEventListener('touchend', (e) => {
        beginTouchGesture(e.targetTouches);
    });
    canvas.addEventListener('touchcancel', () => {
        isDragging = false;
        lastTouchDist = 0;
    });
}

function updateLockButton() {
    const button = document.getElementById('btn-lock')!;
    button.setAttribute('data-i18n', pixelLocked ? 'unlock' : 'lock');
    button.textContent = t(pixelLocked ? 'unlock' : 'lock');
    button.setAttribute('aria-pressed', String(pixelLocked));
}

function togglePixelLock(sx: number, sy: number) {
    if (pixelLocked) {
        pixelLocked = false;
    } else {
        updatePixelInfo(sx, sy);
        if (!selectedPixel) return;
        pixelLocked = true;
    }
    updateLockButton();
    requestRender();
}

// ===== Panel Controls =====
function setupPanelControls(vscode: any) {
    document.getElementById('btn-lock')!.addEventListener('click', () => {
        if (!selectedPixel) { showToast(t('noPixelSelected')); return; }
        pixelLocked = !pixelLocked;
        updateLockButton();
        requestRender();
    });
    document.getElementById('btn-actual-size')!.addEventListener('click', () => {
        if (!imageData) return;
        const cx = paneWidth() / 2;
        const cy = canvas.height / 2;
        offsetX = cx - (cx - offsetX) / scale;
        offsetY = cy - (cy - offsetY) / scale;
        scale = 1;
        updateScaleDisplay();
        requestRender();
    });
    document.getElementById('btn-zoom-in')!.addEventListener('click', () => {
        if (!imageData) return;
        const cx = paneWidth() / 2;
        const cy = canvas.height / 2;
        const newScale = Math.min(100, scale * 1.25);
        offsetX = cx - (cx - offsetX) * (newScale / scale);
        offsetY = cy - (cy - offsetY) * (newScale / scale);
        scale = newScale;
        updateScaleDisplay();
        requestRender();
    });

    document.getElementById('btn-zoom-out')!.addEventListener('click', () => {
        if (!imageData) return;
        const cx = paneWidth() / 2;
        const cy = canvas.height / 2;
        const newScale = Math.max(0.01, scale / 1.25);
        offsetX = cx - (cx - offsetX) * (newScale / scale);
        offsetY = cy - (cy - offsetY) * (newScale / scale);
        scale = newScale;
        updateScaleDisplay();
        requestRender();
    });

    document.getElementById('btn-reset')!.addEventListener('click', () => {
        fitImageToView();
        requestRender();
    });

    // Copy to clipboard
    document.getElementById('btn-copy')!.addEventListener('click', () => {
        const pos = selectedPixel;
        if (!pos || !imageData) {
            showToast(t('noPixelSelected'));
            return;
        }
        const coordinates = transformCoordinates(pos, imageData.width, imageData.height, coordinateSettings);
        const text = formatClipboardPixel(imageData, pos.x, pos.y, coordinates.x, coordinates.y);

        navigator.clipboard.writeText(text).then(() => {
            showToast(t('copiedToClipboard'));
        }).catch(() => {
            showToast(t('failedToCopy'));
        });
    });

    // Save as PNG. For PAM alpha use straight RGBA; Canvas premultiplies
    // and rounds the RGB channels even when the alpha itself is preserved.
    document.getElementById('btn-save')!.addEventListener('click', async () => {
        if (!offscreenCanvas || !imageData) return;
        const exportVersion = loadVersion;
        const isCurrent = () => exportVersion === loadVersion;
        const maxBytes = 128 * 1024 * 1024;
        const frame = imageData;
        try {
            const blob = frame.ppmType === 'P7' && (frame.rasterDepth === 2 || frame.rasterDepth === 4)
                ? await encodeStraightRgbaPng(frame.width, frame.height, frame.pixels, maxBytes, isCurrent)
                : await new Promise<Blob | null>(resolve => offscreenCanvas!.toBlob(resolve, 'image/png'));
            if (!isCurrent()) return;
            if (!blob || blob.size > maxBytes) { showToast(t('exportFailed')); return; }
            // VS Code's JSON message bridge needs a string; avoid one huge data URL.
            const reader = new FileReader();
            reader.onload = () => {
                if (!isCurrent()) return;
                const url = String(reader.result);
                const separator = url.indexOf(',');
                if (separator < 0) { showToast(t('exportFailed')); return; }
                vscode.postMessage({ type: 'savePng', data: url.slice(separator + 1) });
            };
            reader.onerror = () => { if (isCurrent()) showToast(t('exportFailed')); };
            reader.readAsDataURL(blob);
        } catch { if (isCurrent()) showToast(t('exportFailed')); }
    });
}

function setPipelineLoaded(isLoaded: boolean) {
    const key = isLoaded ? 'pipelineLoaded' : 'pipelineIdle';
    pipelineStatus.setAttribute('data-i18n', key);
    pipelineStatus.textContent = t(key);
}

// ===== Language Toggle =====
function setupLanguageToggle(vscode: ReturnType<typeof acquireVsCodeApi>) {
    document.querySelectorAll('.lang-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const lang = btn.getAttribute('data-lang') as Lang;
            if (lang && lang !== currentLang) {
                setLanguage(lang);
                vscode.setState({ ...vscode.getState(), language: lang });
                vscode.postMessage({ type: 'setLanguage', language: lang });
            }
        });
    });
}

// ===== Toast =====
function showToast(message: string) {
    let toast = document.querySelector('.copy-toast') as HTMLElement;
    if (!toast) {
        toast = document.createElement('div');
        toast.className = 'copy-toast';
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2000);
}

// Start
init();
