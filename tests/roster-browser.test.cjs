/* Browser tests for /s2g/roster/ and the Dashboard "On deck" card:
   - Owner gate (signed out hidden, wrong UID denied, owner opens with zero errors)
   - Dropdown Mind filtering (Cue=A, MisChief=O, Cold Read=G)
   - Model change + Change Log + Undo + Cue inline mid-round confirmation guard
   - Cross-device sync between Roster A, Roster B, and Dashboard On deck card
   - On Dash toggle controls exactly who shows on Dashboard
   - Edit rules (update Level/Mind live) + Export JSON download
   - ?layout=wall hides On deck card
   - Zero horizontal overflow at 1920, 1440, 768, 390px
   Run: node tests/roster-browser.test.cjs */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createBackend, serveRepo, browserPath, waitFor } = require("./helpers/fake-firebase.cjs");

const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const OTHER = { uid: "other-user", email: "other@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const gate = fs.readFileSync(path.join(__dirname, "../sync/owner-board.js"), "utf8")
  .replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);

async function openContext(browser, fb, user, width = 1440) {
  const ctx = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, viewport: { width, height: 900 } });
  await fb.install(ctx, { user });
  await ctx.addInitScript(o => { window.__initialUser = o ? { ...o, reload: async () => {} } : null; }, user);
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  fb.track(page);
  return { ctx, page };
}

(async () => {
  let pass = 0;
  const ok = m => { pass++; console.log("ok -", m); };
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();

  try {
    // 1. Signed-out & wrong-UID owner gate checks
    const { ctx: outCtx, page: outPage } = await openContext(browser, fb, null);
    await outPage.goto(server.url + "roster/");
    await waitFor(async () => /Sign in/.test(await outPage.textContent("#ownerStatus")), 5000, "signed-out gate");
    assert.equal(await outPage.locator("#roster-app").isVisible(), false, "signed-out must hide roster");
    await outCtx.close();

    const { ctx: badCtx, page: badPage } = await openContext(browser, fb, OTHER);
    await badPage.goto(server.url + "roster/");
    await waitFor(async () => /does not have access/.test(await badPage.textContent("#ownerStatus")), 5000, "wrong-uid gate");
    assert.equal(await badPage.locator("#roster-app").isVisible(), false, "wrong UID must hide roster");
    await badCtx.close();
    ok("Owner gate blocks signed-out visitors and non-owner Google accounts");

    // 2. Owner opens Roster A, Roster B, and Dashboard
    const { ctx: ctxA, page: A } = await openContext(browser, fb, OWNER, 1440);
    await A.goto(server.url + "roster/");
    await A.waitForSelector("html.owner-open", { state: "attached" });
    assert.equal(await A.title(), "Roster | S2G · Signed in");
    assert.equal(await A.locator(".seat-card").count(), 13); // 13 room seats (+ Scatta hero + Roadies footer = 15)
    assert.equal(await A.locator("#seat-scatta").count(), 1);
    assert.equal(await A.locator("#seat-roadies").count(), 1);
    ok("Owner opens /roster/ with all 15 seats (Scatta, 13 room cards, Roadies)");

    // 3. Mind filtering on Cue, MisChief, and Cold Read
    const cueOpts = await A.$$eval('select.model-select[data-seat="cue"] option', els => els.map(e => e.value));
    assert.deepEqual(cueOpts, ["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]);
    const miscOpts = await A.$$eval('select.model-select[data-seat="mischief"] option', els => els.map(e => e.value));
    assert.deepEqual(miscOpts, ["GPT Astra 6.3", "GPT Sol 6.2", "GPT Terra 6.1", "GPT Luna 6"]);
    const coldOpts = await A.$$eval('select.model-select[data-seat="cold-read"] option', els => els.map(e => e.value));
    assert.deepEqual(coldOpts, ["Gemini Neon", "Gemini Carbon", "Gemini Helium", "Gemini Hydrogen"]);
    ok("Dropdowns enforce allowed Minds (Cue=A, MisChief=O, Cold Read=G)");

    // 4. Switchboard Change -> Change Log -> Undo -> Change again
    assert.equal(await A.locator('#seat-switchboard button[data-act="change-model"]').isDisabled(), true);
    await A.selectOption('select.model-select[data-seat="switchboard"]', "GPT Astra 6.3");
    assert.equal(await A.locator('#seat-switchboard button[data-act="change-model"]').isDisabled(), false);
    await A.click('#seat-switchboard button[data-act="change-model"]');
    assert.match(await A.textContent("#seat-switchboard .active-val"), /GPT Astra 6\.3/);
    await A.click("#tab-changelog");
    assert.match(await A.textContent("#panel-changelog"), /Opus 5\.5 → GPT Astra 6\.3/);
    await A.click("#toast-undo-btn");
    assert.match(await A.textContent("#seat-switchboard .active-val"), /Opus 5\.5/);
    await A.selectOption('select.model-select[data-seat="switchboard"]', "GPT Astra 6.3");
    await A.click('#seat-switchboard button[data-act="change-model"]');
    await waitFor(async () => /Synced/.test(await A.textContent("#sync-text")), 5000, "Switchboard change synced");
    ok("Model switching updates card, Change Log, Undo, and syncs to RTDB");

    // 5. Writer mid-round inline confirmation guard on Cue
    await A.selectOption('select.model-select[data-seat="cue"]', "Sonnet 5.5");
    await A.click('#seat-cue button[data-act="change-model"]');
    assert.equal(await A.locator("#seat-cue .writer-confirm").isVisible(), true);
    assert.match(await A.textContent("#seat-cue .active-val"), /Opus 5\.5/); // not changed yet
    await A.click('#seat-cue button[data-act="cancel-change"]');
    assert.equal(await A.locator("#seat-cue .writer-confirm").count(), 0);
    assert.match(await A.textContent("#seat-cue .active-val"), /Opus 5\.5/);
    ok("Cue inline mid-round guard blocks accidental swaps until Confirm");

    // 6. On Dash toggles propagate live to Roster B and Dashboard On deck card
    const { ctx: ctxB, page: B } = await openContext(browser, fb, OWNER, 1440);
    await B.goto(server.url + "roster/");
    await B.waitForSelector("html.owner-open", { state: "attached" });
    await waitFor(async () => /GPT Astra 6\.3/.test(await B.textContent("#seat-switchboard .active-val")), 5000, "B sees Switchboard change");

    const { ctx: dashCtx, page: D } = await openContext(browser, fb, OWNER, 1440);
    await D.goto(server.url + "dash/");
    await D.waitForSelector("#rosterBody .ro-row");
    const initialDash = await D.textContent("#rosterCard");
    assert.match(initialDash, /Switchboard/);
    assert.match(initialDash, /Opus 5\.5/);
    assert.doesNotMatch(initialDash, /Radar/);
    assert.match(initialDash, /Customs/);

    // Toggle Radar ON and Customs OFF on A
    await A.click('#seat-radar button[data-act="toggle-dash"]');
    await A.click('#seat-customs button[data-act="toggle-dash"]');
    await waitFor(async () => {
      const t = await D.textContent("#rosterCard");
      return /Radar/.test(t) && !/Customs/.test(t);
    }, 6000, "Dashboard On deck updated from Roster A");
    ok("Cross-device sync updates Roster B and Dashboard On deck card live");

    // 7. Wall layout hides On deck card
    const wall = await dashCtx.newPage();
    await wall.goto(server.url + "dash/?layout=wall");
    await wall.waitForSelector('[data-card="clock"]');
    assert.equal(await wall.locator("#rosterCard").isVisible(), false, "On deck card must stay hidden on ?layout=wall");
    await wall.close();
    ok("Wall layout (?layout=wall) keeps On deck card hidden");

    // 8. Edit rules updates allowed Minds live
    await A.click("#edit-rules-btn");
    await A.check('#seat-cold-read input[data-rule-mind="A"]');
    await waitFor(async () => {
      const opts = await A.$$eval('select.model-select[data-seat="cold-read"] option', els => els.map(e => e.value));
      return opts.includes("Opus 5.5");
    }, 5000, "Cold Read gained Anthropic models after rule edit");
    await A.click("#edit-rules-btn");
    ok("Edit rules mode updates seat allowed Minds and refreshes dropdown live");

    // 9. Export JSON triggers download with valid s2g-roster-on-deck-v1 schema
    const [dl] = await Promise.all([
      A.waitForEvent("download"),
      A.click("#export-json-btn")
    ]);
    assert.match(dl.suggestedFilename(), /^s2g-roster-on-deck-\d{4}-\d{2}-\d{2}\.json$/);
    const dlPath = await dl.path();
    const exported = JSON.parse(fs.readFileSync(dlPath, "utf8"));
    assert.equal(exported.format, "s2g-roster-on-deck-v1");
    assert.ok(exported.onDeck.some(s => s.id === "radar"));
    assert.ok(!exported.onDeck.some(s => s.id === "customs"));
    ok("Export JSON downloads valid s2g-roster-on-deck-v1 file reflecting live On Dash selection");

    // 10. Reset overrides restores defaults and still allows subsequent edits (tombstone restore check)
    await A.click("#data-menu > summary");
    await A.click("#reset-btn");
    await waitFor(async () => /Opus 5\.5/.test(await A.textContent("#seat-switchboard .active-val")), 5000, "reset restored Opus 5.5");
    await A.selectOption('select.model-select[data-seat="switchboard"]', "GPT Sol 6.2");
    await A.click('#seat-switchboard button[data-act="change-model"]');
    assert.match(await A.textContent("#seat-switchboard .active-val"), /GPT Sol 6\.2/);
    ok("Reset to Dec 19 defaults works and subsequent edits still persist cleanly");

    // 10b. Import JSON keeps the seat's allowed Minds: a GPT model on Cue (Mind A) is refused, a valid one applies
    const badImport = { format: "s2g-roster-on-deck-v1", models: [], recentChanges: [], allSeats: [
      { id: "cue", activeModel: "GPT Astra 6.3", minds: ["A"], onDash: true, level: 5, status: "Active" },
      { id: "receipts", activeModel: "Sonnet 5.5", minds: ["A"], onDash: true, level: 4, status: "Active" }
    ] };
    await A.setInputFiles("#import-file", { name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(badImport)) });
    await waitFor(async () => /Sonnet 5\.5/.test(await A.textContent("#seat-receipts .active-val")), 5000, "valid import applied");
    assert.match(await A.textContent("#seat-cue .active-val"), /Opus 5\.5/, "import must not put a GPT model on Cue");
    assert.match(await A.textContent("body"), /kept current model for Cue \(Mind not allowed\)/);
    ok("Import JSON refuses models outside a seat's allowed Minds and applies valid ones");

    // 11. Responsive layout: zero horizontal overflow at 1920, 1440, 768, 390px
    for (const w of [1920, 1440, 768, 390]) {
      await A.setViewportSize({ width: w, height: 900 });
      await A.waitForTimeout(80);
      const dims = await A.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      assert.ok(dims.sw <= dims.iw + 1, `Roster horizontal overflow at ${w}px (${dims.sw} > ${dims.iw})`);
    }
    ok("Zero horizontal overflow on /roster/ at 1920, 1440, 768, and 390px");

    for (const [name, p] of [["Roster A", A], ["Roster B", B], ["Dashboard", D]]) {
      assert.deepEqual(p.__errors, [], `${name} page errors: ${p.__errors.join(" | ")}`);
    }
    await ctxA.close();
    await ctxB.close();
    await dashCtx.close();
    console.log(`\nPASS: ${pass}/${pass} roster browser checks`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error("FAIL:", e); process.exit(1); });
