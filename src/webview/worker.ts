// Kept separate from the UI so parsing never blocks canvas interaction.
const workerScope = self as unknown as {
    onmessage: (event: MessageEvent) => void;
    postMessage: (message: unknown, transfer: Transferable[]) => void;
};
workerScope.onmessage = async ({ data }) => {
    let image: any;
    try {
        const [wasm, response] = await Promise.all([
            import(/* webpackIgnore: true */ data.wasmUrl), fetch(data.uri, { cache: 'no-store' })
        ]);
        if (!response.ok) throw new Error(`Failed to read file: ${response.status}`);
        if (Number(response.headers.get('content-length')) > data.maxBytes) throw new Error('PPM file exceeds size limit');
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > data.maxBytes) throw new Error('PPM file exceeds size limit');
        await wasm.default();
        image = wasm.parse_ppm(new Uint8Array(bytes));
        const pixels: Uint8Array = image.take_pixels();
        workerScope.postMessage({ width: image.width, height: image.height, ppmType: image.ppm_type, maxVal: image.max_val, pixels }, [pixels.buffer as ArrayBuffer]);
    } catch (error) {
        workerScope.postMessage({ error: String(error) }, []);
    } finally {
        image?.free();
    }
};
