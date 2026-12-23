/* Browser regression tests for the roster's baseline change:
   - a real upgrade: seats are saved by the version before Dream Team v02, then this version opens the same account
   - earlier edits survive unrelated edits, resets, a second device, offline use and an older client still writing
   - built-in models can't be replaced or relabelled by saved or imported records
   - the three writers never accept or offer a model that isn't built in
   Only simulated accounts. The old version comes from git history, so this needs a full clone.
   Run: node tests/roster-upgrade-browser.test.cjs */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createBackend, serveRepo, browserPath, waitFor } = require("./helpers/fake-firebase.cjs");
const Sync = require("../sync/list-sync.js");
const M = require("../roster/roster-model.js");

const ROOT = path.join(__dirname, "..");
const OLD_COMMIT = "c98c5f70be5a64a46e276ad33257ac968f7e800b"; // origin/main before Dream Team v02
const OLD_BASELINE = "live-2026-12-21";
const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const gate = fs.readFileSync(path.join(ROOT, "sync/owner-board.js"), "utf8").replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);
const oldFile = name => execFileSync("git", ["show", `${OLD_COMMIT}:roster/${name}`], { cwd: ROOT, encoding: "utf8" });
const OLD = { "": ["text/html", oldFile("index.html")], "roster.css": ["text/css", oldFile("roster.css")],
  "roster-model.js": ["application/javascript", oldFile("roster-model.js")], "roster.js": ["application/javascript", oldFile("roster.js")] };
const OLD_URL = /\/roster\/(?:roster\.css|roster-model\.js|roster\.js)?(?:\?.*)?$/;
const DB = Sync.pathFor("roster") + OWNER.uid;

(async () => {
  let pass = 0;
  const ok = m => { pass++; console.log("ok -", m); };
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });

  /* One simulated browser. old: serve the previous version's roster files. */
  async function device(fb, { old = false, offline = false } = {}) {
    const ctx = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, viewport: { width: 1440, height: 900 } });
    await fb.install(ctx, { user: OWNER, offline });
    await ctx.addInitScript(o => { window.__initialUser = { ...o, reload: async () => {} }; }, OWNER);
    await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
    const serveOld = r => {
      const [contentType, body] = OLD[new URL(r.request().url()).pathname.split("/").pop()];
      return r.fulfill({ contentType, body });
    };
    if (old) await ctx.route(OLD_URL, serveOld);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.__errors = [];
    page.on("pageerror", e => page.__errors.push(String(e)));
    fb.track(page);
    const open = async () => {
      await page.goto(server.url + "roster/");
      await page.waitForSelector("#seat-jig");
      if (!offline) await synced(page);
    };
    await open();
    return {
      page, open,
      upgrade: async () => { await ctx.unroute(OLD_URL, serveOld); await open(); },
      close: async () => { assert.deepEqual(page.__errors, [], "page errors"); await ctx.close(); }
    };
  }
  const synced = page => waitFor(async () => /Synced/.test(await page.textContent("#sync-text")), 6000, "sync");
  const cloud = fb => Sync.items(Sync.recordsOf(fb.read(DB), "Roster"));
  const rec = (fb, id) => cloud(fb).find(it => it.id === id) || null;
  const kept = (fb, seatId) => M.listKept(cloud(fb)).filter(k => !seatId || k.seatId === seatId);
  async function importJson(page, data) {
    await page.setInputFiles("#import-file", { name: "backup.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ format: "s2g-roster-on-deck-v1", allSeats: [], recentChanges: [], models: [], ...data })) });
    await waitFor(async () => /Imported|another baseline/.test(await page.textContent("#toast")), 5000, "import finished");
    const toast = await page.textContent("#toast");
    await synced(page);
    return toast;
  }
  async function download(page, selector) {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click(selector)]);
    return JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
  }
  const exported = async (page, id) => (await download(page, "#export-json-btn")).allSeats.find(s => s.id === id);
  const options = (page, id) => page.$$eval(`select.model-select[data-seat="${id}"] option`, els => els.map(e => e.value));
  const JIG_OLD = { id: "jig", activeModel: "GPT Sol 6.2", level: 2, minds: ["O"], status: "Benched", onDash: false };
  const CUSTOMS_OLD = { id: "customs", activeModel: "DeepSeek V4.1 Flash", level: 3, minds: ["Custom"], status: "Active", onDash: true };
  const saveOld = (page, seats) => importJson(page, { modelBaseline: OLD_BASELINE, allSeats: seats });

  try {
    /* ---------- upgrade, then an unrelated edit ---------- */
    {
      const fb = createBackend();
      const a = await device(fb, { old: true });
      await saveOld(a.page, [JIG_OLD, CUSTOMS_OLD]);
      const before = rec(fb, "seat:jig");
      assert.deepEqual([before.activeModel, before.level, before.status], ["GPT Sol 6.2", 2, "Benched"], "the old version saved the edit");

      await a.upgrade();
      const p = a.page;
      assert.match(await p.textContent("#seat-jig .active-val"), /Opus 5\.6/, "new baseline is enforced");
      assert.equal(await p.locator("#kept-notice").isVisible(), true, "notice is visible");
      assert.match(await p.textContent("#kept-notice"), /Earlier edits were set aside/);
      assert.match(await p.textContent("#kept-notice p"), /Jig/);
      await waitFor(() => kept(fb, "jig").length === 1, 5000, "earlier edit preserved in the account before any edit");
      const copy = kept(fb, "jig")[0];
      assert.deepEqual([copy.values.activeModel, copy.values.level, JSON.parse(copy.values.minds), copy.values.status], ["GPT Sol 6.2", 2, ["O"], "Benched"]);

      await p.click('#seat-jig button[data-act="toggle-dash"]');
      await waitFor(() => rec(fb, M.seatRecordId("jig")), 5000, "unrelated edit synced");
      assert.deepEqual(rec(fb, "seat:jig"), before, "the old record itself is untouched");
      assert.deepEqual(kept(fb, "jig"), [copy], "the preserved copy is untouched");
      await a.open();
      assert.deepEqual(kept(fb, "jig"), [copy], "opening again adds nothing");
      ok("Upgrade from the previous version, then an unrelated On Dash edit, keeps the earlier values and shows a notice");

      /* view, download, guards */
      await p.click('[data-kept-act="view"]');
      const jigRow = p.locator(".kept-item", { hasText: "Jig" });
      assert.match(await jigRow.textContent(), /Opus 5\.6 → GPT Sol 6\.2/);
      const customsRow = p.locator(".kept-item", { hasText: "Customs" });
      assert.match(await customsRow.textContent(), /seat is Benched/);
      assert.equal(await customsRow.locator("button").count(), 0, "nothing on a benched seat can be reapplied");
      const file = await download(p, '[data-kept-act="download"]');
      assert.equal(file.format, "s2g-roster-earlier-edits-v1");
      assert.equal(file.edits.find(e => e.seatId === "jig").values.activeModel, "GPT Sol 6.2");
      for (const w of [1440, 768, 390]) {
        await p.setViewportSize({ width: w, height: 900 });
        await p.waitForTimeout(80);
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `notice overflows at ${w}px`);
        if (process.env.ARTIFACT_DIR) await p.screenshot({ path: path.join(process.env.ARTIFACT_DIR, `roster-kept-${w}.png`) });
      }
      await p.setViewportSize({ width: 1440, height: 900 });
      await jigRow.locator('[data-kept-act="reapply"]').click();
      await synced(p);
      const jig = await exported(p, "jig");
      assert.deepEqual([jig.activeModel, jig.level, jig.minds, jig.status, jig.onDash], ["GPT Sol 6.2", 2, ["O"], "Benched", false]);
      const customs = await exported(p, "customs");
      assert.deepEqual([customs.status, customs.onDash], ["Benched", false]);
      assert.deepEqual(kept(fb, "jig"), [copy], "reapplying keeps the copy");
      ok("Earlier edits can be viewed, downloaded and reapplied; a benched seat stays benched");

      await p.click('[data-kept-act="dismiss"]');
      assert.equal(await p.locator("#kept-notice").isVisible(), false);
      await a.open();
      assert.equal(await p.locator("#kept-notice").isVisible(), false, "dismissal is remembered");
      await p.click("#data-menu > summary");
      await p.click("#kept-btn");
      assert.equal(await p.locator("#kept-notice").isVisible(), true, "still reachable from the Data menu");
      await p.click("#data-menu > summary");
      await p.click("#reset-btn");
      await synced(p);
      assert.deepEqual(kept(fb, "jig"), [copy], "Reset keeps the copy");
      assert.match(await p.textContent("#seat-jig .active-val"), /Opus 5\.6/);
      ok("Dismiss hides the notice, the Data menu brings it back, and Reset never deletes the copies");
      await a.close();
    }

    /* ---------- second device ---------- */
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await saveOld(old.page, [JIG_OLD]);
      await old.close();
      const [b, c] = await Promise.all([device(fb), device(fb)]);
      for (const d of [b, c]) {
        await waitFor(() => d.page.locator("#kept-notice").isVisible(), 5000, "notice on a newly signed-in device");
        assert.match(await d.page.textContent("#kept-notice p"), /Jig/);
      }
      await waitFor(() => kept(fb).length > 0, 5000, "copy in the account");
      await synced(b.page); await synced(c.page);
      assert.equal(kept(fb, "jig").length, 1, "two devices make one copy, not two");
      await b.close(); await c.close();
      ok("Two newly signed-in devices both show the notice and share one preserved copy");
    }

    /* ---------- offline, then reconnect ---------- */
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await saveOld(old.page, [JIG_OLD]);
      const before = rec(fb, "seat:jig");
      const d = await device(fb, { offline: true });      // empty cache: it can't know about the old edit yet
      await d.page.click('#seat-jig button[data-act="toggle-dash"]');
      await d.page.click('#seat-jig button[data-act="toggle-dash"]');
      assert.equal(kept(fb).length, 0);
      await saveOld(old.page, [{ ...JIG_OLD, level: 3 }]); // changes while the new version is offline
      const later = rec(fb, "seat:jig");
      assert.notDeepEqual(later, before);
      await d.page.evaluate(() => window.__fake.setOnline(true));
      await waitFor(() => rec(fb, M.seatRecordId("jig")) && kept(fb, "jig").length === 1, 6000, "reconnect");
      assert.deepEqual(rec(fb, "seat:jig"), later, "the offline edit did not overwrite the old record");
      assert.equal(kept(fb, "jig")[0].values.level, 3);
      assert.equal(await d.page.locator("#kept-notice").isVisible(), true);
      await d.close(); await old.close();
      ok("An edit made offline before the first sync can't overwrite earlier edits on reconnect");
    }

    /* ---------- older client still open ---------- */
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await saveOld(old.page, [JIG_OLD]);
      const now = await device(fb);
      await waitFor(() => kept(fb, "jig").length === 1, 5000, "first copy");
      const first = kept(fb, "jig")[0];
      await now.page.selectOption('select.model-select[data-seat="jig"]', "Sonnet 5.6");
      await now.page.click('#seat-jig button[data-act="change-model"]');
      await synced(now.page);
      await saveOld(old.page, [{ ...JIG_OLD, activeModel: "GPT Terra 6.1", level: 3 }]);
      await waitFor(() => kept(fb, "jig").length === 2, 5000, "second copy");
      assert.deepEqual(kept(fb, "jig").find(k => k.id === first.id), first, "the first copy is not replaced");
      assert.match(await now.page.textContent("#seat-jig .active-val"), /Sonnet 5\.6/, "the old client can't change the current seat");
      await old.page.click("#data-menu > summary");
      await old.page.click("#reset-btn");
      await waitFor(() => !rec(fb, "seat:jig"), 5000, "old client reset");
      await waitFor(() => kept(fb, "jig").length === 2, 5000, "copies restored after an old client's Reset");
      await now.close(); await old.close();
      ok("An older client still writing adds a second copy, never replaces one, and its Reset can't delete them");
    }

    /* ---------- built-in models: imports and already polluted accounts ---------- */
    const relabels = [
      { id: "gemini-helium", name: "Gemini Helium", mind: "O", custom: true },
      { id: "gemini-neon", name: "Gemini Neon", mind: "O", custom: true },
      { id: "x1", name: " gemini   NEON ", mind: "O", custom: true },
      { id: "x2", name: "Gemini-Helium", mind: "A", custom: true },
      { id: "opus-5-6", name: "Opus 5.6", mind: "O", custom: true },
      { id: "gpt-astra-6-3", name: "GPT Astra 6.3", mind: "G", custom: true },
      { id: "gemini-carbon", name: "Something Else", mind: "G", custom: true }
    ];
    const pins = { cue: "A", mischief: "O", "cold-read-writer": "G" };
    async function assertWriters(page, models, label) {
      const data = await download(page, "#export-json-btn");
      for (const [id, mind] of Object.entries(pins)) {
        const s = data.allSeats.find(x => x.id === id);
        assert.deepEqual([s.activeModel, s.activeModelMind, s.minds], [models[id], mind, [mind]], `${label}: ${id}`);
        const offered = await options(page, id);
        assert.ok(offered.length && offered.every(n => M.builtInModel(n) && M.builtInModel(n).mind === mind), `${label}: ${id} offers ${offered}`);
      }
      for (const m of M.MODEL_CATALOG) {
        const seen = data.models.find(x => x.id === m.id);
        assert.deepEqual([seen.name, seen.mind], [m.name, m.mind], `${label}: ${m.id}`);
      }
    }
    {
      const fb = createBackend();
      const d = await device(fb);
      await importJson(d.page, { modelBaseline: M.MODEL_BASELINE, allSeats: [{ id: "cold-read-writer", activeModel: "Gemini Helium", minds: ["G"], level: 5, status: "Core", onDash: true }] });
      const models = { cue: "Opus 5.6", mischief: "GPT Astra 6.3", "cold-read-writer": "Gemini Helium" };
      await assertWriters(d.page, models, "before");
      for (const modelBaseline of [undefined, OLD_BASELINE, M.MODEL_BASELINE]) {
        const toast = await importJson(d.page, { modelBaseline, models: relabels });
        assert.match(toast, /ignored changes to built-in/);
        await assertWriters(d.page, models, `import from ${modelBaseline}`);
        await d.open();
        await assertWriters(d.page, models, `reload after import from ${modelBaseline}`);
      }
      await d.close();
      ok("Backups from old and current baselines can't replace or relabel a built-in model, by id, name or spelling");
    }
    {
      const fb = createBackend();
      const a = await device(fb, { old: true });
      await importJson(a.page, { models: relabels });
      assert.equal(rec(fb, "model:gemini-neon").mind, "O", "the old version stored the relabelled model");
      await a.upgrade();
      await assertWriters(a.page, { cue: "Opus 5.6", mischief: "GPT Astra 6.3", "cold-read-writer": "Gemini Neon" }, "healed");
      await a.close();
      ok("An account the old version already polluted heals on load");
    }

    /* ---------- writers fail closed ---------- */
    for (const [id, mind] of Object.entries(pins)) {
      const fb = createBackend();
      const seatRec = sid => ({ activeModel: "DeepSeek V4.1 Flash", minds: JSON.stringify([mind]), level: 5, status: "Core", onDash: true, baseline: M.MODEL_BASELINE, changedAt: 1, id: sid });
      const unknown = { id: "model:brand-new", name: "Brand New 9", mind };
      fb.set(DB, Sync.envelope(Sync.importLegacy({}, [
        { id: "model:deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash", mind }, unknown,
        seatRec(`seat:${id}`), seatRec(M.seatRecordId(id))
      ])));
      const d = await device(fb);
      const def = M.DEFAULT_SEATS.find(s => s.id === id).activeModel;
      const seat = await exported(d.page, id);
      assert.deepEqual([seat.activeModel, seat.activeModelMind], [def, mind], id);
      const offered = await options(d.page, id);
      assert.ok(offered.includes(def) && !offered.includes("DeepSeek V4.1 Flash") && !offered.includes("Brand New 9"), `${id} offers ${offered}`);
      assert.ok((await options(d.page, "switchboard")).includes("Brand New 9"), "ordinary seats may use the custom model");
      const toast = await importJson(d.page, { modelBaseline: M.MODEL_BASELINE, models: [{ id: "brand-new", name: "Brand New 9", mind, custom: true }],
        allSeats: [{ id, activeModel: "Brand New 9", minds: [mind], level: 5, status: "Core", onDash: true }] });
      assert.match(toast, /Mind not allowed/);
      assert.equal((await exported(d.page, id)).activeModel, def);
      await d.close();
    }
    ok("Cue, MisChief and Cold Read · writer refuse relabelled and unknown models from saves and imports; ordinary seats don't");

    console.log(`\nPASS: ${pass}/${pass} roster upgrade checks`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error("FAIL:", e); process.exit(1); });
