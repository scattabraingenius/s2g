/* Browser tests for /s2g/roster/ and the Dashboard "On deck" card:
   - Owner gate (signed out hidden, wrong UID denied, owner opens with zero errors)
   - Dropdown Mind filtering (Cue=A, MisChief=O, Cold Read · writer=G)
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
    assert.equal(await A.locator(".seat-card").count(), 18); // 18 room seats (+ Scatta hero + Roadies footer = 20)
    const inRoom = r => A.locator(`.seat-card[data-room="${r}"]`).count();
    assert.deepEqual([await inRoom("Control"), await inRoom("Booth"), await inRoom("Lab"), await inRoom("Records"), await inRoom("Guest")], [2, 6, 4, 3, 3]);
    assert.equal(await A.locator(".tag.sealed").count(), 3);
    assert.equal(await A.locator(".tag.card").count(), 4);
    assert.match(await A.textContent("#baseline-note"), /9 on deck · 9 core · 5 on call · 1 hold · 3 benched/);
    for (const [f, n] of [["core", 9], ["oncall", 5], ["hold", 1], ["benched", 3], ["all", 18]]) {
      await A.click(`.f-pill[data-filter="${f}"]`);
      assert.equal(await A.locator(".seat-card:visible").count(), n, `filter ${f}`);
    }
    assert.equal(await A.locator("#seat-scatta").count(), 1);
    assert.equal(await A.locator("#seat-roadies").count(), 1);
    ok("Owner opens /roster/ with all 20 seats (Scatta, 18 room cards, Roadies), statuses and filters");

    // 3. Mind filtering on Cue, MisChief, and Cold Read
    const cueOpts = await A.$$eval('select.model-select[data-seat="cue"] option', els => els.map(e => e.value));
    assert.deepEqual(cueOpts, ["Opus 5.6", "Sonnet 5.6", "Haiku 5.5"]);
    const miscOpts = await A.$$eval('select.model-select[data-seat="mischief"] option', els => els.map(e => e.value));
    assert.deepEqual(miscOpts, ["GPT Astra 6.3", "GPT Sol 6.2", "GPT Terra 6.1", "GPT Luna 6"]);
    const coldOpts = await A.$$eval('select.model-select[data-seat="cold-read-writer"] option', els => els.map(e => e.value));
    assert.deepEqual(coldOpts, ["Gemini Neon", "Gemini Carbon", "Gemini Helium", "Gemini Hydrogen"]);
    ok("Dropdowns enforce allowed Minds (Cue=A, MisChief=O, Cold Read · writer=G)");

    // 4. Switchboard Change -> Change Log -> Undo -> Change again
    assert.equal(await A.locator('#seat-switchboard button[data-act="change-model"]').isDisabled(), true);
    await A.selectOption('select.model-select[data-seat="switchboard"]', "GPT Astra 6.3");
    assert.equal(await A.locator('#seat-switchboard button[data-act="change-model"]').isDisabled(), false);
    await A.click('#seat-switchboard button[data-act="change-model"]');
    assert.match(await A.textContent("#seat-switchboard .active-val"), /GPT Astra 6\.3/);
    await A.click("#tab-changelog");
    assert.match(await A.textContent("#panel-changelog"), /Opus 5\.6 → GPT Astra 6\.3/);
    await A.click("#toast-undo-btn");
    assert.match(await A.textContent("#seat-switchboard .active-val"), /Opus 5\.6/);
    await A.selectOption('select.model-select[data-seat="switchboard"]', "GPT Astra 6.3");
    await A.click('#seat-switchboard button[data-act="change-model"]');
    await waitFor(async () => /Synced/.test(await A.textContent("#sync-text")), 5000, "Switchboard change synced");
    ok("Model switching updates card, Change Log, Undo, and syncs to RTDB");

    // 5. Writer mid-round inline confirmation guard on Cue
    await A.selectOption('select.model-select[data-seat="cue"]', "Sonnet 5.6");
    await A.click('#seat-cue button[data-act="change-model"]');
    assert.equal(await A.locator("#seat-cue .writer-confirm").isVisible(), true);
    assert.match(await A.textContent("#seat-cue .active-val"), /Opus 5\.6/); // not changed yet
    await A.click('#seat-cue button[data-act="cancel-change"]');
    assert.equal(await A.locator("#seat-cue .writer-confirm").count(), 0);
    assert.match(await A.textContent("#seat-cue .active-val"), /Opus 5\.6/);
    ok("Cue inline mid-round guard blocks accidental swaps until Confirm");

    await A.selectOption('select.model-select[data-seat="cold-read-writer"]', "Gemini Helium");
    await A.click('#seat-cold-read-writer button[data-act="change-model"]');
    assert.equal(await A.locator("#seat-cold-read-writer .writer-confirm").isVisible(), true);
    await A.click('#seat-cold-read-writer button[data-act="cancel-change"]');
    assert.match(await A.textContent("#seat-cold-read-writer .active-val"), /Gemini Neon/);
    ok("Cold Read · writer has its own mid-round guard");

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
    assert.match(initialDash, /Opus 5\.6/);
    assert.doesNotMatch(initialDash, /Radar/);
    assert.match(initialDash, /Cold Read · writer/);
    assert.equal(await D.locator("#rosterBody .ro-row").count(), 9);

    // Toggle Radar ON and Jig OFF on A
    await A.click('#seat-radar button[data-act="toggle-dash"]');
    await A.click('#seat-jig button[data-act="toggle-dash"]');
    await waitFor(async () => {
      const t = await D.textContent("#rosterCard");
      return /Radar/.test(t) && !/Jig/.test(t);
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
    for (const id of ["cue", "mischief", "cold-read-writer"]) {
      assert.equal(await A.locator(`#seat-${id} input[data-rule-mind]:not([disabled])`).count(), 0, `${id} Minds pinned`);
    }
    await A.check('#seat-needle input[data-rule-mind="A"]');
    await waitFor(async () => {
      const opts = await A.$$eval('select.model-select[data-seat="needle"] option', els => els.map(e => e.value));
      return opts.includes("Opus 5.6");
    }, 5000, "Needle gained Anthropic models after rule edit");
    await A.click("#edit-rules-btn");
    ok("Edit rules mode updates seat allowed Minds and refreshes dropdown live; writer Minds are pinned");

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
    assert.ok(!exported.onDeck.some(s => s.id === "jig"));
    ok("Export JSON downloads valid s2g-roster-on-deck-v1 file reflecting live On Dash selection");

    // 10. Reset overrides restores defaults and still allows subsequent edits (tombstone restore check)
    await A.click("#data-menu > summary");
    await A.click("#reset-btn");
    await waitFor(async () => /Opus 5\.6/.test(await A.textContent("#seat-switchboard .active-val")), 5000, "reset restored Opus 5.6");
    await A.selectOption('select.model-select[data-seat="switchboard"]', "GPT Sol 6.2");
    await A.click('#seat-switchboard button[data-act="change-model"]');
    assert.match(await A.textContent("#seat-switchboard .active-val"), /GPT Sol 6\.2/);
    ok("Reset to baseline defaults works and subsequent edits still persist cleanly");

    // 10b. Import JSON keeps the seat's allowed Minds: a GPT model on Cue (Mind A) is refused, a valid one applies
    const badImport = { format: "s2g-roster-on-deck-v1", modelBaseline: exported.modelBaseline, models: [], recentChanges: [], allSeats: [
      { id: "cue", activeModel: "GPT Astra 6.3", minds: ["A", "O"], onDash: true, level: 5, status: "Core" },
      { id: "receipts", activeModel: "Sonnet 5.6", minds: ["A"], onDash: true, level: 4, status: "On call" }
    ] };
    await A.setInputFiles("#import-file", { name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(badImport)) });
    await waitFor(async () => /Sonnet 5\.6/.test(await A.textContent("#seat-receipts .active-val")), 5000, "valid import applied");
    assert.match(await A.textContent("#seat-cue .active-val"), /Opus 5\.6/, "import must not put a GPT model on Cue");
    assert.match(await A.textContent("body"), /kept current model for Cue \(Mind not allowed\)/);
    ok("Import JSON refuses models outside a seat's allowed Minds and applies valid ones");

    const oldBackup = { ...badImport, modelBaseline: undefined, allSeats: [
      { id: "customs", activeModel: "DeepSeek V4.1 Flash", minds: ["Custom"], onDash: true, level: 3, status: "Active" }] };
    await A.setInputFiles("#import-file", { name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(oldBackup)) });
    await waitFor(async () => /another baseline/.test(await A.textContent("#toast")), 5000, "old backup notice");
    assert.match(await A.textContent("#seat-customs"), /Benched/, "old backup must not un-bench Customs");
    ok("Old-baseline backup keeps current seats, bench and guards");

    // 11. Responsive layout: zero horizontal overflow at 1920, 1440, 768, 390px
    for (const [view, w] of ["grid", "rooms"].flatMap(v => [1920, 1440, 768, 390].map(w => [v, w]))) {
      await A.click(`[data-view="${view}"]`);
      await A.setViewportSize({ width: w, height: 900 });
      await A.waitForTimeout(80);
      const dims = await A.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      assert.ok(dims.sw <= dims.iw + 1, `Roster horizontal overflow at ${w}px (${dims.sw} > ${dims.iw})`);
      const spill = await A.$$eval(".seat-card", cards => cards.flatMap(c => {
        const r = c.getBoundingClientRect();
        return [...c.querySelectorAll("*")].filter(e => { const q = e.getBoundingClientRect(); return q.width && (q.right > r.right + 1 || q.left < r.left - 1); }).map(e => c.id + " " + e.className);
      }));
      assert.deepEqual(spill, [], `${view} card content spills at ${w}px`);
      if (process.env.ARTIFACT_DIR) await A.screenshot({ path: path.join(process.env.ARTIFACT_DIR, `roster-${view}-${w}.png`), fullPage: true });
    }
    for (const w of [1440, 390]) {
      await D.setViewportSize({ width: w, height: 900 });
      await D.waitForTimeout(80);
      const over = await D.evaluate(() => {
        const c = document.querySelector("#rosterCard").getBoundingClientRect();
        return { page: document.documentElement.scrollWidth - window.innerWidth,
          rows: [...document.querySelectorAll("#rosterBody .ro-link")].filter(e => e.getBoundingClientRect().right > c.right + 1).length };
      });
      assert.ok(over.page <= 1 && over.rows === 0, `Dashboard On deck overflow at ${w}px ${JSON.stringify(over)}`);
    }
    ok("Zero horizontal overflow: /roster/ Grid and Rooms at 1920, 1440, 768, 390px; Dashboard card at 1440, 390px");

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
