# PPM Image Preview

Supports Netpbm P1/P4 (PBM), P2/P5 (PGM), P3/P6 (PPM), and P7 (PAM) BLACKANDWHITE, GRAYSCALE, RGB and their _ALPHA tuples. Open .pbm, .pgm, .ppm, .pam or .pnm; the file magic chooses the decoder. Pixel inspection and copying retain native PAM alpha values. Display and PNG use normalized 8-bit channels and retain transparency, not the original bit depth.

English | [简体中文](README.md)

PPM Image Preview is a VS Code extension that uses Rust and WebAssembly to parse Netpbm images. It helps you inspect image-processing output, check pixel colors, and read positions using different coordinate conventions.

## Interface

With details collapsed, the bottom toolbar shows pixel values and frequently used actions.

![Compact image preview](images/preview-compact.jpg)

Expand Details to inspect image metadata, change the coordinate system, and view a magnified pixel preview.

![Expanded details and coordinate settings](images/preview.jpg)

The screenshots show a sample image in a browser preview environment.

## Features

- **Netpbm support:** Read ASCII and binary PBM, PGM, and PPM, plus standard PAM. Formats with a Maxval support channel limits up to 65535.
- **Compact interface:** The bottom bar shows X, Y, RGB, and a color swatch. Details expand on demand, and toolbar controls wrap in narrow windows.
- **Zoom and pan:** Zoom around the pointer with the mouse wheel and drag to pan. Single-finger dragging and pinch zoom are also supported.
- **Pixel inspection:** Move the pointer over the image to inspect position and color. A crosshair follows the pointer and Details shows a magnified local preview.
- **Configurable coordinates:** Choose any corner or the center as the origin and set the positive direction of each axis independently. The settings are saved for later previews.
- **Copy and export:** Copy the sampled position, RGB values, and hexadecimal color, or export the image as PNG.
- **Refresh and language selection:** The preview watches the open image file for changes. Chinese and English are available, and the selected language is saved.

## Install and open

VS Code 1.100 or later is required. After installing the extension, open a `.pbm`, `.pgm`, `.ppm`, `.pam`, or `.pnm` file in VS Code to display it with PPM Preview.

If the file is already open as text, run **PPM: Open Preview** from the command palette. You can also use the editor's **Reopen Editor With** action and choose **PPM Preview**.

## Usage

### Navigate the image

| Action | Result |
| --- | --- |
| Mouse wheel | Zoom around the pointer |
| Drag with the left mouse button | Pan the image |
| `−` / `+` | Zoom out or in |
| Reset | Center and fit the image in the available canvas, up to 100% |
| Single-finger drag / pinch | Pan / zoom on a touch device |

The zoom range is 1%–10000%. The image is smoothed when zoomed out and pixel edges remain sharp when zoomed in. Resizing the window or expanding Details changes the available canvas area.

### Inspect and copy a pixel

1. Move the pointer over an image pixel. The bottom bar shows its X, Y, RGB values, and color swatch.
2. Expand **Details** to inspect nearby pixels in the magnified preview. A box marks the current pixel.
3. Select **Copy pixel** to copy the position, RGB values, and Hex color, for example:

   ```text
   Position: (12, 34)
   RGB: (128, 64, 32)
   Hex: #804020
   ```

After the pointer leaves the canvas, Copy uses the most recently sampled valid pixel. The interface displays a prompt if no valid pixel is selected.

### Set the origin and axis directions

Open **Details → Coordinate system** and select:

- **Origin:** top left, top right, bottom left, bottom right, or center.
- **Positive X:** right or left.
- **Positive Y:** down or up.

By default the top-left pixel is `(0, 0)`, X increases to the right, and Y increases downward. Changes update the selected pixel immediately and are saved for later previews. The bottom bar and copied position use the selected coordinate system, while color values come from the corresponding image pixel.

The center origin is the geometric center of the pixel coordinate range, `((width - 1) / 2, (height - 1) / 2)`. For example, a 4×4 image has its center at original coordinates `(1.5, 1.5)`. With positive X to the right and positive Y downward, the top-left pixel is shown as `(-1.5, -1.5)`. Odd-sized dimensions have a center pixel; even-sized dimensions produce half-integer coordinates.

### Export PNG and change language

Select **Export PNG** and choose a destination in the save dialog. The PNG uses image A’s 8-bit display colors. Zoom and pan do not change its dimensions; PNG export retains transparency but not the original sample depth.

Expand **Details** and select **中文** or **EN** to switch languages. The selection is saved for new previews.

## Notes

- Image input is limited to 256 MiB and PNG export data to 128 MiB. A decoded image may use more memory than its file size.
- Display RGB, the swatch, Hex and PNG use 8-bit colors. When Maxval is not 255, the readout and clipboard also show exact raw RGB and Maxval. Raw sampling reuses the original image buffer rather than allocating a full RGB16 copy; a comparison retains one source buffer per image.
- Origin and direction settings affect displayed and copied positions. They do not change the file or the exported image.
- Coordinate and language preferences are stored in VS Code extension global state. Other already-open previews do not update immediately; new previews read the saved settings.
- For binary Netpbm files containing multiple images, the preview shows only the first image. A/B comparison still requires two separate files.
- If an image fails to load, check that its header identifies one of the supported Netpbm formats, verify its size, and review the error shown in VS Code.

## Development and build

Use Node.js 24 LTS (or a compatible Node.js version), npm, and VS Code 1.100 or later. Builds require Rust with the `wasm32-unknown-unknown` target and `wasm-pack`. CI uses Rust 1.95.0 and wasm-pack 0.14.0.

```bash
npm ci
npm run build:wasm
npm run compile
node --test "test/*.test.cjs"
npx tsc --noEmit
npx --yes @vscode/vsce@4.1.1 package --out ppm-preview.vsix
python test/check-vsix.py ppm-preview.vsix
```

`npm run compile` builds development assets; generate WASM first. Both `npm run package` and VSIX packaging rebuild WASM and fail if a runtime asset is missing.

For a desktop smoke test on Windows, install `playwright` in a test Python environment, then run `python test/smoke-vscode-windows.py ppm-preview.vsix`. The test installs the VSIX in an isolated VS Code profile and extension directory and checks the first frame, partial writes, rapid overwrites, and recovery after deletion. Use `--code <path to Code.exe>` for a non-default installation.

## License

[MIT](LICENSE)

### Preview interaction updates

- 100% restores actual size around the viewport center; Fit recenters the image.
- Click the image to lock a pixel; click again or use Unlock pixel to release it. Dragging still pans.
- File refresh retains zoom, pan and sample position, updating the sampled color. Samples outside new dimensions are cleared and unlocked.
- All Maxval ranges are normalized to 8-bit display; zero dimensions and samples exceeding Maxval are rejected.

During a failed refresh, the viewer labels the previous frame and disables copy and export until a fresh image is loaded.

## GitHub automation and packages

- [Actions](https://github.com/zhongyucheng/ppmtool/actions) tests and packages on Windows and Ubuntu for PRs, pushes to `main`, and manual runs. Download the `ppm-preview-vsix` artifact from a successful run for testing. It is retained for 14 days and is not a release.
- [Releases](https://github.com/zhongyucheng/ppmtool/releases) provides the stable VSIX and `SHA256SUMS.txt`. Install it with `code --install-extension ppm-preview-<version>.vsix`. Verify it with `Get-FileHash <file> -Algorithm SHA256` on Windows or `sha256sum -c SHA256SUMS.txt` on Linux.
- To publish, update the version in `package.json` and `package-lock.json` on `main`, then push its matching `vX.Y.Z` tag. The stable tag must match the version at a commit in `main` history. Once Windows and Ubuntu checks pass, the workflow creates a GitHub Release. For stable versions newer than `0.2.0`, it verifies the release VSIX before automatically publishing to the VS Code Marketplace. Ordinary commits and PRs do not publish.

### Compare two images

Open a supported Netpbm image, then use **Compare Netpbm…** to choose another local image with the same dimensions. Pan, zoom, and pixel lock are synchronized. The status bar shows A/B display RGB and the signed channel difference Δ(B−A) at the same pixel index.

- When either Maxval is not 255, it also shows raw values. Raw RGB differences require matching Maxval values and either two PBM images or two non-PBM images; PBM encodes black as 1, so its raw samples cannot be directly subtracted from non-PBM samples.
- When either image has native alpha, the bar shows both 8-bit alpha values and Δα(B−A); images without alpha are displayed as fully opaque (255). If either Maxval is not 255, available raw alpha samples are also shown. Raw Δα requires both images to have native alpha and matching Maxval values. For example, at Maxval 65535, raw alpha 32768 → 32769 displays as 127 → 127: display delta 0, raw delta +1. Missing raw alpha is shown as “—”, not 0.

The viewer does not register images. Pixel copy, PNG export, and file watching still apply to A; reselect B to update its snapshot.
