// Studio Player mode: batch queues, Add to queue, and Load next for takes that only play in the Suno embed. Real browser.
//   python3 -m http.server 8765 --bind 127.0.0.1
//   APP_BASE_URL=http://127.0.0.1:8765 node tests/studio-player-queue-browser.test.cjs
// The published takes have no direct audio, so they play in the Suno embed: exactly the case Load next is for.
// Firebase and suno.com are blocked (the embed iframe never loads), so no account or Suno call is touched.
// Time is faked with Playwright's page.clock, so the test does not wait for real minutes.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const BASE = process.env.APP_BASE_URL;
const ROOT = path.resolve(__dirname, '..');
const pass = m => console.log('PASS ' + m);
if (!BASE) { console.error('Set APP_BASE_URL'); process.exit(1); }

const ctx = {window:{}}; vm.createContext(ctx);
for (const f of ['audio/tracks.js', 'studio/catalog.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx);
const info = Object.fromEntries(ctx.window.ALBUM_SONGS.map(s => [s.slug, {type:s.versions[0].type || 'Vocal', dur:Number(s.versions[0].duration) || 0, url:s.versions[0].audioUrl}]));
const archived = new Set(ctx.window.STUDIO.songs.filter(s => s.archived).map(s => s.key));
const bySong = {};
for (const [take, song] of Object.entries(ctx.window.STUDIO.takeSong)) if (info[take] && info[take].type !== 'Stem' && info[take].dur > 20 && !info[take].url) (bySong[song] ||= []).push(take);
const [SONG, TAKES] = Object.entries(bySong).find(([k, l]) => l.length >= 3 && l.length <= 8 && !archived.has(k));

(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_EXECUTABLE || undefined});
  const errors = [];
  try {
    const context = await browser.newContext({viewport:{width:390, height:844}, colorScheme:'dark', hasTouch:true});
    await context.route(/gstatic\.com|firebaseio\.com|googleapis\.com/, r => r.abort());
    await context.route(/suno\.com|suno\.ai/, r => r.fulfill({status:200, contentType:'text/html', body:'<!doctype html><title>Suno embed stand-in</title>'}));   // no Suno call leaves the machine
    // The Suno embed is cross-origin; swapping its source under a fake clock trips a Playwright frame-tracking assertion in
    // Chrome for Testing. So the test points the iframe at about:blank#<take> (still ending in the take id) and nothing goes to Suno.
    await context.addInitScript(() => {
      const d = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
      Object.defineProperty(HTMLIFrameElement.prototype, 'src', {configurable:true, get:d.get, set(v) { d.set.call(this, 'about:blank#' + String(v).split('/').pop()); }});
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.install({time:0});
    await page.goto(`${BASE}/studio/?song=${encodeURIComponent(SONG)}`, {waitUntil:'load'});
    await page.waitForFunction(() => window.StudioApp && window.PlannerApp && document.getElementById('pmRoot'));
    await page.clock.resume();

    // ---- Add to queue on take cards (song page) ----
    await page.click('[data-song-pane="takes"]');
    await page.waitForSelector('[data-queue-add]', {state:'visible'});
    const cards = await page.$$eval('[data-queue-add]', els => els.filter(e => e.offsetParent).map(e => e.dataset.queueAdd));   // the cards shown for this version
    const mine = cards.filter(t => info[t] && info[t].type !== 'Stem' && info[t].dur > 20 && !info[t].url).slice(0, 3); assert.equal(mine.length, 3, 'three take cards with Add to queue');
    for (const t of mine) await page.click(`[data-queue-add="${t}"]`);
    await page.click(`[data-queue-add="${mine[0]}"]`);   // a repeat
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('studioPlayerQueue'))), mine, 'kept in sessionStorage, once each, in add order');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => /queue/i.test(k) || /queue/i.test(localStorage.getItem(k).slice(0, 0))).length), 0, 'nothing queue-related in localStorage');
    pass('Add to queue on song-page take cards: order kept, no duplicates, sessionStorage only');

    // ---- queue sheet: Play queue ----
    await page.evaluate(() => document.getElementById('playerModeRail').click());
    await page.waitForSelector('#pmRoot:not([hidden])');
    await page.click('[data-pm="queue"]');
    await page.waitForSelector('#pmSheet:not([hidden]) [data-pm="play-queue"]');
    assert.match(await page.textContent('[data-pm="play-queue"]'), /Play queue \(3\)/);
    await page.click('[data-pm="play-queue"]');
    await page.waitForFunction(() => !document.getElementById('playerEmbed').hidden);
    assert.equal(await page.textContent('#pmSource'), 'Your queue');
    assert.equal(await page.textContent('#pmPos'), '1 / 3');
    const embedSrc = () => page.evaluate(() => document.getElementById('playerEmbed').getAttribute('src'));
    assert.ok((await embedSrc()).endsWith(mine[0]), 'first queued take is in the embed');
    const status = () => page.textContent('#pmStatus');
    assert.match(await status(), /Load next in \d+:\d\d/, 'the countdown says Load next');
    assert.doesNotMatch(await page.innerText('#pmRoot'), /autoplay/i, 'the player never calls it autoplay');
    pass('Play queue starts Your queue in the Suno embed with a Load next countdown');

    // ---- Load next: duration + 3 s, not before ----
    const secs = info[mine[0]].dur;
    await page.clock.fastForward(Math.floor((secs + 2.5) * 1000));
    assert.ok((await embedSrc()).endsWith(mine[0]), 'not before duration + 3 s');
    await page.clock.fastForward(1000);
    assert.ok((await embedSrc()).endsWith(mine[1]), 'moved on to the next take');
    assert.match(await status(), /Loaded next: .*Tap Play/);
    assert.equal(await page.textContent('#pmPos'), '2 / 3');
    pass('Load next loaded the next take at duration + 3 s and says Tap Play');

    // ---- Pause also pauses the timer ----
    assert.equal(await page.getAttribute('#pmPlay', 'aria-label'), 'Pause Load next');
    await page.click('#pmPlay');
    assert.equal(await page.getAttribute('#pmPlay', 'aria-label'), 'Resume Load next');
    assert.match(await status(), /Load next paused/);
    await page.clock.fastForward(60 * 60 * 1000);
    assert.ok((await embedSrc()).endsWith(mine[1]), 'paused: an hour later it has not moved on');
    await page.click('#pmPlay');
    await page.clock.fastForward(Math.floor((info[mine[1]].dur + 2.5) * 1000));
    assert.ok((await embedSrc()).endsWith(mine[1]), 'resumed: full time still to run, not before duration + 3 s');
    pass('Pause stops Load next, and Resume starts the count again');

    // ---- hidden page does not advance ----
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); document.dispatchEvent(new Event('visibilitychange')); });
    await page.clock.fastForward(60 * 60 * 1000);
    assert.ok((await embedSrc()).endsWith(mine[1]), 'hidden: an hour later it has not moved on');
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => false}); document.dispatchEvent(new Event('visibilitychange')); });
    await page.clock.fastForward(2000);
    assert.ok((await embedSrc()).endsWith(mine[2]), 'visible again: the rest of the time runs out and it moves on');
    assert.equal(await page.textContent('#pmPos'), '3 / 3');
    pass('Load next does not advance while the page is hidden');

    // ---- end of queue, then repeat all wraps ----
    await page.clock.fastForward(Math.floor((info[mine[2]].dur + 3.5) * 1000));
    assert.ok((await embedSrc()).endsWith(mine[2]), 'repeat off: stops at the end'); assert.match(await status(), /End of the queue/);
    await page.click('[data-pm="repeat"]');   // all
    await page.click('[data-pm="prev"]'); await page.click('[data-pm="next"]');   // back onto the last take with repeat all on
    await page.clock.fastForward(Math.floor((info[mine[2]].dur + 3.5) * 1000));
    assert.ok((await embedSrc()).endsWith(mine[0]), 'repeat all wraps to the first');
    pass('end of queue stops with repeat off; repeat all wraps');

    // ---- Load next (timer) switch: off, nothing advances by itself; Next still works; the choice is kept ----
    await page.click('[data-pm="queue"]');
    await page.waitForSelector('#pmLoadNextSwitch');
    assert.match(await page.textContent('#pmLoadNextSwitch'), /Load next \(timer\): On/, 'default is on');
    assert.match(await page.innerText('#pmSheet'), /does not know about pauses or seeks inside Suno's player/);
    await page.click('#pmLoadNextSwitch');
    assert.match(await page.textContent('#pmLoadNextSwitch'), /Off/);
    assert.equal(await page.evaluate(() => localStorage.getItem('studioPlayer.loadNextTimer')), 'off');
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => /^studioPlayer\./.test(k))), ['studioPlayer.loadNextTimer']);
    await page.click('[data-pm="sheet-close"]');
    const before = await embedSrc();
    await page.clock.fastForward(Math.floor((info[mine[2]].dur + 3.5) * 1000) * 3);
    assert.equal(await embedSrc(), before, 'timer off: the take is not replaced');
    assert.doesNotMatch(await status(), /Load next in \d/, 'no countdown while off');
    await page.click('[data-pm="next"]');
    assert.notEqual(await embedSrc(), before, 'Next still works with the timer off');
    await page.click('[data-pm="prev"]'); assert.equal(await embedSrc(), before, 'Previous goes back');
    await page.click('[data-pm="queue"]'); await page.click('#pmLoadNextSwitch');
    assert.match(await page.textContent('#pmLoadNextSwitch'), /On/);
    assert.equal(await page.evaluate(() => localStorage.getItem('studioPlayer.loadNextTimer')), 'on');
    await page.click('[data-pm="sheet-close"]');
    assert.match(await status(), /Load next in \d+:\d\d/, 'switching it on again starts the countdown');
    pass('Load next (timer) switch: off stops the timer, Next still works, on again restarts it, choice kept in studioPlayer.loadNextTimer');

    // ---- Remove and Clear queue ----
    await page.click('[data-pm="queue"]');
    await page.click(`[data-custom-remove="${mine[2]}"]`);
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('studioPlayerQueue'))), mine.slice(0, 2));
    assert.equal(await page.textContent('#pmPos'), '1 / 2');
    await page.click('[data-pm="clear-queue"]');
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('studioPlayerQueue'))), []);
    assert.equal(await page.locator('[data-pm="play-queue"]').isDisabled(), true);
    assert.ok((await embedSrc()).endsWith(mine[0]), 'Clear queue does not stop what is playing');
    pass('Remove and Clear queue update the list; what is playing keeps playing');

    // ---- batch size ----
    for (const [n, label] of [['10', 'next 10'], ['50', 'next 50'], ['all', 'all']]) {
      await page.click(`[data-batch="${n}"]`);
      assert.equal(await page.getAttribute(`[data-batch="${n}"]`, 'aria-pressed'), 'true');
      const row = page.locator('[data-source*="unscored"]');
      assert.match(await row.textContent(), new RegExp('Unscored takes · ' + label));
    }
    await page.click('[data-batch="10"]');
    await page.click('[data-source*="unscored"]');
    await page.waitForFunction(() => /^1 \/ \d+$/.test(document.getElementById('pmPos').textContent));
    const [pos, total] = (await page.textContent('#pmPos')).split(' / ').map(Number);
    assert.ok(total <= 10 && total > 1, 'batch of 10: ' + total);
    assert.match(await page.textContent('#pmSource'), /Unscored takes · next 10/);
    pass('Unscored batch picker: 10 / 50 / all labels, and "next 10" builds a queue of ' + total + ' takes');

    // ---- Add to queue on table-view take rows ----
    await page.click('[data-pm="close"]');
    await page.evaluate(() => sessionStorage.removeItem('studioPlayerQueue'));
    await page.click('#tabInventory'); await page.click('[data-inv="takes"]');
    await page.waitForSelector('.inv-table [data-queue-add]');
    const rowStem = await page.getAttribute('.inv-table [data-queue-add]', 'data-queue-add');
    await page.click(`.inv-table [data-queue-add="${rowStem}"]`);
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('studioPlayerQueue'))), [rowStem], 'a table row adds its take');
    pass('Add to queue on table-view take rows');
    assert.deepEqual(errors, [], 'no page errors: ' + errors.join('; '));

    // ---- direct audio: the browser refuses play() (NotAllowedError) -> "Tap to resume", not a silent stall ----
    const ctx2 = await browser.newContext({viewport:{width:390, height:844}, colorScheme:'dark', hasTouch:true});
    await ctx2.route(/gstatic\.com|firebaseio\.com|googleapis\.com|suno\.com|suno\.ai/, r => r.abort());
    const wav = Buffer.alloc(44 + 16000); wav.write('RIFF', 0); wav.writeUInt32LE(36 + 16000, 4); wav.write('WAVE', 8); wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40);
    await ctx2.route('**/__t/*.wav', r => r.fulfill({status:200, contentType:'audio/wav', body:wav}));
    await ctx2.route('**/audio/tracks.js', async r => { const res = await r.fetch(), body = await res.text(); await r.fulfill({response:res, body:body + `\n;(function () { for (const s of window.ALBUM_SONGS) if (${JSON.stringify(TAKES)}.includes(s.slug)) s.versions[0].audioUrl = '/__t/' + s.slug + '.wav'; })();\n`}); });
    await ctx2.addInitScript(() => { HTMLMediaElement.prototype.play = function () { return Promise.reject(new DOMException('blocked until a tap', 'NotAllowedError')); }; });
    const p2 = await ctx2.newPage(); p2.on('pageerror', e => errors.push(e.message));
    await p2.goto(`${BASE}/studio/?song=${encodeURIComponent(SONG)}`, {waitUntil:'load'});
    await p2.waitForFunction(() => window.StudioApp && window.PlannerApp && document.getElementById('pmRoot'));
    await p2.evaluate(() => document.getElementById('playerModeRail').click());
    await p2.click('[data-pm="play"]');
    await p2.waitForFunction(() => /^Tap to resume/.test(document.getElementById('pmStatus').textContent), null, {timeout:5000});
    assert.equal(await p2.getAttribute('#pmPlay', 'aria-label'), 'Tap to resume');
    assert.equal(await p2.evaluate(() => document.getElementById('playerEmbed').hidden), true, 'direct audio: no embed, no Load next');
    pass('a refused play() shows "Tap to resume" for direct audio');
    assert.deepEqual(errors, [], 'no page errors: ' + errors.join('; '));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
