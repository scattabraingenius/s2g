/* Tracker answers and apply links, on the real page with the fake Firebase. Two devices.
   node tests/tracker-answers-browser.test.cjs */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path");
const { createBackend, serveRepo, browserPath, waitFor } = require("./helpers/fake-firebase.cjs");

const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const KEY = "s2g.tracker.v1." + SCOPE;
const gate = fs.readFileSync(path.join(__dirname, "../sync/owner-board.js"), "utf8")
  .replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);

const SEED = { format: "s2g-open-v1", items: [
  { id: "q1", title: "Which rule wins?", next: "Pick a rule", value: 99, minutes: 1, choices: "A: keep it deleted\nB: delete silently\nC: restore the edit" },
  { id: "q2", title: "Keep the name?", value: 98, minutes: 1, choices: "Keep it\nRename it" },
  { id: "t1", title: "Plain task one", value: 10 },
  { id: "t2", title: "Plain task two", value: 10 },
  { id: "t3", title: "Plain task three", value: 10 },
] };
const link = (p) => "#apply=" + Buffer.from(JSON.stringify({ format: "s2g-apply-v1", ...p })).toString("base64url");

async function device(browser, fb, base, hash = "") {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base.replace(/\/$/, "") });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(o => { window.__initialUser = { ...o, reload: async () => {} }; }, OWNER);
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  fb.track(page);
  await page.goto(base + "tracker/" + hash);
  await page.waitForSelector("html.owner-open", { state: "attached" });
  return page;
}
const item = (p, id) => p.evaluate(([k, id]) => (JSON.parse(localStorage.getItem(k) || '{"items":[]}').items.find(i => i.id === id) || null), [KEY, id]);

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();
  let pass = 0; const ok = m => { pass++; console.log("ok -", m); };
  try {
    const A = await device(browser, fb, server.url), B = await device(browser, fb, server.url);
    await A.evaluate(s => s2gImportOpen(s), SEED);
    await waitFor(async () => !!(await item(B, "t3")), 6000, "seed synced");

    const heroBtns = await A.$$eval("#hero-dyn .answers button", b => b.map(x => x.textContent));
    assert.deepEqual(heroBtns, ["A: keep it deleted", "B: delete silently", "C: restore the edit", "You decide"]);
    assert.equal(await A.isHidden("#ans-btn"), true);
    ok("a question item shows its choices plus You decide on the Next Action card; no answers pill yet");

    await A.click('#hero-dyn .answers [data-n="-1"]');
    let q1 = await item(A, "q1");
    assert.equal(q1.state, "done"); assert.equal(q1.answer, "You decide");
    await waitFor(async () => { const b = await item(B, "q1"); return b && b.state === "done" && b.answer === "You decide"; }, 6000, "answer synced");
    ok("one tap on You decide answers and closes the item, and both sync to the other device");

    await A.click('#hero-dyn .answers [data-n="1"]');
    assert.equal((await item(A, "q2")).answer, "Rename it");
    await A.click('#toast [data-act="undo"]');
    q1 = await item(A, "q2");
    assert.notEqual(q1.state, "done"); assert.equal(q1.answer || "", "");
    await A.click('#hero-dyn .answers [data-n="0"]');
    assert.equal((await item(A, "q2")).answer, "Keep it");
    ok("Undo reverts an answer and reopens the item; answering again works");

    assert.equal(await A.textContent("#ans-btn"), "Copy 2 answers");
    await A.click("#ans-btn");
    const copied = await A.evaluate(() => window.__lastAnswersText);
    assert.match(copied, /^TRACKER ANSWERS/);
    assert.match(copied, /- q1 · Which rule wins\? → You decide/);
    assert.match(copied, /- q2 · Keep the name\? → Keep it/);
    await waitFor(async () => await A.isHidden("#ans-btn"), 4000, "pill hidden after copy");
    await waitFor(async () => (await B.textContent("#ans-btn")) === "Copy 2 answers", 4000, "B sees answers to copy");
    ok("Copy answers puts both answers on the clipboard as one block and clears the pill on that device");

    await A.click('[data-act="open"][data-id="q1"]').catch(() => {});
    const C = await device(browser, fb, server.url, link({ from: "Switchboard", note: "Checked today", close: ["t1", "t2", "q1", "nope"],
      items: [{ id: "n1", title: "New from link", value: 5 }, { id: "t3", title: "Plain task three", choices: "Yes\nNo" }] }));
    await C.waitForSelector("#hero-dyn .apply");
    await waitFor(async () => (await C.textContent("#hero-dyn .apply")).includes("Plain task two"), 6000, "panel lists titles");
    const panel = await C.textContent("#hero-dyn .apply");
    assert.match(panel, /Update from Switchboard/); assert.match(panel, /Checked today/);
    assert.match(panel, /1 already done · 1 not on this board/);
    assert.match(panel, /Apply: close 2, update 1, add 1/);
    assert.equal(await C.evaluate(() => location.hash), "");
    assert.equal((await item(C, "t1")).state, "ready");
    ok("an apply link shows what it will do, changes nothing before the tap, and clears itself from the address bar");

    await C.click('#hero-dyn [data-act="apply-go"]');
    assert.equal((await item(C, "t1")).state, "done"); assert.equal((await item(C, "t2")).state, "done");
    assert.equal((await item(C, "n1")).title, "New from link"); assert.equal((await item(C, "t3")).choices, "Yes\nNo");
    await waitFor(async () => (await item(A, "t2"))?.state === "done" && (await item(A, "n1")) && (await item(A, "t3"))?.choices === "Yes\nNo", 6000, "apply synced");
    ok("one tap applies: 2 closed, 1 added, choices added to an existing item; all sync to the other device");

    await C.click('#toast [data-act="undo"]');
    assert.equal((await item(C, "t1")).state, "ready"); assert.equal(await item(C, "n1"), null);
    await waitFor(async () => (await item(A, "t1"))?.state === "ready" && !(await item(A, "n1")), 6000, "undo synced");
    ok("one Undo reverts the whole batch on every device");

    const E = await device(browser, fb, server.url, "#apply=" + encodeURIComponent(JSON.stringify({ format: "s2g-apply-v1", from: "Switchboard", close: ["t3"] })));
    await E.waitForSelector("#hero-dyn .apply");
    await waitFor(async () => /Apply: close 1/.test(await E.textContent("#hero-dyn .apply")), 6000, "plain link panel");
    await E.click('#hero-dyn [data-act="apply-go"]');
    assert.equal((await item(E, "t3")).state, "done");
    assert.deepEqual(E.__errors, []);
    ok("a readable link (URL-encoded JSON) works the same way");

    const D = await device(browser, fb, server.url, "#apply=not-a-real-link");
    await D.waitForSelector("#hero-dyn .apply.err");
    assert.match(await D.textContent("#hero-dyn .apply.err"), /damaged/);
    ok("a damaged link shows an error and changes nothing");

    for (const w of [390, 1440]) {
      await A.setViewportSize({ width: w, height: 860 }); await A.waitForTimeout(100);
      assert.ok(await A.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow " + w);
    }
    for (const p of [A, B, C, D]) assert.deepEqual(p.__errors, []);
    ok("no overflow at 390 and 1440, no page errors");
    console.log(`\n${pass} passed`);
  } finally { await browser.close(); await server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
