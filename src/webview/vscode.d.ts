// VS Code Webview API type declaration
declare function acquireVsCodeApi(): {
    postMessage(message: any): void;
    setState(state: any): void;
    getState(): any;
};

// WASM module globals set by extension HTML
interface Window {
    __WASM_BASE64__: string;
    __PPM_WASM__: {
        PpmImage: any;
        parse_ppm: (data: Uint8Array) => any;
        get_pixel: (img: any, x: number, y: number) => number[];
    };
}
