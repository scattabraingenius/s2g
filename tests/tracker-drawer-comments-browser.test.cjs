/* Tracker drawer: docked side panel on desktop, Notes and Scatta Comments grow with their text,
   Scatta Comments is a synced field (edit on one device, appears on another, survives reload, imports).
   Real tracker page, fake Firebase (tests/helpers/fake-firebase.cjs), test copy of the owner gate.

   Needs the `playwright` package (NODE_PATH or a local install) and a Chromium browser: Edge by default,
   or BROWSER_EXECUTABLE.   node tests/tracker-drawer-comments-browser.test.cjs */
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
const LONG = Array.from({ length: 14 }, (_, i) => "Line " + (i + 1) + " of a long note that should make the box taller.").join("\n");
const board = items => JSON.stringify({ format: "s2g-tracker-v1", version: 1, seq: 0, items });
const item = (id, title, extra = {}) => ({ id, title, state: "ready", project: "Studio", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", ...extra });

/* The Tracker code from before Scatta Comments existed, to play an old tab that was never reloaded.
   Default: tracker.js at 6b15fcd (main before this change) from git; OLD_TRACKER_JS=<file> overrides. */
const OLD_JS = (() => {
  if (process.env.OLD_TRACKER_JS) return fs.readFileSync(process.env.OLD_TRACKER_JS, "utf8");
  try { return require("node:child_process").execFileSync("git", ["show", "6b15fcd:tracker/tracker.js"], { cwd: path.join(__dirname, ".."), encoding: "utf8", maxBuffer: 1 << 24, stdio: ["ignore", "pipe", "ignore"] }); }
  catch (e) { return null; }
})();
async function device(browser, fb, base, { local = null, width = 1280, oldCode = false } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width, height: 900 } });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(({ owner, key, local }) => {
    window.__initialUser = { ...owner, reload: async () => {} };
    if (!localStorage.getItem("__test-prepared")) {
      if (local) localStorage.setItem(key, local);
      localStorage.setItem("__test-prepared", "1");
    }
  }, { owner: OWNER, key: KEY, local });
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  if (oldCode) await ctx.route("**/tracker/tracker.js", r => r.fulfill({ contentType: "application/javascript", body: OLD_JS }));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  fb.track(page);
  await page.goto(base + "tracker/");
  await page.waitForSelector("html.owner-open", { state: "attached" });
  return { ctx, page };
}
const items = page => page.evaluate(k => (JSON.parse(localStorage.getItem(k) || "null") || { items: [] }).items, KEY);
const field = async (page, id, f) => ((await items(page)).find(i => i.id === id) || {})[f];
const open = async (page, id) => { await page.evaluate(id => { location.hash = "item-" + id; }, id); await page.waitForSelector("#drawer:not([hidden]) #dr-h"); };
const rect = (page, sel) => page.$eval(sel, el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; });

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();
  let pass = 0;
  const ok = msg => { pass++; console.log("ok -", msg); };
  try {
    const A = await device(browser, fb, server.url, { local: board([item("t1", "Listening session", { notes: "short" }), item("t2", "Second"), item("t3", "Third")]) });
    await open(A.page, "t1");

    /* Centered modal on desktop: spacious, rounded, sits below .rw-bar, does not squeeze the board. */
    const closedMain = await rect(A.page, "main#board");
    await A.page.click("[data-k=dr-close]");
    await A.page.waitForSelector("#drawer", { state: "hidden" });
    assert.equal(await A.page.evaluate(() => document.body.classList.contains("drawer-open")), false);
    const mainAfterClose = await rect(A.page, "main#board");
    assert.equal(Math.round(mainAfterClose.left), Math.round(closedMain.left), "board left unchanged");
    assert.equal(Math.round(mainAfterClose.right), Math.round(closedMain.right), "board right unchanged");

    await open(A.page, "t1");
    for (const vwCheck of [1280, 2560]) {
      await A.page.setViewportSize({ width: vwCheck, height: vwCheck === 2560 ? 1030 : 900 });
      await A.page.waitForTimeout(220);
      const dr = await rect(A.page, "#drawer"), main = await rect(A.page, "main#board");
      const drMain = await rect(A.page, ".dr-main"), drSide = await rect(A.page, ".dr-side");
      const metrics = await A.page.evaluate(() => ({
        cw: document.body.clientWidth,
        vw: window.innerWidth,
        vh: window.innerHeight,
        scrimZ: Number(getComputedStyle(document.querySelector("#scrim")).zIndex),
        rwZ: Number(getComputedStyle(document.querySelector("#rw-bar")).zIndex),
        overflow: document.documentElement.scrollWidth > window.innerWidth
      }));
      const drWidth = dr.right - dr.left;
      const drMid = (dr.left + dr.right) / 2;
      const mnMid = (main.left + main.right) / 2;
      assert.ok(Math.abs(drMid - metrics.cw / 2) <= 2, `modal centered in content area at ${vwCheck}px (${drMid} vs ${metrics.cw / 2})`);
      assert.ok(Math.abs(drMid - mnMid) <= 2, `modal centered over board at ${vwCheck}px (${drMid} vs ${mnMid})`);
      assert.ok(drWidth >= 900, `modal spacious at ${vwCheck}px (${drWidth})`);
      assert.ok(dr.top >= 20 && dr.bottom <= metrics.vh - 20, `modal keeps vertical margins at ${vwCheck}px (${dr.top}, ${dr.bottom})`);
      assert.ok(dr.left > 16 && dr.right < metrics.vw - 16, `modal keeps horizontal margins at ${vwCheck}px`);
      assert.ok(metrics.scrimZ > metrics.rwZ, `scrim sits above rw-bar (${metrics.scrimZ} > ${metrics.rwZ})`);
      assert.equal(await A.page.evaluate(() => getComputedStyle(document.body).paddingRight), "0px", "no body right padding");
      const radius = await A.page.$eval("#drawer", el => getComputedStyle(el).borderTopLeftRadius);
      assert.notEqual(radius, "0px", "rounded modal corners");
      assert.ok(drMain.right <= drSide.left + 1, `two-column modal grid at ${vwCheck}px (${drMain.right} <= ${drSide.left})`);
      assert.equal(metrics.overflow, false, `no horizontal overflow at ${vwCheck}px`);
    }
    await A.page.setViewportSize({ width: 1280, height: 900 });
    await A.page.waitForTimeout(80);
    assert.notEqual(await A.page.$eval("#scrim", el => getComputedStyle(el).display), "none", "scrim visible on desktop");
    await A.page.mouse.click(24, 240);
    await A.page.waitForSelector("#drawer", { state: "hidden" });
    assert.equal(await A.page.evaluate(() => document.body.classList.contains("drawer-open")), false);
    ok("desktop modal centers with 2 columns, backdrop scrim covers app bar and closes on click, board never squeezes (1280 & 2560)");

    /* Long First action / Next step wraps, auto-grows with no inner scrollbar, and Enter saves without newline. */
    await open(A.page, "t2");
    const longNext = "Hermes: PR #42 (Desk cloud sync) merged Dec 14; confirm the signed-in Synced pill, then confirm agents can refresh the catalog (sunox runs on the i7).";
    const n0 = (await rect(A.page, "[data-field=next]")).height;
    await A.page.fill("[data-field=next]", longNext);
    const n1 = (await rect(A.page, "[data-field=next]")).height;
    assert.ok(n1 > n0, `next step wrapped and grew (${n0} -> ${n1})`);
    assert.ok(await A.page.$eval("[data-field=next]", el => el.scrollHeight <= el.clientHeight + 2), "no hidden overflow in next");
    await A.page.press("[data-field=next]", "Enter");
    await waitFor(async () => (await field(A.page, "t2", "next")) === longNext, 6000, "next saved on Enter");
    assert.equal((await field(A.page, "t2", "next")).includes("\n"), false, "no newline stored in next");
    ok("long First action / Next step wraps, auto-grows, and Enter saves without newline");
    await A.page.click("[data-k=dr-close]");
    await A.page.waitForSelector("#drawer", { state: "hidden" });

    /* Notes grows with its text, no inner scrollbar. */
    await open(A.page, "t1");
    const h0 = (await rect(A.page, "[data-field=notes]")).height;
    await A.page.fill("[data-field=notes]", LONG);
    const h1 = (await rect(A.page, "[data-field=notes]")).height;
    assert.ok(h1 > h0 * 2, `notes grew while typing (${h0} -> ${h1})`);
    const fits = el => el.scrollHeight <= el.clientHeight + 2;
    assert.ok(await A.page.$eval("[data-field=notes]", fits), "no hidden overflow in notes");
    await A.page.click("[data-k=fld-title]");
    await waitFor(async () => (await field(A.page, "t1", "notes")) === LONG, 6000, "notes saved");
    await A.page.reload(); await A.page.waitForSelector("html.owner-open", { state: "attached" });
    await open(A.page, "t1");
    /* Reload with #item-t1 in the URL draws the drawer before the owner gate opens; it must still grow. */
    await waitFor(async () => (await rect(A.page, "[data-field=notes]")).height > h0 * 2, 3000, "notes opens at full height after reload");
    ok("Notes box grows to fit its text while typing and when the drawer opens");

    /* Scatta Comments: present, separate from notes, saved, grows, searchable. */
    const label = await A.page.$eval("[data-field=comments]", el => el.closest("label").textContent.trim());
    assert.ok(label.startsWith("Scatta Comments"), label);
    await A.page.fill("[data-field=comments]", "Scatta: use the C1A take\n" + LONG);
    await A.page.click("[data-k=fld-title]");
    await waitFor(async () => /use the C1A take/.test((await field(A.page, "t1", "comments")) || ""), 6000, "comments saved");
    assert.equal(await field(A.page, "t1", "notes"), LONG, "notes untouched by comments");
    assert.ok((await rect(A.page, "[data-field=comments]")).height > h0 * 2, "comments grow too");
    ok("Scatta Comments field saves separately from Notes and grows with its text");

    /* Synced: a second device gets the comment. */
    const B = await device(browser, fb, server.url);
    await waitFor(async () => /use the C1A take/.test((await field(B.page, "t1", "comments")) || ""), 8000, "comments reach B");
    await open(B.page, "t1");
    assert.match(await B.page.$eval("[data-field=comments]", el => el.value), /use the C1A take/);
    ok("Scatta Comments sync to another signed-in device");

    /* A tab holding remote updates back (a field has focus) saves another field: it must not write its
       stale copy of the comment over a newer one from another device. */
    await open(A.page, "t1");
    await A.page.focus("[data-field=why]");
    await B.page.fill("[data-field=comments]", "Scatta: use the C1A take, newer from B");
    await B.page.click("[data-k=fld-title]");
    await waitFor(async () => (await field(B.page, "t1", "comments")) === "Scatta: use the C1A take, newer from B", 6000, "B saved newer comment");
    await B.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await B.page.waitForTimeout(600);
    await A.page.evaluate(() => { const el = document.querySelector("[data-field=why]"); el.value = "Why from A"; el.dispatchEvent(new Event("change", { bubbles: true })); });
    await waitFor(async () => (await field(A.page, "t1", "why")) === "Why from A", 6000, "A saved why");
    await A.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await waitFor(async () => (await field(B.page, "t1", "why")) === "Why from A", 8000, "A's why reaches B");
    await B.page.waitForTimeout(800);
    assert.equal(await field(B.page, "t1", "comments"), "Scatta: use the C1A take, newer from B", "B's newer comment survives A's stale save");
    await waitFor(async () => (await field(A.page, "t1", "comments")) === "Scatta: use the C1A take, newer from B", 8000, "A shows B's newer comment");
    ok("a tab with held-back updates does not write stale comments over newer ones");

    /* Imports/apply links carry comments; an import without comments leaves them alone. */
    await A.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "t2", title: "Second", comments: "From an apply link" }] }));
    await waitFor(async () => (await field(A.page, "t2", "comments")) === "From an apply link", 6000, "import comments");
    await A.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "t1", title: "Listening session", next: "New step" }] }));
    await waitFor(async () => (await field(A.page, "t1", "next")) === "New step", 6000, "import next");
    assert.match(await field(A.page, "t1", "comments"), /use the C1A take/);
    ok("imports set comments when given and keep them when the field is absent");

    /* Old items without the field still open with an empty comments box. */
    const C = await device(browser, fb, server.url, { local: board([item("old", "Old item")]) });
    await open(C.page, "old");
    assert.equal(await C.page.$eval("[data-field=comments]", el => el.value), "");
    ok("items saved before this change open with an empty Scatta Comments box");

    /* An old tab (code from before this field) edits a different item: comments must survive. */
    if (OLD_JS) {
      /* Remote updates wait while a field has focus (by design), so leave the drawer fields first. */
      await A.page.evaluate(() => document.activeElement && document.activeElement.blur());
      const O = await device(browser, fb, server.url, { oldCode: true });
      await waitFor(async () => (await items(O.page)).some(i => i.id === "t2"), 8000, "old tab loaded");
      await waitFor(async () => (await O.page.textContent("#sync-text")).startsWith("Synced"), 8000, "old tab synced");
      await O.page.click('.tick[data-id="t2"]');
      await waitFor(async () => (await field(O.page, "t2", "state")) === "done", 6000, "old tab ticked");
      await waitFor(async () => (await field(A.page, "t2", "state")) === "done", 8000, "old tab's change reaches A");
      await A.page.waitForTimeout(500);
      assert.match((await field(A.page, "t1", "comments")) || "", /use the C1A take/, "comments survive an old tab's save");
      await waitFor(async () => /use the C1A take/.test((await field(B.page, "t1", "comments")) || ""), 8000, "B keeps comments");
      const cloud = JSON.stringify(fb.read("planners/the-grind-scattabrain-2026/trackerCommentsSync/accounts/" + OWNER.uid) || null);
      assert.match(cloud, /use the C1A take/, "cloud copy of the comment survives the old tab");
      ok("an old tab that predates Scatta Comments cannot erase them");
      await O.ctx.close();
    } else console.log("skip - old-tab check (no git history for 6b15fcd; set OLD_TRACKER_JS to main's tracker/tracker.js)");

    /* A deliberate clear on one new device clears everywhere and is not restored. */
    await open(A.page, "t2");
    await A.page.fill("[data-field=comments]", "");
    await A.page.click("[data-k=fld-title]");
    await waitFor(async () => !(await field(A.page, "t2", "comments")), 6000, "cleared on A");
    await A.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await waitFor(async () => !(await field(B.page, "t2", "comments")), 8000, "cleared on B");
    await B.page.waitForTimeout(800);
    assert.ok(!(await field(B.page, "t2", "comments")) && !(await field(A.page, "t2", "comments")), "clear stays cleared");
    ok("clearing Scatta Comments on purpose clears them on every device");

    /* An old tab saving after that clear must not bring the comment back (or erase others). */
    if (OLD_JS) {
      const O2 = await device(browser, fb, server.url, { oldCode: true });
      await waitFor(async () => (await O2.page.textContent("#sync-text")).startsWith("Synced"), 8000, "old tab 2 synced");
      await O2.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "t1", title: "Listening session", next: "Old tab step" }] }));
      await waitFor(async () => (await field(A.page, "t1", "next")) === "Old tab step", 8000, "old tab 2 save reaches A");
      await A.page.waitForTimeout(800);
      assert.ok(!(await field(A.page, "t2", "comments")) && !(await field(B.page, "t2", "comments")), "cleared comment stays cleared after an old tab saves");
      assert.match((await field(A.page, "t1", "comments")) || "", /use the C1A take/, "other comments untouched");
      ok("an old tab saving after a deliberate clear does not bring the comment back");
      await O2.ctx.close();
    }

    /* An apply link that empties comments counts as a deliberate clear too. Uses t3: imports never
       overwrite a field edited by hand on this device (t2's comments were), by design. */
    await A.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "t3", title: "Third", comments: "Back again" }] }));
    await waitFor(async () => (await field(A.page, "t3", "comments")) === "Back again", 6000, "A applies the link");
    await waitFor(async () => (await field(B.page, "t3", "comments")) === "Back again", 8000, "B gets apply-link comment");
    await A.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "t3", title: "Third", comments: "" }] }));
    await waitFor(async () => !(await field(B.page, "t3", "comments")), 8000, "apply-link clear reaches B");
    await B.page.waitForTimeout(800);
    assert.ok(!(await field(A.page, "t3", "comments")) && !(await field(B.page, "t3", "comments")), "apply-link clear stays cleared");
    ok("an import or apply link that empties Scatta Comments clears them everywhere");

    /* A comment held only in this browser (its comments cache is gone, e.g. cleared) must not overwrite a
       newer cloud comment while the comments store has not heard from the cloud yet (here: offline). */
    const NEWER = await field(B.page, "t1", "comments");
    const D = await device(browser, fb, server.url);
    await waitFor(async () => (await D.page.textContent("#sync-text")).startsWith("Synced"), 8000, "D synced");
    await D.ctx.addInitScript(() => { if (localStorage.getItem("__offline") === "1") window.__startOffline = true; });
    await D.page.evaluate(k => {
      for (const x of Object.keys(localStorage)) if (/trackerComments/i.test(x)) localStorage.removeItem(x);
      const b = JSON.parse(localStorage.getItem(k)); b.items.find(i => i.id === "t1").comments = "Old local copy on D";
      localStorage.setItem(k, JSON.stringify(b)); localStorage.setItem("__offline", "1");
    }, KEY);
    await D.page.reload(); await D.page.waitForSelector("html.owner-open", { state: "attached" });
    await waitFor(async () => (await D.page.textContent("#sync-text")).startsWith("Offline"), 6000, "D offline");
    await D.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "t1", title: "Listening session", next: "Offline edit on D" }] }));
    await D.page.evaluate(() => window.__fake.setOnline(true));
    await waitFor(async () => (await field(A.page, "t1", "next")) === "Offline edit on D", 8000, "D's offline edit reaches A");
    await A.page.waitForTimeout(1000);
    assert.equal(await field(A.page, "t1", "comments"), NEWER, "newer cloud comment kept on A");
    assert.equal(await field(B.page, "t1", "comments"), NEWER, "newer cloud comment kept on B");
    await waitFor(async () => (await field(D.page, "t1", "comments")) === NEWER, 8000, "D picks up the cloud comment");
    ok("a comment held only in one browser does not overwrite a newer cloud comment");
    await D.ctx.close();

    /* But a comment actually typed in such a browser before it reconnects is a real, newer edit: it wins. */
    const E = await device(browser, fb, server.url);
    await waitFor(async () => (await E.page.textContent("#sync-text")).startsWith("Synced"), 8000, "E synced");
    await E.ctx.addInitScript(() => { if (localStorage.getItem("__offline") === "1") window.__startOffline = true; });
    await E.page.evaluate(() => { for (const x of Object.keys(localStorage)) if (/trackerComments/i.test(x)) localStorage.removeItem(x); localStorage.setItem("__offline", "1"); });
    await E.page.reload(); await E.page.waitForSelector("html.owner-open", { state: "attached" });
    await waitFor(async () => (await E.page.textContent("#sync-text")).startsWith("Offline"), 6000, "E offline");
    await open(E.page, "t1");
    await E.page.fill("[data-field=comments]", "Typed on E while offline");
    await E.page.click("[data-k=fld-title]");
    await E.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await waitFor(async () => (await field(E.page, "t1", "comments")) === "Typed on E while offline", 6000, "E edit saved locally");
    await E.page.evaluate(() => window.__fake.setOnline(true));
    await waitFor(async () => (await field(A.page, "t1", "comments")) === "Typed on E while offline", 8000, "E's offline comment reaches A");
    await waitFor(async () => (await field(B.page, "t1", "comments")) === "Typed on E while offline", 8000, "E's offline comment reaches B");
    await E.page.waitForTimeout(800);
    assert.equal(await field(E.page, "t1", "comments"), "Typed on E while offline", "E keeps its own edit");
    ok("a comment typed before the comments store reconnects is sent, not replaced by the older cloud copy");
    await E.ctx.close();

    /* A tab that had synced, went offline and then lost its comments cache (another tab cleared it) must not
       bring back a comment another device cleared, when it saves an unrelated field and reconnects. */
    const F = await device(browser, fb, server.url);
    await waitFor(async () => (await F.page.textContent("#sync-text")).startsWith("Synced"), 8000, "F synced");
    await waitFor(async () => (await field(F.page, "t1", "comments")) === "Typed on E while offline", 8000, "F has the comment");
    await F.page.evaluate(() => window.__fake.setOnline(false));
    await waitFor(async () => (await F.page.textContent("#sync-text")).startsWith("Offline"), 6000, "F offline");
    const F2 = await F.ctx.newPage();
    await F2.goto(server.url + "favicon-32.png");
    await F2.evaluate(() => { for (const x of Object.keys(localStorage)) if (/trackerComments/i.test(x)) localStorage.removeItem(x); });
    await F2.close();
    await F.page.waitForTimeout(400);
    await open(B.page, "t1");
    await B.page.fill("[data-field=comments]", "");
    await B.page.click("[data-k=fld-title]");
    await B.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await waitFor(async () => !(await field(A.page, "t1", "comments")), 8000, "B's clear reaches A");
    await F.page.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "t1", title: "Listening session", next: "Unrelated save on F" }] }));
    await F.page.evaluate(() => window.__fake.setOnline(true));
    await waitFor(async () => (await field(A.page, "t1", "next")) === "Unrelated save on F", 8000, "F's save reaches A");
    await A.page.waitForTimeout(1000);
    assert.ok(!(await field(A.page, "t1", "comments")) && !(await field(B.page, "t1", "comments")), "cleared comment stays cleared after F reconnects");
    await waitFor(async () => !(await field(F.page, "t1", "comments")), 8000, "F picks up the clear");
    ok("a tab that lost its comments cache while offline does not bring back a cleared comment");
    await F.ctx.close();

    /* 900px tablet width: centered modal, board not squeezed, no overflow. */
    const M = await device(browser, fb, server.url, { width: 900 });
    await open(M.page, "t1");
    await M.page.waitForTimeout(220);
    const mr = await rect(M.page, "#drawer");
    const mCw = await M.page.evaluate(() => document.body.clientWidth);
    assert.ok(Math.abs((mr.left + mr.right) / 2 - mCw / 2) <= 2, `modal centered at 900px (${(mr.left + mr.right) / 2} vs ${mCw / 2})`);
    assert.ok(mr.right - mr.left >= 820, `modal wide enough at 900px (${mr.right - mr.left})`);
    assert.equal(await M.page.evaluate(() => getComputedStyle(document.body).paddingRight), "0px");
    assert.ok(await M.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll at 900px");
    ok("900px width: centered modal; the board is not squeezed");

    /* 780px width: centered modal collapses cleanly to 1 column. */
    await M.page.setViewportSize({ width: 780, height: 900 });
    await M.page.waitForTimeout(100);
    const dr780 = await rect(M.page, "#drawer");
    const cw780 = await M.page.evaluate(() => document.body.clientWidth);
    const m780 = await rect(M.page, ".dr-main"), s780 = await rect(M.page, ".dr-side");
    assert.ok(Math.abs((dr780.left + dr780.right) / 2 - cw780 / 2) <= 2, `modal centered at 780px (${(dr780.left + dr780.right) / 2} vs ${cw780 / 2})`);
    assert.ok(m780.bottom <= s780.top + 1, `single-column collapse at 780px (${m780.bottom} <= ${s780.top})`);
    assert.ok(await M.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll at 780px");
    ok("780px width: centered modal collapses cleanly to 1 column");

    /* Phone width keeps the bottom sheet and scrim, no side padding. */
    const P = await device(browser, fb, server.url, { width: 390 });
    await open(P.page, "t1");
    await waitFor(async () => Math.round((await rect(P.page, "#drawer")).bottom) === 900, 1500, "phone bottom sheet settled");
    const pr = await rect(P.page, "#drawer");
    const pCw = await P.page.evaluate(() => document.body.clientWidth);
    assert.ok(pr.top > 50, "bottom sheet, not full height");
    assert.equal(Math.round(pr.left), 0, "bottom sheet full width left");
    assert.equal(Math.round(pr.right), pCw, "bottom sheet full width right");
    assert.equal(Math.round(pr.bottom), 900, "bottom sheet aligned to bottom");
    assert.equal(await P.page.evaluate(() => getComputedStyle(document.body).paddingRight), "0px");
    assert.notEqual(await P.page.$eval("#scrim", el => getComputedStyle(el).display), "none");
    assert.ok(await P.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll at 390px");
    ok("phone width keeps the bottom sheet with scrim");

    for (const d of [A, B, C, P, M]) assert.deepEqual(d.page.__errors, []);
    ok("no page errors");
    console.log(`\n${pass} passed`);
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
