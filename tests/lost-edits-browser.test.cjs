/* Lost edits and the wrong Google account, on the real pages in a real browser.
   Made-up accounts and entries, fake Firebase that (unlike the real rules) lets any account write, no network.

   Needs `playwright`. BROWSER=chromium|firefox|webkit, BROWSER_EXECUTABLE optional for Chromium.
   APP_ROOT=<another checkout> runs the same checks against that copy, to see the faults as they were.
     node tests/lost-edits-browser.test.cjs */
"use strict";
const pw = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { createBackend, serveRepo, waitFor } = require("./helpers/fake-firebase.cjs");
const ROOT = path.resolve(process.env.APP_ROOT || path.join(__dirname, ".."));
const KIND = process.env.BROWSER || "chromium";
const person = uid => ({ uid, email: uid + "@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] });
const OWNER = person("test-owner"), STRANGER = person("second-account");
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const gate = fs.readFileSync(path.join(ROOT, "sync/owner-board.js"), "utf8").replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);
const BASE = "planners/the-grind-scattabrain-2026/";
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const site = await serveRepo(ROOT);
  const browser = await pw[KIND].launch({ headless: true, executablePath: KIND === "chromium" ? process.env.BROWSER_EXECUTABLE || undefined : undefined });
  let failed = 0, passed = 0;
  async function device(fb, { user = OWNER, seed = {}, songs } = {}) {
    const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
    await fb.install(ctx, { user });
    await ctx.addInitScript(({ user, seed }) => {
      window.__initialUser = user && { ...user, reload: async () => {} };
      if (!localStorage.getItem("__ready")) { for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); localStorage.setItem("__ready", "1"); }
    }, { user, seed });
    await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
    // Tracker keeps its state to itself; this test copy lets the checks below reach it.
    await ctx.route("**/tracker/tracker.js", r => { const t = fs.readFileSync(path.join(ROOT, "tracker/tracker.js"), "utf8"), i = t.lastIndexOf("})();"); return r.fulfill({ contentType: "application/javascript", body: t.slice(0, i) + "\nwindow.__t = { S, saveLocal, capture };\n" + t.slice(i) }); });
    if (songs) await ctx.route("**/lyrics/songs.js", r => songs.body ? r.fulfill({ contentType: "application/javascript", body: songs.body }) : r.fallback());
    const open = async (url, board) => {
      const page = await ctx.newPage(); page.__errors = []; page.on("pageerror", e => page.__errors.push(String(e))); page.on("dialog", d => d.accept()); fb.track(page);
      await page.goto(site.url + url, { waitUntil: "load" });
      if (board) { await page.waitForSelector("html.owner-open", { state: "attached" }); await page.waitForFunction(() => window.s2gBoardReady === true); }
      await wait(500); return page;
    };
    return { ctx, open };
  }
  async function check(name, fn) {
    const all = [], dev = async (...a) => { const d = await device(...a); all.push(d); return d; };
    try { await fn(dev); for (const d of all) for (const p of d.ctx.pages()) assert.deepEqual(p.__errors, [], "page errors"); passed++; console.log("PASS " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n  " + String(e.message).split("\n").slice(0, 8).join("\n  ")); }
    for (const d of all) await d.ctx.close();
  }
  const strangerHas = fb => { const out = []; (function walk(v, p) { if (!v || typeof v !== "object") return; for (const [k, x] of Object.entries(v)) k === STRANGER.uid ? out.push(p + k) : walk(x, p + k + "/"); })(fb.read(BASE) || {}, ""); return out; };
  const signIn = (page, u) => page.evaluate(u => window.__fake.setUser({ ...u, reload: async () => {} }), u);

  /* 1. The wrong Google account */
  for (const [name, url] of [["Capture", "capture/"], ["Dash", "dash/"]]) await check(name + ": another Google account is sent nothing, and the owner still syncs", async dev => {
    const fb = createBackend({ anyAccount: true }), d = await dev(fb, { user: null }), page = await d.open(url);
    await page.locator(".cap-text").first().fill("Made-up private line"); await page.locator(".cap-text").first().press("Enter");
    await signIn(page, STRANGER); await wait(700);
    assert.deepEqual(strangerHas(fb), [], "sent to the other account");
    assert.match(await page.locator(".cap-auth").first().textContent(), /not the one S2G uses/);
    await signIn(page, OWNER);
    await waitFor(() => JSON.stringify(fb.read(BASE) || {}).includes("Made-up private line"), 5000, "the owner's entry");
    assert.deepEqual(strangerHas(fb), []);
  });
  await check("Studio Classic: scores made before the first sign-in go to the owner only", async dev => {
    const w = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, "audio/tracks.js"), "utf8"), w);
    const take = Object.values(w.window).filter(Array.isArray).flat().flatMap(s => Array.isArray(s?.versions) ? s.versions.map(v => v.stem) : []).find(Boolean);
    const seed = { "grind.audio.v1": JSON.stringify({ v: 2, ratings: { [take]: { score: 81, note: "made-up note" } }, tracklist: [], pick: {}, custom: {}, collections: {} }) };
    const fb = createBackend({ anyAccount: true }), d = await dev(fb, { user: null, seed }), page = await d.open("studio/");
    await signIn(page, STRANGER); await wait(1200);
    assert.deepEqual(strangerHas(fb), [], "sent to the other account");
    await signIn(page, OWNER); await wait(50); await signIn(page, STRANGER); await wait(50); await signIn(page, OWNER);
    await waitFor(() => JSON.stringify(fb.read(BASE + "album/audio/accounts/" + OWNER.uid) || {}).includes("made-up note"), 6000, "the owner's score");
    assert.deepEqual(strangerHas(fb), []);
    assert.equal(await page.evaluate(t => JSON.parse(localStorage.getItem("grind.audio.v1")).ratings[t]?.score, take), 81, "still on the owner's screen");
  });

  /* 2. Vault, one entry in two tabs */
  await check("Vault: a late 'sent' from one tab keeps the other tab's newer words", async dev => {
    const fb = createBackend(), d = await dev(fb, { user: null }), A = await d.open("capture/"), B = await d.open("capture/");
    const read = (p, id) => p.evaluate(id => VaultStore.create({ listen: false }).get(id)?.text, id);
    // Two stores on this browser's real storage. Tab A's upload is held until tab B has saved.
    const id = await A.evaluate(() => {
      window.__cloud = null; window.__A = VaultStore.create({ listen: false }); const id = __A.add({ text: "one", type: "bar" }).id;
      __A.attach({ on: (e, f) => f, off() {}, transaction: async f => { const v = f(window.__cloud); await new Promise(r => { window.__free = r; }); window.__cloud = v; return { committed: true, snapshot: { val: () => structuredClone(v) } }; } });
      return id;
    });
    await wait(100); await B.evaluate(id => { window.__B = VaultStore.create({ listen: false }); __B.edit(id, { text: "two, from tab B" }); }, id);
    assert.equal(await waitFor(() => read(A, id).then(t => t === "two, from tab B" && t), 3000, "tab B's words in storage"), "two, from tab B");
    await A.evaluate(() => __free()); await wait(300);
    assert.equal(await read(A, id), "two, from tab B");
  });

  /* 3. Tracker */
  const KEY = "s2g.tracker.v1." + SCOPE;
  const item = (id, title) => ({ id, title, state: "ready", project: "Test", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" });
  const live = fb => Object.values((fb.read(BASE + "trackerSync/accounts/" + OWNER.uid) || {}).records || {}).filter(r => r.fields.deleted?.v !== "true").map(r => JSON.parse(r.fields.title.v)).sort();
  await check("Tracker: typing here while the phone changes and deletes tasks puts nothing old back", async dev => {
    const fb = createBackend(), seed = { [KEY]: JSON.stringify({ format: "s2g-tracker-v1", version: 1, seq: 0, items: [item("m1", "One"), item("m2", "Two"), item("m3", "Three")] }) };
    const pc = await (await dev(fb, { seed })).open("tracker/", true); await waitFor(() => live(fb).length === 3, 5000, "first sync");
    const phone = await (await dev(fb)).open("tracker/", true); await waitFor(() => phone.evaluate(() => __t.S.items.length === 3), 5000, "phone");
    await pc.evaluate(() => { const t = document.createElement("textarea"); t.id = "typing"; document.body.append(t); t.focus(); });
    await phone.evaluate(() => { __t.S.items.find(i => i.id === "m1").title = "One, from the phone"; __t.S.items = __t.S.items.filter(i => i.id !== "m3"); __t.saveLocal(); });
    await waitFor(() => JSON.stringify(live(fb)) === JSON.stringify(["One, from the phone", "Two"]), 5000, "phone's changes"); await wait(300);
    await pc.evaluate(() => { __t.S.items.find(i => i.id === "m2").title = "Two, from here"; __t.saveLocal(); }); await wait(700);
    await pc.evaluate(() => document.getElementById("typing").blur()); await wait(500);
    assert.deepEqual(live(fb), ["One, from the phone", "Two, from here"]);
  });
  await check("Tracker: two devices adding in the same millisecond keep both tasks", async dev => {
    const fb = createBackend(), a = await (await dev(fb)).open("tracker/", true), b = await (await dev(fb)).open("tracker/", true);
    for (const [p, t] of [[a, "From the PC"], [b, "From the phone"]]) { await p.evaluate(() => window.__fake.setOnline(false)); await p.evaluate(t => { const now = Date.now; Date.now = () => 1800000000000; __t.S.seq = 0; __t.capture(t); Date.now = now; }, t); }
    for (const p of [a, b]) await p.evaluate(() => window.__fake.setOnline(true));
    await wait(1200); assert.deepEqual(live(fb), ["From the PC", "From the phone"]);
  });

  /* 4. Dash */
  await check("Dash: two windows each change a setting and a layout, and all of it stays", async dev => {
    const K = "grind.dashboard.v1", seed = { [K]: JSON.stringify({ units: "f", place: { name: "Made-up", lat: 1, lon: 1 }, layouts: { a: { name: "A", order: ["clock"] }, b: { name: "B", order: ["clock"] } } }) };
    const d = await dev(createBackend(), { user: null, seed }), A = await d.open("dash/"), B = await d.open("dash/");
    await A.evaluate(() => { prefs.wxSlots = [5, 9]; prefs.layouts.a = { name: "A", order: ["weather", "clock"] }; savePrefs(); }); await wait(200);
    await B.evaluate(() => { prefs.units = "c"; prefs.layouts.b = { name: "B", order: ["calendar", "clock"] }; savePrefs(); }); await wait(200);
    const v = JSON.parse(await B.evaluate(k => localStorage.getItem(k), K));
    assert.deepEqual([v.wxSlots, v.units, v.layouts.a.order[0], v.layouts.b.order[0]], [[5, 9], "c", "weather", "calendar"]);
  });

  /* 5. Desk */
  await check("Desk: an edit on an older song list keeps the highlights of songs that list does not have", async dev => {
    const text = fs.readFileSync(path.join(ROOT, "lyrics/songs.js"), "utf8"), w = { window: {} }; vm.runInNewContext(text, w);
    const K = "s2g.studio.desk.v1." + SCOPE, songs = { body: null }, d = await dev(createBackend(), { songs });
    let page = await d.open("studio/desk/", true);
    // Pick a real lyric version by position, mark its first line, and save the way the Desk saves.
    const [slug, id] = await page.evaluate(() => { const v = [...byVer.values()][0]; marks.set(v.id, new Map([[0, new Set([0])]])); return [owner.get(v.id).slug || owner.get(v.id).id, v.id]; });
    const saved = JSON.parse(await page.evaluate(() => snapshot())); saved.marks = [[id, [[0, [0]]]]];
    const stem = Buffer.from(id.slice(1), "hex").toString("utf8"), song = w.window.ALBUM_SONGS.find(s => s.versions.some(v => v.stem === stem)); assert(song, "song of " + slug);
    await page.close(); page = await d.open("capture/"); await page.evaluate(([k, v]) => localStorage.setItem(k, v), [K, JSON.stringify(saved)]); await page.close();
    const marksNow = async p => new Map(JSON.parse(await p.evaluate(k => localStorage.getItem(k), K)).marks).has(id);
    songs.body = text + "\nwindow.ALBUM_SONGS = window.ALBUM_SONGS.filter(s => s.slug !== " + JSON.stringify(song.slug) + ");\n";
    page = await d.open("studio/desk/", true); assert.equal(await page.evaluate(id => byVer.has(id), id), false, "the older list lacks it");
    await page.evaluate(() => { const s = document.querySelector("#sort"); s.selectedIndex = (s.selectedIndex + 1) % s.options.length; s.dispatchEvent(new Event("change", { bubbles: true })); }); await wait(900);
    assert.equal(await marksNow(page), true, "highlight dropped by the edit"); await page.close();
    songs.body = null; page = await d.open("studio/desk/", true); assert.equal(await marksNow(page), true, "highlight after going forward again");
  });

  await browser.close(); await site.close();
  console.log(`\n${KIND} ${browser.version()}: ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(1); });
