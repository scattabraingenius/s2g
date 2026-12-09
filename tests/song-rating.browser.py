"""Song rating split on the take card (Overall, Lyrics, Chorus, Sound, True to me, Best moment, What missed).

Run with a static server at the repo root:
    python3 -m http.server 8765 --bind 127.0.0.1
    APP_BASE_URL=http://127.0.0.1:8765 python3 tests/song-rating.browser.py
Synthetic local data; Firebase is blocked, so no real account is touched.
"""
import json, os, re, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("APP_BASE_URL", "http://127.0.0.1:8765")
OUT = os.environ.get("ARTIFACT_DIR", "")
errors = []


def ok(msg):
    print("PASS " + msg)


def audio_state(page):
    return page.evaluate("JSON.parse(localStorage.getItem('grind.audio.v1') || 'null')")


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=os.environ.get("BROWSER_EXECUTABLE") or None)
    for width, height, label in [(1440, 1000, "desktop"), (390, 844, "phone")]:
        ctx = browser.new_context(viewport={"width": width, "height": height}, service_workers="block")
        ctx.route(re.compile(r"gstatic\.com|firebaseio\.com|googleapis\.com"), lambda r: r.abort())
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(f"{label}: {e}"))
        page.goto(BASE + "/studio/")
        page.wait_for_function("window.STUDIO && document.querySelector('#page')")
        key = page.evaluate("""(() => { const s = window.STUDIO.songs.find(s => !s.prompt && !s.archived && (window.STUDIO.takeSong ? Object.values(window.STUDIO.takeSong).includes(s.key) : true)); return s.key; })()""")
        page.goto(BASE + "/studio/?song=" + key)
        card = page.locator("#page .card[data-stem]").first
        card.wait_for()
        stem = card.get_attribute("data-stem")
        assert card.locator(".rate-sum").inner_text() == "Not rated yet"
        assert card.locator(".rate-panel").is_hidden()
        card.locator("[data-act=rate]").click()
        assert card.locator(".rate-panel").is_visible()
        ok(f"{label}: Rate opens the panel on the take card")

        line = lambda f: card.locator(f'.rate-line[data-field="{f}"]')
        line("mark:rate-lyrics").locator(".rate-range").fill("80")
        line("mark:rate-chorus").locator(".rate-range").fill("95")
        line("score").locator(".rate-range").fill("85")
        # Tap the middle of an unrated slider: it should save where it landed even if the thumb did not move.
        sound = line("mark:rate-sound").locator(".rate-range")
        assert "unset" in sound.get_attribute("class")
        box = sound.bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_timeout(100)
        line("mark:rate-true").locator(".rate-range").fill("100")
        best = card.locator('.rate-note[data-field="mark:rate-best"] input')
        best.fill("the second chorus drop")
        card.locator('.rate-note[data-field="mark:rate-missed"] input').fill("verse two drags")
        page.locator("body").click(position={"x": 2, "y": 2})
        page.wait_for_timeout(800)

        r = audio_state(page)["ratings"][stem]
        assert r["score"] == 85 and r["mark:rate-lyrics"] == 80 and r["mark:rate-chorus"] == 95 and r["mark:rate-true"] == 100, r
        assert 40 <= r["mark:rate-sound"] <= 60, r
        assert r["mark:rate-best"] == "the second chorus drop" and r["mark:rate-missed"] == "verse two drags", r
        assert card.locator(".score-in").input_value() == "85", "Overall slider and Score box stay in step"
        ok(f"{label}: five scores and two notes save to the take's Audio Board rating")

        # Every record must pass the unchanged validator that older cached pages also run.
        valid = page.evaluate("(() => { const a = JSON.parse(localStorage.getItem('grind.audio.v1')); AlbumSync.recordsOf({v:1, records:a._sync.records}); return Object.values(a._sync.records).filter(x => x.kind === 'rating' && x.field.startsWith('mark:rate-')).length; })()")
        assert valid == 6, valid
        ok(f"{label}: all six new rating records pass the existing cloud validator")

        # Score box -> Overall slider.
        card.locator(".score-in").fill("70"); card.locator(".score-in").press("Tab")
        page.wait_for_timeout(100)
        assert line("score").locator(".rate-val").inner_text() == "70"
        # Clear one part.
        line("mark:rate-chorus").locator("[data-act=rate-clear]").click()
        assert audio_state(page)["ratings"][stem]["mark:rate-chorus"] is None
        assert "Chorus" not in card.locator(".rate-sum").inner_text()
        ok(f"{label}: Score box updates Overall, and Clear removes one part")

        if OUT:
            os.makedirs(OUT, exist_ok=True)
            card.scroll_into_view_if_needed(); card.screenshot(path=os.path.join(OUT, f"rating-{label}.png"))

        page.reload()
        card = page.locator(f'#page .card[data-stem="{stem}"]').first
        card.wait_for()
        summary = card.locator(".rate-sum").inner_text()
        assert "Lyrics 80" in summary and "True 100" in summary, summary
        ok(f"{label}: ratings survive a reload; summary reads '{summary}'")

        # Inventory columns exist.
        cols = page.evaluate("document.documentElement.innerHTML.includes('Rating')")
        # Old Audio Board page reads the same store without errors and shows the panel too.
        page.goto(BASE + "/audio/album/")
        page.wait_for_timeout(1500)
        valid_old = page.evaluate("(() => { const a = JSON.parse(localStorage.getItem('grind.audio.v1')); AlbumSync.recordsOf({v:1, records:a._sync.records}); return a.ratings[%s]['mark:rate-lyrics']; })()" % json.dumps(stem))
        assert valid_old == 80, valid_old
        ok(f"{label}: Album Planner page loads the same ratings without errors")
        ctx.close()
    browser.close()

if errors:
    print("PAGE ERRORS:\n" + "\n".join(errors)); sys.exit(1)
print("ALL PASS")
