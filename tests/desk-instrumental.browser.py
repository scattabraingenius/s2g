"""Verify Studio Desk instrumental rating behavior across desktop and mobile viewports.

Runs against an isolated local HTTP server and mocked auth/Firebase scripts. No real account
or network access is used.
"""
import hashlib
import json
import os
import re
import socketserver
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = Path(
    os.environ.get(
        "SCREENSHOT_DIR",
        "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0f4f330f-7fcd-4fd6-a39b-9addb8a12f21/scratch",
    )
)


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


class ThreadedServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server():
    handler = partial(QuietHandler, directory=str(ROOT))
    srv = ThreadedServer(("127.0.0.1", 0), handler)
    port = srv.server_address[1]
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    return srv, f"http://127.0.0.1:{port}/"


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    srv, url = start_server()
    fixture_uid = "local-test-user"
    fixture_hash = hashlib.sha256(("s2g-owner/v1:" + fixture_uid).encode()).hexdigest()
    storage_key = "s2g.studio.desk.v1." + fixture_hash
    gate_src = (ROOT / "sync/owner-board.js").read_text(encoding="utf-8")
    test_gate = re.sub(
        r"const allow = '[a-f0-9]{64}'",
        f"const allow = '{fixture_hash}'",
        gate_src,
    )
    assert "desk.js?v=20261225-inst1" in test_gate, "expected bumped desk.js query string"

    def route(r):
        u = r.request.url
        if u.split("?")[0] == url + "sync/owner-board.js":
            return r.fulfill(content_type="application/javascript", body=test_gate)
        if u.startswith("https://www.gstatic.com/firebasejs/9.23.0/"):
            js = """(() => {
               const u={uid:'local-test-user',emailVerified:true,providerData:[{providerId:'google.com'}],reload:async()=>{}};
               const auth={currentUser:u,onAuthStateChanged(fn){fn(u)}};
               window.firebase={apps:[{}],auth:()=>auth};
            })()"""
            return r.fulfill(content_type="application/javascript", body=js)
        if u.startswith((url, "blob:")):
            return r.continue_()
        return r.abort()

    errors = []
    checks = 0

    def ok(msg):
        nonlocal checks
        checks += 1
        print(f"PASS {msg}")

    try:
        with sync_playwright() as pw:
            launch_opts = {"headless": True}
            exe = os.environ.get("BROWSER_EXECUTABLE")
            if exe:
                launch_opts["executable_path"] = exe
            else:
                launch_opts["channel"] = "chrome"
            browser = pw.chromium.launch(**launch_opts)
            ctx = browser.new_context(
                viewport={"width": 1440, "height": 900},
                service_workers="block",
            )
            ctx.route("**/*", route)
            p = ctx.new_page()
            p.set_default_timeout(15000)
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.on("dialog", lambda d: d.accept())

            E, L = p.evaluate, p.locator

            def wait_open():
                p.wait_for_selector("html.owner-open", state="attached", timeout=20000)
                p.wait_for_function("() => window.s2gBoardReady === true", timeout=20000)

            p.goto(url + "studio/desk/")
            wait_open()

            # 1. Instrumentals mode
            L('#modes [data-mode="inst"]').click()
            assert E("$('scroll').classList.contains('inst-only')")
            heading_info = E("""() => {
              const spans = [...document.querySelectorAll('.headings span')].filter(el => el.getClientRects().length);
              return { texts: spans.map(el => el.textContent.trim()), tops: spans.map(el => el.offsetTop) };
            }""")
            assert heading_info["texts"] == ["Song / take", "Overall", "Production", "Album", "Board"], heading_info
            assert len(set(heading_info["tops"])) == 1, heading_info
            visible_nums = E("""() => {
              const r = document.querySelector('#rows .song');
              return [...r.querySelectorAll('.num')].filter(el => el.getClientRects().length).map(el => ({
                idx: +el.dataset.index, readonly: el.readOnly, disabled: el.disabled
              }));
            }""")
            assert visible_nums == [
                {"idx": 0, "readonly": True, "disabled": False},
                {"idx": 4, "readonly": False, "disabled": False},
            ], visible_nums
            ok("Instrumentals mode hides Writing/Delivery/Hook columns and keeps Overall + Production")

            # Verify rating Production = 80 mirrors everywhere
            first_ids = E("""() => {
              const r = [...document.querySelectorAll('#rows .song')];
              return [0, 1].map(i => ({ sid: r[i].dataset.row, tid: getTarget(bySong.get(r[i].dataset.row)).id }));
            }""")
            s1, t1 = first_ids[0]["sid"], first_ids[0]["tid"]
            s2, t2 = first_ids[1]["sid"], first_ids[1]["tid"]
            row1 = L(f'#row-{s1}')
            row2 = L(f'#row-{s2}')
            initial_rated_text = L("#overview").text_content()
            initial_rated_count = int(re.search(r"(\d+) rated", initial_rated_text).group(1))
            initial_summary = row1.locator(".summary").inner_text()
            initial_sum_n = int(initial_summary.split("/")[0])

            prod1 = row1.locator('.num[data-index="4"]')
            over1 = row1.locator('.num[data-index="0"]')
            prod1.fill("80")
            assert over1.input_value() == "80"
            assert E("id => byTake.get(id).score", t1) == 80
            assert row1.locator(".provenance").inner_text() == "Production"
            assert int(re.search(r"(\d+) rated", L("#overview").text_content()).group(1)) == initial_rated_count + 1
            assert int(row1.locator(".summary").inner_text().split("/")[0]) == initial_sum_n + 1
            dot1 = row1.locator(f'.dot[data-take="{t1}"]')
            assert dot1.inner_text().strip() == "80"
            assert not ("nil" in (dot1.get_attribute("class") or ""))
            assert dot1.evaluate("el => el.style.getPropertyValue('--h')") == "80"
            assert dot1.evaluate("el => el.style.getPropertyValue('--c')") != "#7c8a98"

            # Check Workbench meters
            bench_rows = E("""() => [...document.querySelectorAll('#meters .scaleRow')].map(r => ({
              idx: +r.dataset.index,
              label: r.querySelector('label').textContent.trim(),
              val: r.querySelector('.num').value,
              slider: r.querySelector('.meter').value
            }))""")
            assert bench_rows == [
                {"idx": 0, "label": "Overall", "val": "80", "slider": "80"},
                {"idx": 4, "label": "Production 100%", "val": "80", "slider": "80"},
            ], bench_rows
            map_chip = L(f'#mapBody [data-map="{t1}"] b').inner_text()
            assert map_chip == "80", map_chip
            ok("Production 80 mirrors to Overall, dot, provenance, counts, Workbench, and Take map")

            # Verify Production = 0 counts as rated (not unrated)
            prod1.fill("0")
            assert over1.input_value() == "0"
            assert E("id => byTake.get(id).score", t1) == 0
            assert row1.locator(".provenance").inner_text() == "Production"
            assert int(re.search(r"(\d+) rated", L("#overview").text_content()).group(1)) == initial_rated_count + 1
            assert row1.locator(f'.dot[data-take="{t1}"]').inner_text().strip() == "0"
            ok("Production 0 mirrors to Overall 0 and stays counted as rated")

            # Verify clearing Production reverts to Unrated (null)
            prod1.fill("")
            assert over1.input_value() == ""
            assert E("id => byTake.get(id).score", t1) is None
            assert row1.locator(".provenance").inner_text() == "Unrated"
            assert int(re.search(r"(\d+) rated", L("#overview").text_content()).group(1)) == initial_rated_count
            ok("Clearing Production resets instrumental to Unrated")

            # Tab / Shift+Tab jump directly between Production boxes
            prod1.focus()
            p.keyboard.press("Tab")
            assert E("() => document.activeElement.dataset.song") == s2
            assert E("() => document.activeElement.dataset.index") == "4"
            p.keyboard.press("Shift+Tab")
            assert E("() => document.activeElement.dataset.song") == s1
            assert E("() => document.activeElement.dataset.index") == "4"
            ok("Tab and Shift+Tab jump directly between Production inputs")

            # Undo / Redo revert and restore both Production and Overall
            prod1.fill("88")
            assert over1.input_value() == "88"
            p.keyboard.press("Control+z")
            assert prod1.input_value() == "" and over1.input_value() == ""
            assert E("id => byTake.get(id).score", t1) is None
            p.keyboard.press("Control+Shift+z")
            assert prod1.input_value() == "88" and over1.input_value() == "88"
            assert E("id => byTake.get(id).score", t1) == 88
            ok("Undo and Redo revert and restore both Production and Overall")

            # Scale weights do NOT affect instrumental Overall
            L("#scale").click()
            assert "Instrumentals use Production directly as Overall." in L("#scaleBox").inner_text()
            weight_inputs = L("#scaleBox input[type=number]")
            for idx, w in enumerate(["80", "10", "5", "5"]):
                weight_inputs.nth(idx).fill(w)
            L("#applyWeights").click()
            L("#scale").click()
            assert E("id => byTake.get(id).score", t1) == 88
            assert L(f'#row-{s1} .num[data-index="0"]').input_value() == "88"
            ok("Changing Scale weights leaves instrumental Overall unchanged")

            # Workbench slider updates Overall slider, box, Songs row, and Take map
            range4 = L('#meters .meter[data-index="4"]')
            range4.fill("93")
            range4.dispatch_event("input")
            assert L('#meters .meter[data-index="0"]').input_value() == "93"
            assert L('#meters .num[data-index="0"]').input_value() == "93"
            assert L(f'#row-{s1} .num[data-index="0"]').input_value() == "93"
            assert L(f'#row-{s1} .num[data-index="4"]').input_value() == "93"
            assert L(f'#mapBody [data-map="{t1}"] b').inner_text() == "93"
            ok("Workbench Production slider updates Overall, Songs row, and Take map")

            # Reload preserves Production and recomputes Overall cleanly
            p.reload()
            wait_open()
            assert not E("blocked")
            assert E("id => byTake.get(id).score", t1) == 93
            assert L(f'#row-{s1} .num[data-index="4"]').input_value() == "93"
            assert L(f'#row-{s1} .num[data-index="0"]').input_value() == "93"
            ok("Reload preserves instrumental Production and recomputes Overall")

            # Clearing Production restores Classic prior score when one exists
            prior_stem = E("""() => [...byTake.values()].find(t => isInst(t)).stem""")
            E(
                "stem => localStorage.setItem('grind.audio.v1', JSON.stringify({ratings:{[stem]:{score:61}}}))",
                prior_stem,
            )
            p.reload()
            wait_open()
            prior_tid = "t" + prior_stem
            prior_sid = E("id => owner.get(id).id", prior_tid)
            E("id => locate(byTake.get(id))", prior_tid)
            assert E("id => prior.get(id)", prior_tid) == 61
            L(f'#row-{prior_sid} .num[data-index="4"]').fill("85")
            assert L(f'#row-{prior_sid} .num[data-index="0"]').input_value() == "85"
            assert "Prior 61" in L(f'#row-{prior_sid} .provenance').inner_text()
            L(f'#row-{prior_sid} .num[data-index="4"]').fill("")
            assert L(f'#row-{prior_sid} .num[data-index="0"]').input_value() == "61"
            assert L(f'#row-{prior_sid} .provenance').inner_text() == "Prior 61"
            E("() => localStorage.removeItem('grind.audio.v1')")
            ok("Clearing Production restores Classic Prior score when present")

            # Pre-existing saved [null,null,null,80] and stray [70,60,50,84]
            E(
                """({key, t1, t2}) => {
                  const d = JSON.parse(snapshot());
                  d.ratings = [[t1, [null, null, null, 80]], [t2, [70, 60, 50, 84]]];
                  d.mode = 'all';
                  localStorage.setItem(key, JSON.stringify(d));
                }""",
                {"key": storage_key, "t1": t1, "t2": t2},
            )
            p.reload()
            wait_open()
            assert not E("blocked")
            assert E("id => byTake.get(id).score", t1) == 80
            assert E("id => byTake.get(id).score", t2) == 84
            E("id => locate(byTake.get(id))", t2)
            stray_vals = E(
                """sid => [...document.querySelectorAll('#row-' + sid + ' .num')].map(el => ({
                  idx: +el.dataset.index, val: el.value, na: el.classList.contains('na'), disabled: el.disabled, ph: el.placeholder
                }))""",
                s2,
            )
            assert stray_vals[0]["val"] == "84"
            assert stray_vals[4]["val"] == "84"
            for i in (1, 2, 3):
                assert stray_vals[i]["val"] == "" and stray_vals[i]["na"] and stray_vals[i]["disabled"] and stray_vals[i]["ph"] == "—", stray_vals
            ok("Pre-existing [null,null,null,80] and stray [70,60,50,84] ignore vocal fields and mirror Production")

            # 2. Listening session e04-i-ab
            L('#modes [data-mode="vocals"]').click()
            assert not E("$('scroll').classList.contains('inst-only')")
            L("#session").select_option("e04-i-ab")
            assert E("$('scroll').classList.contains('inst-only')")
            sess_heads = E("""() => [...document.querySelectorAll('.headings span')].filter(el => el.getClientRects().length).map(el => el.textContent.trim())""")
            assert sess_heads == ["Song / take", "Overall", "Production", "Album", "Board"], sess_heads

            # Pick first unrated take in e04-i-ab and rate it 80 for check + screenshot
            first_sess = E("""() => {
              const t = sessionTakes(session)[0];
              return { sid: owner.get(t.id).id, tid: t.id };
            }""")
            E("id => locate(byTake.get(id))", first_sess["tid"])
            L(f'#row-{first_sess["sid"]} .num[data-index="4"]').fill("80")
            assert L(f'#row-{first_sess["sid"]} .num[data-index="0"]').input_value() == "80"
            assert "1/128" in L('#session option[value="e04-i-ab"]').inner_text()
            assert "1/128 rated" in L("#sessionProgress").inner_text().lower()

            # A/B Duel with two instrumentals
            second_inst = E("t => sessionTakes(session).find(x => x.id !== t).id", first_sess["tid"])
            E("([a, b]) => { byTake.get(b).production = 65; calculate(byTake.get(b)); pair = [byTake.get(a), byTake.get(b)]; duelPanel(); renderRows(); }", [first_sess["tid"], second_inst])
            duel_rows = E("""() => [...document.querySelectorAll('#duelBody .duelrow')].map(r => r.querySelector('label').textContent.trim())""")
            assert duel_rows == ["Overall", "Production"], duel_rows
            assert "A leads by 15" in L("#duelBody").inner_text()
            assert L("#duelCount").inner_text() in ("Instrumentals", "Same instrumental")
            ok("e04-i-ab session hides vocal columns, updates 1/128 progress, and A/B Duel compares Overall + Production")

            # Capture Desktop 1440px e04 | i | AB screenshot (with an instrumental rated 80)
            p.set_viewport_size({"width": 1440, "height": 900})
            E("id => locate(byTake.get(id))", first_sess["tid"])
            p.wait_for_timeout(200)
            p.screenshot(path=str(OUT_DIR / "desk-inst-desktop-1440.png"))

            # Switching session to e04-v-r restores 5 columns
            L("#session").select_option("e04-v-r")
            assert not E("$('scroll').classList.contains('inst-only')")
            vocal_heads = E("""() => [...document.querySelectorAll('.headings span')].filter(el => el.getClientRects().length).map(el => el.textContent.trim())""")
            assert vocal_heads == ["Song / take", "Overall", "Writing", "Delivery", "Hook", "Production", "Album", "Board"], vocal_heads

            # Exiting session restores inst-only iff mode === 'inst'
            L('#modes [data-mode="inst"]').click()
            L("#session").select_option("e04-v-r")
            assert not E("$('scroll').classList.contains('inst-only')")
            L('#modes [data-mode="inst"]').click()
            assert E("$('scroll').classList.contains('inst-only')")
            L("#session").select_option("e04-i-ab")
            assert E("$('scroll').classList.contains('inst-only')")
            L("#session").select_option("")
            assert E("mode === 'inst' && $('scroll').classList.contains('inst-only')")
            L('#modes [data-mode="all"]').click()
            L("#session").select_option("e04-i-ab")
            assert E("$('scroll').classList.contains('inst-only')")
            L("#session").select_option("")
            assert E("mode === 'all' && !$('scroll').classList.contains('inst-only')")
            ok("Session switching toggles inst-only properly in every mode combination")

            # 3. Both mode + Vocal weighting + Mixed song switching
            E("() => { for (const k of keys.slice(1)) byTake.get(Object.keys(Object.fromEntries(byTake))[0])[k] = null; }")
            vocal_pair = E("""() => {
              const s = songs.find(x => alive(x) && takes(x).some(t => !isInst(t)) && takes(x).some(t => isInst(t)));
              const v = takes(s).find(t => !isInst(t)), i = takes(s).find(t => isInst(t));
              return { sid: s.id, title: s.title, vid: v.id, iid: i.id };
            }""")
            assert vocal_pair["sid"], "expected at least one mixed song"
            E("id => locate(byTake.get(id))", vocal_pair["vid"])
            mixed_row = L(f'#row-{vocal_pair["sid"]}')
            for idx in (1, 2, 3, 4):
                assert not mixed_row.locator(f'.num[data-index="{idx}"]').is_disabled()
            # Vocal partial ratings keep Overall blank until all 4 are filled
            mixed_row.locator('.num[data-index="1"]').fill("90")
            assert mixed_row.locator('.num[data-index="0"]').input_value() == ""
            assert mixed_row.locator(".provenance").inner_text() == "Partial 1/4"
            mixed_row.locator('.num[data-index="2"]').fill("80")
            mixed_row.locator('.num[data-index="3"]').fill("70")
            mixed_row.locator('.num[data-index="4"]').fill("60")
            assert mixed_row.locator('.num[data-index="0"]').input_value() != ""
            assert mixed_row.locator(".provenance").inner_text() == "Weighted"

            # Click Instrumental take dot on the mixed song
            mixed_row.locator(f'.dot[data-take="{vocal_pair["iid"]}"]').click()
            for idx in (1, 2, 3):
                box = mixed_row.locator(f'.num[data-index="{idx}"]')
                assert box.is_disabled() and "na" in (box.get_attribute("class") or "") and box.get_attribute("placeholder") == "—"
            assert not mixed_row.locator('.num[data-index="4"]').is_disabled()
            assert E("() => document.querySelectorAll('#meters .scaleRow').length") == 2
            mixed_row.locator('.num[data-index="4"]').fill("77")
            assert mixed_row.locator('.num[data-index="0"]').input_value() == "77"

            # Mixed A/B duel (1 instrumental, 1 vocal) shows all 5 rows with '—' on instrumental side
            E("([a, b]) => { pair = [byTake.get(a), byTake.get(b)]; duelPanel(); }", [vocal_pair["iid"], vocal_pair["vid"]])
            mixed_duel = E("""() => [...document.querySelectorAll('#duelBody .duelrow')].map(r => ({
              label: r.querySelector('label').textContent.trim(),
              left: r.children[0].textContent.trim(),
              right: r.children[4].textContent.trim()
            }))""")
            assert len(mixed_duel) == 5, mixed_duel
            for r in mixed_duel[1:4]:
                assert r["left"] == "—" and r["right"] != "—", r

            # Click back to Vocal take dot on the mixed song
            mixed_row.locator(f'.dot[data-take="{vocal_pair["vid"]}"]').click()
            for idx in (1, 2, 3, 4):
                box = mixed_row.locator(f'.num[data-index="{idx}"]')
                assert not box.is_disabled() and "na" not in (box.get_attribute("class") or "")
            assert E("() => document.querySelectorAll('#meters .scaleRow').length") == 5
            ok("Both mode keeps vocal 4-metric weighting, toggles mixed song rows & meters, and handles mixed A/B duels")

            # Capture Desktop 1440px Both mode screenshot showing vocal row + instrumental row together
            E("""() => {
              resetFilters(); filterChange();
              const boundary = results.findIndex(s => isInst(getTarget(s)));
              const target = results[Math.max(0, boundary - 2)];
              if (target) reveal(target);
              const r = target && rowOf(target);
              if (r) $('scroll').scrollTop = Math.max(0, r.offsetTop - 60);
            }""")
            p.wait_for_timeout(200)
            p.screenshot(path=str(OUT_DIR / "desk-both-desktop-1440.png"))

            # 4. Responsive layout checks (320, 390, 768, 1440) across modes
            for view_name, setup in [
                ("inst", lambda: L('#modes [data-mode="inst"]').click()),
                ("e04-i-ab", lambda: L("#session").select_option("e04-i-ab")),
                ("all", lambda: (L("#session").select_option(""), L('#modes [data-mode="all"]').click())),
            ]:
                setup()
                for w in (320, 390, 768, 1440):
                    p.set_viewport_size({"width": w, "height": 860})
                    p.wait_for_timeout(120)
                    overflow = E("() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth })")
                    assert overflow["sw"] <= overflow["iw"], (view_name, w, overflow)
                    if view_name == "inst" and w == 390:
                        align = E("""() => {
                          const heads = [...document.querySelectorAll('.headings span')].filter(el => el.getClientRects().length);
                          const hO = heads.find(el => el.textContent.trim() === 'Overall').getBoundingClientRect();
                          const hP = heads.find(el => el.textContent.trim() === 'Production').getBoundingClientRect();
                          const row = document.querySelector('#rows .song');
                          const nO = row.querySelector('.num[data-index="0"]').getBoundingClientRect();
                          const nP = row.querySelector('.num[data-index="4"]').getBoundingClientRect();
                          return {
                            oLeft: Math.abs(hO.left - nO.left),
                            oRight: Math.abs(hO.right - nO.right),
                            pLeft: Math.abs(hP.left - nP.left),
                            pRight: Math.abs(hP.right - nP.right),
                            hO: [hO.left, hO.right], nO: [nO.left, nO.right],
                            hP: [hP.left, hP.right], nP: [nP.left, nP.right],
                          };
                        }""")
                        assert max(align["oLeft"], align["oRight"], align["pLeft"], align["pRight"]) <= 2, align
                        p.screenshot(path=str(OUT_DIR / "desk-inst-phone-390.png"))
            ok("Responsive checks pass at 320/390/768/1440px and 390px headings align within 2px")

            assert not errors, f"Page errors: {errors}"
            ok("zero page errors")
            browser.close()
    finally:
        srv.shutdown()

    print(f"ALL {checks} INSTRUMENTAL DESK CHECKS PASSED")


if __name__ == "__main__":
    main()
