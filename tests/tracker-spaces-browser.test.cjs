/* Tracker app bar and Home/Work spaces, on the real page with the fake Firebase used by
   tracker-sync-browser.test.cjs. Two devices: a Work item added on one is hidden in Home on both,
   follows the Work toggle, and the chosen space stays per device.   node tests/tracker-spaces-browser.test.cjs */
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

async function device(browser, fb, base, width = 1440) {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width, height: 900 } });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(o => { window.__initialUser = { ...o, reload: async () => {} }; }, OWNER);
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  fb.track(page);
  await page.goto(base + "tracker/");
  await page.waitForSelector("html.owner-open", { state: "attached" });
  return page;
}
const listed = p => p.evaluate(() => [...document.querySelectorAll('.tick[data-id]')].map(e => e.dataset.id));
const titles = async p => p.evaluate(k => JSON.parse(localStorage.getItem(k)).items.map(i => [i.title, i.space || ""]), KEY);
async function add(p, t) { await p.fill("#cap-board", t); await p.press("#cap-board", "Enter"); }
const visibleTitles = p => p.evaluate(() => document.body.innerText);

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();
  let pass = 0; const ok = m => { pass++; console.log("ok -", m); };
  try {
    const A = await device(browser, fb, server.url), B = await device(browser, fb, server.url);
    assert.equal(await A.textContent("#mode-label"), "At home");
    assert.match(await A.textContent("#rw-clock"), /^\d\d:\d\d:\d\d$/);
    assert.ok((await A.textContent("#rw-day")).length > 3);
    const hrefs = await A.$$eval(".rw-nav a", a => a.map(x => x.getAttribute("href")));
    for (const h of ["../mm/", "../mm/#calendar", "../mm/#agenda", "../studio/", "../dash/", "./", "../#time", "../mm/#ehah", "../../"]) assert.ok(hrefs.includes(h), h);
    ok("app bar shows live clock, day, Home mode and every app link");

    await add(A, "Home chore");
    await A.keyboard.press("Escape"); await A.locator("body").click({ position: { x: 5, y: 600 } });
    await A.keyboard.press("h");
    assert.equal(await A.textContent("#mode-label"), "At work");
    assert.equal(await A.evaluate(() => document.documentElement.dataset.space), "work");
    assert.ok(!(await visibleTitles(A)).includes("Home chore"));
    await add(A, "Work report");
    await waitFor(async () => (await titles(B)).some(([t, s]) => t === "Work report" && s === "work"), 6000, "work item synced with space");
    ok("H switches to Work, hides Home items, and a Work quick add syncs with its space");

    const bText = await visibleTitles(B);
    assert.ok(bText.includes("Home chore") && !bText.includes("Work report"));
    assert.equal(await B.textContent("#mode-label"), "At home");
    assert.match(await B.textContent("#mode-other"), /Work 1/);
    ok("the other device stays in Home: Work item hidden, shown only as a count");

    await B.click("#mode-btn");
    const bWork = await visibleTitles(B);
    assert.ok(bWork.includes("Work report") && !bWork.includes("Home chore"));
    await B.reload(); await B.waitForSelector("html.owner-open", { state: "attached" });
    assert.equal(await B.textContent("#mode-label"), "At work");
    ok("button toggle works and the chosen space survives reload on that device");

    /* Move an item from Work to Home through the drawer's Space field. */
    const id = (await B.evaluate(k => JSON.parse(localStorage.getItem(k)).items.find(i => i.title === "Work report").id, KEY));
    await B.click('[data-act="open"][data-id="' + id + '"]');
    await B.selectOption('select[data-field="space"]', "");
    await B.waitForTimeout(150);
    assert.ok(!(await B.evaluate(i => !!document.querySelector('.tick[data-id="' + i + '"]'), id)), "moved item leaves the Work list");
    await waitFor(async () => (await titles(A)).some(([t, s]) => t === "Work report" && s === ""), 6000, "space change synced");
    ok("changing an item's space syncs to the other device");

    for (const w of [390, 768, 1440]) {
      await A.setViewportSize({ width: w, height: 860 }); await A.waitForTimeout(120);
      assert.ok(await A.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + w);
    }
    ok("no horizontal page overflow at 390, 768 and 1440");
    for (const p of [A, B]) assert.deepEqual(p.__errors, []);
    ok("no page errors");
    console.log(`\n${pass} passed`);
  } finally { await browser.close(); await server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
