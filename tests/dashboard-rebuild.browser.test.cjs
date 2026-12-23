/* Browser tests for the rebuilt S2G dashboard:
   - Split AI usage into 7 movable, resizable cards
   - Movable, resizable, compact Up Next card (still hidden on ?layout=wall)
   - Read-only Tracker card (title + profile + Open Tracker link)
   - Legacy saved layout fallback
   - Balanced non-stretching grid at 1920, 1440, 1024, 390px
   - Rounded floats (no raw 6.669999... or 46.359999...)
   Run: node tests/dashboard-rebuild.browser.test.cjs */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ListSync = require("../sync/list-sync.js");
const TrackerCard = require("../dash/tracker-card.js");
const { createBackend, serveRepo, browserPath } = require("./helpers/fake-firebase.cjs");

const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };

function makeUsageFixture() {
  const now = Date.now();
  const H = 3600000;
  const iso = t => new Date(t).toISOString();
  const codexReset = iso(now + 4 * 24 * H);
  const claudeReset = iso(now + 5 * 24 * H);
  const agReset = iso(now + 2 * 24 * H);
  return {
    checkedAt: iso(now - 2 * 60000),
    providers: [
      {
        id: "codex", name: "Codex", updatedAt: iso(now - 3 * 60000),
        resetCredits: { available: 1, nextExpiresAt: iso(now + 7 * 24 * H) },
        windows: [{ key: "secondary", label: "Weekly", usedPercent: 42.34, windowMinutes: 10080, resetsAt: codexReset }],
        cost: { daily: [{ date: iso(now - 24 * H).slice(0, 10), tokens: 120000, costUSD: 4.5 }] }
      },
      {
        id: "claude", name: "Claude", updatedAt: iso(now - 3 * 60000),
        windows: [
          { key: "secondary", label: "Weekly", usedPercent: 28, windowMinutes: 10080, resetsAt: claudeReset },
          { key: "primary", label: "Session", usedPercent: 18, windowMinutes: 300, resetsAt: iso(now + 3 * H) }
        ],
        cost: { daily: [{ date: iso(now - 24 * H).slice(0, 10), tokens: 90000, costUSD: 3.1 }] }
      }
    ],
    antigravity: {
      observedAt: iso(now - 2 * 60000),
      windows: {
        weekly: { remainingPercent: 54.06, resetsAt: agReset },
        fiveHour: { remainingPercent: 90, resetsAt: iso(now + 4 * H) }
      }
    },
    history: [
      { t: iso(now - 30 * H), u: { codex: { secondary: 10 }, claude: { secondary: 12 }, antigravity: { weekly: 0 } }, r: { codex: { secondary: codexReset }, claude: { secondary: claudeReset }, antigravity: { weekly: agReset } } },
      { t: iso(now - 24 * H), u: { codex: { secondary: 22 }, claude: { secondary: 18 }, antigravity: { weekly: 34.64 } }, r: { codex: { secondary: codexReset }, claude: { secondary: claudeReset }, antigravity: { weekly: agReset } } },
      { t: iso(now - 6 * H), u: { codex: { secondary: 36 }, claude: { secondary: 24 }, antigravity: { weekly: 39.27 } }, r: { codex: { secondary: codexReset }, claude: { secondary: claudeReset }, antigravity: { weekly: agReset } } }
    ]
  };
}

(async () => {
  let pass = 0;
  const ok = m => { pass++; console.log("ok -", m); };

  // 1. Unit check for TrackerCard profile inference & open item selection
  const sampleItems = [
    { id: "t1", title: "Done item", state: "done", project: "Studio" },
    { id: "t2", title: "Mix hook", state: "ready", project: "Studio", due: "2026-12-20" },
    { id: "t3", title: "Ship dashboard", state: "active", project: "S2G" },
    { id: "t4", title: "Call dentist", state: "waiting", project: "Health" },
    { id: "t5", title: "Shift prep", state: "ready", space: "work", project: "THCE" }
  ];
  const sel = TrackerCard.selectOpen(sampleItems, 5);
  assert.equal(sel.totalOpen, 4);
  assert.equal(sel.items[0].id, "t3");
  assert.equal(sel.items[0].profileLabel, "ALL CAPS");
  assert.equal(sel.items[1].id, "t2");
  assert.equal(sel.items[1].profileLabel, "Studio");
  assert.equal(sel.items[2].profileLabel, "Work");
  assert.equal(sel.items[3].profileLabel, "Life");
  ok("TrackerCard selects open items in priority order with inferred/explicit profiles");

  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();

  // Seed trackerSync in fake Firebase
  const now = Date.now();
  const trackerRecords = {};
  for (const it of sampleItems) {
    const rec = ListSync.create(it, "dev1", now);
    trackerRecords[ListSync.keyOf(it.id)] = rec;
  }
  fb.set(ListSync.pathFor("tracker") + OWNER.uid, ListSync.envelope(trackerRecords));

  const fixture = makeUsageFixture();
  try {
    const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1920, height: 1080 } });
    await fb.install(ctx, { user: OWNER });
    await ctx.addInitScript(o => {
      window.__initialUser = { ...o, reload: async () => {} };
      // Seed an old pre-rebuild layout referencing "usage" to test fallback
      localStorage.setItem("grind.dashboard.v1", JSON.stringify({
        layouts: { default: { order: ["clock", "usage", "weather"], frac: { clock: 0.25, usage: 1, weather: 0.5 }, hidden: ["weather"], height: { clock: 600 } } }
      }));
    }, OWNER);
    await ctx.route("**/fixture-usage.json*", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(fixture) }));
    await ctx.route("https://api.open-meteo.com/**", r => r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        utc_offset_seconds: -18000,
        current: { temperature_2m: 31, weather_code: 0 },
        daily: { time: ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"], weather_code: [0, 1, 2, 3, 0], temperature_2m_max: [34, 32, 38, 36, 47], temperature_2m_min: [28, 27, 32, 31, 33] },
        hourly: { time: [], temperature_2m: [], apparent_temperature: [], precipitation_probability: [], weather_code: [] }
      })
    }));

    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(server.url + "dash/?feed=" + encodeURIComponent(server.url + "fixture-usage.json"));
    await page.waitForSelector("#runway svg");
    await page.waitForSelector("#trackerBody .tr-row");

    // 2. Legacy layout fell back cleanly to new defaults (weather not hidden, all 8 usage cards visible)
    const splitCards = ["usage-summary", "usage-chart", "usage-codex", "usage-claude", "usage-antigravity", "usage-alerts", "usage-daily", "usage-logs"];
    for (const id of splitCards) {
      assert.equal(await page.locator(`main.grid [data-card="${id}"]`).isVisible(), true, `Split card ${id} should be visible`);
    }
    assert.equal(await page.locator("#feedAge").count(), 0, "Feed age must be removed");
    assert.equal(await page.locator(".cc-bar, [data-show]").count(), 0, "Provider filter bar must be removed");
    assert.equal(await page.locator('main.grid [data-card="weather"]').isVisible(), true, "Weather should be visible after legacy layout fallback");
    assert.equal(await page.locator('main.grid [data-card="usage"]').count(), 0, "Old monolithic usage card must not exist");
    ok("Legacy saved layout falls back cleanly and all 8 split AI usage cards render");

    // 3. No raw unrounded floats anywhere in the page text
    const bodyText = await page.evaluate(() => document.body.innerText);
    assert.doesNotMatch(bodyText, /\d+\.\d{3,}/, `Found unrounded float in page text`);
    ok("No raw unrounded floats in dashboard text");

    // 4. Tracker card shows open items with title and profile, plus Open Tracker link
    const trackerText = await page.locator('#trackerCard').innerText();
    assert.match(trackerText, /Ship dashboard/);
    assert.match(trackerText, /ALL CAPS/);
    assert.match(trackerText, /Mix hook/);
    assert.match(trackerText, /Studio/);
    assert.doesNotMatch(trackerText, /Done item/);
    assert.equal(await page.locator('#trackerCard a[href="../tracker/"]').count(), 1);
    ok("Tracker card renders open items read-only with title, profile, and Open Tracker link");

    // 5. Up Next is inside main.grid, movable (drag handle) and resizable (edge + corner handles) in Edit layout mode
    assert.equal(await page.locator('main.grid > [data-card="up-next"]#upNext').count(), 1);
    await page.click("#editLayout");
    assert.equal(await page.locator('#upNext > .card-tools .ct-drag').count(), 1);
    assert.equal(await page.locator('#upNext > .card-resize').count(), 1);
    assert.equal(await page.locator('#upNext > .card-resize-e').count(), 1);
    assert.equal(await page.locator('#upNext > .card-resize-s').count(), 1);
    assert.equal(await page.locator('.card-tools button[data-act="wide"], .card-tools button[data-act="prev"]').count(), 0, "old +/-/arrow buttons are gone");
    const beforeOrder = await page.$$eval("main.grid > [data-card]", els => els.map(e => e.dataset.card));
    const h = await page.locator('#upNext > .card-tools .ct-drag').boundingBox();
    const clockBox = await page.locator('[data-card="clock"]').boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(clockBox.x + 10, clockBox.y + clockBox.height / 2, { steps: 6 });
    await page.mouse.up();
    const afterOrder = await page.$$eval("main.grid > [data-card]", els => els.map(e => e.dataset.card));
    assert.equal(afterOrder[0], "up-next", `Expected up-next dragged before clock, got ${afterOrder.slice(0, 3)}`);
    assert.notDeepEqual(afterOrder, beforeOrder);
    // corner drag: finer than a column, and height free
    const card = page.locator('#upNext'), w0 = (await card.boundingBox()).width;
    const corner = await page.locator('#upNext > .card-resize').boundingBox();
    await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
    await page.mouse.down();
    await page.mouse.move(corner.x + 95, corner.y + 120, { steps: 8 });
    await page.mouse.up();
    const b1 = await card.boundingBox();
    assert.ok(b1.width > w0 + 40 && b1.width < w0 + 160, `corner drag widened by about one sub-column: ${w0} -> ${b1.width}`);
    assert.ok(Math.abs(b1.height - (corner.y + 120 - b1.y + corner.height / 2)) < 30 || b1.height > 150, `corner drag set height: ${b1.height}`);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("grind.dashboard.v1")).layouts.default);
    assert.ok(saved.height["up-next"] > 0, "height saved");
    await page.click('#layoutBar button[data-lb="reset"]');
    await page.click('#layoutBar button[data-lb="done"]');
    ok("Up Next is a normal card in the grid: drag to move, corner to resize, resettable");

    // 5b. Clock fills its card (no date) and grows when the card is resized
    assert.equal(await page.locator("#clockDate").count(), 0, "no date on the clock card");
    const fill = () => page.evaluate(() => {
      const b = document.getElementById("clockBody").getBoundingClientRect(), t = document.getElementById("clockTime").getBoundingClientRect();
      return { fw: t.width / b.width, fh: t.height / b.height, fs: parseFloat(getComputedStyle(document.getElementById("clockTime")).fontSize) };
    });
    const f0 = await fill();
    assert.ok(Math.max(f0.fw, f0.fh) > 0.85 && f0.fw <= 1.001 && f0.fh <= 1.001, `clock fills card: ${JSON.stringify(f0)}`);
    await page.click("#editLayout");
    const cc = await page.locator('[data-card="clock"] > .card-resize').boundingBox();
    await page.mouse.move(cc.x + cc.width / 2, cc.y + cc.height / 2);
    await page.mouse.down();
    await page.mouse.move(cc.x + 400, cc.y + 300, { steps: 8 });
    await page.mouse.up();
    await page.click('#layoutBar button[data-lb="done"]');
    await page.waitForTimeout(1100);
    const f1 = await fill();
    assert.ok(f1.fs > f0.fs * 1.5, `clock font grows with the card: ${f0.fs} -> ${f1.fs}`);
    assert.ok(Math.max(f1.fw, f1.fh) > 0.85, `still fills: ${JSON.stringify(f1)}`);
    await page.screenshot({ path: path.join(__dirname, "..", "test-artifacts", "dash-clock-resize-1920.png") });
    await page.click("#editLayout");
    await page.click('#layoutBar button[data-lb="reset"]');
    await page.click('#layoutBar button[data-lb="done"]');
    ok("Clock fills its card, has no date, and grows when the card is resized");

    // 6. Responsive layout checks at 1920, 1440, 1024, 390: no overflow, clock compact (not stretched)
    for (const width of [1920, 1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 1080 });
      // layout settles on the next resize/observer tick; wait for it rather than a fixed 80ms
      await page.waitForFunction(w => { const g = document.querySelector("main.grid"); return g.style.getPropertyValue("--cols") === String(w <= 560 ? 1 : (Math.max(1, Math.min(8, Math.floor((g.clientWidth + 14) / 294))) * (w <= 560 ? 1 : 4))) ; }, width, { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(80);
      const metrics = await page.evaluate(() => {
        const sw = document.documentElement.scrollWidth;
        const iw = window.innerWidth;
        const clockH = document.querySelector('[data-card="clock"]').getBoundingClientRect().height;
        const chartH = document.querySelector('[data-card="usage-chart"]').getBoundingClientRect().height;
        const cols = getComputedStyle(document.querySelector("main.grid")).getPropertyValue("--cols").trim();
        return { sw, iw, clockH, chartH, cols };
      });
      assert.ok(metrics.sw <= metrics.iw + 1, `Horizontal overflow at ${width}px: ${metrics.sw} > ${metrics.iw}`);
      assert.ok(metrics.clockH < 220, `Clock card default height too tall at ${width}px: ${metrics.clockH}px`);
      if (width === 390) assert.equal(metrics.cols, "1", "Expected 1 column on 390px phone");
    }
    ok("Balanced non-stretching layout verified at 1920, 1440, 1024, and 390px");

    // 7. Wall layout (?layout=wall) keeps Up Next and Tracker private/hidden
    const wall = await ctx.newPage();
    await wall.goto(server.url + "dash/?layout=wall&feed=" + encodeURIComponent(server.url + "fixture-usage.json"));
    await wall.waitForSelector("#runway svg");
    assert.equal(await wall.locator("#upNext").isVisible(), false, "Up Next must stay hidden on ?layout=wall");
    assert.equal(await wall.locator("#trackerCard").isVisible(), false, "Tracker must stay hidden on ?layout=wall");
    assert.equal(await wall.locator("#rosterCard").isVisible(), false, "Roster On deck must stay hidden on ?layout=wall");
    ok("Wall layout (?layout=wall) keeps Up Next, Tracker and Roster hidden");

    assert.deepEqual(errors, [], `Page errors: ${errors.join("; ")}`);
    await ctx.close();
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\nPASS: ${pass}/${pass} dashboard rebuild checks`);
})().catch(err => { console.error("FAIL:", err); process.exit(1); });
