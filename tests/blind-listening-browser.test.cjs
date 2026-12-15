/* Blind Listening view (studio/blind/): opaque codes, full-track playback, lock, then reveal.
   Real page, fake Firebase (tests/helpers/fake-firebase.cjs), a test copy of the owner gate, synthetic
   WAV files made here. No real account, audio or network.
   node tests/blind-listening-browser.test.cjs   (NODE_PATH with playwright; BROWSER_EXECUTABLE for Chromium) */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path");
const { createBackend, serveRepo, browserPath, waitFor } = require("./helpers/fake-firebase.cjs");

const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const STORE = "s2g.blind.v1." + SCOPE, DESK = "s2g.studio.desk.v1." + SCOPE;
const DESK_FIXTURE = JSON.stringify({ fixture: "desk ratings must not change" });
const gate = fs.readFileSync(path.join(__dirname, "../sync/owner-board.js"), "utf8")
  .replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);

/* 10 matched sets x 3 sources, shuffled so the code says nothing about the source. */
const SOURCES = ["suno", "flow", "local"];
const order = [];
for (let s = 1; s <= 10; s++) for (const src of SOURCES) order.push({ set: "S" + String(s).padStart(2, "0"), source: src });
for (let i = order.length - 1; i > 0; i--) { const j = (i * 7 + 3) % (i + 1); [order[i], order[j]] = [order[j], order[i]]; }
const codes = order.map((_, i) => "BL-" + String(i + 1).padStart(3, "0"));
const keyObj = { format: "s2g-blind-key-v1", batch: "pilot-test", nonce: "0123456789abcdef0123",
  clips: Object.fromEntries(codes.map((c, i) => [c, { ...order[i], original: order[i].source + "-take.wav", sha256: "0".repeat(64) }])) };
const keyText = JSON.stringify(keyObj, null, 2) + "\n";
const sha = t => crypto.createHash("sha256").update(t).digest("hex");
const manifest = { format: "s2g-blind-batch-v1", id: "pilot-test", title: "Beat pilot (test)", keySha256: sha(keyText), sessionSize: 10, clips: codes.map(code => ({ code })) };
const SCORES = { suno: [80, 80, 80, 80], flow: [70, 70, 70, 90], local: [60, 60, 60, 88] };   // overall 80, 74, 66

function wav(seconds, rate = 8000) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(i / rate * 2 * Math.PI * 220)), 44 + i * 2);
  return b;
}
const file = (name, text) => ({ name, mimeType: "application/json", buffer: Buffer.from(text) });

async function device(browser, fb, base) {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(({ owner, desk, fixture }) => {
    window.__initialUser = { ...owner, reload: async () => {} };
    if (!localStorage.getItem("__test-prepared")) { localStorage.setItem(desk, fixture); localStorage.setItem("__test-prepared", "1"); }
  }, { owner: OWNER, desk: DESK, fixture: DESK_FIXTURE });
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  const page = await ctx.newPage();
  page.__errors = []; page.__requests = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  page.on("request", r => page.__requests.push(r.url()));
  page.on("dialog", d => d.accept());
  fb.track(page);
  await page.goto(base + "studio/blind/");
  await page.waitForSelector("html.owner-open", { state: "attached" });
  await page.waitForFunction(() => window.s2gBoardReady === true);
  return page;
}
const toast = p => p.textContent("#toast");
const sourceWords = /suno|flow music|\bflow\b|\blocal\b/i;

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
  const fb = createBackend();
  let pass = 0; const ok = m => { pass++; console.log("ok -", m); };
  try {
    const A = await device(browser, fb, server.url);
    assert.equal(await A.title(), "Blind Listening | S2G · Signed in");
    assert.equal(await A.isVisible("#empty"), true);
    ok("the owner gate opens the blind view; empty state until a batch is loaded");

    const leaky = { ...manifest, clips: manifest.clips.map((c, i) => i ? c : { ...c, source: "suno" }) };
    await A.setInputFiles("#batchFile", file("manifest.json", JSON.stringify(leaky)));
    assert.match(await toast(A), /Batch manifest refused: a clip carries fields other than its code/);
    await A.setInputFiles("#batchFile", file("manifest.json", JSON.stringify({ ...manifest, key: keyObj })));
    assert.match(await toast(A), /Batch manifest refused: unexpected or missing fields/);
    assert.equal(await A.evaluate(k => localStorage.getItem(k), STORE), null);
    ok("a manifest carrying a source (per clip or a merged key) is refused and nothing is stored");

    await A.setInputFiles("#batchFile", file("manifest.json", JSON.stringify(manifest)));
    assert.match(await toast(A), /Loaded 30 clips/);
    assert.equal(await A.locator("#clips .clip").count(), 30);
    assert.deepEqual(await A.$$eval("#clips .group", g => g.map(x => x.textContent)), ["Session 1", "Session 2", "Session 3"]);
    assert.deepEqual(await A.$$eval("#clips .clip .mono", e => e.map(x => x.textContent)), codes);
    assert.doesNotMatch(await A.evaluate(() => document.body.innerText), sourceWords);
    assert.doesNotMatch(await A.evaluate(() => document.getElementById("board").outerHTML), /suno|flow|local|S0\d/i);
    assert.doesNotMatch(await A.evaluate(k => localStorage.getItem(k), STORE), /suno|flow|local|S0\d/i);
    assert.equal(await A.isHidden("#reveal"), true);
    ok("30 clips in manifest order, 3 sessions of 10; page, DOM and storage show codes only, no source or set");

    const audio = codes.map(c => ({ name: c + ".wav", mimeType: "audio/wav", buffer: wav(c === codes[0] ? 1.5 : 0.3) }));
    audio.push({ name: "suno-original-take.wav", mimeType: "audio/wav", buffer: wav(0.2) });
    await A.setInputFiles("#audioFiles", audio);
    assert.match(await toast(A), /Audio: 30 clips matched, 1 file ignored/);
    assert.doesNotMatch(await A.evaluate(() => document.body.innerText), sourceWords);
    await A.click('#clips [data-code="BL-001"]');
    const played = await A.evaluate(() => new Promise((res, rej) => {
      const a = document.querySelector("#audioBox audio"); if (!a) return rej("no audio element");
      a.addEventListener("ended", () => res({ duration: a.duration, at: a.currentTime, src: a.src.slice(0, 5) }), { once: true });
      a.play().catch(rej); setTimeout(() => rej("did not end"), 8000);
    }));
    assert.equal(played.src, "blob:");
    assert.ok(Math.abs(played.duration - 1.5) < 0.05, "full duration " + played.duration);
    assert.ok(Math.abs(played.at - played.duration) < 0.05, "played to the end " + played.at);
    ok("audio matched by code from local files (decoy name ignored, never shown) and plays the full track to the end");

    const scoreClip = async (code, vals) => {
      await A.click(`#clips [data-code="${code}"]`);
      for (const [i, k] of ["writing", "delivery", "hook", "production"].entries()) await A.fill("#n-" + k, String(vals[i]));
      await A.locator("#note").click();
    };
    await scoreClip("BL-001", [80, 70, 60, 90]);
    assert.equal(await A.textContent("#overall"), "75");
    await A.fill("#n-hook", "");
    assert.equal(await A.textContent("#overall"), "--");
    await A.fill("#note", "test note");
    assert.equal(await A.isDisabled("#lock"), true);
    ok("weighted overall uses Writing 30 / Delivery 30 / Hook 20 / Production 20; blank stays blank, never 0");

    for (const [i, c] of codes.entries()) await scoreClip(c, SCORES[order[i].source]);
    assert.match(await A.textContent("#progress"), /Scored 30\/30/);
    assert.equal(await A.isDisabled("#lock"), false);
    const stored = await A.evaluate(k => JSON.parse(localStorage.getItem(k)), STORE);
    assert.equal(stored.batches["pilot-test"].scores["BL-001"].note, "test note");
    assert.equal(await A.evaluate(k => localStorage.getItem(k), DESK), DESK_FIXTURE);
    const keys = await A.evaluate(() => Object.keys(localStorage).sort());
    assert.deepEqual(keys, ["__test-prepared", DESK, STORE].sort());
    assert.deepEqual(fb.log, [], "no Firebase writes");
    ok("all 30 scored through the UI; scores only in s2g.blind.v1.<scope>; Desk ratings untouched; zero Firebase writes");

    await A.reload(); await A.waitForFunction(() => window.s2gBoardReady === true);
    assert.match(await A.textContent("#progress"), /Scored 30\/30/);
    await A.click("#exportScores");
    const pre = JSON.parse(await A.evaluate(() => window.__lastBlindExport));
    assert.equal(pre.lockedAt, null); assert.equal(pre.clips.length, 30);
    assert.doesNotMatch(JSON.stringify(pre), /suno|flow|local|"set"/i);
    assert.deepEqual(pre.weights, { writing: 30, delivery: 30, hook: 20, production: 20 });
    ok("scores survive a reload; export before reveal holds codes and scores only");

    await A.setInputFiles("#keyFile", file("key.json", keyText));
    assert.match(await toast(A), /Lock scores before revealing/);
    assert.equal(await A.locator("#clips .src[data-source]").count(), 0);
    await A.click("#lock");
    assert.match(await A.textContent("#progress"), /Locked/);
    assert.equal(await A.isDisabled("#n-writing"), true);
    assert.equal(await A.isDisabled("#note"), true);
    ok("reveal is refused before lock; Lock makes every score and note read-only");

    await A.setInputFiles("#keyFile", file("key.json", keyText.replace("0123456789abcdef0123", "0123456789abcdef0124")));
    assert.match(await toast(A), /Source key refused: it does not match this batch/);
    assert.equal(await A.locator("#clips .src[data-source]").count(), 0);
    await A.setInputFiles("#keyFile", file("key.json", keyText));
    assert.match(await toast(A), /Sources revealed/);
    ok("a key that does not hash to the manifest's commitment is refused; the sealed key reveals");

    const shown = await A.$$eval("#clips .clip", r => r.map(x => [x.dataset.code, x.querySelector(".src").dataset.source]));
    assert.deepEqual(shown, codes.map((c, i) => [c, order[i].source]));
    const result = await A.textContent("#results");
    assert.match(result, /Suno\s*10\s*80 ±0 \(80–80\)/);
    assert.equal(await A.textContent('[data-winner="overall"]'), "Suno");
    assert.equal(await A.textContent('[data-winner="writing"]'), "Suno");
    assert.match(await A.textContent('[data-winner="production"]'), /No clear winner \(Flow Music leads Local by 2; gap under 5\)/);
    assert.match(result, /Suno vs Flow Music · overall per matched set/);
    assert.equal(await A.locator("#results table").nth(2).locator("tbody tr").count(), 10);
    const noMajority = await A.evaluate(() => {
      const key = {}, scores = {};
      [["a", "suno", 100], ["b", "suno", 40], ["c", "suno", 40], ["d", "flow", 50], ["e", "flow", 50], ["f", "flow", 50]].forEach(([c, s, v], i) => {
        key[c] = { source: s, set: "S" + (i % 3) }; scores[c] = { writing: v, delivery: v, hook: v, production: v }; });
      return S2GBlind.analyze(scores, key).winners.overall;
    });
    assert.deepEqual(noMajority, { winner: null, lead: "suno", second: "flow", gap: 10, reason: "no majority of matched sets" });
    ok("after reveal: source per code, per-source mean/SD/range, winners (5-point tie rule and matched-set majority) and 10 matched-set pairs");

    await A.click("#exportScores");
    const post = JSON.parse(await A.evaluate(() => window.__lastBlindExport));
    assert.ok(post.lockedAt);
    assert.equal(post.clips.find(c => c.code === "BL-001").source, order[0].source);
    assert.equal(post.clips.find(c => c.code === "BL-001").overall, weightedOf(SCORES[order[0].source]));
    assert.equal(await A.evaluate(k => localStorage.getItem(k), DESK), DESK_FIXTURE);
    assert.deepEqual(fb.log, []);
    assert.ok(!A.__requests.some(u => /firebaseio|key\.json/i.test(u)), "no database or key requests");
    ok("revealed export joins source and set to scores; Desk still untouched; no database traffic");

    for (const w of [390, 1440]) {
      await A.setViewportSize({ width: w, height: 860 }); await A.waitForTimeout(100);
      const wide = await A.evaluate(() => [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest(".scrollx")).slice(0, 5).map(e => e.tagName + "#" + e.id + "." + e.className));
      assert.ok(await A.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow " + w + " " + wide.join(" "));
      if (process.env.BLIND_SHOTS) await A.screenshot({ path: path.join(process.env.BLIND_SHOTS, `blind-${w}.png`), fullPage: true });
    }
    assert.deepEqual(A.__errors, []);
    ok("no overflow at 390 and 1440, no page errors");
    console.log(`\n${pass} passed`);
  } finally { await browser.close(); await server.close(); }
})().catch(e => { console.error(e); process.exit(1); });

function weightedOf(v) { return Math.round((v[0] * 30 + v[1] * 30 + v[2] * 20 + v[3] * 20) / 100); }
