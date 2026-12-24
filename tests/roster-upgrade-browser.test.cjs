/* Browser regression tests for the roster's baseline change:
   - a real upgrade: seats are saved by the version before Dream Team v02, then this version opens the same account
   - earlier edits survive unrelated edits, resets, a second device, offline use and an older client still writing
   - built-in models can't be replaced or relabelled by saved or imported records
   - an older version's Reset, Undo and Restore can't destroy or replace any edit made in this one
   - incomplete copies are repaired, the notice only says "saved" once they are, and backups carry earlier edits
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
  async function device(fb, { old = false, offline = false, denied = false } = {}) {
    const ctx = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, viewport: { width: 1440, height: 900 } });
    await fb.install(ctx, { user: OWNER, offline });
    await ctx.addInitScript(o => { window.__initialUser = { ...o, reload: async () => {} }; }, OWNER);
    /* window.__deny: the server refuses this browser's writes. */
    await ctx.addInitScript(on => {
      window.__deny = on;
      let real = window.__backendCommit;
      Object.defineProperty(window, "__backendCommit", { configurable: true, set(v) { real = v; }, get: () => (window.__deny ? async () => ({ denied: true }) : real) });
    }, denied);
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
      if (!offline && !denied) await synced(page);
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
  const edited = (fb, seatId) => cloud(fb).find(it => it.id.startsWith(M.seatRecordId(seatId) + ":")) || null;
  /* What a device that opens now, with nothing cached, would show. */
  const board = fb => {
    const records = Sync.recordsOf(fb.read(DB), "Roster");
    return M.mergeState(M.boardRecords(Sync.items(records), Sync.deletedItems(records)));
  };
  const seatIn = (fb, id) => board(fb).seats.find(s => s.id === id);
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
  async function changeModel(page, id, model) {
    await page.selectOption(`select.model-select[data-seat="${id}"]`, model);
    await page.click(`#seat-${id} button[data-act="change-model"]`);
    await synced(page);
  }
  async function reset(page) {
    await page.click("#data-menu > summary");
    await page.click("#reset-btn");
    await synced(page);
  }
  const undo = async page => { await page.click("#toast-undo-btn"); await synced(page); };
  const activeOf = async (page, id) => (await page.textContent(`#seat-${id} .active-val`)).trim();
  const shows = (page, id, model) => waitFor(async () => (await activeOf(page, id)) === model, 5000, `${id} on ${model}`);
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
      await waitFor(() => edited(fb, "jig"), 5000, "unrelated edit synced");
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
      await waitFor(() => edited(fb, "jig") && kept(fb, "jig").length === 1, 6000, "reconnect");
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

    /* ---------- an older version's bulk actions against edits made in this one ---------- */
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await saveOld(old.page, [JIG_OLD]);
      const now = await device(fb);
      await changeModel(now.page, "jig", "Sonnet 5.6");
      const saved = edited(fb, "jig");
      const oldShows = await activeOf(old.page, "jig");
      await reset(old.page);
      await waitFor(() => !rec(fb, "seat:jig"), 5000, "old Reset reached the account");
      await synced(now.page);
      const after = Sync.project(Sync.find(Sync.recordsOf(fb.read(DB), "Roster"), saved.id));
      assert.deepEqual([after.activeModel, after.baseline, after.seq], ["Sonnet 5.6", M.MODEL_BASELINE, saved.seq], "the edit's own record still holds the edit");
      assert.equal(seatIn(fb, "jig").activeModel, "Sonnet 5.6", "current record after the old Reset");
      await shows(now.page, "jig", "Sonnet 5.6");
      await now.open();
      await shows(now.page, "jig", "Sonnet 5.6");
      assert.equal((await exported(now.page, "jig")).activeModel, "Sonnet 5.6");
      const fresh = await device(fb);
      await shows(fresh.page, "jig", "Sonnet 5.6");

      /* The old Undo writes back what that page had before its Reset; a newer edit made since must win. */
      await changeModel(fresh.page, "jig", "Gemini Neon");
      await undo(old.page);
      assert.equal(await activeOf(old.page, "jig"), oldShows);
      await synced(now.page);
      assert.equal(seatIn(fb, "jig").activeModel, "Gemini Neon", "current record after the old Undo");
      await shows(now.page, "jig", "Gemini Neon");
      for (const d of [fresh, now, old]) await d.close();
      ok("An older client's Reset, then Undo, leaves the current edit in place, live, reopened and on a fresh device");
    }
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await importJson(old.page, { modelBaseline: OLD_BASELINE, allSeats: [JIG_OLD], models: [{ id: "house-model", name: "House Model", mind: "A", custom: true }] });
      const now = await device(fb);
      const p = now.page;
      await changeModel(p, "jig", "House Model");         // a custom model only the old version's record holds
      await changeModel(p, "switchboard", "Sonnet 5.6");
      await changeModel(p, "ledger", "Sonnet 5.6");
      await undo(p);                                      // undo:
      const ledger = await activeOf(p, "ledger");
      await p.click('#seat-tripwire button[data-act="toggle-dash"]');
      await p.click("#edit-rules-btn");
      await p.selectOption('[data-rule-level="talkback"]', "3");
      await p.selectOption('[data-rule-status="talkback"]', "On call");
      await p.uncheck('[data-rule-mind="G"][data-seat="talkback"]');
      await importJson(p, { modelBaseline: M.MODEL_BASELINE, models: [{ id: "desk-model", name: "Desk Model", mind: "O", level: 3, custom: true }] });
      await p.evaluate(() => document.querySelector('[data-act="delete-model"][data-model-id="gemini-carbon"]').click());
      await synced(p);
      const want = board(fb);
      const pick = s => ({ seats: s.seats, logs: s.logs, models: s.models.map(({ savedByOlder, ...m }) => m) });
      const jig = want.seats.find(s => s.id === "jig"), talk = want.seats.find(s => s.id === "talkback");
      assert.deepEqual([jig.activeModel, want.models.find(m => m.name === "House Model").mind], ["House Model", "A"]);
      assert.deepEqual([talk.level, talk.status, talk.minds], [3, "On call", ["A", "O"]]);
      assert.equal(want.seats.find(s => s.id === "tripwire").onDash, false);
      assert.ok(want.models.some(m => m.name === "Desk Model") && !want.models.some(m => m.id === "gemini-carbon"));
      await now.close();                                  // this version is closed while the old one resets

      const same = async label => {
        assert.deepEqual(pick(board(fb)), pick(want), label);
        const d = await device(fb);
        await shows(d.page, "jig", "House Model");
        await shows(d.page, "switchboard", "Sonnet 5.6");
        await shows(d.page, "ledger", ledger);
        assert.deepEqual(await (async () => { const s = await exported(d.page, "talkback"); return [s.level, s.status, s.minds]; })(), [3, "On call", ["A", "O"]], label);
        assert.equal(kept(fb, "jig").length >= 1, true, `${label}: copies restored`);
        await d.close();
      };
      await reset(old.page);
      await waitFor(() => cloud(fb).length === 0, 5000, "every record in the shared list is marked deleted");
      await same("fresh device after an old Reset with this version closed");
      await old.open();
      await reset(old.page);
      await undo(old.page);
      await same("after a second old Reset and its Undo");
      await importJson(old.page, { modelBaseline: OLD_BASELINE, allSeats: M.DEFAULT_SEATS.filter(s => !s.fixed).map(s => ({ id: s.id, activeModel: "Haiku 5.5", level: 1, minds: ["A"], status: "Benched", onDash: false })) });
      for (const id of ["jig", "switchboard", "talkback", "tripwire"]) {
        assert.deepEqual(seatIn(fb, id), want.seats.find(s => s.id === id), `${id} after an old Restore of every seat`);
      }
      await old.close();
      ok("With this version closed, an older Reset, Undo or Restore leaves every kind of edit intact for a fresh device");
    }
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await importJson(old.page, { modelBaseline: OLD_BASELINE, allSeats: [JIG_OLD], models: [{ id: "house-model", name: "House Model", mind: "A", custom: true }] });
      const [a, b] = [await device(fb), await device(fb)];
      await changeModel(a.page, "jig", "Sonnet 5.6");
      await shows(b.page, "jig", "Sonnet 5.6");
      await undo(a.page);
      await shows(b.page, "jig", "Opus 5.6");
      await changeModel(a.page, "jig", "Sonnet 5.6");
      await reset(a.page);
      await shows(b.page, "jig", "Opus 5.6");
      await undo(a.page);
      await shows(b.page, "jig", "Sonnet 5.6");
      await reset(b.page);
      await shows(a.page, "jig", "Opus 5.6");
      const defaults = M.mergeState([]);
      const isDefault = label => {
        const s = board(fb);
        assert.deepEqual([s.seats, s.models, s.logs], [defaults.seats, defaults.models, []], label);
      };
      isDefault("reset in this version");
      await reset(old.page);
      await undo(old.page);
      await synced(a.page); await synced(b.page);
      isDefault("an old Reset and Undo can't bring back what this version reset");
      await b.open();
      await shows(b.page, "jig", "Opus 5.6");
      const fresh = await device(fb);
      await shows(fresh.page, "jig", "Opus 5.6");
      await changeModel(fresh.page, "jig", "GPT Sol 6.2");
      await shows(a.page, "jig", "GPT Sol 6.2");
      for (const d of [fresh, a, b, old]) await d.close();
      ok("Undo and Reset in this version sync to other devices, aren't resurrected, and later edits still count");
    }

    /* ---------- incomplete copies ---------- */
    {
      const source = { ...JIG_OLD, id: "seat:jig", baseline: OLD_BASELINE, minds: '["O"]', changedAt: 50 };
      const other = { ...source, id: "edit:older:jig", baseline: "older", level: 1 };
      const [full, whole] = M.keepStale([source, other]);
      const seed = async (records, deletedIds, check) => {
        const fb = createBackend();
        let data = Sync.importLegacy({}, records);
        for (const id of deletedIds) data = Sync.merge(data, { [Sync.keyOf(id)]: Sync.remove(Sync.find(data, id), "old", 99) });
        fb.set(DB, Sync.envelope(data));
        const d = await device(fb);
        await waitFor(() => { const r = rec(fb, full.id); return r && r.record === full.record; }, 5000, "copy repaired");
        await synced(d.page);
        check(fb);
        await d.close();
      };
      for (const partial of [{ id: full.id, seatId: "jig" }, { id: full.id }, { ...full, record: "{" }, { ...full, record: '{"level":4}' }]) {
        await seed([source, other, partial, { ...whole, savedAt: 7 }], [], fb => {
          assert.deepEqual(kept(fb, "jig").map(k => k.values.level).sort(), [1, 2]);
          assert.equal(rec(fb, whole.id).savedAt, 7, "a complete copy is not replaced");
        });
      }
      await seed([source, { id: full.id, seatId: "jig" }], ["seat:jig"], fb => assert.equal(kept(fb, "jig").length, 1));
      ok("An incomplete copy is filled in from its source, even a deleted one; complete copies aren't touched");
    }

    /* ---------- the notice says "saved" only when it is ---------- */
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await saveOld(old.page, [JIG_OLD]);
      await old.close();
      const d = await device(fb, { denied: true });
      const text = () => d.page.textContent("#kept-notice p");
      await waitFor(async () => /could not be saved to your account/.test(await text()), 5000, "failure is reported");
      assert.doesNotMatch(await text(), /are saved in your account/);
      assert.equal(kept(fb).length, 0);
      await d.page.evaluate(() => { window.__deny = false; window.__fake.setOnline(false); });
      await d.page.click('#seat-ledger button[data-act="toggle-dash"]');
      await waitFor(async () => /not saved in your account yet/.test(await text()), 5000, "pending is reported");
      await d.page.evaluate(() => window.__fake.setOnline(true));
      await waitFor(async () => /are saved in your account/.test(await text()), 6000, "confirmed");
      assert.equal(kept(fb, "jig").length, 1);
      await d.close();
      ok("The notice tells failed, pending and confirmed saves of earlier edits apart");
    }

    /* ---------- backups and earlier edits ---------- */
    {
      const fb = createBackend();
      const old = await device(fb, { old: true });
      await saveOld(old.page, [JIG_OLD, CUSTOMS_OLD]);
      const oldBackup = await download(old.page, "#export-json-btn");
      await old.close();
      const d = await device(fb);
      await waitFor(() => kept(fb).length === 2, 5000, "copies");
      const backup = await download(d.page, "#export-json-btn");
      assert.deepEqual(backup.earlierEdits.map(e => e.id).sort(), kept(fb).map(k => k.id).sort(), "a normal backup lists the earlier edits");
      await importJson(d.page, backup);
      await importJson(d.page, oldBackup);
      assert.equal(kept(fb).length, 2, "restoring where they already are adds nothing");
      await d.close();

      const clean = createBackend(), c = await device(clean);
      await importJson(c.page, backup);
      await importJson(c.page, backup);
      assert.deepEqual(kept(clean), kept(fb), "restored once, unchanged");
      const rules = seats => seats.map(s => [s.id, s.activeModel, s.level, s.minds, s.status]);
      assert.deepEqual(rules(board(clean).seats), rules(M.DEFAULT_SEATS), "earlier edits are listed, not applied");
      assert.equal(seatIn(clean, "jig").onDash, false, "the hide that was in effect is restored");
      const forged = { seatId: "cue", savedAt: null, values: { baseline: "older", activeModel: "Gemini Neon", minds: '["G"]' } };
      await importJson(c.page, { modelBaseline: M.MODEL_BASELINE, earlierEdits: [forged, null, { seatId: "jig" }, { seatId: "a:b", values: { level: 1 } }] });
      assert.equal(kept(clean).length, 3, "malformed entries are ignored");
      await c.page.evaluate(() => { document.querySelector("#kept-notice").hidden && document.querySelector("#kept-btn").click(); });
      if (!(await c.page.locator(".kept-item").count())) await c.page.click('[data-kept-act="view"]');
      assert.equal(await c.page.locator(".kept-item", { hasText: "Cue" }).locator("button").count(), 0, "a restored edit can't move a writer off its pin");
      assert.equal(await c.page.locator(".kept-item", { hasText: "Customs" }).locator("button").count(), 0, "nor unbench a seat");
      assert.equal(await c.page.locator(".kept-item", { hasText: "Jig" }).locator("button").count(), 1);
      await c.close();

      const empty = createBackend(), e = await device(empty);
      assert.match(await importJson(e.page, oldBackup), /2 added to Earlier edits/);
      await importJson(e.page, oldBackup);
      assert.deepEqual(kept(empty).map(k => [k.seatId, k.values.activeModel, k.values.level, k.values.status]).sort(),
        [["customs", "DeepSeek V4.1 Flash", 3, "Active"], ["jig", "GPT Sol 6.2", 2, "Benched"]]);
      assert.deepEqual(board(empty).seats, M.mergeState([]).seats, "an old backup changes no seat");
      await e.close();
      ok("Backups carry earlier edits both ways, an old backup's seat edits are set aside, with no duplicates or bypassed guards");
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
        seatRec(`seat:${id}`), seatRec(M.seatRecordId(id)), { ...seatRec(`${M.seatRecordId(id)}:x`), seq: 2 }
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

    /* ---------- wrong clocks and offline devices ---------- */
    const MIN = 60000, SKEWS = { correct: 0, fast: 5 * MIN, slow: -5 * MIN };
    const setClock = (page, by) => page.evaluate(n => { const now = Date.now.bind(Date); Date.now = () => now() + n; }, by);
    const statusOf = page => page.textContent("#sync-text");
    async function setOnline(page, on) {
      await page.evaluate(v => window.__fake.setOnline(v), on);
      if (on) await synced(page);
      else await waitFor(async () => !/Synced/.test(await statusOf(page)), 5000, "offline status");
    }
    /* An edit made offline must not be reported as synced. */
    async function editOffline(page, id, model) {
      await page.selectOption(`select.model-select[data-seat="${id}"]`, model);
      await page.click(`#seat-${id} button[data-act="change-model"]`);
      await shows(page, id, model);
      assert.doesNotMatch(await statusOf(page), /Synced/, "an offline edit isn't reported as synced");
    }
    async function resetOffline(page) {
      await page.click("#data-menu > summary");
      await page.click("#reset-btn");
      assert.doesNotMatch(await statusOf(page), /Synced/, "an offline reset isn't reported as synced");
    }
    const conflictText = async page => ((await page.locator("#kept-notice").isVisible()) ? page.textContent("#kept-notice") : "");
    /* Every open device and one opened now show the same models, the same notice and a plain "Synced". */
    async function agree(fb, devices, models, conflict, label) {
      const fresh = await device(fb);
      for (const [i, d] of [...devices, fresh].entries()) {
        const who = `${label}: ${i === devices.length ? "fresh device" : `device ${i + 1}`}`;
        for (const [id, model] of Object.entries(models)) await waitFor(async () => (await activeOf(d.page, id)) === model, 5000, `${who}: ${id} on ${model}`);
        await waitFor(async () => (await statusOf(d.page)).trim() === "Synced", 5000, `${who}: nothing waiting`);
        const text = await conflictText(d.page);
        if (conflict) assert.match(text, new RegExp(`Changed on two devices before they synced: ${conflict}\\..*saved in your account`), who);
        else assert.equal(text, "", `${who}: no notice`);
      }
      await fresh.close();
    }
    async function pair(skew, seatModels = {}) {
      const fb = createBackend(), a = await device(fb), b = await device(fb);
      await setClock(a.page, skew);
      for (const [id, model] of Object.entries(seatModels)) { await changeModel(a.page, id, model); await shows(b.page, id, model); }
      return { fb, a, b, end: async () => { await a.close(); await b.close(); } };
    }

    for (const [clock, skew] of Object.entries(SKEWS)) {
      const SEEN = { ledger: "Sonnet 5.6" };
      {
        const { fb, a, b, end } = await pair(skew, SEEN);
        await changeModel(b.page, "jig", "Sonnet 5.6");
        await shows(a.page, "jig", "Sonnet 5.6");
        await setOnline(b.page, false);
        await reset(a.page);
        await setOnline(b.page, true);
        await agree(fb, [a, b], { ledger: "Opus 5.6", jig: "Opus 5.6" }, "", `${clock}, edit before offline`);
        await undo(a.page);
        await agree(fb, [a, b], { ledger: "Sonnet 5.6", jig: "Sonnet 5.6" }, "", `${clock}, edit before offline, reset undone`);
        await end();
      }
      {
        const { fb, a, b, end } = await pair(skew, SEEN);
        await setOnline(b.page, false);
        await reset(a.page);
        await editOffline(b.page, "jig", "Sonnet 5.6");
        await setOnline(b.page, true);
        await agree(fb, [a, b], { ledger: "Opus 5.6", jig: "Sonnet 5.6" }, "", `${clock}, edit while offline`);
        await undo(a.page);
        await agree(fb, [a, b], { ledger: "Sonnet 5.6", jig: "Sonnet 5.6" }, "", `${clock}, edit while offline, reset undone`);
        await end();
      }
      {
        /* The offline edit is older than the reset, and to a seat the reset covered. */
        const { fb, a, b, end } = await pair(skew, SEEN);
        await setOnline(b.page, false);
        await editOffline(b.page, "ledger", "Gemini Neon");
        await reset(a.page);
        await setOnline(b.page, true);
        await agree(fb, [a, b], { ledger: "Gemini Neon" }, "", `${clock}, offline edit before the reset`);
        await reset(a.page);
        await agree(fb, [a, b], { ledger: "Opus 5.6" }, "", `${clock}, second reset after seeing it`);
        await undo(a.page);
        await agree(fb, [a, b], { ledger: "Gemini Neon" }, "", `${clock}, second reset undone`);
        await end();
      }
      {
        const { fb, a, b, end } = await pair(skew, SEEN);
        await setOnline(b.page, false);
        await reset(a.page);
        await setOnline(b.page, true);
        await shows(b.page, "ledger", "Opus 5.6");
        await changeModel(b.page, "ledger", "Gemini Neon");
        await agree(fb, [a, b], { ledger: "Gemini Neon" }, "", `${clock}, edit after reconnecting`);
        await end();
      }
      {
        const { fb, a, b, end } = await pair(skew, SEEN);
        await setOnline(b.page, false);
        await resetOffline(b.page);
        await reset(a.page);
        await setOnline(b.page, true);
        await agree(fb, [a, b], { ledger: "Opus 5.6" }, "", `${clock}, reset on both`);
        await undo(a.page);
        assert.match(await a.page.textContent("#toast"), /another reset still applies/);
        await agree(fb, [a, b], { ledger: "Opus 5.6" }, "", `${clock}, one of two resets undone`);
        await undo(b.page);
        await agree(fb, [a, b], { ledger: "Sonnet 5.6" }, "", `${clock}, both resets undone`);
        await end();
      }
      {
        /* The second edit knows the first, so it wins whichever clock is wrong. */
        const { fb, a, b, end } = await pair(skew);
        await changeModel(a.page, "jig", "Sonnet 5.6");
        await shows(b.page, "jig", "Sonnet 5.6");
        await changeModel(b.page, "jig", "Gemini Neon");
        await agree(fb, [a, b], { jig: "Gemini Neon" }, "", `${clock}, second edit by the other device`);
        await changeModel(a.page, "jig", "Sonnet 5.6");
        await agree(fb, [a, b], { jig: "Sonnet 5.6" }, "", `${clock}, third edit back`);
        await undo(a.page);
        await agree(fb, [a, b], { jig: "Gemini Neon" }, "", `${clock}, third edit undone`);
        await end();
      }
      for (const firstBack of ["a", "b"]) {
        const { fb, a, b, end } = await pair(skew), label = `${clock}, concurrent, ${firstBack} back first`;
        await setOnline(a.page, false);
        await setOnline(b.page, false);
        await editOffline(a.page, "jig", "Sonnet 5.6");
        await editOffline(b.page, "jig", "Gemini Neon");
        const [first, second] = firstBack === "a" ? [a, b] : [b, a];
        await setOnline(first.page, true);
        await setOnline(second.page, true);
        const [win, lose] = skew > 0 ? ["Sonnet 5.6", "Gemini Neon"] : ["Gemini Neon", "Sonnet 5.6"];
        await agree(fb, [a, b], { jig: win }, "Jig", label);
        assert.deepEqual(board(fb).conflicts.map(c => c.values.activeModel), [lose], label);
        if (firstBack === "a") {
          /* Undoing the winner brings back the other one. */
          const winner = skew > 0 ? a : b;
          await undo(winner.page);
          assert.match(await winner.page.textContent("#toast"), /also changed elsewhere/);
          await agree(fb, [a, b], { jig: lose }, "", `${label}, winner undone`);
        } else {
          await a.page.click('[data-kept-act="view"]');
          await a.page.locator(".kept-item", { hasText: "Jig" }).locator('[data-kept-act="reapply"]').click();
          await synced(a.page);
          await agree(fb, [a, b], { jig: lose }, "", `${label}, other edit reapplied`);
        }
        await end();
      }
      {
        /* The deployed version is open throughout: it imports, resets and undoes. */
        const { fb, a, b, end } = await pair(skew, SEEN);
        const o = await device(fb, { old: true });
        await setOnline(b.page, false);
        await reset(a.page);
        await editOffline(b.page, "jig", "Sonnet 5.6");
        await saveOld(o.page, [CUSTOMS_OLD]);
        await reset(o.page);
        await undo(o.page);
        await setOnline(b.page, true);
        await reset(o.page);
        for (const d of [a, b]) { await shows(d.page, "jig", "Sonnet 5.6"); await shows(d.page, "ledger", "Opus 5.6"); }
        const fresh = await device(fb);
        await shows(fresh.page, "jig", "Sonnet 5.6");
        await shows(fresh.page, "ledger", "Opus 5.6");
        assert.equal(kept(fb, "customs").length, 1, "the older version's own edit is kept for review");
        for (const d of [fresh, o]) await d.close();
        await end();
      }
      ok(`Resetting device's clock ${clock}: resets, undos, offline and concurrent edits end the same on both devices and a fresh one`);
    }

    /* ---------- the model catalog on several devices ---------- */
    const QA = { id: "qa-test", name: "QA Test", shortName: "QA", mind: "G", level: 3, score: 50, where: "Custom", note: "initial", custom: true };
    const row = (page, id) => page.locator(`tr[data-model-id="${id}"]`);
    const openRow = (page, id) => page.click(`[data-act="edit-model"][data-model-id="${id}"]`);
    async function fillRow(page, fields) {
      for (const [f, v] of Object.entries(fields)) await (f === "level" || f === "mind" ? page.selectOption(`[data-me="${f}"]`, v) : page.fill(`[data-me="${f}"]`, v));
    }
    async function editModel(page, id, fields) {
      await openRow(page, id);
      await fillRow(page, fields);
      await page.click('[data-act="save-model"]');
      assert.match(await page.textContent("#toast"), /Saved/);
    }
    const catalogOf = async (page, id) => (await download(page, "#export-json-btn")).models.find(m => m.id === id) || null;
    const has = (m, want) => (want ? !!m && Object.entries(want).every(([k, v]) => m[k] === v) : !m);
    /* Every device, and one opened now, has the model like this and lists exactly these other values. */
    async function catalogAgrees(fb, devices, id, want, listed, label) {
      const fresh = await device(fb);
      for (const [i, d] of [...devices, fresh].entries()) {
        const who = `${label}: ${i === devices.length ? "fresh device" : `device ${i + 1}`}`;
        await synced(d.page);
        await waitFor(async () => has(await catalogOf(d.page, id), want), 5000, `${who}: ${JSON.stringify(want)}`);
        await waitFor(async () => (await statusOf(d.page)).trim() === "Synced", 5000, `${who}: nothing waiting`);
        const out = (await download(d.page, "#export-json-btn")).earlierEdits.map(({ values: { baseline, modelName, ...v } }) => v);
        assert.deepEqual(out, listed, `${who}: Export JSON`);
        const text = await conflictText(d.page);
        if (listed.length) assert.match(text, /saved in your account/, who);
        else assert.equal(text, "", `${who}: no notice`);
      }
      await fresh.close();
    }
    async function reapply(page, name) {
      if (!(await page.locator(".kept-item").count())) await page.click('[data-kept-act="view"]');
      await page.locator(".kept-item", { hasText: name }).locator('[data-kept-act="reapply"]').first().click();
      await synced(page);
    }
    async function devices(count, withModel = true) {
      const fb = createBackend(), list = [];
      for (let i = 0; i < count; i++) list.push(await device(fb));
      if (withModel) {
        await importJson(list[0].page, { modelBaseline: M.MODEL_BASELINE, models: [QA] });
        for (const d of list) await row(d.page, QA.id).waitFor({ state: "attached" });
      }
      return { fb, list, end: async () => { for (const d of list) await d.close(); } };
    }

    for (const id of [QA.id, "sonnet-5-6"]) {
      const noteOnly = async p => editModel(p, id, { note: "unique offline note" }), scoreOnly = async p => editModel(p, id, { score: "88" });
      for (const [offline, online] of [[noteOnly, scoreOnly], [scoreOnly, noteOnly]]) {
        const { fb, list: [a, b, c], end } = await devices(3);
        await setOnline(b.page, false);
        await setOnline(c.page, false);
        await offline(b.page);
        await online(a.page);
        await editModel(c.page, id, { level: "2" });
        await setOnline(b.page, true);
        await setOnline(c.page, true);
        await catalogAgrees(fb, [a, b, c], id, { score: 88, note: "unique offline note", level: 2 }, [], `${id}, different fields`);
        await end();
      }
      for (const [clock, skew] of Object.entries(SKEWS)) {
        const { fb, list: [a, b], end } = await devices(2);
        await setClock(a.page, skew);
        await setOnline(b.page, false);
        await editModel(b.page, id, { note: "note from B", score: "77" });
        await editModel(a.page, id, { note: "note from A" });
        await setOnline(b.page, true);
        await waitFor(async () => has(await catalogOf(a.page, id), { score: 77 }), 5000, "B's edit reached A");
        const win = (await catalogOf(a.page, id)).note, lose = win === "note from A" ? "note from B" : "note from A";
        await catalogAgrees(fb, [a, b], id, { note: win, score: 77 }, [{ note: lose }], `${id}, same field, clock ${clock}`);
        assert.match(await conflictText(b.page), /Two devices changed the same model/);
        await b.page.click('[data-kept-act="view"]');
        assert.match(await b.page.textContent(".kept-item"), new RegExp(`${win} → ${lose}`));
        await reapply(b.page, lose);
        await catalogAgrees(fb, [a, b], id, { note: lose, score: 77 }, [], `${id}, other value reapplied, clock ${clock}`);
        await end();
      }
    }
    ok("Catalog edits on two and three devices: different fields all survive, a lost value is listed, exported and reapplied, custom and built-in");

    {
      const { fb, list: [a, b, c], end } = await devices(3);
      await setOnline(b.page, false);
      await editModel(b.page, QA.id, { note: "edited offline" });
      await a.page.click('[data-act="delete-model"][data-model-id="qa-test"]');
      await synced(a.page);
      await setOnline(b.page, true);
      await catalogAgrees(fb, [a, b, c], QA.id, { note: "edited offline", score: 50 }, [{ removed: true }], "delete against edit");
      await reapply(c.page, "QA Test");
      await catalogAgrees(fb, [a, b, c], QA.id, null, [], "delete reapplied");
      await importJson(a.page, { modelBaseline: M.MODEL_BASELINE, models: [QA] });
      await row(c.page, QA.id).waitFor({ state: "attached" });
      await c.page.click('[data-act="delete-model"][data-model-id="qa-test"]');
      await synced(c.page);
      await undo(c.page);
      await catalogAgrees(fb, [a, b, c], QA.id, QA, [], "added again, deleted and undone");
      await end();
    }
    {
      const { fb, list: [a, b, c], end } = await devices(3);
      for (const d of [b, c]) await setOnline(d.page, false);
      await changeModel(a.page, "ledger", "QA Test");
      await editModel(a.page, QA.id, { name: "QA Renamed" });
      await editModel(b.page, QA.id, { score: "91" });
      await editOffline(c.page, "jig", "QA Test");
      for (const d of [b, c]) await setOnline(d.page, true);
      await catalogAgrees(fb, [a, b, c], QA.id, { name: "QA Renamed", score: 91, note: "initial" }, [], "rename");
      for (const d of [a, b, c]) for (const id of ["ledger", "jig"]) await shows(d.page, id, "QA Renamed");
      await end();
    }
    const add = async (p, name, note, mind = "G") => {
      await p.fill("#nm-name", name); await p.fill("#nm-note", note); await p.selectOption("#nm-mind", mind);
      await p.click('#add-model-form button[type="submit"]');
      return p.textContent("#toast");
    };
    const byNote = async (p, note) => (await download(p, "#export-json-btn")).models.find(m => m.note === note);
    const remove = (p, id) => p.click(`[data-act="delete-model"][data-model-id="${id}"]`);
    for (const [one, two] of [["Both Added", "Both Added"], ["QA 2.1", "qa 2-1"]]) {
      const { fb, list: [a, b], end } = await devices(2, false);
      await setOnline(b.page, false);
      await add(b.page, two, "from B");
      const mine = await byNote(b.page, "from B");
      await editOffline(b.page, "jig", two);
      await add(a.page, one, "from A");
      await changeModel(a.page, "ledger", one);
      await setOnline(b.page, true);
      await waitFor(() => board(fb).models.filter(m => m.custom).length === 2, 5000, "both adds arrived");
      const fresh = await device(fb), empty = await device(createBackend());
      await importJson(empty.page, await download(a.page, "#export-json-btn"));
      const views = [];
      for (const d of [a, b, fresh, empty]) {
        await synced(d.page);
        const x = await download(d.page, "#export-json-btn"), custom = x.models.filter(m => m.custom);
        assert.deepEqual(custom.map(m => m.note).sort(), ["from A", "from B"]);
        assert.equal(new Set(custom.map(m => M.nameKey(m.name))).size, 2, "shown under two names");
        assert.equal(x.allSeats.find(s => s.id === "jig").activeModelId, mine.id, "Jig is on B's model");
        assert.equal(x.allSeats.find(s => s.id === "ledger").activeModelId, custom.find(m => m.note === "from A").id, "Ledger is on A's model");
        if (d !== empty) { assert.match(await conflictText(d.page), /Saved under a name another model already had/); views.push(JSON.stringify([custom, x.allSeats])); }
      }
      assert.equal(new Set(views).size, 1, "the same on every device");
      await fresh.close(); await empty.close(); await end();
    }
    ok("Catalog: delete against edit, rename against edit and assignment, and the same or an equivalent name added on two devices lose nothing silently");

    /* A model keeps its identity whatever happens to its name. */
    {
      const { fb, list: [a, b], end } = await devices(2, false), p = a.page;
      const seat = async (d, id) => (await exported(d.page, id)).activeModelId;
      await add(p, "QA Test", "first");
      const first = (await byNote(p, "first")).id;
      await editModel(p, first, { name: "QA Next" });
      await synced(p);
      await changeModel(p, "jig", "QA Next");
      await add(p, "QA Test", "second");
      const second = (await byNote(p, "second")).id;
      assert.notEqual(first, second);
      const holds = async label => {
        await synced(p);
        const fresh = await device(fb);
        for (const d of [a, b, fresh]) {
          await synced(d.page);
          await waitFor(async () => (await seat(d, "jig")) === first, 5000, `${label}: Jig stays on the first model`);
          assert.equal((await catalogOf(d.page, first)).note, "first", label);
        }
        await fresh.close();
      };
      await holds("a freed name used again");
      await remove(p, second);
      await synced(p);
      await add(p, "QA Test", "undone");       // Undo comes first: an export's own message replaces it
      await undo(p);
      assert.equal(await byNote(p, "undone"), undefined);
      await holds("adding it again undone");
      await editModel(p, first, { name: "QA Test" });
      await holds("renamed back");
      await editModel(p, first, { name: "QA Next" });
      await undo(p);
      assert.equal((await catalogOf(p, first)).name, "QA Test");
      await holds("a rename undone");
      await editModel(p, first, { name: "QA Next" });
      await synced(p);
      await add(p, "QA Test", "third");
      const third = (await byNote(p, "third")).id;
      await changeModel(p, "ledger", "QA Test");
      await remove(p, first);
      await synced(p);
      assert.match(await add(p, "QA Next", "fourth"), /Added/);
      const fourth = (await byNote(p, "fourth")).id;
      assert.equal(new Set([first, second, third, fourth]).size, 4, "a deleted model's id is never used again");
      for (const d of [a, b]) await waitFor(async () => (await seat(d, "jig")) === first && (await seat(d, "ledger")) === third, 5000, "deleting and adding again moves no seat");
      const file = await download(p, "#export-json-btn"), empty = await device(createBackend());
      await importJson(empty.page, file);
      const got = await download(empty.page, "#export-json-btn"), brief = x => x.allSeats.map(s => [s.id, s.activeModel, s.activeModelId]);
      assert.deepEqual(brief(got), brief(file), "restored into an empty account");
      await empty.close();
      await reset(p);
      await undo(p);
      for (const d of [a, b]) await waitFor(async () => (await seat(d, "jig")) === first && (await catalogOf(d.page, fourth)) !== null, 5000, "reset undone");
      await end();
    }
    {
      const { fb, list: [a], end } = await devices(1), old = await device(fb, { old: true });
      await editModel(a.page, QA.id, { name: "QA Next" });
      await synced(a.page);
      await changeModel(a.page, "jig", "QA Next");
      await old.page.fill("#nm-name", "Older Add");
      await old.page.click('#add-model-form button[type="submit"]');
      await synced(old.page);
      await add(a.page, "QA Test", "new page");
      await synced(a.page);
      await waitFor(async () => (await catalogOf(a.page, "older-add")) !== null, 5000, "the older version's model arrived");
      const seat = await exported(a.page, "jig");
      assert.deepEqual([seat.activeModelId, seat.activeModel, (await catalogOf(a.page, QA.id)).note], [QA.id, "QA Next", "initial"], "a name-derived id keeps its model");
      await old.close(); await end();
    }
    {
      const { list: [a], end } = await devices(1), p = a.page;
      for (const name of ["qa-test", " QA  TEST! ", "QA", "Gemini Neon", "gemini-neon"]) {
        assert.match(await add(p, name, "typed note"), /already|built-in/, name);
        assert.deepEqual([await p.inputValue("#nm-name"), await p.inputValue("#nm-note")], [name, "typed note"], "the form keeps what was typed");
      }
      await add(p, "QA Other", "other");
      const other = (await byNote(p, "other")).id;
      for (const name of ["qa-test", "Gemini Neon"]) {
        await openRow(p, other);
        await fillRow(p, { name, note: "typed" });
        await p.click('[data-act="save-model"]');
        assert.match(await p.textContent("#toast"), /already|built-in/);
        assert.deepEqual([await p.inputValue('[data-me="name"]'), await p.inputValue('[data-me="note"]')], [name, "typed"]);
        await p.click('[data-act="cancel-model-edit"]');
      }
      const toast = await importJson(p, { modelBaseline: M.MODEL_BASELINE, models: [{ ...QA, id: "m_zzzzzzzzzzzzzzz1", name: "qa test", shortName: "qa test", note: "from a file" }] });
      assert.match(toast, /name already used by another model: qa test/);
      assert.equal((await catalogOf(p, QA.id)).note, "initial");
      assert.ok((await download(p, "#export-json-btn")).earlierEdits.some(e => e.values.note === "from a file"), "the refused model is set aside whole");
      await end();
    }
    ok("Model identity: freed, deleted and equivalent names never replace a model or move a seat, through undo, reset, restore and an older version");

    {
      const { list: [a, b], end } = await devices(2), p = a.page;
      await openRow(p, QA.id);
      await fillRow(p, { note: "unsaved draft" });
      await remove(b.page, QA.id);
      await p.waitForSelector(".model-gone-row");
      assert.equal(await p.inputValue('[data-me="note"]'), "unsaved draft");
      assert.match(await p.textContent("#toast"), /left the catalog while you were editing it/);
      await p.click('[data-act="save-model"]');
      for (const d of [a, b]) await waitFor(async () => has(await catalogOf(d.page, QA.id), { name: "QA Test", score: 50, note: "unsaved draft" }), 5000, "Save adds it back whole");
      await end();
    }
    ok("An unsaved model draft survives the model being deleted elsewhere, and Save adds it back");

    {
      const { fb, list: [a, b], end } = await devices(2, false);
      await setOnline(b.page, false);
      await a.page.click("#edit-rules-btn");
      await a.page.uncheck('[data-seat="jig"][data-rule-mind="G"]');
      await editOffline(b.page, "jig", "Gemini Neon");
      await setOnline(b.page, true);
      const fresh = await device(fb), empty = await device(createBackend());
      await waitFor(async () => (await exported(a.page, "jig")).needsChoice === true, 5000, "both edits arrived");
      await importJson(empty.page, await download(a.page, "#export-json-btn"));
      for (const d of [a, b, fresh, empty]) {
        await waitFor(async () => (await exported(d.page, "jig")).needsChoice === true, 5000, "the seat needs a choice");
        const seat = await exported(d.page, "jig");
        assert.equal(seat.activeModel, "Gemini Neon");
        assert.ok(!seat.minds.includes("G"));
        assert.match(await conflictText(d.page), /Needs a choice: Jig is set to Gemini Neon/);
      }
      await fresh.page.click('[data-kept-act="view"]');
      await fresh.page.click('.kept-item [data-kept-act="reapply"]');
      for (const d of [a, b, fresh]) await waitFor(async () => { const s = await exported(d.page, "jig"); return !s.needsChoice && s.minds.includes("G") && s.activeModel === "Gemini Neon"; }, 5000, "allowed");
      await fresh.close(); await empty.close(); await end();
    }
    ok("A Mind removed on one device and used on another: both values stay, the notice asks for a choice, and a backup carries it");

    {
      const { fb, list: [a, b, c], end } = await devices(3);
      await setOnline(b.page, false);
      await reset(a.page);
      await editOffline(b.page, "jig", "QA Test");
      await setOnline(b.page, true);
      const { id, custom, ...details } = QA;
      await catalogAgrees(fb, [a, b, c], QA.id, null, [details], "assigned while a reset cleared it");
      for (const d of [a, b, c]) {
        await shows(d.page, "jig", "QA Test");
        assert.match(await conflictText(d.page), /No longer in the model catalog, but still chosen by an edit made on another device: QA Test\. Reapply adds it back/);
      }
      await reapply(a.page, "QA Test");
      await catalogAgrees(fb, [a, b, c], QA.id, QA, [], "definition reapplied");
      await end();
    }
    {
      const { fb, list: [a, b], end } = await devices(2);
      await setOnline(b.page, false);
      await reset(a.page);
      await editModel(b.page, QA.id, { note: "edited offline" });
      await setOnline(b.page, true);
      await catalogAgrees(fb, [a, b], QA.id, { ...QA, note: "edited offline" }, [], "edited while a reset cleared it");
      await reset(a.page);
      await waitFor(async () => !(await row(b.page, QA.id).count()), 5000, "cleared by a reset that saw the edit");
      await undo(a.page);
      await catalogAgrees(fb, [a, b], QA.id, { ...QA, note: "edited offline" }, [], "reset undone");
      await end();
    }
    ok("Catalog: a reset on another device leaves an offline edit's model whole and an assigned model's details recoverable");

    {
      const { fb, list: [a, b, c], end } = await devices(3);
      await setOnline(b.page, false);
      await editModel(b.page, QA.id, { score: "88" });
      await importJson(a.page, { modelBaseline: M.MODEL_BASELINE, models: [{ ...QA, note: "from a backup" }] });
      const o = await device(fb, { old: true });
      await importJson(o.page, { models: [{ ...QA, level: 1, note: "from the older version" }, { ...QA, id: "old-only", name: "Old Only" }] });
      await o.page.click('[data-act="edit-model"][data-model-id="old-only"]');
      await o.page.fill('[data-me="score"]', "33");
      await o.page.click('[data-act="save-model"]');
      await synced(o.page);
      assert.match(await statusOf(b.page), /1 waiting/);
      await b.open();
      await waitFor(() => board(fb).models.find(m => m.id === QA.id).score === 88, 5000, "the queued edit was sent after a reload");
      await catalogAgrees(fb, [a, b, c], QA.id, { score: 88, note: "from a backup" }, board(fb).conflicts.map(({ values: { baseline, modelName, ...v } }) => v), "reload, import and an older version");
      assert.ok(board(fb).conflicts.some(x => x.values.note === "from the older version"), "the older version's note is listed");
      await editModel(c.page, "old-only", { note: "newer note" });
      await reset(o.page);
      await catalogAgrees(fb, [a, b, c], "old-only", { score: 33, note: "newer note" }, board(fb).conflicts.map(({ values: { baseline, modelName, ...v } }) => v), "older version's reset");
      await o.close();
      await end();
    }
    ok("Catalog: a queued edit survives a reload, an import and an older version editing and resetting at the same time");

    {
      const { fb, list: [a, b], end } = await devices(2);
      await openRow(b.page, QA.id);
      await fillRow(b.page, { note: "half typed", score: "60" });
      await editModel(a.page, QA.id, { score: "70", level: "5" });
      await waitFor(async () => /Changed on another device while you were editing: Index score \(now 70\)/.test(await b.page.textContent("#toast")), 5000, "clash is reported");
      assert.deepEqual([await b.page.inputValue('[data-me="note"]'), await b.page.inputValue('[data-me="score"]'), await b.page.inputValue('[data-me="level"]')], ["half typed", "60", "5"]);
      await b.page.fill('[data-me="score"]', "70");
      await b.page.click('[data-act="save-model"]');
      await synced(b.page);
      await catalogAgrees(fb, [a, b], QA.id, { score: 70, level: 5, note: "half typed" }, [], "typed while synced data arrived");
      await end();
    }
    ok("Catalog: what is typed in an open row survives another device's edit arriving");

    {
      const { fb, list: [a, b, c], end } = await devices(3, false);
      for (const d of [b, c]) await setOnline(d.page, false);
      await changeModel(a.page, "jig", "Sonnet 5.6");
      await b.page.click("#edit-rules-btn");
      await b.page.selectOption('[data-rule-level="jig"]', "2");
      await c.page.click('#seat-jig button[data-act="toggle-dash"]');
      await c.page.click("#edit-rules-btn");
      await c.page.selectOption('[data-rule-status="jig"]', "On call");
      for (const d of [b, c]) await setOnline(d.page, true);
      await agree(fb, [a, b, c], { jig: "Sonnet 5.6" }, "", "seat fields");
      const s = seatIn(fb, "jig");
      assert.deepEqual([s.activeModel, s.level, s.onDash, s.status], ["Sonnet 5.6", 2, false, "On call"]);
      for (const d of [a, b]) await setOnline(d.page, false);
      if (!(await a.page.locator('[data-rule-level="jig"]').count())) await a.page.click("#edit-rules-btn");
      await a.page.selectOption('[data-rule-level="jig"]', "3");
      await b.page.selectOption('[data-rule-level="jig"]', "1");
      for (const d of [a, b]) await setOnline(d.page, true);
      await agree(fb, [a, b, c], { jig: "Sonnet 5.6" }, "Jig", "same seat field");
      assert.deepEqual([seatIn(fb, "jig").level, board(fb).conflicts.map(x => x.values.level)].flat().sort(), [1, 3]);
      await end();
    }
    ok("Seats: model, level, On Dash and status changed on three devices all survive; a clash on one field is listed");

    console.log(`\nPASS: ${pass}/${pass} roster upgrade checks`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error("FAIL:", e); process.exit(1); });
