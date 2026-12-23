/* Tests for S2G nav cleanup (items 4, 6, 7, 8, 9, 10 and 12-hour clock).
   node tests/appbar.test.cjs */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const AppBar = require("../shared/appbar.js");
const { createBackend, serveRepo, browserPath } = require("./helpers/fake-firebase.cjs");

const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const HIDE_WORK_KEY = "s2g.tracker.hideWork.v1." + SCOPE;
const gate = fs.readFileSync(path.join(__dirname, "../sync/owner-board.js"), "utf8")
  .replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);

async function newAuthedPage(browser, fb, width = 1440) {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width, height: 900 } });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(o => { window.__initialUser = { ...o, reload: async () => {} }; }, OWNER);
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  fb.track(page);
  return { ctx, page };
}

async function checkAppBarOnPage(page, label, { expectProfiles, expectCurrent }) {
  await page.waitForSelector("#rw-bar[data-rw-mounted='1']");
  const clockText = (await page.textContent("#rw-clock")).trim();
  assert.match(clockText, /^(1[0-2]|[1-9]):[0-5]\d:[0-5]\d$/, `${label}: expected 12h clock without AM/PM, got "${clockText}"`);
  assert.ok(!/[AP]M/i.test(clockText), `${label}: clock must not contain AM/PM`);
  const secText = (await page.textContent("#rw-clock .sec")).trim();
  assert.match(secText, /^:[0-5]\d$/, `${label}: expected purple seconds span`);
  assert.ok((await page.textContent("#rw-day")).trim().length > 0, `${label}: weekday missing`);
  assert.ok(/\d{4}$/.test((await page.textContent("#rw-date")).trim()), `${label}: date missing`);
  assert.ok(await page.locator(".rw-sb2g img").evaluate(img => img.complete && img.naturalWidth > 0), `${label}: SB2G icon failed to load`);

  const topNavLabels = await page.$$eval(".rw-nav > a, .rw-nav > details > summary", els =>
    els.map(e => e.textContent.trim())
  );
  assert.deepEqual(topNavLabels, ["Home", "Studio", "Dash", "Tracker", "Roster", "Life", "All apps"], `${label}: unexpected top nav labels`);

  const rosterUrl = await page.locator('.rw-nav a[data-nav="roster"]').evaluate(a => new URL(a.href).pathname);
  assert.ok(rosterUrl.endsWith("/roster/"), `${label}: Roster should link to /roster/, got ${rosterUrl}`);

  // Item 6: no Time button anywhere in nav
  assert.equal(await page.locator('.rw-nav a[href*="#time"]').count(), 0, `${label}: Time link must be removed`);

  // Item 7: Studio links to /studio/desk/
  const studioUrl = await page.locator('.rw-nav a[data-nav="studio"]').evaluate(a => new URL(a.href).pathname);
  assert.ok(studioUrl.endsWith("/studio/desk/"), `${label}: Studio should link to /studio/desk/, got ${studioUrl}`);

  // Item 9: Calendar & Agenda are the first two items in Life dropdown
  const lifeLabels = await page.$$eval("#rw-life .rw-menu a", as => as.map(a => a.textContent.trim()));
  assert.deepEqual(lifeLabels, ["Calendar", "Agenda", "EHAH", "Clothing", "Chores", "Bank"], `${label}: unexpected Life menu items`);

  // Active page indicator
  assert.equal(await page.locator(`.rw-nav a[data-nav="${expectCurrent}"][aria-current="page"]`).count(), 1, `${label}: aria-current missing for ${expectCurrent}`);

  // Profile pills only where they apply
  assert.equal(await page.locator("#profiles").count(), expectProfiles ? 1 : 0, `${label}: unexpected #profiles presence`);

  // Responsive reflow: no horizontal overflow at 390, 768, 1440; icon-only top nav at 390px
  for (const w of [390, 768, 1440]) {
    await page.setViewportSize({ width: w, height: 860 });
    await page.waitForTimeout(60);
    const dims = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    assert.ok(dims.sw <= dims.iw + 1, `${label}: horizontal overflow at ${w}px (${dims.sw} > ${dims.iw})`);
    if (w === 390) {
      const navCheck = await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll(".rw-nav > a, .rw-nav > details > summary"));
        const labelsHidden = btns.every(b => {
          const textSpan = b.querySelector("span:not(.rw-ico)");
          return textSpan && getComputedStyle(textSpan).display === "none";
        });
        const allFit = btns.every(b => {
          const r = b.getBoundingClientRect();
          return r.width >= 36 && r.left >= -1 && r.right <= window.innerWidth + 1;
        });
        const nav = document.querySelector(".rw-nav");
        return { count: btns.length, labelsHidden, allFit, navSw: nav.scrollWidth, navCw: nav.clientWidth };
      });
      assert.equal(navCheck.count, 7, `${label}: expected 7 nav buttons at 390px`);
      assert.ok(navCheck.labelsHidden, `${label}: expected nav text labels hidden at 390px`);
      assert.ok(navCheck.allFit, `${label}: expected all 7 nav icons to fit within 390px viewport`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

(async () => {
  let pass = 0;
  const ok = m => { pass++; console.log("ok -", m); };

  // 1. Pure unit test of 12-hour clock formatting (no AM/PM, no leading zero on hour)
  const cases = [
    [new Date(2026, 11, 18, 0, 5, 9), "12:05", ":09"],
    [new Date(2026, 11, 18, 7, 5, 23), "7:05", ":23"],
    [new Date(2026, 11, 18, 12, 0, 0), "12:00", ":00"],
    [new Date(2026, 11, 18, 19, 5, 23), "7:05", ":23"],
    [new Date(2026, 11, 18, 23, 59, 59), "11:59", ":59"]
  ];
  for (const [d, hm, sec] of cases) {
    const out = AppBar.formatClock(d);
    assert.deepEqual(out, { hm, sec });
    assert.ok(!/[AP]M/i.test(out.hm + out.sec));
  }
  ok("formatClock formats 12-hour time without AM/PM (19:05 -> 7:05, 00:05 -> 12:05)");

  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const fb = createBackend();
  try {
    // 2. Item 4: root redirects immediately to ./tracker/ and preserves #apply= hash
    const { page: A } = await newAuthedPage(browser, fb);
    await A.goto(server.url);
    await A.waitForURL("**/tracker/");
    await A.waitForSelector("html.owner-open", { state: "attached" });
    ok("root / redirects immediately to /tracker/");

    const payload = encodeURIComponent(JSON.stringify({
      format: "s2g-apply-v1",
      from: "Switchboard",
      items: [{ id: "apply-test-1", title: "Redirected Apply Task" }]
    }));
    await A.goto(server.url + "#apply=" + payload);
    await A.waitForURL("**/tracker/**");
    await A.waitForSelector("html.owner-open", { state: "attached" });
    await A.waitForSelector(".apply");
    const applyText = await A.textContent(".apply");
    assert.match(applyText, /Apply: add 1/, `#apply= panel did not show add 1: ${applyText}`);
    await A.click('.apply [data-act="apply-go"]');
    assert.ok((await A.evaluate(() => document.body.innerText)).includes("Redirected Apply Task"), "Redirected #apply= task was not applied");
    ok("root /#apply=... preserves hash and applies task in Tracker");

    // 3. Item 4 & 6: index-legacy.html exists and #time route is retired (hidden, code kept)
    const legacyPage = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    await legacyPage.goto(server.url + "index-legacy.html#time", { waitUntil: "domcontentloaded" });
    assert.equal(await legacyPage.locator("#timeView").count(), 1, "index-legacy.html should keep #timeView code");
    assert.ok(await legacyPage.locator("#timeView").isHidden(), "index-legacy.html#time must keep #timeView hidden");
    await legacyPage.close();
    ok("index-legacy.html archived and #time route hidden without deleting code");

    // 4. Items 6, 7, 8, 9 on Tracker
    await A.goto(server.url + "tracker/");
    await A.waitForSelector("html.owner-open", { state: "attached" });
    await checkAppBarOnPage(A, "Tracker", { expectProfiles: true, expectCurrent: "tracker" });
    ok("Tracker renders shared app bar (12h clock, Studio->Desk, Calendar/Agenda in Life, no Time, profiles, responsive)");

    // 5. Item 10: Home pill and H shortcut toggle Work pill visibility per device in localStorage
    const { page: B } = await newAuthedPage(browser, fb);
    await B.goto(server.url + "tracker/");
    await B.waitForSelector("html.owner-open", { state: "attached" });

    assert.ok(await A.locator('#profiles [data-view="work"]').isVisible(), "Work pill should start visible");
    await A.click('#profiles [data-view="home"]');
    assert.ok(await A.locator('#profiles [data-view="work"]').isHidden(), "Clicking Home pill must hide Work pill");
    assert.equal(await A.evaluate(k => localStorage.getItem(k), HIDE_WORK_KEY), "1");
    // Device B is unaffected (localStorage only, not synced)
    assert.ok(await B.locator('#profiles [data-view="work"]').isVisible(), "Work hide state must be per-device, not synced");

    // Persists across reload on device A
    await A.reload();
    await A.waitForSelector("html.owner-open", { state: "attached" });
    assert.ok(await A.locator('#profiles [data-view="work"]').isHidden(), "Hidden Work pill must persist after reload");

    // Clicking Home again shows Work pill
    await A.click('#profiles [data-view="home"]');
    assert.ok(await A.locator('#profiles [data-view="work"]').isVisible(), "Clicking Home pill again must show Work pill");
    assert.equal(await A.evaluate(k => localStorage.getItem(k), HIDE_WORK_KEY), "0");

    // H keyboard shortcut toggles Work pill too (and switches back from Work to Home)
    await A.click('#profiles [data-view="work"]');
    assert.equal(await A.evaluate(() => document.documentElement.dataset.space), "work");
    await A.evaluate(() => document.activeElement && document.activeElement.blur());
    await A.keyboard.press("h");
    assert.equal(await A.evaluate(() => document.documentElement.dataset.space), "home");
    assert.ok(await A.locator('#profiles [data-view="work"]').isHidden(), "H shortcut must hide Work pill and leave Work view");
    await A.keyboard.press("h");
    assert.ok(await A.locator('#profiles [data-view="work"]').isVisible(), "H shortcut again must show Work pill");
    ok("Home pill and H shortcut hide/show Work pill and persist per device in localStorage");

    // 6. Shared app bar on Dash
    const { page: dashPage } = await newAuthedPage(browser, fb);
    await dashPage.goto(server.url + "dash/", { waitUntil: "domcontentloaded" });
    await checkAppBarOnPage(dashPage, "Dash", { expectProfiles: false, expectCurrent: "dash" });
    ok("Dash renders shared app bar cleanly at 390, 768, 1440");

    // 7. Shared app bar on Studio Desk
    const { page: deskPage } = await newAuthedPage(browser, fb);
    await deskPage.goto(server.url + "studio/desk/");
    await deskPage.waitForSelector("html.owner-open", { state: "attached" });
    await checkAppBarOnPage(deskPage, "Studio Desk", { expectProfiles: false, expectCurrent: "studio" });
    ok("Studio Desk renders shared app bar cleanly at 390, 768, 1440");

    // 8. Shared app bar on Studio (Classic)
    const { page: studioPage } = await newAuthedPage(browser, fb);
    await studioPage.goto(server.url + "studio/", { waitUntil: "domcontentloaded" });
    await checkAppBarOnPage(studioPage, "Studio Classic", { expectProfiles: false, expectCurrent: "studio" });
    ok("Studio Classic renders shared app bar cleanly at 390, 768, 1440");

    // 9. Shared app bar on Roster
    const { page: rosterPage } = await newAuthedPage(browser, fb);
    await rosterPage.goto(server.url + "roster/");
    await rosterPage.waitForSelector("html.owner-open", { state: "attached" });
    await checkAppBarOnPage(rosterPage, "Roster", { expectProfiles: false, expectCurrent: "roster" });
    ok("Roster renders shared app bar cleanly at 390, 768, 1440");

    for (const [name, p] of [["Tracker A", A], ["Tracker B", B], ["Dash", dashPage], ["Studio Desk", deskPage], ["Studio Classic", studioPage], ["Roster", rosterPage]]) {
      assert.deepEqual(p.__errors, [], `${name} page errors: ${p.__errors.join(" | ")}`);
    }
    ok("zero page errors across all S2G pages");
    console.log(`\n${pass} passed`);
  } finally {
    await browser.close();
    await server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
