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
ORDER = ["score", "mark:rate-lyrics", "mark:rate-chorus", "mark:rate-sound", "mark:rate-true", "mark:rate-best", "mark:rate-missed", "note"]
# Which rating field has focus: the data-field of its row, or "note" for the take's Notes box.
FOCUSED = """(() => { const a = document.activeElement; if (!a) return null;
  if (a.matches('textarea.note')) return 'note';
  const f = a.closest('[data-field]'); return f ? f.dataset.field + (a.matches('.rate-num') ? '#num' : '') : a.tagName; })()"""


def ok(msg):
    print("PASS " + msg)


def audio_state(page):
    return page.evaluate("JSON.parse(localStorage.getItem('grind.audio.v1') || 'null')")


def pressed(card):
    return card.evaluate("c => [...c.querySelectorAll('.seg[aria-pressed=true]')].map(b => b.dataset.status).join(',')")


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
        line = lambda f: card.locator(f'.rate-line[data-field="{f}"]')
        rng = lambda f: line(f).locator(".rate-range")
        num = lambda f: line(f).locator(".rate-num")

        # 1. Open on select, no Rate click. Unrated reads "–" (empty box, placeholder) and the slider is dimmed.
        assert card.locator(".rate-sum").inner_text() == "Not rated yet"
        assert card.locator(".rate-panel").is_visible(), "rating panel is open without pressing anything"
        assert card.locator("[data-act=rate]").get_attribute("aria-expanded") == "true"
        for f in ORDER[:5]:
            assert rng(f).get_attribute("step") == "1", f
            assert "unset" in rng(f).get_attribute("class"), f
            assert num(f).input_value() == "" and num(f).get_attribute("placeholder") == "–", f
        ok(f"{label}: song page take shows all ratings open, step 1, unrated shown as '–'")

        # Collapse still works, and nothing remembers it (reload re-opens).
        card.locator("[data-act=rate]").click()
        assert card.locator(".rate-panel").is_hidden()
        page.reload(); card = page.locator(f'#page .card[data-stem="{stem}"]').first; card.wait_for()
        assert card.locator(".rate-panel").is_visible(), "collapse is not remembered across a reload"
        ok(f"{label}: Ratings toggle collapses the panel, and a reload opens it again")

        # 2. Keyboard entry on a slider: digits type the value, arrows move 1, Shift+arrow / PageUp move 10.
        before_status = pressed(card)
        rng("score").focus()
        page.keyboard.type("98")
        assert rng("score").input_value() == "98" and num("score").input_value() == "98"
        page.keyboard.press("ArrowDown"); assert rng("score").input_value() == "97"
        page.keyboard.press("ArrowUp"); assert rng("score").input_value() == "98"
        page.keyboard.press("Shift+ArrowDown"); assert rng("score").input_value() == "88"
        page.keyboard.press("PageUp"); assert rng("score").input_value() == "98"
        page.wait_for_timeout(100)
        assert audio_state(page)["ratings"][stem]["score"] == 98
        assert card.locator(".score-in").input_value() == "98", "Overall slider and Score box stay in step"
        ok(f"{label}: Overall set to 98 by keyboard (type 98, arrows +/-1, Shift+arrow and PageUp +/-10) and saved")

        # 3. Take hotkeys never fire from a rating control (slider or number box).
        for target in (rng("score"), num("mark:rate-sound")):
            target.focus()
            for k in ["s", "m", "a", "c", "z", "u", "j", "?"]:
                page.keyboard.press(k)
            assert page.evaluate("!document.querySelector('dialog[open]')"), "? opened the keys dialog from a rating control"
            assert pressed(card) == before_status, (pressed(card), before_status)
        assert audio_state(page)["ratings"][stem]["score"] == 98, "letters do not change the slider"
        num("mark:rate-sound").fill(""); num("mark:rate-sound").blur()
        ok(f"{label}: S, M, A, C, Z, U, J and ? do nothing while a slider or number box has focus")

        # 4. Tab / Shift+Tab walk the ratings in visible order.
        rng("score").focus()
        seen = [page.evaluate(FOCUSED)]
        for _ in range(len(ORDER) - 1):
            page.keyboard.press("Tab"); seen.append(page.evaluate(FOCUSED))
        assert seen == ORDER, seen
        back = [page.evaluate(FOCUSED)]
        for _ in range(len(ORDER) - 1):
            page.keyboard.press("Shift+Tab"); back.append(page.evaluate(FOCUSED))
        assert back == ORDER[::-1], back
        ok(f"{label}: Tab order {' > '.join(f.replace('mark:rate-', '') for f in seen)}; Shift+Tab reverses it")

        # Number box: click, type, Tab goes on to the next rating's slider.
        num("mark:rate-lyrics").click()
        page.keyboard.press("ControlOrMeta+a"); page.keyboard.type("81"); page.keyboard.press("Tab")
        assert page.evaluate(FOCUSED) == "mark:rate-chorus", page.evaluate(FOCUSED)
        assert audio_state(page)["ratings"][stem]["mark:rate-lyrics"] == 81
        ok(f"{label}: number box takes 81, Tab moves on to Chorus")

        # 0 is a rating, not "unrated".
        page.keyboard.type("0"); page.wait_for_timeout(50)
        assert audio_state(page)["ratings"][stem]["mark:rate-chorus"] == 0
        assert num("mark:rate-chorus").input_value() == "0" and "unset" not in rng("mark:rate-chorus").get_attribute("class")
        line("mark:rate-chorus").locator("[data-act=rate-clear]").click()
        assert audio_state(page)["ratings"][stem]["mark:rate-chorus"] is None
        assert num("mark:rate-chorus").input_value() == "" and "unset" in rng("mark:rate-chorus").get_attribute("class")
        ok(f"{label}: 0 saves as 0; Clear returns to unrated '–'")

        # Pointer entry still works.
        rng("mark:rate-lyrics").fill("80")
        rng("mark:rate-chorus").fill("95")
        rng("score").fill("85")
        # Tap the middle of an unrated slider: it should save where it landed even if the thumb did not move.
        sound = rng("mark:rate-sound")
        assert "unset" in sound.get_attribute("class")
        box = sound.bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_timeout(100)
        rng("mark:rate-true").fill("100")
        card.locator('.rate-note[data-field="mark:rate-best"] input').fill("the second chorus drop")
        card.locator('.rate-note[data-field="mark:rate-missed"] input').fill("verse two drags")
        page.locator("body").click(position={"x": 2, "y": 2})
        page.wait_for_timeout(800)

        r = audio_state(page)["ratings"][stem]
        assert r["score"] == 85 and r["mark:rate-lyrics"] == 80 and r["mark:rate-chorus"] == 95 and r["mark:rate-true"] == 100, r
        assert 40 <= r["mark:rate-sound"] <= 60, r
        assert r["mark:rate-best"] == "the second chorus drop" and r["mark:rate-missed"] == "verse two drags", r
        assert card.locator(".score-in").input_value() == "85", "Overall slider and Score box stay in step"
        assert all(isinstance(r[f], int) for f in ORDER[:5]), "ratings stay integers"
        ok(f"{label}: five scores and two notes save to the take's Audio Board rating")

        # Every record must pass the unchanged validator that older cached pages also run.
        valid = page.evaluate("(() => { const a = JSON.parse(localStorage.getItem('grind.audio.v1')); AlbumSync.recordsOf({v:1, records:a._sync.records}); return Object.values(a._sync.records).filter(x => x.kind === 'rating' && x.field.startsWith('mark:rate-')).length; })()")
        assert valid == 6, valid
        ok(f"{label}: all six rating records pass the existing cloud validator")

        # Score box -> Overall slider.
        card.locator(".score-in").fill("70"); card.locator(".score-in").press("Tab")
        page.wait_for_timeout(100)
        assert num("score").input_value() == "70"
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
        assert num("mark:rate-lyrics").input_value() == "80" and rng("mark:rate-lyrics").input_value() == "80"
        ok(f"{label}: ratings survive a reload (multiples of 5 load unchanged); summary reads '{summary}'")

        # Triage: the first card's ratings are open without a click.
        page.goto(BASE + "/studio/?view=sort")
        tcard = page.locator(".card[data-stem]:visible").first
        tcard.wait_for()
        assert tcard.locator(".rate-panel").is_visible(), "Triage card shows ratings immediately"
        assert tcard.locator(".rate-range").first.get_attribute("step") == "1"
        if OUT:
            tcard.screenshot(path=os.path.join(OUT, f"triage-{label}.png"))
        ok(f"{label}: Triage card shows the ratings open")

        # Old Audio Board page reads the same store without errors.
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
