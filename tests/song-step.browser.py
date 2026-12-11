"""Previous / Next on the Studio song page: move song to song in list order during a rating session.

Run with a static server at the repo root:
    python3 -m http.server 8765 --bind 127.0.0.1
    APP_BASE_URL=http://127.0.0.1:8765 python3 tests/song-step.browser.py
Firebase is blocked, so no real account is touched.
"""
import os, re, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("APP_BASE_URL", "http://127.0.0.1:8765")
errors = []


def ok(msg):
    print("PASS " + msg)


def list_keys(page):
    return page.evaluate("[...document.querySelectorAll('.song-row-select')].map(b => b.dataset.song)")


def open_key(page):
    return page.evaluate("new URLSearchParams(location.search).get('song')")


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=os.environ.get("BROWSER_EXECUTABLE") or None)
    for width, height, label in [(1440, 1000, "desktop"), (390, 844, "phone")]:
        ctx = browser.new_context(viewport={"width": width, "height": height}, service_workers="block")
        ctx.route(re.compile(r"gstatic\.com|firebaseio\.com|googleapis\.com"), lambda r: r.abort())
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(f"{label}: {e}"))
        page.goto(BASE + "/studio/")
        page.wait_for_function("window.STUDIO && document.querySelector('.song-row-select')")
        keys = list_keys(page)
        assert len(keys) >= 3, keys
        page.goto(BASE + "/studio/?song=" + keys[0])
        step = page.locator("#page .song-step-top")
        step.wait_for()
        prev, nxt = step.locator("[data-song-step=prev]"), step.locator("[data-song-step=next]")
        assert prev.is_disabled() and nxt.is_enabled()
        assert step.locator(".meta").inner_text() == f"1 of {len(keys)}", step.locator(".meta").inner_text()
        ok(f"{label}: first song shows '1 of {len(keys)}', Previous disabled")

        nxt.click(); page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[1]!r}")
        nxt = page.locator("#page .song-step-top [data-song-step=next]"); nxt.click()
        page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[2]!r}")
        assert page.locator("#page .song-step-top .meta").inner_text() == f"3 of {len(keys)}"
        page.locator("#page .song-step-top [data-song-step=prev]").click()
        page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[1]!r}")
        ok(f"{label}: Next, Next, Previous follows the list order")

        bottom = page.locator("#page .song-step-bottom [data-song-step=next]")
        bottom.scroll_into_view_if_needed(); bottom.click()
        page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[2]!r}")
        assert page.evaluate("document.getElementById('pageWrap').scrollTop") == 0
        page.locator("#page .song-step-top [data-song-step=prev]").click()
        page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[1]!r}")
        ok(f"{label}: the Next button under the takes works too and lands at the top of the next song")

        page.keyboard.press("]"); page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[2]!r}")
        page.keyboard.press("["); page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[1]!r}")
        ok(f"{label}: ] and [ keys step the same way")

        # Typed Next action is saved before moving on, and stays on the song it was typed for.
        box = page.locator("#page [data-song-text=next]")
        box.fill("step test note")
        page.locator("#page .song-step-top [data-song-step=next]").click()
        page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[2]!r}")
        assert page.locator("#page [data-song-text=next]").input_value() != "step test note"
        page.locator("#page .song-step-top [data-song-step=prev]").click()
        page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {keys[1]!r}")
        assert page.locator("#page [data-song-text=next]").input_value() == "step test note"
        ok(f"{label}: a half-typed Next action is saved to its own song before stepping")

        # A song that leaves the filter (status changed) still steps to its neighbour, not back to the top.
        page.locator("#page [data-song-field=status]").select_option("needs_review")
        page.evaluate("""(() => { const f = document.getElementById('fStatus'); f.value = 'needs_review'; f.dispatchEvent(new Event('change', {bubbles:true})); })()""")
        filtered = list_keys(page)
        if keys[1] in filtered and len(filtered) >= 3:
            i = filtered.index(keys[1])
            page.locator("#page [data-song-field=status]").select_option("complete")
            meta = page.locator("#page .song-step-top .meta").inner_text()
            assert meta.startswith("Not in the current filter"), meta
            want = filtered[i + 1] if i + 1 < len(filtered) else None
            if want:
                page.locator("#page .song-step-top [data-song-step=next]").click()
                page.wait_for_function(f"new URLSearchParams(location.search).get('song') === {want!r}")
            ok(f"{label}: a song marked Complete under a Needs review filter steps on to the next unrated song")
        page.evaluate("""(() => { const f = document.getElementById('fStatus'); f.value = 'all'; f.dispatchEvent(new Event('change', {bubbles:true})); })()""")
        ctx.close()
    browser.close()

if errors:
    print("\n".join(errors)); sys.exit(1)
print("ALL PASS")
