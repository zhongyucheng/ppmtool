// PPM Preview Webview - Main Logic
// Handles WASM loading, Canvas rendering, zoom/pan, crosshair, pixel info, i18n, and panel resize

interface PpmImageData {
    width: number;
    height: number;
    pixels: Uint8ClampedArray;
    ppmType: string;
    maxVal: number;
}

// ===== i18n Translations =====
type Lang = 'zh' | 'en';

const translations: Record<Lang, Record<string, string>> = {
    en: {
        brandTitle: 'AI Vision Console',
        imageInfo: 'Image Info',
        type: 'Type:',
        width: 'Width:',
        height: 'Height:',
        scale: 'Scale:',
        mousePixel: 'Mouse Pixel',
        reset: 'Reset',
        copyToClipboard: 'Copy to Clipboard',
        saveAsPng: 'Save as PNG',
        loading: 'Loading PPM Preview...',
        modelLoaded: 'Model loaded',
        scaleLabel: 'Scale',
        magnifiedPreview: '16x preview',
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
        brandTitle: 'AI视觉工作台',
        imageInfo: '图像信息',
        type: '类型:',
        width: '宽度:',
        height: '高度:',
        scale: '缩放:',
        mousePixel: '像素坐标',
        reset: '重置',
        copyToClipboard: '复制到剪贴板',
        saveAsPng: '保存为 PNG',
        loading: '正在加载 PPM 预览...',
        modelLoaded: '模型已加载',
        scaleLabel: '缩放',
        magnifiedPreview: '16x 放大预览',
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

function t(key: string): string {
    return translations[currentLang][key] ?? key;
}

function applyTranslations() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n')!;
        el.textContent = t(key);
    });
}

function setLanguage(lang: Lang) {
    currentLang = lang;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    applyTranslations();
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
let needsRender = false;
let wasmModule: any = null;
let loadVersion = 0;
const MAX_PPM_FILE_BYTES = 256 * 1024 * 1024;

// Panel resize state
let isResizing = false;
let panelWidth = 355;
let panelHeight = 720;
let resizeStartX = 0;
let resizeStartY = 0;
let resizeStartWidth = panelWidth;
let resizeStartHeight = panelHeight;
const PANEL_LEFT = 12;
const PANEL_TOP = 12;
const RESIZE_HANDLE_SIZE = 16;
const PANEL_MIN_WIDTH = 300;
const PANEL_MAX_WIDTH = 460;
const PANEL_MIN_HEIGHT = 480;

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
const scaleRingValue = document.getElementById('scale-ring-value')!;
const pipelinePanel = document.getElementById('pipeline-panel')!;
const pipelineStatus = document.getElementById('pipeline-status')!;

// Offscreen canvas for pre-rendered image
let offscreenCanvas: HTMLCanvasElement | null = null;
let offscreenCtx: CanvasRenderingContext2D | null = null;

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
            case 'language':
                if (message.language === 'zh' || message.language === 'en') {
                    setLanguage(message.language);
                }
                break;
            case 'error':
                loadingEl.textContent = `Error: ${message.message}`;
                break;
        }
    });

    // Tell extension we're ready
    vscode.postMessage({ type: 'ready' });

    // Setup event listeners
    setupCanvasEvents();
    setupPanelControls(vscode);
    setupLanguageToggle(vscode);
    setupPanelResize();

    // VS Code restores webview state when this page is recreated, so retain
    // the user's last language instead of falling back to Chinese on reload.
    const savedLanguage = (vscode.getState() as { language?: unknown } | undefined)?.language;
    if (savedLanguage === 'zh' || savedLanguage === 'en') {
        currentLang = savedLanguage;
    }
    setLanguage(currentLang);

    // Start render loop
    requestRender();
}

// ===== Canvas Sizing =====
function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
}

// ===== PPM Loading =====
async function handlePpmUri(uri: string, fileName: string) {
    const requestVersion = ++loadVersion;
    loadingEl.textContent = t('loading');
    loadingEl.classList.remove('hidden');
    setPipelineLoaded(false);
    try {
        const [ppmWasm, response] = await Promise.all([
            loadWasm(),
            fetch(uri)
        ]);
        if (!response.ok) {
            throw new Error(`Failed to read file: ${response.status}`);
        }
        const contentLength = Number(response.headers.get('content-length') ?? 0);
        if (contentLength > MAX_PPM_FILE_BYTES) {
            throw new Error(`PPM files larger than ${MAX_PPM_FILE_BYTES / 1024 / 1024} MB are not supported`);
        }
        const fileBytes = await response.arrayBuffer();
        if (requestVersion !== loadVersion) return;
        if (fileBytes.byteLength > MAX_PPM_FILE_BYTES) {
            throw new Error(`PPM files larger than ${MAX_PPM_FILE_BYTES / 1024 / 1024} MB are not supported`);
        }
        const ppmImage = ppmWasm.parse_ppm(new Uint8Array(fileBytes));
        // New bindings transfer the parser-owned buffer instead of cloning it.
        // Keep the getter fallback for users with an older packaged WASM.
        const rawPixels = (typeof ppmImage.take_pixels === 'function'
            ? ppmImage.take_pixels()
            : ppmImage.pixels) as Uint8Array;
        const pixels = new Uint8ClampedArray(rawPixels.buffer as ArrayBuffer, rawPixels.byteOffset, rawPixels.byteLength);

        if (requestVersion !== loadVersion) return;
        imageData = {
            width: ppmImage.width,
            height: ppmImage.height,
            pixels,
            ppmType: ppmImage.ppm_type,
            maxVal: ppmImage.max_val
        };

        offscreenCanvas = document.createElement('canvas');
        offscreenCanvas.width = imageData.width;
        offscreenCanvas.height = imageData.height;
        offscreenCtx = offscreenCanvas.getContext('2d', { alpha: true })!;
        offscreenCtx.putImageData(new ImageData(pixels, imageData.width, imageData.height), 0, 0);

        infoType.textContent = imageData.ppmType;
        infoWidth.textContent = `${imageData.width}px`;
        infoHeight.textContent = `${imageData.height}px`;
        fitImageToView();
        loadingEl.classList.add('hidden');
        setPipelineLoaded(true);
        requestRender();
    } catch (err: any) {
        loadingEl.textContent = `Error: ${err.message || err}`;
        console.error('PPM Parse Error:', err);
    }
}

async function loadWasm(): Promise<any> {
    if (wasmModule) return wasmModule;
    const wasmUrl = (window as any).__WASM_JS_URL__;
    if (!wasmUrl) throw new Error('WASM module URL not available');
    const ppmWasm = await import(/* webpackIgnore: true */ wasmUrl);
    await ppmWasm.default();
    wasmModule = ppmWasm;
    return wasmModule;
}

// ===== Zoom & Fit =====
function fitImageToView() {
    if (!imageData) return;
    const padding = 40;
    const availW = canvas.width - padding * 2;
    const availH = canvas.height - padding * 2;
    scale = Math.min(availW / imageData.width, availH / imageData.height, 1.0);
    offsetX = (canvas.width - imageData.width * scale) / 2;
    offsetY = (canvas.height - imageData.height * scale) / 2;
    updateScaleDisplay();
}

function updateScaleDisplay() {
    const scalePercent = Math.round(scale * 100);
    const displayValue = `${scalePercent}%`;
    infoScale.textContent = displayValue;
    scaleRingValue.textContent = displayValue;
    scaleRingValue.parentElement?.style.setProperty('--scale-percent', `${Math.min(scalePercent, 100)}%`);
}

// ===== Rendering =====
function render() {
    needsRender = false;

    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (!imageData || !offscreenCanvas) return;

    ctx.save();
    ctx.imageSmoothingEnabled = scale < 1.0;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(offscreenCanvas, offsetX, offsetY, imageData.width * scale, imageData.height * scale);
    ctx.restore();

    if (mouseX >= 0 && mouseY >= 0) {
        drawCrosshair();
    }
}

function drawCrosshair() {
    ctx.save();
    ctx.strokeStyle = 'rgba(88, 166, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    ctx.beginPath();
    ctx.moveTo(0, mouseY);
    ctx.lineTo(canvas.width, mouseY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(mouseX, 0);
    ctx.lineTo(mouseX, canvas.height);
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
    const ix = Math.floor((sx - offsetX) / scale);
    const iy = Math.floor((sy - offsetY) / scale);
    if (ix >= 0 && ix < imageData.width && iy >= 0 && iy < imageData.height) {
        return { x: ix, y: iy };
    }
    return null;
}

function updatePixelInfo(sx: number, sy: number) {
    const pos = screenToImage(sx, sy);
    if (pos && imageData) {
        const idx = (pos.y * imageData.width + pos.x) * 4;
        const r = imageData.pixels[idx];
        const g = imageData.pixels[idx + 1];
        const b = imageData.pixels[idx + 2];

        pixelX.textContent = `${pos.x}`;
        pixelY.textContent = `${pos.y}`;
        pixelR.textContent = `${r} (${(r / 255).toFixed(4)})`;
        pixelG.textContent = `${g} (${(g / 255).toFixed(4)})`;
        pixelB.textContent = `${b} (${(b / 255).toFixed(4)})`;

        colorSwatch.style.background = `rgb(${r}, ${g}, ${b})`;
    } else {
        pixelX.textContent = '-';
        pixelY.textContent = '-';
        pixelR.textContent = '-';
        pixelG.textContent = '-';
        pixelB.textContent = '-';
        colorSwatch.style.background = '';
    }
}

// ===== Canvas Events =====
function setupCanvasEvents() {
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (!imageData) return;

        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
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

    canvas.addEventListener('mouseup', () => {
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
    canvas.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) {
            isDragging = true;
            dragStartX = e.touches[0].clientX;
            dragStartY = e.touches[0].clientY;
            dragOffsetX = offsetX;
            dragOffsetY = offsetY;
        } else if (e.touches.length === 2) {
            isDragging = false;
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            lastTouchDist = Math.sqrt(dx * dx + dy * dy);
        }
        e.preventDefault();
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
        if (e.touches.length === 1 && isDragging) {
            offsetX = dragOffsetX + (e.touches[0].clientX - dragStartX);
            offsetY = dragOffsetY + (e.touches[0].clientY - dragStartY);
            requestRender();
        } else if (e.touches.length === 2 && imageData) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const zoomFactor = dist / lastTouchDist;
            const newScale = Math.max(0.01, Math.min(100, scale * zoomFactor));

            const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
            const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;

            offsetX = cx - (cx - offsetX) * (newScale / scale);
            offsetY = cy - (cy - offsetY) * (newScale / scale);
            scale = newScale;
            lastTouchDist = dist;

            updateScaleDisplay();
            requestRender();
        }
        e.preventDefault();
    }, { passive: false });

    canvas.addEventListener('touchend', () => {
        isDragging = false;
    });
}

// ===== Panel Controls =====
function setupPanelControls(vscode: any) {
    document.getElementById('btn-zoom-in')!.addEventListener('click', () => {
        if (!imageData) return;
        const cx = canvas.width / 2;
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
        const cx = canvas.width / 2;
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
        const pos = screenToImage(mouseX, mouseY);
        if (!pos || !imageData) {
            showToast(t('noPixelSelected'));
            return;
        }
        const idx = (pos.y * imageData.width + pos.x) * 4;
        const r = imageData.pixels[idx];
        const g = imageData.pixels[idx + 1];
        const b = imageData.pixels[idx + 2];
        const hex = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
        const text = `Position: (${pos.x}, ${pos.y})\nRGB: (${r}, ${g}, ${b})\nHex: ${hex}`;

        navigator.clipboard.writeText(text).then(() => {
            showToast(t('copiedToClipboard'));
        }).catch(() => {
            showToast(t('failedToCopy'));
        });
    });

    // Save as PNG
    document.getElementById('btn-save')!.addEventListener('click', () => {
        if (!offscreenCanvas) return;
        const dataUrl = offscreenCanvas.toDataURL('image/png');
        const base64 = dataUrl.split(',')[1];
        vscode.postMessage({ type: 'savePng', data: base64 });
    });
}

function setPipelineLoaded(isLoaded: boolean) {
    const key = isLoaded ? 'pipelineLoaded' : 'pipelineIdle';
    pipelinePanel.classList.toggle('loaded', isLoaded);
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

// ===== Panel Resize =====
function setupPanelResize() {
    const infoPanel = document.getElementById('info-panel')!;
    const resizeHandle = document.getElementById('resize-handle')!;

    function updatePanelSize(newWidth: number, newHeight: number) {
        panelWidth = Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, newWidth));
        const maxHeight = Math.max(280, window.innerHeight - PANEL_TOP * 2);
        const minHeight = Math.min(PANEL_MIN_HEIGHT, maxHeight);
        panelHeight = Math.max(minHeight, Math.min(maxHeight, newHeight));
        infoPanel.style.width = `${panelWidth}px`;
        infoPanel.style.height = `${panelHeight}px`;
        resizeHandle.style.left = `${panelWidth + PANEL_LEFT - RESIZE_HANDLE_SIZE}px`;
        resizeHandle.style.top = `${panelHeight + PANEL_TOP - RESIZE_HANDLE_SIZE}px`;
    }

    resizeHandle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        isResizing = true;
        resizeStartX = e.clientX;
        resizeStartY = e.clientY;
        resizeStartWidth = panelWidth;
        resizeStartHeight = panelHeight;
        resizeHandle.classList.add('active');
        document.body.style.cursor = 'nwse-resize';
        document.body.style.userSelect = 'none';
    });

    window.addEventListener('mousemove', (e) => {
        if (!isResizing) return;
        const newWidth = resizeStartWidth + e.clientX - resizeStartX;
        const newHeight = resizeStartHeight + e.clientY - resizeStartY;
        updatePanelSize(newWidth, newHeight);
    });

    window.addEventListener('mouseup', () => {
        if (isResizing) {
            isResizing = false;
            resizeHandle.classList.remove('active');
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        }
    });

    window.addEventListener('resize', () => {
        updatePanelSize(panelWidth, Math.min(panelHeight, window.innerHeight - PANEL_TOP * 2));
    });

    // Initialize handle position
    updatePanelSize(panelWidth, Math.min(panelHeight, window.innerHeight - PANEL_TOP * 2));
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
