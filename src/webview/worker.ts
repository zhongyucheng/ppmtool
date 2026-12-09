import initWasm, { parse_ppm } from '../../pkg/ppm_parser.js';

// Kept separate from the UI so parsing never blocks canvas interaction.
const workerScope = self as unknown as {
    onmessage: (event: MessageEvent) => void;
    postMessage: (message: unknown, transfer: Transferable[]) => void;
};
workerScope.onmessage = async ({ data }) => {
    let image: any;
    try {
        await initWasm({ module_or_path: data.wasmBytes });
        image = parse_ppm(new Uint8Array(data.bytes));
        const pixels: Uint8Array = image.take_pixels();
        workerScope.postMessage({ width: image.width, height: image.height, ppmType: image.ppm_type, maxVal: image.max_val, pixels }, [pixels.buffer as ArrayBuffer]);
    } catch (error) {
        const message = String(error);
        // The parser distinguishes a short raster (including a short P3 token stream)
        // from an invalid value or format. Only the former may finish being written.
        const retryable = /^(?:Insufficient binary data:|Invalid pixel value: cannot parse integer from empty string)/.test(message);
        workerScope.postMessage({ error: message, retryable }, []);
    } finally {
        image?.free();
    }
};
