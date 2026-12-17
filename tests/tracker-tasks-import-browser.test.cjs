/* Tracker "Import from Tasks" (Google Tasks list "S2G"), on the real page with the fake Firebase and a
   mocked Google Tasks API. No real Google account, token or network is used. Two devices.
   node tests/tracker-tasks-import-browser.test.cjs */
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
const TOKEN = "fake-tasks-token";
const API = "https://www.googleapis.com/tasks/v1/";

/* Mocked Google Tasks account: an S2G list plus another list that must be ignored. */
const mock = {
  lists: [{ id: "LIST_OTHER", title: "Groceries" }, { id: "LIST_S2G", title: "S2G" }],
  tasks: {
    LIST_OTHER: [{ id: "OTHER1", title: "Buy milk", status: "needsAction" }],
    LIST_S2G: [
      { id: "TaskA_1", title: "Call the venue", notes: "Ask about Friday", due: "2026-12-20T00:00:00.000Z", status: "needsAction", updated: "2026-12-15T10:00:00.000Z" },
      { id: "TaskB_2", title: "Send the mix", status: "needsAction", updated: "2026-12-15T10:01:00.000Z" },
      { id: "Blank_3", title: "   ", status: "needsAction" },
    ],
  },
  requests: [], status: 200,
};

async function device(browser, fb, base) {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(([o, token]) => {
    window.__reauth = [];
    window.__initialUser = { ...o, reload: async () => {},
      reauthenticateWithPopup: async provider => {
        window.__reauth.push({ scopes: provider.scopes.slice(), params: { ...provider.params } });
        if (window.__reauthFail) throw { code: window.__reauthFail };
        return { user: window.__initialUser, credential: { accessToken: token } };
      } };
  }, [OWNER, TOKEN]);
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  await ctx.route(API + "**", route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization", "access-control-allow-methods": "GET" }, body: "" });
    mock.requests.push({ method: req.method(), path: url.pathname, auth: req.headers()["authorization"] });
    if (req.method() !== "GET") return route.fulfill({ status: 405, body: "" });
    if (req.headers()["authorization"] !== "Bearer " + TOKEN) return route.fulfill({ status: 401, body: "{}" });
    if (mock.status !== 200) return route.fulfill({ status: mock.status, body: "{}" });
    const json = body => route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (url.pathname === "/tasks/v1/users/@me/lists") return json({ kind: "tasks#taskLists", items: mock.lists });
    const m = url.pathname.match(/^\/tasks\/v1\/lists\/([^/]+)\/tasks$/);
    if (m) {
      assert.equal(url.searchParams.get("showCompleted"), "true");
      assert.equal(url.searchParams.get("showHidden"), "true");
      return json({ kind: "tasks#tasks", items: (mock.tasks[decodeURIComponent(m[1])] || []).map(t => ({ kind: "tasks#task", ...t })) });
    }
    return route.fulfill({ status: 404, body: "{}" });
  });
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  fb.track(page);
  await page.goto(base + "tracker/");
  await page.waitForSelector("html.owner-open", { state: "attached" });
  return page;
}
const items = p => p.evaluate(k => JSON.parse(localStorage.getItem(k) || '{"items":[]}').items, KEY);
const item = async (p, id) => (await items(p)).find(i => i.id === id) || null;
const gtasks = async p => (await items(p)).filter(i => i.id.startsWith("gtask-"));
async function importTasks(p) {
  await p.click("#data-menu summary");
  await p.click("#tasks-btn");
  await p.waitForSelector("#hero-dyn .apply");
  await waitFor(async () => !(await p.evaluate(() => document.querySelector("#toast")?.textContent || "")).includes("Reading"), 4000, "import finished");
  return p.textContent("#hero-dyn .apply");
}

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();
  let pass = 0; const ok = m => { pass++; console.log("ok -", m); };
  try {
    const A = await device(browser, fb, server.url), B = await device(browser, fb, server.url);
    await A.evaluate(() => s2gImportOpen({ format: "s2g-open-v1", items: [{ id: "keep1", title: "Existing tracker item" }] }));
    await waitFor(async () => !!(await item(B, "keep1")), 6000, "seed synced");

    let panel = await importTasks(A);
    assert.match(panel, /Update from Google Tasks/);
    assert.match(panel, /3 tasks in your "S2G" list · 1 without a title skipped/);
    assert.match(panel, /Apply: add 2/);
    assert.match(panel, /\+ Call the venue/); assert.match(panel, /\+ Send the mix/);
    assert.doesNotMatch(panel, /Buy milk/);
    assert.equal((await gtasks(A)).length, 0);
    const re = await A.evaluate(() => window.__reauth);
    assert.deepEqual(re, [{ scopes: ["https://www.googleapis.com/auth/tasks.readonly"], params: { login_hint: "owner@example.test" } }]);
    assert.ok(mock.requests.length >= 2 && mock.requests.every(r => r.method === "GET" && r.auth === "Bearer " + TOKEN));
    assert.ok(!mock.requests.some(r => r.path.includes("LIST_OTHER")), "other lists are never read");
    ok("Import from Tasks asks only for the read-only Tasks scope, reads only the S2G list with GETs, and changes nothing before Apply");

    await A.click('#hero-dyn [data-act="apply-go"]');
    const a = await item(A, "gtask-TaskA_1"), b = await item(A, "gtask-TaskB_2");
    assert.equal(a.title, "Call the venue"); assert.equal(a.notes, "Ask about Friday"); assert.equal(a.due, "2026-12-20");
    assert.equal(a.state, "ready"); assert.match(a.source, /Google Tasks/);
    assert.equal(b.title, "Send the mix"); assert.equal(b.notes, ""); assert.equal(b.due, "");
    assert.equal((await items(A)).length, 3);
    await waitFor(async () => (await gtasks(B)).length === 2, 6000, "import synced");
    ok("Apply adds one item per task (gtask-<id>) with title, notes and due date, and it syncs to the other device");

    panel = await importTasks(A);
    assert.match(panel, /Nothing left to change/); assert.match(panel, /2 already up to date/);
    assert.equal(await A.$('#hero-dyn [data-act="apply-go"]'), null);
    await A.click('#hero-dyn [data-act="apply-no"]');
    panel = await importTasks(A);
    assert.match(panel, /Nothing left to change/);
    await A.click('#hero-dyn [data-act="apply-no"]');
    assert.equal((await gtasks(A)).length, 2); assert.equal((await items(A)).length, 3);
    assert.equal((await A.evaluate(() => window.__reauth)).length, 1, "the token is reused in this tab, no second popup");
    ok("C2: importing the same list twice more still gives exactly one item per task (nothing to apply)");

    mock.tasks.LIST_S2G[0] = { ...mock.tasks.LIST_S2G[0], title: "Call the venue back", notes: "Friday 8pm confirmed", due: "2026-12-21T00:00:00.000Z" };
    mock.tasks.LIST_S2G[1] = { ...mock.tasks.LIST_S2G[1], status: "completed", completed: "2026-12-15T12:00:00.000Z" };
    panel = await importTasks(A);
    assert.match(panel, /Apply: update 2/); assert.match(panel, /↻ Call the venue/);
    assert.equal((await item(A, "gtask-TaskA_1")).title, "Call the venue");
    await A.click('#hero-dyn [data-act="apply-go"]');
    let a2 = await item(A, "gtask-TaskA_1");
    assert.equal(a2.title, "Call the venue back"); assert.equal(a2.notes, "Friday 8pm confirmed"); assert.equal(a2.due, "2026-12-21");
    assert.equal((await item(A, "gtask-TaskB_2")).state, "done");
    assert.equal((await gtasks(A)).length, 2);
    await waitFor(async () => (await item(B, "gtask-TaskA_1"))?.title === "Call the venue back" && (await item(B, "gtask-TaskB_2"))?.state === "done", 6000, "edit synced");
    ok("an edit in Google Tasks updates the same item in place (title, notes, due, completed); no duplicate; syncs");

    await A.click('#toast [data-act="undo"]');
    assert.equal((await item(A, "gtask-TaskA_1")).title, "Call the venue");
    assert.notEqual((await item(A, "gtask-TaskB_2")).state, "done");
    await waitFor(async () => (await item(B, "gtask-TaskA_1"))?.title === "Call the venue", 6000, "undo synced");
    panel = await importTasks(A);
    assert.match(panel, /Apply: update 2/);
    await A.click('#hero-dyn [data-act="apply-go"]');
    assert.equal((await item(A, "gtask-TaskA_1")).title, "Call the venue back");
    ok("one Undo reverts the whole import on every device; importing again re-applies it");

    await A.click('[data-act="open"][data-id="gtask-TaskA_1"]');
    await A.fill('#drawer [data-field="title"]', "Venue call (my wording)");
    await A.press('#drawer [data-field="title"]', "Tab");
    await waitFor(async () => (await item(A, "gtask-TaskA_1")).title === "Venue call (my wording)", 3000, "local edit saved");
    await A.click('#drawer [data-act="close"]');
    mock.tasks.LIST_S2G[0] = { ...mock.tasks.LIST_S2G[0], title: "Call the venue again", notes: "Moved to Saturday" };
    panel = await importTasks(A);
    assert.match(panel, /Apply: update 1/); assert.match(panel, /1 keep your Tracker edits/);
    await A.click('#hero-dyn [data-act="apply-go"]');
    a2 = await item(A, "gtask-TaskA_1");
    assert.equal(a2.title, "Venue call (my wording)"); assert.equal(a2.notes, "Moved to Saturday");
    ok("a field edited in the Tracker keeps the Tracker's value; the other fields still update from Tasks");

    const bBefore = await item(A, "gtask-TaskB_2");
    mock.tasks.LIST_S2G.splice(1, 1);
    panel = await importTasks(A);
    assert.match(panel, /Nothing left to change/);
    await A.click('#hero-dyn [data-act="apply-no"]');
    const bAfter = await item(A, "gtask-TaskB_2");
    assert.deepEqual(bAfter, bBefore);
    ok("a task deleted in Google Tasks leaves its Tracker item untouched");

    mock.tasks.LIST_S2G.push({ id: "TwinC_4", title: "Buy strings", status: "needsAction" }, { id: "TwinD_5", title: "Buy strings", status: "needsAction" });
    panel = await importTasks(A);
    assert.match(panel, /Apply: add 2/);
    await A.click('#hero-dyn [data-act="apply-go"]');
    assert.equal((await gtasks(A)).filter(i => i.title === "Buy strings").length, 2);
    ok("two tasks with the same text stay two items (matched by Google Task id, never by title)");

    const count = (await items(A)).length;
    mock.lists = [{ id: "LIST_OTHER", title: "Groceries" }];
    panel = await importTasks(A);
    assert.match(panel, /No Google Tasks list named "S2G" was found/);
    await A.click('#hero-dyn [data-act="apply-no"]');
    mock.lists = [{ id: "LIST_OTHER", title: "Groceries" }, { id: "LIST_S2G", title: "S2G" }];
    mock.status = 401;
    panel = await importTasks(A);
    assert.match(panel, /expired/);
    await A.click('#hero-dyn [data-act="apply-no"]');
    mock.status = 200;
    await A.evaluate(() => { window.__reauthFail = "auth/popup-closed-by-user"; });
    panel = await importTasks(A);
    assert.match(panel, /closed before it finished/);
    assert.equal((await A.evaluate(() => window.__reauth)).length, 2, "an expired token asks Google again");
    await A.click('#hero-dyn [data-act="apply-no"]');
    assert.equal((await items(A)).length, count);
    ok("no S2G list, an expired token and a closed popup each show a clear message and change nothing");

    for (const w of [390, 1440]) {
      await A.setViewportSize({ width: w, height: 860 }); await A.waitForTimeout(100);
      assert.ok(await A.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow " + w);
    }
    const stored = await A.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
    assert.ok(!stored.includes(TOKEN), "the access token is never stored");
    assert.ok(!JSON.stringify(fb.read("")).includes(TOKEN), "the access token never reaches the database");
    for (const p of [A, B]) assert.deepEqual(p.__errors, []);
    ok("token never stored or synced; no overflow at 390 and 1440; no page errors");
    console.log(`\n${pass} passed`);
  } finally { await browser.close(); await server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
