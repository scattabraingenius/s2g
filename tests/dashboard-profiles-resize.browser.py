"""Browser verification for S2G dashboard layout profiles, 3-handle resizing,
calendar fill-space scaling, and split AI usage cards.

Requires Python Playwright and Chrome.
Run: python3 tests/dashboard-profiles-resize.browser.py --chrome /usr/bin/google-chrome
"""
import argparse
import json
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def make_usage_fixture():
    now = datetime.now(timezone.utc)
    iso = lambda dt: dt.isoformat().replace("+00:00", "Z")
    codex_reset = iso(now + timedelta(days=4, hours=10))
    claude_reset = iso(now + timedelta(days=3, hours=14))
    ag_reset = iso(now + timedelta(days=5, hours=2))
    return {
        "checkedAt": iso(now - timedelta(minutes=5)),
        "providers": [
            {
                "id": "codex",
                "name": "Codex",
                "updatedAt": iso(now - timedelta(minutes=4)),
                "resetCredits": {"available": 1, "nextExpiresAt": iso(now + timedelta(days=4, hours=6))},
                "windows": [{"key": "secondary", "label": "Weekly", "usedPercent": 72, "windowMinutes": 10080, "resetsAt": codex_reset}],
                "cost": {"daily": [{"date": (now - timedelta(days=1)).strftime("%Y-%m-%d"), "tokens": 180000, "costUSD": 6.4}]},
            },
            {
                "id": "claude",
                "name": "Claude",
                "updatedAt": iso(now - timedelta(minutes=4)),
                "windows": [
                    {"key": "secondary", "label": "Weekly", "usedPercent": 43, "windowMinutes": 10080, "resetsAt": claude_reset},
                    {"key": "primary", "label": "Session", "usedPercent": 24, "windowMinutes": 300, "resetsAt": iso(now + timedelta(hours=3))},
                ],
                "cost": {"daily": [{"date": (now - timedelta(days=1)).strftime("%Y-%m-%d"), "tokens": 110000, "costUSD": 3.8}]},
            },
        ],
        "antigravity": {
            "observedAt": iso(now - timedelta(minutes=3)),
            "windows": {
                "weekly": {"remainingPercent": 79.5, "resetsAt": ag_reset},
                "fiveHour": {"remainingPercent": 88, "resetsAt": iso(now + timedelta(hours=4))},
            },
        },
        "history": [
            {"t": iso(now - timedelta(hours=36)), "u": {"codex": {"secondary": 18}, "claude": {"secondary": 14}, "antigravity": {"weekly": 5}}, "r": {"codex": {"secondary": codex_reset}, "claude": {"secondary": claude_reset}, "antigravity": {"weekly": ag_reset}}},
            {"t": iso(now - timedelta(hours=24)), "u": {"codex": {"secondary": 34}, "claude": {"secondary": 25}, "antigravity": {"weekly": 11}}, "r": {"codex": {"secondary": codex_reset}, "claude": {"secondary": claude_reset}, "antigravity": {"weekly": ag_reset}}},
            {"t": iso(now - timedelta(hours=12)), "u": {"codex": {"secondary": 53}, "claude": {"secondary": 34}, "antigravity": {"weekly": 16}}, "r": {"codex": {"secondary": codex_reset}, "claude": {"secondary": claude_reset}, "antigravity": {"weekly": ag_reset}}},
            {"t": iso(now - timedelta(hours=6)), "u": {"codex": {"secondary": 62}, "claude": {"secondary": 39}, "antigravity": {"weekly": 18.5}}, "r": {"codex": {"secondary": codex_reset}, "claude": {"secondary": claude_reset}, "antigravity": {"weekly": ag_reset}}},
        ],
    }


def make_weather_fixture():
    today = datetime.now(timezone.utc).date()
    times, temps, feels, rains, codes = [], [], [], [], []
    for day_off in range(3):
        d = (today + timedelta(days=day_off)).isoformat()
        for h in range(24):
            times.append(f"{d}T{h:02d}:00")
            temps.append(33 + (h % 10) - day_off)
            feels.append(27 + (h % 9) - day_off)
            rains.append(12 if h in (16, 17) else 3)
            codes.append(3 if h < 18 else 2)
    return {
        "utc_offset_seconds": 0,
        "current": {"temperature_2m": 40, "weather_code": 3},
        "daily": {
            "time": [(today + timedelta(days=i)).isoformat() for i in range(5)],
            "weather_code": [3, 3, 61, 63, 61],
            "temperature_2m_max": [40, 40, 47, 54, 54],
            "temperature_2m_min": [32, 32, 31, 42, 29],
        },
        "hourly": {
            "time": times,
            "temperature_2m": temps,
            "apparent_temperature": feels,
            "precipitation_probability": rains,
            "weather_code": codes,
        },
    }


def drag(page, start_x, start_y, end_x, end_y, steps=10):
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    page.mouse.move(end_x, end_y, steps=steps)
    page.mouse.up()


def wait_for_overflow_free(page, label):
    page.wait_for_timeout(120)
    dims = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
    assert dims["sw"] <= dims["iw"] + 1, f"Horizontal overflow at {label}: {dims}"


def run(chrome, shot_dir):
    if shot_dir:
        Path(shot_dir).mkdir(parents=True, exist_ok=True)
    usage = json.dumps(make_usage_fixture())
    weather = json.dumps(make_weather_fixture())

    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=ROOT)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=chrome)
                ctx = browser.new_context(viewport={"width": 1920, "height": 1080}, service_workers="block")

                def handle_route(route):
                    url = route.request.url
                    if url.startswith(f"{base}/fixture-usage.json"):
                        return route.fulfill(content_type="application/json", body=usage)
                    if "api.open-meteo.com" in url:
                        return route.fulfill(content_type="application/json", body=weather)
                    if url.startswith(base):
                        return route.continue_()
                    return route.fulfill(status=503, body="")

                ctx.route("**/*", handle_route)
                page = ctx.new_page()
                errors = []
                page.on("pageerror", lambda err: errors.append(str(err)))

                page.goto(f"{base}/dash/?feed={base}/fixture-usage.json")
                expect(page.locator("#runway svg")).to_be_visible()
                expect(page.locator("#wxStrip svg")).to_be_visible()
                expect(page.locator("#calGrid .d.today")).to_be_visible()
                wait_for_overflow_free(page, "initial 1920")

                if shot_dir:
                    page.screenshot(path=str(Path(shot_dir) / "dash-default-1920.png"))

                # 1. AI usage split and cleanup assertions
                assert page.locator('[data-card="usage-summary"]').is_visible()
                assert page.locator('[data-card="usage-chart"]').is_visible()
                assert page.locator("#feedAge").count() == 0
                assert page.locator(".cc-bar, [data-show]").count() == 0
                assert "Weekly quota remaining" not in page.inner_text("body")
                assert "Feed checked" not in page.inner_text("body")
                assert page.locator("#refreshUsage").is_visible()
                print("PASS split usage: usage-summary and usage-chart separate; feedAge and filter bar removed")

                # 2. Profile CRUD: create copy, create fresh, duplicate validation, switch, reload, rename, duplicate, delete
                page.click("#manageProfiles")
                expect(page.locator("#profilePanel")).to_be_visible()
                if shot_dir:
                    page.screenshot(path=str(Path(shot_dir) / "dash-profiles-panel-1920.png"))

                # Last remaining profile delete button is disabled
                expect(page.locator('#profilePanel [data-pf-act="del"]').first).to_be_disabled()

                # Create copy profile
                page.fill("#profileNewName", "4K Landscape")
                page.click('#profilePanel [data-pf-create="copy"]')
                expect(page.locator("#profileSelect")).to_have_value(page.evaluate("() => JSON.parse(localStorage.getItem('grind.dashboard.v1')).activeProfile"))
                assert page.locator("#profileSelect option").count() == 2

                # Duplicate name rejected
                page.fill("#profileNewName", "4k landscape")
                page.click('#profilePanel [data-pf-create="copy"]')
                expect(page.locator(".pf-err")).to_contain_text("already exists")

                # Create fresh blank profile
                page.fill("#profileNewName", "2K Portrait")
                page.click('#profilePanel [data-pf-create="fresh"]')
                assert page.locator("#profileSelect option").count() == 3

                # Switch to 2K Portrait, hide Calendar, verify independence from Default
                page.click("#profilePanel [data-pf-act='close']")
                page.click("#editLayout")
                expect(page.locator(".lb-name")).to_contain_text("2K Portrait")
                page.locator('[data-card="calendar"] [data-act="hide"]').click()
                expect(page.locator('[data-card="calendar"]')).to_be_hidden()
                page.click('#layoutBar [data-lb="done"]')

                # Reload persists active profile and its hidden card
                page.reload()
                expect(page.locator("#runway svg")).to_be_visible()
                expect(page.locator('[data-card="calendar"]')).to_be_hidden()
                selected_text = page.locator("#profileSelect option:checked").inner_text()
                assert selected_text == "2K Portrait", f"Expected 2K Portrait after reload, got {selected_text}"

                # Switch back to Default via dropdown -> Calendar reappears
                page.select_option("#profileSelect", "default")
                expect(page.locator('[data-card="calendar"]')).to_be_visible()

                # Rename Default -> Desktop HD
                page.click("#manageProfiles")
                page.locator('.pf-row[data-pf-id="default"] [data-pf-act="rename"]').click()
                page.fill(".pf-rename-input", "Desktop HD")
                page.click('.pf-rename-form button[type="submit"]')
                assert page.locator("#profileSelect option:checked").inner_text() == "Desktop HD"

                # Duplicate Desktop HD -> auto-enters inline rename
                page.locator('.pf-row[data-pf-id="default"] [data-pf-act="dup"]').click()
                expect(page.locator(".pf-rename-input")).to_be_visible()
                page.fill(".pf-rename-input", "Phone")
                page.click('.pf-rename-form button[type="submit"]')
                assert page.locator("#profileSelect option").count() == 4
                assert page.locator("#profileSelect option:checked").inner_text() == "Phone"

                # Delete Phone with inline confirm (no browser dialog)
                phone_id = page.evaluate("() => JSON.parse(localStorage.getItem('grind.dashboard.v1')).activeProfile")
                page.locator(f'.pf-row[data-pf-id="{phone_id}"] [data-pf-act="del"]').click()
                expect(page.locator(f'.pf-row[data-pf-id="{phone_id}"] [data-pf-act="confirm-del"]')).to_be_visible()
                page.locator(f'.pf-row[data-pf-id="{phone_id}"] [data-pf-act="confirm-del"]').click()
                assert page.locator("#profileSelect option").count() == 3

                # Delete and re-create same name ("4K Landscape") works cleanly
                page.select_option("#profileSelect", "default")
                fourk_id = page.evaluate("() => Object.entries(JSON.parse(localStorage.getItem('grind.dashboard.v1')).layouts).find(([,v]) => v.name === '4K Landscape')[0]")
                page.locator(f'.pf-row[data-pf-id="{fourk_id}"] [data-pf-act="del"]').click()
                page.locator(f'.pf-row[data-pf-id="{fourk_id}"] [data-pf-act="confirm-del"]').click()
                page.fill("#profileNewName", "4K Landscape")
                page.click('#profilePanel [data-pf-create="copy"]')
                assert page.locator("#profileSelect option:checked").inner_text() == "4K Landscape"
                page.select_option("#profileSelect", "default")
                page.click('#profilePanel [data-pf-act="close"]')
                print("PASS profiles: create (copy/fresh), duplicate check, switch independence, reload persistence, rename, duplicate, inline delete, recreate")

                # 3. Improved 3-handle resizing (right edge, bottom edge, corner, HUD, Fit button, no rubber-band)
                page.click("#editLayout")
                cal = page.locator('[data-card="calendar"]')
                expect(cal.locator(".card-resize-e")).to_be_visible()
                expect(cal.locator(".card-resize-s")).to_be_visible()
                expect(cal.locator(".card-resize")).to_be_visible()

                # Capture edit mode screenshot
                if shot_dir:
                    page.screenshot(path=str(Path(shot_dir) / "dash-edit-mode-1920.png"))

                # Right-edge drag on calendar widens without locking height
                cal_box0 = cal.bounding_box()
                e_handle = cal.locator(".card-resize-e").bounding_box()
                page.mouse.move(e_handle["x"] + e_handle["width"] / 2, e_handle["y"] + e_handle["height"] / 2)
                page.mouse.down()
                page.mouse.move(e_handle["x"] + 220, e_handle["y"] + e_handle["height"] / 2, steps=8)
                expect(cal.locator(".resize-hud")).to_be_visible()
                expect(cal.locator(".resize-hud")).to_contain_text("Auto")
                page.mouse.up()
                cal_box1 = cal.bounding_box()
                assert cal_box1["width"] > cal_box0["width"] + 120, f"Expected right-edge widen: {cal_box0['width']} -> {cal_box1['width']}"
                saved_h = page.evaluate("() => JSON.parse(localStorage.getItem('grind.dashboard.v1')).layouts.default.height.calendar")
                assert saved_h is None, f"Right-edge drag must not lock height, got {saved_h}"

                # Bottom-edge drag on calendar shrinks width back? No, bottom edge changes ONLY height!
                w_before_s = cal_box1["width"]
                s_handle = cal.locator(".card-resize-s").bounding_box()
                drag(page, s_handle["x"] + s_handle["width"] / 2, s_handle["y"] + s_handle["height"] / 2,
                     s_handle["x"] + s_handle["width"] / 2, s_handle["y"] + 160, steps=8)
                cal_box2 = cal.bounding_box()
                assert abs(cal_box2["width"] - w_before_s) <= 2, f"Bottom-edge drag changed width: {w_before_s} -> {cal_box2['width']}"
                assert cal_box2["height"] > cal_box1["height"] + 100, f"Bottom-edge drag did not grow height: {cal_box1['height']} -> {cal_box2['height']}"

                # Verify calendar dates fill down near bottom edge with scaled font
                page.click('#layoutBar [data-lb="done"]')
                page.wait_for_timeout(120)
                cal_metrics = page.evaluate("""() => {
                    const card = document.querySelector('[data-card="calendar"]').getBoundingClientRect();
                    const days = [...document.querySelectorAll('#calGrid .d')];
                    const lastBottom = Math.max(...days.map(d => d.getBoundingClientRect().bottom));
                    const fs = parseFloat(getComputedStyle(document.getElementById('calGrid')).fontSize);
                    return { cardBottom: card.bottom, lastBottom, gap: card.bottom - lastBottom, fs, cardH: card.height };
                }""")
                assert cal_metrics["gap"] < 38, f"Calendar dates left wasted vertical gap: {cal_metrics}"
                assert cal_metrics["fs"] >= 18, f"Calendar font did not scale up cleanly: {cal_metrics}"
                print(f"PASS calendar fill-space: height={cal_metrics['cardH']:.0f}px, gap={cal_metrics['gap']:.1f}px, font={cal_metrics['fs']:.1f}px")

                if shot_dir:
                    page.screenshot(path=str(Path(shot_dir) / "dash-calendar-resized-1920.png"))

                # Fit button clears manual height on calendar
                page.click("#editLayout")
                expect(cal.locator('[data-act="fit"]')).to_be_visible()
                cal.locator('[data-act="fit"]').click()
                saved_h2 = page.evaluate("() => JSON.parse(localStorage.getItem('grind.dashboard.v1')).layouts.default.height.calendar")
                assert saved_h2 is None, f"Fit button must clear height, got {saved_h2}"

                # Shrinking last card in a row (capture or next) actually shrinks (no packSpans rubber-band)
                nx = page.locator('[data-card="next"]')
                nx.scroll_into_view_if_needed()
                nx_w0 = nx.bounding_box()["width"]
                nx_e = nx.locator(".card-resize-e").bounding_box()
                drag(page, nx_e["x"] + nx_e["width"] / 2, nx_e["y"] + nx_e["height"] / 2,
                     nx_e["x"] - 260, nx_e["y"] + nx_e["height"] / 2, steps=8)
                nx_w1 = nx.bounding_box()["width"]
                assert nx_w1 < nx_w0 - 150, f"Shrinking next card rubber-banded: {nx_w0} -> {nx_w1}"

                # Vertical resize of Weekly quota chart grows SVG height
                chart_card = page.locator('[data-card="usage-chart"]')
                chart_card.scroll_into_view_if_needed()
                svg_h0 = chart_card.locator("#runway svg").bounding_box()["height"]
                cs = chart_card.locator(".card-resize-s").bounding_box()
                drag(page, cs["x"] + cs["width"] / 2, cs["y"] + cs["height"] / 2,
                     cs["x"] + cs["width"] / 2, cs["y"] + 160, steps=8)
                page.click('#layoutBar [data-lb="done"]')
                page.wait_for_timeout(150)
                svg_h1 = chart_card.locator("#runway svg").bounding_box()["height"]
                assert svg_h1 > svg_h0 + 100, f"Weekly quota SVG did not grow vertically: {svg_h0} -> {svg_h1}"
                print(f"PASS resize handles: right-edge, bottom-edge, Fit button, no rubber-band, chart SVG {svg_h0:.0f}px -> {svg_h1:.0f}px")

                # Reset back to default for responsive checks
                page.click("#editLayout")
                page.click('#layoutBar [data-lb="reset"]')
                page.click('#layoutBar [data-lb="done"]')

                # 4. Responsive overflow checks at 1920, 1440, 1024, 390
                for w, h in [(1920, 1080), (1440, 900), (1024, 900), (390, 844)]:
                    page.set_viewport_size({"width": w, "height": h})
                    wait_for_overflow_free(page, f"{w}x{h}")
                    if w == 390 and shot_dir:
                        page.screenshot(path=str(Path(shot_dir) / "dash-phone-390.png"))
                print("PASS responsive: zero horizontal overflow at 1920, 1440, 1024, and 390px")

                # 5. Wall layout (?layout=wall) hides profile controls and private cards
                wall = ctx.new_page()
                wall.on("pageerror", lambda err: errors.append(str(err)))
                wall.goto(f"{base}/dash/?layout=wall&feed={base}/fixture-usage.json")
                expect(wall.locator("#runway svg")).to_be_visible()
                expect(wall.locator("#profileCtl")).to_be_hidden()
                expect(wall.locator("#profilePanel")).to_be_hidden()
                expect(wall.locator("#upNext")).to_be_hidden()
                expect(wall.locator("#trackerCard")).to_be_hidden()
                expect(wall.locator("#rosterCard")).to_be_hidden()
                print("PASS wall isolation: ?layout=wall hides profile controls and private cards")

                assert not errors, f"Page errors: {errors}"
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--chrome", default="/usr/bin/google-chrome")
    parser.add_argument("--screenshots", default="")
    args = parser.parse_args()
    run(args.chrome, args.screenshots)
