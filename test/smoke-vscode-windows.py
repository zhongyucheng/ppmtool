from pathlib import Path
import argparse
import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description="Run installed VSIX refresh smoke in an isolated Windows VS Code profile.")
parser.add_argument("vsix", type=Path)
parser.add_argument("--code", type=Path, default=Path(os.environ["ProgramFiles"]) / "Microsoft VS Code" / "Code.exe")
args = parser.parse_args()
if not args.code.is_file() or not args.vsix.is_file():
    parser.error("VS Code executable or VSIX not found")
with tempfile.TemporaryDirectory(prefix="ppm-vsix-smoke-") as d:
    root = Path(d)
    profile, extensions = root/"profile", root/"extensions"
    code = str(args.code)
    cli = args.code.parent / "bin" / "code.cmd"
    subprocess.run([str(cli), "--user-data-dir", str(profile), "--extensions-dir", str(extensions), "--install-extension", str(args.vsix.resolve())], check=True)
    settings = profile/"User"/"settings.json"
    settings.parent.mkdir(parents=True, exist_ok=True)
    settings.write_text(json.dumps({"security.workspace.trust.enabled":False,"workbench.startupEditor":"none","update.mode":"none","extensions.autoUpdate":False,"telemetry.telemetryLevel":"off"}))
    ppm = root/"map[floor1]-fixture.ppm"
    def contents(rgb, n=64):
        return f"P6\n{n} {n}\n255\n".encode() + bytes(rgb)*(n*n)
    ppm.write_bytes(contents((14,40,237)))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    proc = subprocess.Popen([code,"--user-data-dir",str(profile),"--extensions-dir",str(extensions),f"--remote-debugging-port={port}","--disable-workspace-trust","--skip-welcome","--skip-release-notes",str(ppm)])
    try:
        endpoint = f"http://127.0.0.1:{port}"
        deadline = time.monotonic()+35
        while True:
            try:
                urllib.request.urlopen(endpoint+"/json/version",timeout=0.5).close()
                break
            except OSError:
                if time.monotonic() > deadline: raise
                time.sleep(.25)
        with sync_playwright() as pw:
            b = pw.chromium.connect_over_cdp(endpoint)
            deadline = time.monotonic()+45
            command_sent = False
            while True:
                pages = [p for c in b.contexts for p in c.pages]
                views = [f for p in pages for f in p.frames if f.locator("#pipeline-status").count()]
                if not views and not command_sent:
                    for page in pages:
                        if page.locator(".monaco-editor[data-uri$='fixture.ppm']").count():
                            page.keyboard.press("Control+Shift+p")
                            page.locator(".quick-input-widget input").wait_for(state="visible", timeout=5000)
                            page.keyboard.type("PPM: Open Preview")
                            page.locator(".quick-input-widget").get_by_text("PPM: Open Preview", exact=True).wait_for(timeout=5000)
                            page.keyboard.press("Enter")
                            command_sent = True
                            break
                if views: break
                if time.monotonic() > deadline: raise AssertionError([(p.url,[f.url for f in p.frames]) for c in b.contexts for p in c.pages])
                time.sleep(.2)
            f = views[0]
            def state(key):
                f.wait_for_function("key => document.querySelector('#loading').dataset.i18n === key",arg=key,timeout=10000)
            def pixel(rgb, color_is_current=True):
                f.wait_for_function("""rgb => {
                    let c=document.querySelector('#canvas');
                    return c.width > 1 && c.height > 1 && [...c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data].join(',')===rgb.join(',');
                }""",arg=[*rgb,255],timeout=10000)
                for sel in ["#btn-copy","#btn-save"]:
                    assert f.locator(sel).is_enabled() == color_is_current
            state("pipelineLoaded")
            pixel((14,40,237))
            print("VSIX opened and rendered actual P6 RGB", flush=True)
            # The fixture uses uniform colors so either pane must report the same
            # signed difference, even after zooming from the right pane.
            against = root/"against.ppm"
            against.write_bytes(contents((24,30,237)))
            f.locator("#comparison-input").set_input_files(str(against))
            f.locator("#comparison-labels").wait_for(state="visible", timeout=10000)
            def comparison_sample(side):
                box = f.locator("#canvas").bounding_box()
                point = {"x": box["width"] * side, "y": box["height"] / 2}
                f.locator("#canvas").hover(position=point)
                f.wait_for_function("document.querySelector('#comparison-values').textContent === '24 30 237  ·  Δ(B−A) 10 -10 0'")
                return point
            comparison_sample(.25)
            point = comparison_sample(.75)
            before = f.locator("#info-scale").inner_text()
            f.page.mouse.wheel(0, -120)
            f.wait_for_function("before => document.querySelector('#info-scale').textContent !== before", arg=before)
            box = f.locator("#canvas").bounding_box()
            mouse = f.page.mouse
            x, y = box["x"] + point["x"], box["y"] + point["y"]
            old_x = f.locator("#pixel-x").inner_text()
            mouse.move(x, y)
            mouse.down()
            mouse.move(x + 10, y, steps=3)
            mouse.up()
            comparison_sample(.75)
            new_x = f.locator("#pixel-x").inner_text()
            assert new_x != old_x
            comparison_sample(.25)
            assert f.locator("#pixel-x").inner_text() == new_x
            f.locator("#canvas").click(position=point)
            assert f.locator("#btn-lock").get_attribute("aria-pressed") == "true"
            f.locator("#btn-lock").click()
            f.locator("#comparison-close").click()
            f.locator("#comparison-labels").wait_for(state="hidden")
            print("Comparison linked both panes, showed signed RGB delta, zoomed and locked from B", flush=True)
            against.write_bytes(contents((1,2,3), 2))
            f.locator("#comparison-input").set_input_files(str(against))
            f.locator(".copy-toast.show").filter(has_text="对比图须与原图像素尺寸一致。").wait_for(timeout=10000)
            assert not f.locator("#comparison-labels").is_visible()
            ppm.write_bytes(b"P6\n64 64\n255\n\xff")
            state("refreshingPrevious")
            pixel((14,40,237), False)
            ppm.write_bytes(contents((41,180,38)))
            state("pipelineLoaded")
            pixel((41,180,38))
            print("Half-write retained previous frame; complete overwrite published new frame", flush=True)
            for rgb in ((125,21,73),(200,21,73),(249,21,73)):
                ppm.write_bytes(contents(rgb))
                time.sleep(.03)
            state("pipelineLoaded")
            pixel((249,21,73))
            print("Rapid overwrite rendered newest generation", flush=True)
            ppm.unlink()
            state("previousFrameError")
            pixel((249,21,73), False)
            assert f.locator("#loading").get_attribute("data-error-key") == "fileMissing"
            ppm.write_bytes(contents((20,149,234)))
            state("pipelineLoaded")
            pixel((20,149,234))
            print("Delete disabled actions and restore recovered preview", flush=True)
            b.close()
    finally:
        if proc.poll() is None:
            subprocess.run(["taskkill","/PID",str(proc.pid),"/T","/F"], capture_output=True)
            proc.wait(timeout=8)
        time.sleep(1)
