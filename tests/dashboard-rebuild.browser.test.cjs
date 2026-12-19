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

    // 2. Legacy layout fell back cleanly to new defaults (weather not hidden, all 7 usage cards visible)
    const splitCards = ["usage-chart", "usage-codex", "usage-claude", "usage-antigravity", "usage-alerts", "usage-daily", "usage-logs"];
    for (const id of splitCards) {
      assert.equal(await page.locator(`main.grid [data-card="${id}"]`).isVisible(), true, `Split card ${id} should be visible`);
    }
    assert.equal(await page.locator('main.grid [data-card="weather"]').isVisible(), true, "Weather should be visible after legacy layout fallback");
    assert.equal(await page.locator('main.grid [data-card="usage"]').count(), 0, "Old monolithic usage card must not exist");
    ok("Legacy saved layout falls back cleanly and all 7 split AI usage cards render");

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

    // 5. Up Next is inside main.grid, movable and resizable in Edit layout mode
    assert.equal(await page.locator('main.grid > [data-card="up-next"]#upNext').count(), 1);
    await page.click("#editLayout");
    assert.equal(await page.locator('#upNext > .card-tools button[data-act="prev"]').count(), 1);
    assert.equal(await page.locator('#upNext > .card-tools button[data-act="wide"]').count(), 1);
    const beforeOrder = await page.$$eval("main.grid > [data-card]", els => els.map(e => e.dataset.card));
    await page.click('#upNext > .card-tools button[data-act="prev"]');
    const afterOrder = await page.$$eval("main.grid > [data-card]", els => els.map(e => e.dataset.card));
    assert.equal(afterOrder[0], "up-next", `Expected up-next to move before clock, got ${afterOrder.slice(0, 3)}`);
    assert.notDeepEqual(afterOrder, beforeOrder);
    await page.click('#layoutBar button[data-lb="reset"]');
    await page.click('#layoutBar button[data-lb="done"]');
    ok("Up Next is a normal card in the grid: movable, resizable, and resettable");

    // 6. Responsive layout checks at 1920, 1440, 1024, 390: no overflow, clock compact (not stretched)
    for (const width of [1920, 1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 1080 });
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
      assert.ok(metrics.clockH < 220, `Clock card stretched too tall at ${width}px: ${metrics.clockH}px`);
      if (width === 390) assert.equal(metrics.cols, "1", "Expected 1 column on 390px phone");
    }
    ok("Balanced non-stretching layout verified at 1920, 1440, 1024, and 390px");

    // 7. Wall layout (?layout=wall) keeps Up Next and Tracker private/hidden
    const wall = await ctx.newPage();
    await wall.goto(server.url + "dash/?layout=wall&feed=" + encodeURIComponent(server.url + "fixture-usage.json"));
    await wall.waitForSelector("#runway svg");
    assert.equal(await wall.locator("#upNext").isVisible(), false, "Up Next must stay hidden on ?layout=wall");
    assert.equal(await wall.locator("#trackerCard").isVisible(), false, "Tracker must stay hidden on ?layout=wall");
    ok("Wall layout (?layout=wall) keeps Up Next and Tracker hidden");

    assert.deepEqual(errors, [], `Page errors: ${errors.join("; ")}`);
    await ctx.close();
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\nPASS: ${pass}/${pass} dashboard rebuild checks`);
})().catch(err => { console.error("FAIL:", err); process.exit(1); });
