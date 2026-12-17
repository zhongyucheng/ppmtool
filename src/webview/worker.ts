import initWasm, { parse_ppm } from '../../pkg/ppm_parser.js';

// Kept separate from the UI so parsing never blocks canvas interaction.
const workerScope = self as unknown as {
    onmessage: (event: MessageEvent) => void;
    postMessage: (message: unknown, transfer: Transferable[]) => void;
};
workerScope.onmessage = async ({ data }) => {
    let image: ReturnType<typeof parse_ppm> | undefined;
    try {
        await initWasm({ module_or_path: data.wasmBytes });
        const sourceBytes = new Uint8Array(data.bytes);
        image = parse_ppm(sourceBytes);
        const pixels = image.take_pixels();
        const display = { width: image.width, height: image.height, ppmType: image.ppm_type, maxVal: image.max_val, pixels };
        const transfer = [pixels.buffer as ArrayBuffer];
        if (image.max_val === 255) {
            workerScope.postMessage(image.ppm_type === 'P7'
                ? { ...display, rasterDepth: image.raster_depth } : display, transfer);
        } else {
            // Return the original transferred buffer; do not clone the raster.
            const rawOffsets = image.take_raw_offsets();
            transfer.push(data.bytes, rawOffsets.buffer as ArrayBuffer);
            workerScope.postMessage({ ...display, sourceBytes, rasterOffset: image.raster_offset, rasterDepth: image.raster_depth, rawOffsets }, transfer);
        }
    } catch (error) {
        const message = String(error);
        // The parser distinguishes a short raster (including a short P3 token stream)
        // from an invalid value or format. Only the former may finish being written.
        const retryable = /^(?:Insufficient (?:binary|plain bitmap(?:\/graymap)?) data:?|Invalid pixel value: cannot parse integer from empty string)/.test(message);
        workerScope.postMessage({ error: message, retryable }, []);
    } finally {
        image?.free();
    }
};
