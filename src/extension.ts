import * as vscode from 'vscode';
import * as path from 'path';

// Keep untrusted image inputs within a size that the extension host and the
// webview can reasonably process. The parser has a matching pixel limit.
const MAX_PPM_FILE_BYTES = 256 * 1024 * 1024;
const MAX_PNG_EXPORT_BYTES = 128 * 1024 * 1024;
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
            if (editor && editor.document.uri.fsPath.endsWith('.ppm')) {
                await vscode.commands.executeCommand(
                    'vscode.openWith',
                    editor.document.uri,
                    'ppmPreview.editor'
                );
            } else {
                vscode.window.showWarningMessage('Please open a .ppm file first.');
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
                vscode.Uri.file(path.dirname(document.uri.fsPath))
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
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(parent, path.posix.basename(document.uri.path))
        );
        const changeSubscription = watcher.onDidChange(async () => {
            await this.sendFileUri(webviewPanel.webview, document.uri);
        });
        const deleteSubscription = watcher.onDidDelete(() => watcher.dispose());
        webviewPanel.onDidDispose(() => {
            changeSubscription.dispose();
            deleteSubscription.dispose();
            watcher.dispose();
        });
    }

    private getLanguage(): Lang {
        return this.context.globalState.get<Lang>(LANGUAGE_STORAGE_KEY) ?? 'zh';
    }

    private async sendFileUri(webview: vscode.Webview, uri: vscode.Uri): Promise<void> {
        try {
            const stat = await vscode.workspace.fs.stat(uri);
            if (stat.size > MAX_PPM_FILE_BYTES) {
                throw new Error(`PPM files larger than ${MAX_PPM_FILE_BYTES / 1024 / 1024} MB are not supported`);
            }
            webview.postMessage({
                type: 'ppmUri',
                uri: webview.asWebviewUri(uri).toString(),
                fileName: path.basename(uri.fsPath)
            });
        } catch (err) {
            webview.postMessage({
                type: 'error',
                message: `Failed to read file: ${err}`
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
                defaultUri: vscode.Uri.file(originalUri.fsPath.replace(/\.ppm$/i, '.png')),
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
        const wasmJsUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pkg', 'ppm_parser.js')
        );
        const scriptUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'main.js')
        );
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
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource} 'wasm-unsafe-eval'; connect-src ${webview.cspSource}; img-src ${webview.cspSource} data: blob:;">
    <link rel="stylesheet" href="${styleUri}">
    <title>PPM Preview</title>
</head>
<body>
    <div id="app">
        <canvas id="canvas"></canvas>
        <div id="info-panel" aria-label="PPM preview control panel">
            <div class="panel-header">
                <div class="brand">
                    <div class="brand-mark" aria-hidden="true">AI</div>
                    <div>
                        <div class="brand-title" data-i18n="brandTitle">AI视觉工作台</div>
                        <div class="brand-status"><span></span><span data-i18n="modelLoaded">模型已加载</span></div>
                    </div>
                </div>
                <div class="lang-toggle" id="lang-toggle" title="切换语言 / Toggle Language">
                    <span class="lang-btn active" data-lang="zh">中</span>
                    <span class="lang-btn" data-lang="en">EN</span>
                </div>
            </div>
            <div class="panel-section">
                <div class="section-title"><span class="section-icon">▧</span><h3 data-i18n="imageInfo">图像信息</h3></div>
                <div class="image-info-grid">
                    <div class="image-preview-tile" aria-hidden="true">
                        <div class="preview-icon"></div>
                    </div>
                    <div class="info-list">
                        <div class="info-row"><span data-i18n="type">类型:</span> <span id="info-type">-</span></div>
                        <div class="info-row"><span data-i18n="width">宽度:</span> <span id="info-width">-</span></div>
                        <div class="info-row"><span data-i18n="height">高度:</span> <span id="info-height">-</span></div>
                        <div class="info-row"><span data-i18n="scale">缩放:</span> <span id="info-scale">-</span></div>
                    </div>
                    <div class="scale-status" aria-hidden="true">
                        <div class="scale-ring"><span id="scale-ring-value">-</span><small data-i18n="scaleLabel">缩放</small></div>
                    </div>
                </div>
            </div>
            <div class="panel-section">
                <div class="section-title"><span class="section-icon">⌖</span><h3 data-i18n="mousePixel">像素坐标</h3></div>
                <div class="pixel-info-grid">
                    <div class="pixel-preview">
                        <div class="color-swatch" id="color-swatch"></div>
                        <span data-i18n="magnifiedPreview">16x 放大预览</span>
                    </div>
                    <div class="pixel-details">
                        <div class="info-row"><span>X:</span> <span id="pixel-x">-</span></div>
                        <div class="info-row"><span>Y:</span> <span id="pixel-y">-</span></div>
                        <div class="info-row"><span>R:</span> <span id="pixel-r">-</span></div>
                        <div class="info-row"><span>G:</span> <span id="pixel-g">-</span></div>
                        <div class="info-row"><span>B:</span> <span id="pixel-b">-</span></div>
                    </div>
                </div>
            </div>
            <div class="panel-section">
                <div class="section-title"><span class="section-icon">⌕</span><h3 data-i18n="zoomControls">缩放控制</h3></div>
                <div class="panel-controls">
                    <button id="btn-zoom-in" title="Zoom In">+</button>
                    <button id="btn-zoom-out" title="Zoom Out">−</button>
                    <button id="btn-reset" data-i18n="reset" title="Reset Zoom">重置</button>
                </div>
            </div>
            <button id="btn-copy" class="btn-full"><span class="btn-icon">▣</span><span data-i18n="copyToClipboard">复制到剪贴板</span><span class="btn-arrow">›</span></button>
            <button id="btn-save" class="btn-full"><span class="btn-icon">⇩</span><span data-i18n="saveAsPng">保存为 PNG</span><span class="btn-arrow">›</span></button>
            <div class="pipeline-panel" id="pipeline-panel">
                <div class="pipeline-title"><span></span><span data-i18n="pipeline">处理流水线</span><strong id="pipeline-status" data-i18n="pipelineIdle">等待加载</strong></div>
                <div class="pipeline-steps" aria-live="polite">
                    <div class="pipeline-step" data-step="load"><span>▧</span><small data-i18n="loadImage">加载图像</small><b></b></div>
                    <i></i>
                    <div class="pipeline-step" data-step="pixel"><span>◬</span><small data-i18n="pixelAnalysis">像素分析</small><b></b></div>
                    <i></i>
                    <div class="pipeline-step" data-step="feature"><span>✣</span><small data-i18n="featureExtract">特征提取</small><b></b></div>
                    <i></i>
                    <div class="pipeline-step" data-step="enhance"><span>✦</span><small data-i18n="aiEnhance">AI增强</small><b></b></div>
                    <i></i>
                    <div class="pipeline-step" data-step="done"><span>✓</span><small data-i18n="done">完成</small><b></b></div>
                </div>
            </div>
        </div>
        <div class="resize-handle" id="resize-handle"></div>
        <div id="loading" data-i18n="loading">Loading PPM Preview...</div>
    </div>
    <script nonce="${nonce}">window.__WASM_JS_URL__ = "${wasmJsUri}";</script>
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
