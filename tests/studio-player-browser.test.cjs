// Studio Player mode in a real browser. Run with a static server at the repo root:
//   python3 -m http.server 8765 --bind 127.0.0.1
//   APP_BASE_URL=http://127.0.0.1:8765 node tests/studio-player-browser.test.cjs
// The published takes have no direct audio, so this test gives one song's takes short generated WAV files (silence)
// through a route on audio/tracks.js. Firebase and suno.com are blocked, so no account or Suno call is touched.
// Saves a phone-sized dark screenshot to ARTIFACT_DIR (default ../studio-player-verification).
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const BASE = process.env.APP_BASE_URL;
const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.ARTIFACT_DIR || path.resolve(ROOT, '../studio-player-verification');
const pass = m => console.log('PASS ' + m);
if (!BASE) { console.error('Set APP_BASE_URL'); process.exit(1); }

// A song with at least four playable (non-stem) board takes, from the real published data.
const ctx = {window:{}}; vm.createContext(ctx);
for (const f of ['audio/tracks.js', 'studio/catalog.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx);
const typeOf = Object.fromEntries(ctx.window.ALBUM_SONGS.map(s => [s.slug, s.versions[0].type || 'Vocal']));
const created = Object.fromEntries(ctx.window.ALBUM_SONGS.map(s => [s.slug, s.versions[0].createdAt || '']));
const bySong = {};
for (const [take, song] of Object.entries(ctx.window.STUDIO.takeSong)) if (typeOf[take] && typeOf[take] !== 'Stem') (bySong[song] ||= []).push(take);
const archived = new Set(ctx.window.STUDIO.songs.filter(s => s.archived).map(s => s.key));
const [SONG, TAKES] = Object.entries(bySong).find(([k, list]) => list.length >= 4 && list.length <= 8 && !archived.has(k));
TAKES.sort((a, b) => created[a].localeCompare(created[b]));   // the player's song queue order
// First two takes are 1.2 s (to watch two automatic transitions), the rest 30 s.
const secs = TAKES.map((_, i) => i < 2 ? 1.2 : 30);
function wav(seconds, rate = 8000) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}
const AUDIO = Object.fromEntries(TAKES.map((t, i) => [t, `/__player_test/${i}.wav`]));

(async () => {
  fs.mkdirSync(OUT, {recursive:true});
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_EXECUTABLE || undefined});
  const errors = [];
  try {
    const context = await browser.newContext({viewport:{width:390, height:844}, deviceScaleFactor:2, colorScheme:'dark', hasTouch:true});
    await context.route(/gstatic\.com|firebaseio\.com|googleapis\.com|suno\.com|suno\.ai/, r => r.abort());
    await context.route('**/audio/tracks.js', async r => {
      const res = await r.fetch(), body = await res.text();
      await r.fulfill({response:res, body:body + `\n;(function (m) { for (const s of window.ALBUM_SONGS) if (m[s.slug]) s.versions[0].audioUrl = m[s.slug]; })(${JSON.stringify(AUDIO)});\n`});
    });
    // Byte ranges, so the audio element can seek like it does on a real audio host.
    await context.route('**/__player_test/*.wav', async r => {
      const body = wav(secs[Number(/(\d+)\.wav/.exec(r.request().url())[1])]);
      const m = /bytes=(\d+)-(\d*)/.exec((await r.request().allHeaders()).range || '');
      if (!m) return r.fulfill({status:200, contentType:'audio/wav', headers:{'accept-ranges':'bytes'}, body});
      const a = Number(m[1]), b = m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
      return r.fulfill({status:206, contentType:'audio/wav', headers:{'accept-ranges':'bytes', 'content-range':`bytes ${a}-${b}/${body.length}`}, body:body.subarray(a, b + 1)});
    });
    // Record the Media Session handlers the page registers, so the test can press the lock-screen buttons.
    await context.addInitScript(() => {
      window.__ms = {};
      const ms = navigator.mediaSession; if (!ms) return;
      const orig = ms.setActionHandler.bind(ms);
      ms.setActionHandler = (action, fn) => { window.__ms[action] = fn; return orig(action, fn); };
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${BASE}/studio/?song=${encodeURIComponent(SONG)}`, {waitUntil:'load'});
    await page.waitForFunction(() => window.StudioApp && window.PlannerApp && document.getElementById('pmRoot'));
    const cur = () => page.evaluate(() => document.getElementById('playerAudio').getAttribute('src'));
    const plannerItem = stem => page.evaluate(s => ({...window.PlannerApp.item(s)}), stem);

    // ---- open from the rail: the song's takes are the queue ----
    await page.evaluate(() => document.getElementById('playerModeRail').click());
    await page.waitForSelector('#pmRoot:not([hidden])');
    assert.equal(await page.textContent('#pmPos'), `1 / ${TAKES.length}`);
    assert.ok((await page.textContent('#pmSource')).endsWith('· takes'));
    for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto']) assert.equal(typeof (await page.evaluate(x => typeof window.__ms[x], a)), 'string');
    assert.deepEqual(await page.evaluate(() => ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto'].filter(a => typeof window.__ms[a] !== 'function')), [], 'Media Session handlers set');
    const bg = await page.evaluate(() => getComputedStyle(document.getElementById('pmRoot')).backgroundColor);
    assert.equal(bg, 'rgb(0, 0, 0)', 'pure black');
    pass(`Player opens on ${TAKES.length} takes of one song with Media Session handlers`);

    // ---- play, then two automatic transitions on 'ended' ----
    await page.click('[data-pm="play"]');
    await page.waitForFunction(() => !document.getElementById('playerAudio').paused);
    assert.equal(await cur(), AUDIO[TAKES[0]]);
    await page.waitForFunction(src => document.getElementById('playerAudio').getAttribute('src') === src, AUDIO[TAKES[1]], {timeout:8000});
    await page.waitForFunction(src => document.getElementById('playerAudio').getAttribute('src') === src, AUDIO[TAKES[2]], {timeout:8000});
    await page.waitForFunction(() => !document.getElementById('playerAudio').paused && document.getElementById('playerAudio').currentTime > 0.2);
    assert.equal(await page.textContent('#pmPos'), `3 / ${TAKES.length}`);
    const meta = await page.evaluate(() => ({title:navigator.mediaSession.metadata?.title, shown:document.getElementById('pmTitle').textContent}));
    assert.equal(meta.title, meta.shown, 'lock-screen title follows the take');
    pass('the queue moved on by itself twice when takes ended, and the lock-screen title followed');

    await page.waitForTimeout(400);
    await page.screenshot({path:path.join(OUT, 'studio-player-dark.png')});

    // ---- lock-screen buttons ----
    await page.evaluate(() => window.__ms.pause({action:'pause'}));
    assert.equal(await page.evaluate(() => document.getElementById('playerAudio').paused), true);
    await page.evaluate(() => window.__ms.play({action:'play'}));
    await page.waitForFunction(() => !document.getElementById('playerAudio').paused);
    await page.evaluate(() => window.__ms.seekto({action:'seekto', seekTime:12}));
    assert.ok(Math.abs(await page.evaluate(() => document.getElementById('playerAudio').currentTime) - 12) < 1);
    await page.evaluate(() => window.__ms.nexttrack({action:'nexttrack'}));
    assert.equal(await cur(), AUDIO[TAKES[3]]);
    await page.evaluate(() => window.__ms.previoustrack({action:'previoustrack'}));   // under 3 s in: previous take
    assert.equal(await cur(), AUDIO[TAKES[2]]);
    pass('lock-screen pause, play, seek, next and previous');

    // ---- score: same Audio Board record the take card shows ----
    const S = TAKES[2];
    await page.click('[data-pm="score"]');
    await page.fill('#pmScoreIn', '77');
    await page.press('#pmScoreIn', 'Enter');
    const stored = await page.evaluate(s => JSON.parse(localStorage.getItem('grind.audio.v1')).ratings[s]?.score, S);
    assert.equal(stored, 77, 'saved in grind.audio.v1 ratings');
    assert.equal(await page.evaluate(s => window.PlannerApp.rating(s).score, S), 77);
    assert.equal((await page.textContent('#pmScore')).trim(), '★ 77');
    pass('score saved to the Audio Board ratings (grind.audio.v1) through the planner');

    // ---- long-press the artwork: actions sheet, nothing deleted ----
    const art = await page.locator('#pmArt').boundingBox();
    const cx = art.x + art.width / 2, cy = art.y + art.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up();
    await page.waitForSelector('#pmSheet:not([hidden]) [data-pm="delete"]');
    assert.equal((await plannerItem(S)).del, undefined, 'long-press opens the sheet and does not delete');
    assert.equal(await cur(), AUDIO[S], 'and does not skip');
    await page.click('[data-pm="sheet-close"]');
    pass('long-press on the artwork opens the actions sheet only');

    // ---- swipes: next/previous only; edge swipes are ignored ----
    await page.mouse.move(cx + 80, cy); await page.mouse.down(); await page.mouse.move(cx - 60, cy, {steps:6}); await page.mouse.up();
    assert.equal(await cur(), AUDIO[TAKES[3]], 'swipe left = next');
    await page.mouse.move(cx - 80, cy); await page.mouse.down(); await page.mouse.move(cx + 60, cy, {steps:6}); await page.mouse.up();
    assert.equal(await cur(), AUDIO[TAKES[2]], 'swipe right = previous');
    assert.equal((await plannerItem(S)).del, undefined, 'no swipe tags Delete');
    await page.evaluate(() => document.getElementById('playerAudio').play());
    pass('swipe on the artwork moves next/previous and never deletes');

    // ---- Delete + Undo: tag, skip, then the take and position come back ----
    await page.waitForFunction(() => !document.getElementById('playerAudio').paused);
    await page.evaluate(() => { document.getElementById('playerAudio').currentTime = 9; });
    await page.waitForTimeout(300);
    const at = await page.evaluate(() => document.getElementById('playerAudio').currentTime);
    await page.click('[data-pm="more"]');
    await page.click('[data-pm="delete"]');
    assert.equal((await plannerItem(S)).del, true, 'Delete tag set on the planner record');
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), S), true);
    assert.equal(await cur(), AUDIO[TAKES[3]], 'skipped to the next take');
    assert.equal(await page.isVisible('#pmUndo'), true);
    assert.equal(await page.textContent('#pmPos'), `3 / ${TAKES.length - 1}`);
    await page.click('[data-pm="undo"]');
    assert.equal((await plannerItem(S)).del, undefined, 'Undo removed the tag');
    assert.equal(await cur(), AUDIO[S], 'Undo brought the take back');
    await page.waitForFunction(() => document.getElementById('playerAudio').readyState >= 1);
    const back = await page.evaluate(() => document.getElementById('playerAudio').currentTime);
    assert.ok(Math.abs(back - at) < 1.5, `position restored (${back.toFixed(1)} vs ${at.toFixed(1)})`);
    assert.equal(await page.textContent('#pmPos'), `3 / ${TAKES.length}`);
    // Without Undo the undo bar goes after about 5 seconds and the tag stays.
    await page.click('[data-pm="more"]'); await page.click('[data-pm="delete"]');
    await page.waitForSelector('#pmUndo', {state:'hidden', timeout:7000});
    assert.equal((await plannerItem(S)).del, true);
    await page.evaluate(s => window.PlannerApp.toggleDelete(s), S);   // tidy up through the board's own toggle
    assert.equal((await plannerItem(S)).del, undefined);
    pass('Delete tags, skips and offers Undo for 5 s; Undo restores the tag, the take and its position');

    // ---- add to album through the planner ----
    const T = await page.evaluate(() => document.getElementById('playerAudio').getAttribute('src'));
    const stemNow = Object.keys(AUDIO).find(k => AUDIO[k] === T);
    await page.click('[data-pm="album"]');
    const albumId = await page.getAttribute('#pmSheet [data-album]', 'data-album');
    await page.click(`#pmSheet [data-album="${albumId}"]`);
    if (await page.isVisible('#replaceDialog[open]')) await page.click('#replaceBoth');
    assert.ok(await page.evaluate(([s, id]) => window.PlannerApp.state.albums[id].order.includes(s), [stemNow, albumId]), 'on the album tracklist');
    await page.waitForSelector(`#pmSheet [data-album="${albumId}"].on`);
    await page.click('[data-pm="sheet-close"]');
    pass('Add to album places the take with planner.placeTake');

    // ---- closing keeps playing; the board's card shows the player's score ----
    const before = await page.evaluate(() => ({src:document.getElementById('playerAudio').getAttribute('src'), t:document.getElementById('playerAudio').currentTime}));
    await page.click('[data-pm="close"]');
    await page.waitForSelector('#pmRoot', {state:'hidden'});
    const after = await page.evaluate(() => ({src:document.getElementById('playerAudio').getAttribute('src'), t:document.getElementById('playerAudio').currentTime, paused:document.getElementById('playerAudio').paused}));
    assert.equal(after.src, before.src); assert.ok(after.t >= before.t, 'audio was not restarted'); assert.equal(after.paused, false);
    await page.waitForSelector(`#page .card[data-stem="${S}"] .score-in`, {state:'attached'});
    assert.equal(await page.evaluate(s => document.querySelector(`#page .card[data-stem="${s}"] .score-in`).value, S), '77', 'the take card on the song page shows the score');
    // Reopen: the same queue is still there (minus the take tagged without Undo earlier), then Escape closes it.
    await page.click('#playerModeOpen');
    assert.equal((await page.textContent('#pmPos')).split(' / ')[1], String(TAKES.length - 1));
    await page.keyboard.press('Escape');
    await page.waitForSelector('#pmRoot', {state:'hidden'});
    pass('closing the player keeps the audio going; the song page card shows the same score');

    // ---- Tripwire PR #34 regressions: a sheet opened for A keeps acting on A after A ends and B plays ----
    const [A0, B0, C0] = TAKES;
    const audioState = () => page.evaluate(() => { const a = document.getElementById('playerAudio'), e = document.getElementById('playerEmbed');
      return {src:a.getAttribute('src'), time:a.currentTime, paused:a.paused, audioVisible:!a.hidden, embedVisible:!e.hidden}; });
    const fresh = async () => {
      await page.evaluate(() => localStorage.clear()); await page.reload({waitUntil:'load'});
      await page.waitForFunction(() => window.StudioApp && window.PlannerApp && document.getElementById('pmRoot'));
      await page.evaluate(() => document.getElementById('playerModeRail').click());
      await page.waitForSelector('#pmRoot:not([hidden])');
    };
    // Start A paused, open a sheet for it, then let A end so the queue moves to B while the sheet is still open.
    const sheetThenAdvance = async (button, ready) => {
      await fresh();
      await page.click('[data-pm="play"]');
      await page.waitForFunction(() => document.getElementById('playerAudio').readyState >= 1);
      await page.evaluate(() => document.getElementById('playerAudio').pause());
      await page.click(`[data-pm="${button}"]`); await page.waitForSelector(ready);
      const title = await page.textContent('#pmSheetTitle');
      await page.evaluate(() => { const a = document.getElementById('playerAudio'); a.currentTime = Math.max(0, a.duration - 0.05); a.play(); });
      await page.waitForFunction(src => document.getElementById('playerAudio').getAttribute('src') === src, AUDIO[B0], {timeout:8000});
      assert.equal(await page.textContent('#pmSheetTitle'), title, 'the sheet still names A');
      assert.equal(await page.isVisible('#pmSheetNote'), true, 'and says playback moved on');
      assert.match(await page.textContent('#pmSheetNote'), /still changes/);
    };
    await sheetThenAdvance('more', '#pmSheet [data-pm="delete"]');
    await page.click('[data-pm="delete"]');
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), A0), true, 'Delete tags A, the take the sheet named');
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), B0), false, 'B is not tagged');
    let st = await audioState();
    assert.equal(st.src, AUDIO[B0], 'B keeps playing'); assert.equal(st.paused, false);
    await page.click('[data-pm="undo"]');
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), A0), false, 'Undo clears A');
    assert.equal((await audioState()).src, AUDIO[B0], 'Undo of a take that was not playing leaves B playing');
    pass('Delete from a sheet opened for A tags A (not B) after A ends; Undo puts A back without interrupting B');

    await sheetThenAdvance('score', '#pmScoreIn');
    await page.fill('#pmScoreIn', '73'); await page.press('#pmScoreIn', 'Enter');
    assert.deepEqual(await page.evaluate(([a, b]) => [a, b].map(s => window.PlannerApp.rating(s).score ?? null), [A0, B0]), [73, null], 'score 73 lands on A');
    await sheetThenAdvance('score', '#pmNoteIn');
    await page.fill('#pmNoteIn', 'note for A'); await page.click('[data-pm="sheet-close"]');
    assert.deepEqual(await page.evaluate(([a, b]) => [a, b].map(s => window.PlannerApp.rating(s).note ?? null), [A0, B0]), ['note for A', null], 'note lands on A');
    // A note typed and then closed with Escape is kept, for the sheet's take (now B, the take playing).
    await page.click('[data-pm="score"]'); await page.fill('#pmNoteIn', 'escape note'); await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('#pmSheet'), false);
    assert.deepEqual(await page.evaluate(([a, b]) => [a, b].map(s => window.PlannerApp.rating(s).note ?? null), [A0, B0]), ['note for A', 'escape note']);
    await sheetThenAdvance('album', '#pmSheet [data-album]');
    const alb = await page.getAttribute('#pmSheet [data-album]', 'data-album');
    await page.click(`#pmSheet [data-album="${alb}"]`);
    if (await page.isVisible('#replaceDialog[open]')) await page.click('#replaceBoth');
    assert.deepEqual(await page.evaluate(([a, b, id]) => [a, b].map(s => window.PlannerApp.state.albums[id].order.includes(s)), [A0, B0, alb]), [true, false], 'Add to album places A');
    pass('Score, Note and Add to album from a sheet opened for A act on A after the queue moves to B');

    // ---- Player Undo with a competing planner edit in between keeps that edit ----
    await fresh();
    await page.click('[data-pm="play"]');
    await page.waitForFunction(src => document.getElementById('playerAudio').getAttribute('src') === src, AUDIO[C0], {timeout:8000});
    await page.click('[data-pm="more"]'); await page.click('[data-pm="delete"]');
    await page.evaluate(s => window.PlannerApp.toggleDelete(s), A0);   // another planner action inside the Undo window
    await page.click('[data-pm="undo"]');
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), A0), true, 'A keeps its tag');
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), C0), false, 'C is restored');
    assert.equal((await audioState()).src, AUDIO[C0], 'C plays again');
    assert.match(await page.textContent('#pmStatus'), /other plan changes since are kept/);
    pass('player Undo restores its own Delete and keeps a planner edit made in between');

    // ---- Undo restores a local file and its position for a take with no direct audio ----
    const [M0, N0] = Object.keys(typeOf).filter(s => !TAKES.includes(s) && typeOf[s] !== 'Stem' && ctx.window.STUDIO.takeSong[s]).slice(0, 2);
    await fresh();
    await page.evaluate(([m, n]) => { const p = window.PlannerApp, id = Object.keys(p.state.albums)[0]; p.state.albums[id].order = [m, n]; p.save(false); }, [M0, N0]);
    await page.click('[data-pm="queue"]'); await page.locator('#pmSheet [data-source]').filter({hasText:'Album:'}).first().click();
    assert.equal((await audioState()).embedVisible, true, 'no direct audio: the Suno embed (blocked in this test) is shown');
    await page.locator('#playerFile').setInputFiles({name:'local.wav', mimeType:'audio/wav', buffer:wav(30)});
    await page.waitForFunction(() => document.getElementById('playerAudio').readyState >= 1);
    const blob = (await audioState()).src; assert.ok(blob.startsWith('blob:'));
    await page.evaluate(() => { document.getElementById('playerAudio').currentTime = 9; });
    await page.waitForTimeout(200);
    await page.click('[data-pm="more"]'); await page.click('[data-pm="delete"]');
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), M0), true);
    await page.click('[data-pm="undo"]');
    await page.waitForFunction(() => document.getElementById('playerAudio').readyState >= 1 && document.getElementById('playerAudio').currentTime > 5);
    st = await audioState();
    assert.equal(await page.evaluate(s => window.PlannerApp.tagged(s), M0), false);
    assert.equal(st.src, blob, 'the same local file plays again'); assert.equal(st.audioVisible, true); assert.equal(st.embedVisible, false);
    assert.ok(Math.abs(st.time - 9) < 1.5, `position restored (${st.time.toFixed(1)})`);
    pass('Undo brings back a local file and its position for a take with no direct audio');

    // ---- Phone-gate fixture: files picked on the device for takes with no direct audio play as a native queue ----
    // (Scatta's own exported audio, attached with "Play a file"; no Suno stream or API is used.)
    await page.click('[data-pm="next"]');
    await page.waitForFunction(() => !document.getElementById('playerEmbed').hidden);
    await page.locator('#playerFile').setInputFiles({name:'second.wav', mimeType:'audio/wav', buffer:wav(30)});
    await page.waitForFunction(() => document.getElementById('playerAudio').getAttribute('src')?.startsWith('blob:') && document.getElementById('playerAudio').readyState >= 1);
    const blobN = (await audioState()).src; assert.notEqual(blobN, blob);
    await page.click('[data-pm="prev"]');
    await page.waitForFunction(b => document.getElementById('playerAudio').getAttribute('src') === b && document.getElementById('playerAudio').readyState >= 1, blob);
    await page.evaluate(() => { const a = document.getElementById('playerAudio'); a.currentTime = a.duration - 0.05; a.play(); });
    await page.waitForFunction(b => document.getElementById('playerAudio').getAttribute('src') === b, blobN, {timeout:8000});
    await page.waitForFunction(() => !document.getElementById('playerAudio').paused);
    assert.equal((await audioState()).embedVisible, false);
    pass('takes with files picked on the device advance by themselves like direct audio (phone-gate fixture)');

    assert.deepEqual(errors, [], 'no page errors');
    console.log('Screenshot: ' + path.join(OUT, 'studio-player-dark.png'));
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exit(1); });
