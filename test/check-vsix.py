"""Check the installed paths of the extension's runtime assets."""
import sys
from zipfile import ZipFile

required = [
    "extension.js",
    "webview/main.js",
    "webview/worker.js",
    "webview/styles.css",
    "pkg/ppm_parser.js",
    "pkg/ppm_parser_bg.wasm",
]
with ZipFile(sys.argv[1]) as package:
    for asset in required:
        data = package.read(f"extension/dist/{asset}")
        if not data or (asset.endswith(".wasm") and not data.startswith(b"\x00asm")):
            raise ValueError(f"Invalid VSIX asset: {asset}")
print("Verified VSIX entry point, webview, worker, and WASM")
