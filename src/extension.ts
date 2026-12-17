import * as vscode from 'vscode';
import * as path from 'path';
import { normalizeCoordinateSettings } from './webview/coordinates';

// Keep untrusted image inputs within a size that the extension host and the
// webview can reasonably process. The parser has a matching pixel limit.
const MAX_PPM_FILE_BYTES = 256 * 1024 * 1024;
const MAX_PNG_EXPORT_BYTES = 128 * 1024 * 1024;
const COORDINATES_STORAGE_KEY = 'ppmPreview.coordinates';
const LANGUAGE_STORAGE_KEY = 'ppmPreview.language';
type Lang = 'zh' | 'en';

export function activate(context: vscode.ExtensionContext) {
    // Register custom editor provider for .ppm files
    const provider = new PpmPreviewProvider(context);
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(
            'ppmPreview.editor',
            provider,
            {
                webviewOptions: {
                    retainContextWhenHidden: true
                }
            }
        )
    );

    // Also register a command for manual activation
    context.subscriptions.push(
        vscode.commands.registerCommand('ppmPreview.open', async () => {
            const editor = vscode.window.activeTextEditor;
            if (editor && /\.(?:ppm|pbm|pgm|pam|pnm)$/i.test(editor.document.uri.path)) {
                await vscode.commands.executeCommand(
                    'vscode.openWith',
                    editor.document.uri,
                    'ppmPreview.editor'
                );
            } else {
                vscode.window.showWarningMessage('Please open a PPM, PBM, PGM, PAM or PNM file first.');
            }
        })
    );
}

export function deactivate() {}

class PpmPreviewProvider implements vscode.CustomEditorProvider {
    private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<vscode.CustomDocumentEditEvent>();
    readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

    constructor(private readonly context: vscode.ExtensionContext) {}

    async openCustomDocument(
        uri: vscode.Uri,
        _openContext: vscode.CustomDocumentOpenContext,
        _token: vscode.CancellationToken
    ): Promise<vscode.CustomDocument> {
        return { uri, dispose: () => {} };
    }

    async resolveCustomEditor(
        document: vscode.CustomDocument,
        webviewPanel: vscode.WebviewPanel,
        _token: vscode.CancellationToken
    ): Promise<void> {
        // Configure webview
        webviewPanel.webview.options = {
            enableScripts: true,
            // Allow this webview to fetch only the directory of the document it
            // is currently previewing, rather than serializing file bytes through
            // the extension-host message bridge.
            localResourceRoots: [
                this.context.extensionUri,
                document.uri.with({ path: path.posix.dirname(document.uri.path) })
            ]
        };

        // Set HTML content
        webviewPanel.webview.html = this.getHtmlContent(webviewPanel.webview, document.uri);

        // Listen for messages from the webview
        webviewPanel.webview.onDidReceiveMessage(
            async (message) => {
                switch (message.type) {
                    case 'ready':
                        await webviewPanel.webview.postMessage({
                            type: 'coordinates',
                            settings: normalizeCoordinateSettings(this.context.globalState.get(COORDINATES_STORAGE_KEY))
                        });
                        await webviewPanel.webview.postMessage({
                            type: 'language',
                            language: this.getLanguage()
                        });
                        // The webview fetches the file itself.  Keep this message
                        // only as a readiness handshake for file-change updates.
                        await this.sendFileUri(webviewPanel.webview, document.uri);
                        break;
                    case 'setLanguage':
                        const language = message.language;
                        if (language === 'zh' || language === 'en') {
                            await this.context.globalState.update(LANGUAGE_STORAGE_KEY, language);
                        }
                        break;
                    case 'setCoordinates':
                        try {
                            await this.context.globalState.update(
                                COORDINATES_STORAGE_KEY, normalizeCoordinateSettings(message.settings)
                            );
                        } catch {
                            await webviewPanel.webview.postMessage({ type: 'coordinateSaveError' });
                        }
                        break;
                    case 'savePng':
                        // Handle save PNG request (data comes as base64)
                        await this.handleSavePng(message.data, document.uri);
                        break;
                }
            },
            undefined,
            undefined
        );

        // Watch for file changes
        const parent = document.uri.with({ path: path.posix.dirname(document.uri.path) });
        // RelativePattern is a glob; the document's filename is a literal.
        const basename = path.posix.basename(document.uri.path).replace(/[\[\]{}*?]/g, char => `[${char}]`);
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(parent, basename));
        let timer: ReturnType<typeof setTimeout> | undefined;
        let disposed = false;
        const webview = webviewPanel.webview;
        const scheduleRefresh = () => {
            this.refreshVersions.set(webview, (this.refreshVersions.get(webview) ?? 0) + 1);
            if (!timer) void webview.postMessage({ type: 'fileChanging' });
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                timer = undefined;
                if (!disposed) void this.sendFileUri(webview, document.uri);
            }, 150);
        };
        const subscriptions = [watcher.onDidChange(scheduleRefresh), watcher.onDidCreate(scheduleRefresh), watcher.onDidDelete(scheduleRefresh)];
        webviewPanel.onDidDispose(() => {
            disposed = true;
            this.refreshVersions.delete(webview);
            if (timer) clearTimeout(timer);
            subscriptions.forEach(subscription => subscription.dispose());
            watcher.dispose();
        });
    }

    private getLanguage(): Lang {
        return this.context.globalState.get<Lang>(LANGUAGE_STORAGE_KEY) ?? 'zh';
    }

    private readonly refreshVersions = new WeakMap<vscode.Webview, number>();

    private async sendFileUri(webview: vscode.Webview, uri: vscode.Uri): Promise<void> {
        const version = (this.refreshVersions.get(webview) ?? 0) + 1;
        this.refreshVersions.set(webview, version);
        try {
            const stat = await vscode.workspace.fs.stat(uri);
            if (stat.size > MAX_PPM_FILE_BYTES) {
                throw new Error(`Netpbm files larger than ${MAX_PPM_FILE_BYTES / 1024 / 1024} MB are not supported`);
            }
            if (this.refreshVersions.get(webview) !== version) return;
            void webview.postMessage({
                type: 'ppmUri',
                uri: webview.asWebviewUri(uri).toString(),
                fileName: path.basename(uri.fsPath)
            });
        } catch (err) {
            if (this.refreshVersions.get(webview) !== version) return;
            void webview.postMessage({
                type: 'error',
                message: `Failed to read file: ${err}`,
                reason: err instanceof vscode.FileSystemError && err.code === 'FileNotFound' ? 'missing' : 'read',
            });
        }
    }

    private async handleSavePng(base64Data: unknown, originalUri: vscode.Uri) {
        try {
            if (typeof base64Data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64Data) || base64Data.length % 4 !== 0) {
                throw new Error('Invalid PNG data received from preview');
            }
            if (base64Data.length > Math.ceil(MAX_PNG_EXPORT_BYTES / 3) * 4) {
                throw new Error(`PNG exports larger than ${MAX_PNG_EXPORT_BYTES / 1024 / 1024} MB are not supported`);
            }
            const pngUri = await vscode.window.showSaveDialog({
                defaultUri: originalUri.with({ path: originalUri.path.replace(/\.(?:ppm|pbm|pgm|pam|pnm)$/i, '.png') }),
                filters: { 'PNG Images': ['png'] },
                title: 'Save as PNG'
            });

            if (pngUri) {
                const buffer = Buffer.from(base64Data, 'base64');
                if (buffer.length > MAX_PNG_EXPORT_BYTES) {
                    throw new Error(`PNG exports larger than ${MAX_PNG_EXPORT_BYTES / 1024 / 1024} MB are not supported`);
                }
                await vscode.workspace.fs.writeFile(pngUri, buffer);
                vscode.window.showInformationMessage(`Saved as ${pngUri.toString(true)}`);
            }
        } catch (err) {
            vscode.window.showErrorMessage(`Failed to save PNG: ${err}`);
        }
    }

    private getHtmlContent(webview: vscode.Webview, uri: vscode.Uri): string {
        const nonce = getNonce();

        // Get URIs for webview resources
        const wasmBinaryUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pkg', 'ppm_parser_bg.wasm')
        );
        const scriptUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'main.js')
        );
        const workerUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'worker.js'));
        const styleUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'styles.css')
        );

        return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <!-- wasm-unsafe-eval permits WebAssembly compilation only. Do not replace it
         with unsafe-eval: that would also allow dynamically generated JavaScript. -->
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; worker-src blob:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource} 'wasm-unsafe-eval'; connect-src ${webview.cspSource}; img-src ${webview.cspSource} data: blob:;">
    <link rel="stylesheet" href="${styleUri}">
    <title>PPM Preview</title>
</head>
<body>
    <div id="app">
        <canvas id="canvas"></canvas>
        <div id="comparison-labels" hidden><span>A</span><span id="comparison-name">B</span></div>
        <footer id="info-panel" aria-label="PPM preview controls">
            <div class="status-bar">
                <div class="pixel-readout" aria-label="Pixel values">
                    <span id="color-swatch" aria-hidden="true"></span>
                    <span>X <b id="pixel-x">-</b></span><span>Y <b id="pixel-y">-</b></span>
                    <span class="rgb-readout"><span data-i18n="displayRgb">显示 RGB</span> <b id="pixel-r">-</b> <b id="pixel-g">-</b> <b id="pixel-b">-</b></span>
                    <span id="pixel-alpha" hidden>—</span>
                    <span id="raw-pixel" hidden><span data-i18n="rawRgb">原始 RGB</span> <b id="raw-values">—</b></span>
                    <span id="comparison-rgb" hidden><span data-i18n="comparisonDisplayRgb">B 显示 RGB</span> <b id="comparison-values">—</b></span>
                    <span id="comparison-raw" hidden><span data-i18n="comparisonRawRgb">B 原始 RGB</span> <b id="comparison-raw-values">—</b></span>
                </div>
                <div class="toolbar" role="group" aria-label="Zoom and image actions">
                    <button id="btn-zoom-out" aria-label="Zoom out">−</button>
                    <output id="info-scale" aria-label="Scale">-</output>
                    <button id="btn-zoom-in" aria-label="Zoom in">+</button>
                    <button id="btn-actual-size">100%</button>
                    <button id="btn-lock" data-i18n="lock" aria-pressed="false">锁定像素</button>
                    <button id="btn-reset" data-i18n="reset">重置</button>
                    <button id="btn-copy" data-i18n="copyShort">复制像素</button>
                    <button id="btn-compare" data-i18n="compare" disabled>对比 Netpbm…</button>
                    <button id="comparison-close" data-i18n="closeComparison" hidden>关闭对比</button>
                    <input id="comparison-input" type="file" accept=".ppm,.pbm,.pgm,.pam,.pnm" hidden>
                    <span id="comparison-status" role="status"></span>
                    <button id="btn-save" data-i18n="saveShort">导出 PNG</button>
                </div>
            </div>
            <details id="inspector">
                <summary data-i18n="details">详情</summary>
                <div class="inspector-content">
                    <section>
                        <h3 data-i18n="imageInfo">图像信息</h3>
                        <dl>
                            <div><dt data-i18n="type">类型</dt><dd id="info-type">-</dd></div>
                            <div><dt>Maxval:</dt><dd id="info-maxval">-</dd></div>
                            <div><dt data-i18n="width">宽度</dt><dd id="info-width">-</dd></div>
                            <div><dt data-i18n="height">高度</dt><dd id="info-height">-</dd></div>
                        </dl>
                        <p id="pipeline-status" data-i18n="pipelineIdle" role="status">等待加载</p>
                        <div class="lang-toggle" aria-label="Language">
                            <button class="lang-btn active" data-lang="zh">中文</button>
                            <button class="lang-btn" data-lang="en">EN</button>
                        </div>
                    </section>
                    <section class="coordinate-settings">
                        <h3 data-i18n="coordinates">坐标参考系</h3>
                        <label for="coordinate-origin" data-i18n="origin">参考原点</label>
                        <select id="coordinate-origin">
                            <option value="top-left" data-i18n="topLeft">左上角</option>
                            <option value="top-right" data-i18n="topRight">右上角</option>
                            <option value="bottom-left" data-i18n="bottomLeft">左下角</option>
                            <option value="bottom-right" data-i18n="bottomRight">右下角</option>
                            <option value="center" data-i18n="center">中心</option>
                        </select>
                        <label for="coordinate-x" data-i18n="xPositive">X 正方向</label>
                        <select id="coordinate-x">
                            <option value="1" data-i18n="right">向右 →</option>
                            <option value="-1" data-i18n="left">向左 ←</option>
                        </select>
                        <label for="coordinate-y" data-i18n="yPositive">Y 正方向</label>
                        <select id="coordinate-y">
                            <option value="1" data-i18n="down">向下 ↓</option>
                            <option value="-1" data-i18n="up">向上 ↑</option>
                        </select>
                        <p class="settings-note" data-i18n="coordinateHint">自动保存，适用于所有图片。偶数尺寸的中心坐标含半像素。</p>
                    </section>
                    <section class="magnifier-section">
                        <h3 data-i18n="magnifiedPreview">像素放大预览</h3>
                        <canvas id="pixel-preview" width="144" height="144" aria-label="Magnified pixels"></canvas>
                    </section>
                </div>
            </details>
        </footer>
        <div id="loading" data-i18n="loading">Loading PPM Preview...</div>
    </div>
    <script nonce="${nonce}">window.__WASM_BINARY_URL__ = "${wasmBinaryUri}"; window.__WORKER_URL__ = "${workerUri}";</script>
    <script nonce="${nonce}" type="module" src="${scriptUri}"></script>
</body>
</html>`;
    }

    saveCustomDocument(_document: vscode.CustomDocument, _token: vscode.CancellationToken): Thenable<void> {
        return Promise.resolve();
    }

    saveCustomDocumentAs(_document: vscode.CustomDocument, _destination: vscode.Uri, _token: vscode.CancellationToken): Thenable<void> {
        return Promise.resolve();
    }

    revertCustomDocument(_document: vscode.CustomDocument, _token: vscode.CancellationToken): Thenable<void> {
        return Promise.resolve();
    }

    backupCustomDocument(_document: vscode.CustomDocument, _context: vscode.CustomDocumentBackupContext, _token: vscode.CancellationToken): Thenable<vscode.CustomDocumentBackup> {
        return Promise.resolve({ id: '', delete: () => {} });
    }
}

function getNonce() {
    let text = '';
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}
