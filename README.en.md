# PPM Image Preview

English | [简体中文](README.md)

A VS Code extension for previewing P3 and P6 PPM images, built with Rust, WebAssembly, and TypeScript.

![PPM preview and coordinate settings](images/preview.jpg)

The screenshot shows the preview with a sample image. The expanded details area contains image information, coordinate settings, and a magnified pixel preview.

## Features

- Open `.ppm` files in an editor preview. The preview refreshes when the file changes.
- Zoom with the mouse wheel, pan by dragging, and use the bottom toolbar to zoom or reset the view.
- Hover over the image to inspect pixel coordinates, RGB values, and the color swatch. Copy the last sampled pixel's position, RGB values, and hexadecimal color.
- Expand Details to inspect the image type and dimensions, view magnified pixels, and switch between Chinese and English.
- Export the image as PNG.

## Coordinate system

Open **Details → Coordinate system** to select an origin and axis directions. Choose any image corner or the center as the origin, choose left or right for positive X, and choose up or down for positive Y. Settings are saved for images opened later.

By default, the top-left pixel is `(0, 0)`, X increases to the right, and Y increases downward. The center origin is the geometric center of the pixel coordinate range, `((width - 1) / 2, (height - 1) / 2)`. Coordinates may contain `0.5` for even-sized images. Displayed and copied positions use the selected coordinate system, while RGB values come from the original image pixel.

## Usage

1. Open a `.ppm` file in VS Code to display the custom editor preview.
2. Move the pointer over the image to inspect pixels. Expand Details to change the coordinate system.
3. Use the bottom toolbar to zoom, reset, copy a pixel, or export a PNG.

Alternatively, run `PPM: Open Preview` from the command palette while a PPM text file is open.

## Development and build

VS Code 1.100 or later, Node.js, and npm are required. Rebuilding the parser also requires Rust and `wasm-pack`.

```bash
npm install
npm run build:wasm
npm run compile
node --test test/*.test.cjs
npm run package
```

`npm run package` builds the production extension assets. Creating a VSIX installer requires the VS Code extension packaging tool separately.

## License

[MIT](LICENSE)
