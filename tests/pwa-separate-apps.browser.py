"""Verify that Dashboard, Tracker, Studio Desk, Roster, Studio Board, and Capture
expose separate, installable Chrome PWA identities when hosted under /s2g/.

Run: python3 tests/pwa-separate-apps.browser.py --chrome /usr/bin/google-chrome
"""
import argparse
import io
import json
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import unquote, urljoin, urlparse

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "/s2g/"

APPS = [
    ("/s2g/dash/", "S2G Dashboard"),
    ("/s2g/tracker/", "S2G Tracker"),
    ("/s2g/studio/desk/", "S2G Studio Desk"),
    ("/s2g/roster/", "S2G Roster"),
    ("/s2g/studio/", "Studio Board"),
    ("/s2g/capture/", "Grind Capture"),
]

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
}


class S2GHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def do_GET(self):
        parsed = urlparse(self.path)
        req_path = unquote(parsed.path)
        if not req_path.startswith(PREFIX):
            self.send_response(404)
            self.end_headers()
            return
        rel = req_path[len(PREFIX):]
        if not rel or rel.endswith("/"):
            rel += "index.html"
        target = (ROOT / rel).resolve()
        if not str(target).startswith(str(ROOT.resolve())) or not target.is_file():
            self.send_response(404)
            self.end_headers()
            return
        ctype = MIME_TYPES.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


def run(chrome):
    with ThreadingHTTPServer(("127.0.0.1", 0), S2GHandler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}"
        seen_ids = []
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=chrome, headless=True)
                context = browser.new_context()
                context.route(
                    "**/*",
                    lambda route: route.continue_()
                    if urlparse(route.request.url).netloc == urlparse(base).netloc
                    else route.abort(),
                )
                page = context.new_page()
                page_errors = []
                csp_errors = []
                page.on("pageerror", lambda err: page_errors.append(str(err)))
                page.on(
                    "console",
                    lambda msg: csp_errors.append(msg.text)
                    if msg.type == "error" and "Content Security Policy" in msg.text
                    else None,
                )
                cdp = context.new_cdp_session(page)

                for app_path, expected_name in APPS:
                    url = base + app_path
                    page.goto(url, wait_until="domcontentloaded")
                    page.wait_for_function("() => 'serviceWorker' in navigator", timeout=5000)
                    page.evaluate("() => navigator.serviceWorker.ready")
                    page.wait_for_timeout(150)

                    app_manifest = cdp.send("Page.getAppManifest")
                    assert app_manifest["errors"] == [], f"{app_path}: manifest parse errors {app_manifest['errors']}"
                    manifest_data = json.loads(app_manifest["data"])
                    assert manifest_data["name"] == expected_name, f"{app_path}: expected name {expected_name!r}, got {manifest_data['name']!r}"

                    parsed_manifest = app_manifest.get("manifest")
                    assert parsed_manifest, f"{app_path}: Chrome did not return processed manifest"
                    got_id = urlparse(parsed_manifest["id"]).path
                    got_start = urlparse(parsed_manifest["startUrl"]).path
                    got_scope = urlparse(parsed_manifest["scope"]).path
                    assert got_id == app_path, f"{app_path}: expected id path {app_path}, got {got_id}"
                    assert got_start == app_path, f"{app_path}: expected startUrl path {app_path}, got {got_start}"
                    assert got_scope == app_path, f"{app_path}: expected scope path {app_path}, got {got_scope}"

                    inst = cdp.send("Page.getInstallabilityErrors")
                    real_errors = [e for e in inst.get("installabilityErrors", []) if e.get("errorId") != "in-incognito"]
                    assert real_errors == [], f"{app_path}: installability errors {real_errors}"

                    manifest_href = page.locator('link[rel="manifest"]').get_attribute("href")
                    manifest_url = urljoin(url, manifest_href)
                    icons = manifest_data.get("icons", [])
                    assert len(icons) >= 3, f"{app_path}: expected >= 3 icons, got {len(icons)}"
                    for icon in icons:
                        icon_url = urljoin(manifest_url, icon["src"])
                        resp = context.request.get(icon_url)
                        assert resp.status == 200, f"{app_path}: icon {icon_url} returned HTTP {resp.status}"
                        img = Image.open(io.BytesIO(resp.body()))
                        actual_size = f"{img.width}x{img.height}"
                        assert actual_size == icon["sizes"], f"{app_path}: icon {icon['src']} size {actual_size} != {icon['sizes']}"

                    seen_ids.append(parsed_manifest["id"])
                    print(f"PASS {app_path}: name={expected_name!r}, id={got_id}, start={got_start}, scope={got_scope}, icons={len(icons)}, installable=yes")

                assert len(set(seen_ids)) == len(APPS), f"Duplicate Chrome app IDs found: {seen_ids}"
                assert csp_errors == [], f"CSP console errors: {csp_errors}"
                assert page_errors == [], f"Page errors: {page_errors}"
                print(f"PASS all {len(APPS)} apps have distinct Chrome PWA identities and zero installability/CSP errors")
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--chrome", default="/usr/bin/google-chrome")
    args = parser.parse_args()
    run(args.chrome)
