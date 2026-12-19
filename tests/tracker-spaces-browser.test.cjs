/* Tracker app bar and profiles (Life, Studio, ALL CAPS, Work; Home = the first three), on the real
   page with the fake Firebase used by tracker-sync-browser.test.cjs. Two devices.
   node tests/tracker-spaces-browser.test.cjs */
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

/* Items without a profile are filed by project; an explicit profile overrides the project. */
const SEED = { format: "s2g-open-v1", items: [
  { id: "g1", title: "Taxes", project: "The Grind" },
  { id: "g2", title: "Can maintenance" },
  { id: "s1", title: "Metal Rose take", project: "Studio" },
  { id: "s2", title: "Voice seed test", project: "Seeds" },
  { id: "a1", title: "Hermes config", project: "Hermes" },
  { id: "a2", title: "S2G backup gap", project: "S2G" },
  { id: "a3", title: "Codex organization", project: "Lab" },
  { id: "w1", title: "Firefox work order", project: "THCE", space: "work" },
  { id: "w2", title: "Intake form", project: "Lab", space: "work" },
  { id: "x1", title: "Studio-named life chore", project: "Studio", space: "life" },
] };
const EXPECT = { life: ["g1", "g2", "x1"], studio: ["s1", "s2"], allcaps: ["a1", "a2", "a3"], work: ["w1", "w2"] };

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
const sorted = a => [...a].sort();
const rows = p => p.evaluate(() => [...document.querySelectorAll('.tick[data-id]')].map(e => e.dataset.id)).then(sorted);
const view = p => p.evaluate(() => document.documentElement.dataset.space);
const pressed = p => p.evaluate(() => [...document.querySelectorAll('#profiles [aria-pressed=true]')].map(b => b.dataset.view));
const count = (p, v) => p.evaluate(v => document.querySelector('#profiles [data-view="' + v + '"] small').textContent, v);
const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k) || '{"items":[]}').items.map(i => [i.title, i.space || ""]), KEY);
const text = p => p.evaluate(() => document.body.innerText);
async function key(p, k) { await p.keyboard.press("Escape"); await p.evaluate(() => document.activeElement && document.activeElement.blur()); await p.keyboard.press(k); await p.waitForTimeout(80); }

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();
  let pass = 0; const ok = m => { pass++; console.log("ok -", m); };
  try {
    const A = await device(browser, fb, server.url), B = await device(browser, fb, server.url);
    assert.match(await A.textContent("#rw-clock"), /^(1[0-2]|[1-9]):[0-5]\d:[0-5]\d$/);
    const hrefs = await A.$$eval(".rw-nav a", a => a.map(x => x.getAttribute("href")));
    for (const h of ["../mm/", "../mm/#calendar", "../mm/#agenda", "../studio/desk/", "../dash/", "../tracker/", "../mm/#ehah", "../../"]) assert.ok(hrefs.includes(h), h);
    assert.ok(!hrefs.includes("../#time"), "Time link should be removed");
    ok("app bar shows 12h live clock and every app link (no Time, Studio->Desk)");

    await A.evaluate(s => s2gImportOpen(s), SEED);
    await waitFor(async () => (await stored(B)).length === 10, 6000, "seed synced");
    assert.equal(await view(A), "home");
    assert.deepEqual(await pressed(A), ["home"]);
    assert.deepEqual(await rows(A), sorted([...EXPECT.life, ...EXPECT.studio, ...EXPECT.allcaps]));
    assert.deepEqual([await count(A, "home"), await count(A, "life"), await count(A, "studio"), await count(A, "allcaps"), await count(A, "work")], ["8", "3", "2", "3", "2"]);
    ok("Home shows Life + Studio + ALL CAPS, items filed by project, chips count 8/3/2/3/2");

    for (const [k, v] of [["1", "life"], ["2", "studio"], ["3", "allcaps"], ["4", "work"]]) {
      await key(A, k);
      assert.equal(await view(A), v);
      assert.deepEqual(await rows(A), sorted(EXPECT[v]), v);
    }
    await key(A, "4"); assert.equal(await view(A), "home");
    ok("keys 1-4 show one profile each; the same key again returns to Home");

    await key(A, "h");
    assert.equal(await view(A), "home");
    assert.ok(await A.locator('#profiles [data-view="work"]').isHidden(), "H hides Work pill");
    await key(A, "h");
    assert.ok(await A.locator('#profiles [data-view="work"]').isVisible(), "H again shows Work pill");
    ok("H toggles Work pill visibility without leaving Home");

    await A.click('#profiles [data-view="studio"]');
    assert.equal(await view(A), "studio");
    await A.fill("#cap-board", "Bounce the Metal Rose stems"); await A.press("#cap-board", "Enter");
    await waitFor(async () => (await stored(B)).some(([t, s]) => t === "Bounce the Metal Rose stems" && s === "studio"), 6000, "studio add synced");
    assert.equal(await view(B), "home");
    await waitFor(async () => (await text(B)).includes("Bounce the Metal Rose stems"), 4000, "shown in B Home");
    await B.click('#profiles [data-view="work"]');
    assert.ok(!(await text(B)).includes("Bounce the Metal Rose stems"));
    ok("quick add in Studio files to Studio and syncs; the other device keeps its own view");

    await A.click('#profiles [data-view="allcaps"]');
    await A.click('[data-act="open"][data-id="a1"]');
    await A.selectOption('select[data-field="space"]', "studio");
    await A.waitForTimeout(150);
    assert.ok(!(await rows(A)).includes("a1"), "moved item leaves ALL CAPS");
    await waitFor(async () => (await stored(B)).some(([t, s]) => t === "Hermes config" && s === "studio"), 6000, "profile move synced");
    ok("moving an item to another profile in its drawer syncs");
    await A.click('[data-k="dr-close"]').catch(() => {});

    await A.reload(); await A.waitForSelector("html.owner-open", { state: "attached" });
    assert.equal(await view(A), "allcaps");
    await B.reload(); await B.waitForSelector("html.owner-open", { state: "attached" });
    assert.equal(await view(B), "work");
    ok("each device remembers its own view after reload");

    await A.click('#profiles [data-view="home"]');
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
