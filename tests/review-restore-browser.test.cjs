/* Restoring a review backup on the real Studio and Lyric Board pages, in a real browser.
   Fake Firebase, synthetic scores, no real account or network. Needs `playwright` and BROWSER_EXECUTABLE.
   APP_ROOT=<another checkout> runs the same checks against that copy.  node tests/review-restore-browser.test.cjs */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { createBackend, serveRepo, browserPath, waitFor } = require("./helpers/fake-firebase.cjs");
const ROOT = path.resolve(process.env.APP_ROOT || path.join(__dirname, ".."));
const Sync = require(path.join(ROOT, "lyrics/sync.js"));
const OWNER = { uid:"test-owner", email:"owner@example.test", emailVerified:true, providerData:[{ providerId:"google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const gate = fs.readFileSync(path.join(ROOT, "sync/owner-board.js"), "utf8").replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);
const w = { window:{} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, "audio/tracks.js"), "utf8"), w);
const ids = Object.values(w.window).filter(Array.isArray).flat().flatMap(s => Array.isArray(s?.versions) ? s.versions.map(v => v.stem) : []).filter(Boolean);
const [T, U, X] = ids; assert(T && U && X, "three catalog takes");
const L = "test/lyric-version", AUDIO = "grind.audio.v1", LYRIC = "grind.album.v1";
const CLOUD = "planners/the-grind-scattabrain-2026/album/";
const blank = () => ({ v:2, ratings:{}, tracklist:[], pick:{}, custom:{}, collections:{} });
const owned = (uid = OWNER.uid) => { const s = Sync.prepare(blank()); s._sync.owner = uid; return s; };
const edit = (s, fn, at, dev = "old-pc") => { const n = structuredClone(s); fn(n.ratings); return Sync.capture(s, n, dev, at); };
const t0 = Date.now() - 1e8;
const savedAudio = edit(owned(), r => { r[T] = { score:81, note:"from backup" }; r[U] = { score:44 }; }, t0);
const savedLyrics = edit(owned(), r => { r[L] = { songScore:70 }; }, t0);
const file = (audio, lyrics = savedLyrics) => ({ name:"backup.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify({ app:"lyric-review-backup", exported:"x", lyrics, audio })) });

(async () => {
  const site = await serveRepo(ROOT), browser = await chromium.launch({ headless:true, executablePath:browserPath() });
  let failed = 0;
  async function device(url, { audio = owned(), lyrics = owned() } = {}) {
    const fb = createBackend();
    fb.set(CLOUD + "audio/accounts/" + OWNER.uid, { v:1, records:audio._sync.records });
    fb.set(CLOUD + "accounts/" + OWNER.uid, { v:1, records:lyrics._sync.records });
    const ctx = await browser.newContext({ serviceWorkers:"block", viewport:{ width:1440, height:900 } });
    await fb.install(ctx, { user:OWNER });
    await ctx.addInitScript(({ owner, a, l }) => {
      window.__initialUser = { ...owner, reload:async () => {} };
      if (!localStorage.getItem("__ready")) { localStorage.setItem("grind.audio.v1", a); localStorage.setItem("grind.album.v1", l); localStorage.setItem("__ready", "1"); }
      // Test switch: storage refuses the named key, as a full disk or quota would.
      const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__refuse && k === window.__refuse) throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); };
    }, { owner:OWNER, a:JSON.stringify(audio), l:JSON.stringify(lyrics) });
    await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType:"application/javascript", body:gate }));
    const open = async () => {
      const page = await ctx.newPage(); page.__errors = []; page.on("pageerror", e => page.__errors.push(String(e))); page.on("dialog", d => d.accept()); fb.track(page);
      await page.goto(site.url + url, { waitUntil:"load" }); await page.waitForTimeout(700); return page;
    };
    const page = await open(), input = url.startsWith("studio") ? "#lyricImportFile" : "#reviewImportFile";
    const restore = async (f, p = page) => {
      await p.evaluate(() => { for (const el of document.querySelectorAll("#toastText,#toast")) if (!el.children.length) el.textContent = ""; });
      await p.locator(input).setInputFiles(f);
      return waitFor(() => p.evaluate(() => (document.querySelector("#toastText") || document.querySelector("#toast")).textContent.trim()), 5000, "message");
    };
    const stored = async (key = AUDIO) => (await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key)).ratings;
    const cloud = () => Sync.project(blank(), fb.read(CLOUD + "audio/accounts/" + OWNER.uid)?.records || {}, OWNER.uid).ratings;
    return { ctx, page, open, restore, stored, cloud, fb };
  }
  async function check(name, url, seed, fn) {
    const d = await device(url, seed);
    try { await fn(d); assert.deepEqual(d.page.__errors, []); console.log("PASS " + name); }
    catch (err) { failed++; console.log("FAIL " + name + "\n  " + String(err.message).split("\n").slice(0, 6).join("\n  ")); }
    await d.ctx.close();
  }
  for (const [label, url] of [["Studio", "studio/"], ["Lyric Board", "lyrics/"]]) {
    await check(label + ": missing take scores come back, reach the account and survive a reload", url, {}, async d => {
      const said = await d.restore(file(savedAudio));
      let r = await d.stored(); assert.equal(r[T]?.score, 81); assert.equal(r[T].note, "from backup"); assert.equal(r[U].score, 44);
      assert.equal((await d.stored(LYRIC))[L].songScore, 70);
      await waitFor(() => d.cloud()[T]?.score === 81, 5000, "account sync");
      await d.page.reload({ waitUntil:"load" }); await d.page.waitForTimeout(700); r = await d.stored(); assert.equal(r[T].score, 81);
      assert.match(said, /^Backup restored/); assert.match(said, /Takes: 3 rating details/);
    });
    const deleted = edit(edit(savedAudio, r => { delete r[T]; }, t0 + 5e6), r => { r[U] = { score:90 }; }, t0 + 6e6);
    await check(label + ": a score deleted later stays deleted and a newer score wins", url, { audio:deleted }, async d => {
      const said = []; for (let i = 0; i < 2; i++) said.push(await d.restore(file(savedAudio)));
      const r = await d.stored(); assert.equal(r[T], undefined); assert.equal(r[U].score, 90);
      await d.page.waitForTimeout(600); assert.equal(d.cloud()[T], undefined);
      for (const m of said) assert.match(m, /newer deletions kept/);
    });
    await check(label + ": a failed save is reported, and the same file works afterwards", url, {}, async d => {
      await d.page.evaluate(k => { window.__refuse = k; }, AUDIO);
      const said = await d.restore(file(savedAudio));
      assert.equal((await d.stored())[T], undefined); assert.match(said, /failed/, "a save that failed must not be reported as a restore: " + said);
      assert.match(said, /Take scores not restored: this browser's storage is full/);
      await d.page.waitForTimeout(700); assert.equal(d.cloud()[T], undefined, "a restore reported as failed must not reach the account");
      if (url.startsWith("studio")) assert.equal(await d.page.evaluate(id => window.PlannerApp.audio.ratings[id], T), undefined);
      await d.page.evaluate(() => { window.__refuse = null; });
      assert.match(await d.restore(file(savedAudio)), /^Backup restored/); assert.equal((await d.stored())[T].score, 81);
    });
    await check(label + ": another account's backup changes nothing", url, {}, async d => {
      const before = await d.page.evaluate(() => [localStorage.getItem("grind.audio.v1"), localStorage.getItem("grind.album.v1")]);
      const said = await d.restore(file(edit(owned("someone-else"), r => { r[T] = { score:1 }; }, t0)));
      assert.deepEqual(await d.page.evaluate(() => [localStorage.getItem("grind.audio.v1"), localStorage.getItem("grind.album.v1")]), before);
      assert.match(said, /failed.*different account/);
    });
    await check(label + ": a change saved by another tab is kept, even before this tab hears about it", url, {}, async d => {
      const other = edit(owned(), r => { r[X] = { score:55 }; }, Date.now(), "tab-2");
      // Same-tab writes fire no storage event here, so this tab has not been told.
      await d.page.evaluate(v => localStorage.setItem("grind.audio.v1", v), JSON.stringify(other));
      await d.restore(file(savedAudio)); const r = await d.stored(); assert.equal(r[X]?.score, 55); assert.equal(r[T].score, 81);
    });
    await check(label + ": a backup without take scores says so", url, {}, async d => {
      const said = await d.restore(file(null)); assert.equal((await d.stored(LYRIC))[L]?.songScore, 70); assert.match(said, /no take scores/);
    });
  }
  await browser.close(); await site.close();
  if (failed) { console.log(failed + " failed"); process.exitCode = 1; }
})();
