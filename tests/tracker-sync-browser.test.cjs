/* Tracker Sync v1: the signed-in Tracker merges adds, completions, edits and deletes across devices.
   Real tracker page, fake Firebase (tests/helpers/fake-firebase.cjs) shared by two browser contexts
   ("devices"), a test copy of the owner gate that accepts only the fake owner. No real account or network.

   Needs the `playwright` package (NODE_PATH or a local install) and a Chromium browser: Edge by default,
   or BROWSER_EXECUTABLE.   node tests/tracker-sync-browser.test.cjs */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path");
const { createBackend, serveRepo, browserPath, waitFor } = require("./helpers/fake-firebase.cjs");

const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const KEY = "s2g.tracker.v1." + SCOPE;
const PATH = "planners/the-grind-scattabrain-2026/trackerSync/accounts/" + OWNER.uid;
const gate = fs.readFileSync(path.join(__dirname, "../sync/owner-board.js"), "utf8")
  .replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);
const board = (items) => JSON.stringify({ format: "s2g-tracker-v1", version: 1, seq: 0, items });
const item = (id, title, extra = {}) => ({ id, title, state: "ready", project: "Test", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", ...extra });

async function device(browser, fb, base, { local = null, grind = null } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(({ owner, key, local, grind }) => {
    window.__initialUser = { ...owner, reload: async () => {} };
    if (!localStorage.getItem("__test-prepared")) {
      if (local) localStorage.setItem(key, local);
      if (grind) localStorage.setItem("grind.plan.v1", grind);
      localStorage.setItem("__test-prepared", "1");
    }
  }, { owner: OWNER, key: KEY, local, grind });
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  fb.track(page);
  await page.goto(base + "tracker/");
  await page.waitForSelector("html.owner-open", { state: "attached" });
  return { ctx, page };
}
const items = page => page.evaluate(k => (JSON.parse(localStorage.getItem(k) || "null") || { items: [] }).items, KEY);
const titles = async page => (await items(page)).map(i => i.title).sort();
const stateOf = async (page, id) => ((await items(page)).find(i => i.id === id) || {}).state;
const cloudLive = fb => {
  const recs = (fb.read(PATH) || {}).records || {};
  return Object.values(recs).filter(r => !(r.fields.deleted && r.fields.deleted.v === "true"))
    .map(r => JSON.parse(r.fields.title.v)).sort();
};
const pill = page => page.textContent("#sync-text");
async function quickAdd(page, text) { await page.fill("#cap-board", text); await page.press("#cap-board", "Enter"); }
const same = (fn, want, what) => waitFor(async () => JSON.stringify(await fn()) === JSON.stringify(want), 6000, what);

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();
  let pass = 0;
  const ok = msg => { pass++; console.log("ok -", msg); };
  try {
    /* Device A has the old browser-only board; device B has a different one plus stale Grind tasks. */
    const A = await device(browser, fb, server.url, { local: board([item("a1", "Alpha"), item("shared", "Shared title")]) });
    await same(() => cloudLive(fb), ["Alpha", "Shared title"], "A seeded to cloud");
    await waitFor(async () => (await pill(A.page)).startsWith("Synced"), 6000, "A synced pill");
    ok("first signed-in visit sends this browser's existing board to the account, pill says Synced");

    const B = await device(browser, fb, server.url, {
      local: board([item("b1", "Bravo"), item("shared", "Shared title")]),
      grind: JSON.stringify([{ id: "g1", task: "Stale grind task", status: "todo" }]) });
    const union = ["Alpha", "Bravo", "Shared title"];
    await same(() => titles(B.page), union, "B union");
    await same(() => titles(A.page), union, "A union");
    await same(() => cloudLive(fb), union, "cloud union");
    ok("second device merges its own board in; both devices show the union, no duplicates");
    assert.ok(!(await titles(B.page)).includes("Stale grind task"));
    ok("synced board does not auto-copy stale Grind tasks on first visit");

    await quickAdd(A.page, "Added on A");
    await same(() => titles(B.page), [...union, "Added on A"].sort(), "add reaches B");
    ok("quick add on one device appears on the other");

    await B.page.click('.tick[data-id="a1"]');
    await waitFor(async () => (await stateOf(A.page, "a1")) === "done", 6000, "done reaches A");
    ok("completing on one device completes it on the other");

    /* Offline: A completes b1 and adds a task while B renames 'shared' online. Both survive. */
    await A.page.evaluate(() => window.__fake.setOnline(false));
    await waitFor(async () => (await pill(A.page)).startsWith("Offline"), 6000, "offline pill");
    await A.page.click('.tick[data-id="b1"]');
    await quickAdd(A.page, "Offline add");
    await waitFor(async () => /waiting/.test(await pill(A.page)), 6000, "waiting count");
    /* Rename through the board's import path (same merge the drawer edit uses: one field changes). */
    await B.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "shared", title: "Renamed on B" }] }));
    await same(() => cloudLive(fb), ["Added on A", "Alpha", "Bravo", "Renamed on B"], "B rename in cloud");
    await A.page.reload(); await A.page.waitForSelector("html.owner-open", { state: "attached" });
    assert.ok((await titles(A.page)).includes("Offline add"), "offline add survives closing the page before it was sent");
    await A.page.evaluate(() => window.__fake.setOnline(true));
    const all = ["Added on A", "Alpha", "Bravo", "Offline add", "Renamed on B"];
    await same(() => titles(A.page), all, "A after reconnect");
    await same(() => titles(B.page), all, "B after reconnect");
    await waitFor(async () => (await stateOf(B.page, "b1")) === "done", 6000, "offline done reaches B");
    ok("offline add and completion survive closing the page unsent, then merge with another device's rename");

    /* Undo of a quick add deletes it everywhere; it stays deleted after the other device reloads. */
    await quickAdd(B.page, "Temporary");
    await same(() => titles(A.page), [...all, "Temporary"].sort(), "temp reaches A");
    await B.page.click("[data-act=undo]");
    await same(() => titles(A.page), all, "undo removes on A");
    await A.page.reload(); await A.page.waitForSelector("html.owner-open", { state: "attached" });
    await same(() => titles(A.page), all, "still removed after reload");
    ok("undo of an add removes it on every device and it does not come back on reload");

    /* A brand-new third device with an empty browser gets the whole board. */
    const C = await device(browser, fb, server.url);
    await same(() => titles(C.page), all, "C gets everything");
    ok("a new device signs in and receives the full board");

    for (const d of [A, B, C]) assert.deepEqual(d.page.__errors, []);
    ok("no page errors");
    console.log(`\n${pass} passed`);
  } finally {
    await browser.close();
    await server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
