// Triage cleanup on the Studio Board: filters, bulk select, Keep / Remake / Trash, Remake shelf, Graveyard, export.
// Needs a static server at the repo root and Playwright (same setup as the other browser suites):
//   python3 -m http.server 8765 --bind 127.0.0.1
//   APP_BASE_URL=http://127.0.0.1:8765 BROWSER_EXECUTABLE=<chrome> node tests/triage-cleanup.test.cjs
// The published take data is read as is; every decision is local (Firebase is blocked, so no real account is touched).
// Prints counts and field names only, never lyric text.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const BASE = process.env.APP_BASE_URL || 'http://127.0.0.1:8765';
const errors = [];
const pass = m => console.log('PASS ' + m);
const BLOCK = /gstatic\.com|firebaseio\.com|googleapis\.com/;
const REQUIRED = ['outcome', 'takeId', 'title', 'type', 'seed', 'decidedAt'];

const TAKE_INFO = () => { const o = {}; for (const s of window.TAKE_SONGS || []) for (const v of s.versions) o[v.stem] = {type:v.type, writer:v.writer, voiceName:v.voiceName || '', personalVoice:v.personalVoice === true}; return o; };
const outcomes = page => page.evaluate(() => (JSON.parse(localStorage.getItem('grind.outcomes.v1') || 'null') || {}).outcomes || {});
const shown = page => page.$$eval('#sortList .card[data-stem]', els => els.map(e => e.dataset.stem));
async function countLine(page) {
  const t = await page.locator('#triageCount').innerText(), m = t.match(/^Showing (\d+) of (\d+) in (.+)$/);
  assert.ok(m, t); return [Number(m[1]), Number(m[2])];
}
const anyDialog = page => page.evaluate(() => !!document.querySelector('dialog[open]'));
async function setNum(page, id, v) { await page.fill(id, v); await page.locator(id).press('Tab'); }
async function newPage(browser, label, opts = {}) {
  const ctx = await browser.newContext({serviceWorkers:'block', colorScheme:'dark', ...opts});
  await ctx.route(BLOCK, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${label}: ${e.message}`));
  page.on('dialog', d => d.accept());   // the Restore confirm
  return {ctx, page};
}
const card = (page, list, stem) => page.locator(`#${list} .card[data-stem="${stem}"]`);

(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_EXECUTABLE || undefined});
  let {ctx, page} = await newPage(browser, 'studio', {viewport:{width:1440, height:1000}, acceptDownloads:true});
  await page.goto(BASE + '/studio/?view=sort');
  await page.waitForSelector('#sortList .card[data-stem]');
  const info = await page.evaluate(TAKE_INFO);

  // 1. Filters: voice, writer, rated, score range combine, and the count line follows.
  const [nAll, total] = await countLine(page);
  assert.equal(nAll, total); assert.equal((await shown(page)).length, total);
  await page.selectOption('#tfVoice', 'instrumental');
  const [nInst] = await countLine(page);
  assert.ok(nInst > 0 && nInst < total); assert.equal((await shown(page)).length, nInst);
  for (const s of await shown(page)) assert.equal(info[s].type, 'Instrumental');
  await page.selectOption('#tfVoice', 'mine');
  const [nMine] = await countLine(page);
  for (const s of await shown(page)) assert.ok(info[s].type === 'Vocal' && info[s].personalVoice && info[s].voiceName, s);
  await page.selectOption('#tfWriter', 'Cue');
  const [nMineCue] = await countLine(page);
  assert.ok(nMineCue > 0 && nMineCue <= nMine);
  for (const s of await shown(page)) assert.equal(info[s].writer, 'Cue');
  const voice = {};
  for (const v of ['mine', 'persona', 'none', 'instrumental']) { await page.selectOption('#tfWriter', ''); await page.selectOption('#tfVoice', v); voice[v] = (await countLine(page))[0]; }
  const writer = {};
  await page.selectOption('#tfVoice', '');
  for (const w of ['Cue', 'Misc', 'other']) { await page.selectOption('#tfWriter', w); writer[w] = (await countLine(page))[0]; }
  console.log(`COUNTS triage total=${total} voice: ${Object.entries(voice).map(([k, n]) => `${k}=${n}`).join(' ')} writer: ${Object.entries(writer).map(([k, n]) => `${k}=${n}`).join(' ')}`);
  assert.equal(Object.values(writer).reduce((a, b) => a + b, 0), total, 'writer choices cover the whole pile');
  await page.selectOption('#tfVoice', 'mine'); await page.selectOption('#tfWriter', 'Cue');
  pass(`voice filter (Your voice ${nMine}, Instrumental ${nInst} of ${total}) and writer Cue (${nMineCue}) combine; the count line matches the cards`);

  const [first, second] = await shown(page);
  for (const [stem, score] of [[first, 30], [second, 80]]) { const box = card(page, 'sortList', stem).locator('.score-in'); await box.fill(String(score)); await box.press('Tab'); }
  await page.waitForTimeout(150);
  await page.selectOption('#tfRated', 'rated');
  let s = await shown(page);
  assert.ok(s.includes(first) && s.includes(second)); assert.equal((await countLine(page))[0], s.length);
  await setNum(page, '#tfMin', '50');
  s = await shown(page); assert.ok(s.includes(second) && !s.includes(first), 'score 50 to 100 drops the 30');
  await setNum(page, '#tfMax', '70');
  s = await shown(page); assert.ok(!s.includes(first) && !s.includes(second));
  assert.match(await page.locator('#sortList').innerText(), /No takes match the filters\./);
  await page.selectOption('#tfRated', 'unrated'); await setNum(page, '#tfMin', ''); await setNum(page, '#tfMax', '');
  s = await shown(page); assert.ok(!s.includes(first) && !s.includes(second)); assert.equal((await countLine(page))[0], nMineCue - 2);
  await page.selectOption('#tfRated', '');
  pass('rated / unrated and the Overall score range filter and combine with voice and writer');

  // 2. Narrow to one song so the action is small, Select all shown, untick one, bulk Trash with a count confirm.
  const opts = await page.$$eval('#sortSong option', os => os.map(o => [o.value, o.textContent]));
  const pick = opts.find(([v, t]) => { const n = Number((t.match(/\((\d+)\)$/) || [])[1]); return v && n >= 3 && n <= 8; })[0];
  await page.selectOption('#sortSong', pick);
  const group = await shown(page), n = group.length;
  assert.ok(n >= 3 && n <= 8); assert.equal((await countLine(page))[0], n);
  const beforeTotal = (await countLine(page))[1];
  await page.click('#bulkAll');
  assert.equal(await page.locator('#bulkCount').innerText(), `${n} selected`);
  const spared = group[1];
  await card(page, 'sortList', spared).locator('.pick-box').uncheck();
  assert.equal(await page.locator('#bulkCount').innerText(), `${n - 1} selected`);
  await page.click('#bulkBar [data-bulk="trash"]');
  assert.ok(await page.locator('#outcomeDialog').isVisible());
  assert.equal(await page.locator('#outcomeTitle').innerText(), `Trash ${n - 1} takes?`);
  assert.equal(await page.locator('#outcomeYes').innerText(), `Trash ${n - 1} takes`);
  assert.equal(await page.locator('#outcomeLineLabel').innerText(), 'What missed (optional)');
  await page.click('#outcomeCancel');
  assert.ok(!(await page.locator('#outcomeDialog').isVisible())); assert.deepEqual(await outcomes(page), {}); assert.equal((await shown(page)).length, n);
  await page.click('#bulkBar [data-bulk="trash"]');
  await page.fill('#outcomeLine', 'test miss line');
  await page.click('#outcomeYes');
  await page.waitForTimeout(200);
  const trashed = group.filter(x => x !== spared);
  let o = await outcomes(page);
  assert.deepEqual(Object.keys(o).filter(k => o[k].outcome === 'trash').sort(), [...trashed].sort());
  assert.deepEqual(await shown(page), [spared]);
  assert.deepEqual(await countLine(page), [1, beforeTotal - (n - 1)]);
  pass(`Select all shown (${n}) minus one, bulk Trash: the dialog says "Trash ${n - 1} takes?"; Cancel changes nothing; ${n - 1} leave Triage, the spared one stays`);

  // 3. The record carries the agreed fields.
  const rec = o[trashed[0]];
  for (const f of REQUIRED) assert.ok(f in rec, f);
  assert.equal(rec.whatMissed, 'test miss line'); assert.equal(rec.takeId, trashed[0]);
  assert.ok(['mined chats only', 'unknown'].includes(rec.seed.provenance));
  const t = info[trashed[0]];
  assert.equal(rec.writer, t.writer); assert.equal(rec.type, t.type); assert.equal(rec.personalVoice ?? false, t.personalVoice); assert.equal(rec.voiceName || '', t.voiceName);
  console.log('FIELDS trash record: ' + Object.keys(rec).sort().join(', '));
  console.log(`FIELDS seed: ${Object.keys(rec.seed).sort().join(', ')} (provenance=${rec.seed.provenance})`);
  const prov = Object.values(o).map(r => r.seed.provenance);
  console.log(`SEED provenance across the ${prov.length} trashed: mined chats only=${prov.filter(p => p === 'mined chats only').length} unknown=${prov.filter(p => p === 'unknown').length}`);

  // 4. Graveyard view shows them with their fields; Restore works.
  await page.click('#tabGraveyard'); await page.waitForSelector('#viewGraveyard:not(.hidden)');
  assert.equal(await page.locator('#graveyardList .card[data-stem]').count(), n - 1);
  assert.equal(await page.locator('#countGraveyard').innerText(), `(${n - 1})`);
  const c0 = card(page, 'graveyardList', trashed[0]);
  assert.equal(await c0.locator('[data-out-field="whatMissed"]').innerText(), 'test miss line');
  for (const f of ['seed', 'decided', 'take', 'ratings']) assert.equal(await c0.locator(`[data-out-field="${f}"]`).count(), 1, f);
  console.log('FIELDS graveyard card: ' + (await c0.locator('.outcome-fields dt').allInnerTexts()).join(', '));
  await c0.locator('[data-restore]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#graveyardList .card[data-stem]').count(), n - 2);
  assert.ok(!(trashed[0] in await outcomes(page)));
  await page.click('#tabSort'); await page.waitForSelector('#viewSort:not(.hidden)');
  assert.ok((await shown(page)).includes(trashed[0]), 'a restored take is back in Triage');
  pass(`Graveyard lists the ${n - 1} trashed takes with What missed, ratings, seed, decided and take id; Restore sends one back to Triage`);

  // 5. T on the focused take asks first; Z undoes at once. Keys never fire while typing or from a rating control.
  await card(page, 'sortList', trashed[0]).click({position:{x:4, y:4}});
  await page.keyboard.press('t');
  assert.match(await page.locator('#outcomeTitle').innerText(), /^Trash "/);
  await page.keyboard.press('Enter');   // focus is on the optional line; Enter submits
  await page.waitForTimeout(200);
  assert.equal((await outcomes(page))[trashed[0]]?.outcome, 'trash');
  await page.keyboard.press('z');
  await page.waitForTimeout(200);
  assert.ok(!(trashed[0] in await outcomes(page))); assert.ok((await shown(page)).includes(trashed[0]));
  pass('T trashes the focused take (after the dialog), Z undoes it at once');

  await page.focus('#tfMin');
  for (const k of 'tyr') await page.keyboard.press(k);
  assert.ok(!(await anyDialog(page)), 'a key typed in a filter box opened a dialog');
  await setNum(page, '#tfMin', '');
  await card(page, 'sortList', trashed[0]).locator('.rate-range').first().focus();
  for (const k of 'tyr') await page.keyboard.press(k);
  assert.ok(!(await anyDialog(page)), 'a key in a rating control opened a dialog');
  assert.ok(!(trashed[0] in await outcomes(page)));
  pass('Y / R / T never fire while typing in a box or from a rating control');

  // 6. R with "What's worth keeping", the Remake shelf, Export JSON + CSV.
  await card(page, 'sortList', trashed[0]).click({position:{x:4, y:4}});
  await page.keyboard.press('r');
  assert.equal(await page.locator('#outcomeLineLabel').innerText(), "What's worth keeping (optional)");
  await page.fill('#outcomeLine', 'test keep line');
  await page.click('#outcomeYes');
  await page.waitForTimeout(200);
  o = await outcomes(page);
  assert.equal(o[trashed[0]].outcome, 'remake'); assert.equal(o[trashed[0]].worthKeeping, 'test keep line');
  await page.click('#tabRemake'); await page.waitForSelector('#viewRemake:not(.hidden)');
  const rc = card(page, 'remakeList', trashed[0]);
  assert.equal(await rc.count(), 1); assert.equal(await rc.locator('[data-out-field="worthKeeping"]').innerText(), 'test keep line');
  let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#viewRemake [data-export="remake"][data-format="json"]')]);
  const data = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  assert.equal(data.kind, 'remake'); assert.equal(data.records.length, 1); assert.equal(data.records[0].takeId, trashed[0]);
  console.log(`EXPORT json file: ${dl.suggestedFilename()} top-level keys: ${Object.keys(data).sort().join(', ')}`);
  console.log('EXPORT json record fields: ' + Object.keys(data.records[0]).sort().join(', '));
  [dl] = await Promise.all([page.waitForEvent('download'), page.click('#viewRemake [data-export="remake"][data-format="csv"]')]);
  const lines = fs.readFileSync(await dl.path(), 'utf8').trim().split(/\r\n/);
  const cols = lines[0].split(',');
  assert.equal(lines.length, 2); assert.ok(lines[1].startsWith(trashed[0] + ','));
  console.log(`EXPORT csv file: ${dl.suggestedFilename()} columns (${cols.length}): ${cols.join(', ')}`);
  await page.click('#tabGraveyard');
  [dl] = await Promise.all([page.waitForEvent('download'), page.click('#viewGraveyard [data-export="trash"][data-format="json"]')]);
  const g = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  assert.equal(g.kind, 'trash'); assert.equal(g.records.length, n - 2);
  pass('R puts a take on the Remake shelf with What\'s worth keeping; Export JSON and CSV download the shelf; the Graveyard export has its records');

  // 7. Keep: leaves To sort, shows under Kept, no dialog.
  await page.click('#tabSort'); await page.waitForSelector('#viewSort:not(.hidden)');
  await card(page, 'sortList', spared).locator('[data-outcome="keep"]').click();
  await page.waitForTimeout(400);
  assert.equal((await outcomes(page))[spared].outcome, 'keep'); assert.ok(!(await anyDialog(page)));
  assert.ok(!(await shown(page)).includes(spared));
  await page.click('#sortChips [data-sf="kept"]');
  assert.ok((await shown(page)).includes(spared));
  assert.equal(await card(page, 'sortList', spared).locator('[data-outcome="keep"]').getAttribute('aria-pressed'), 'true');
  await card(page, 'sortList', spared).locator('[data-outcome="keep"]').click();   // Keep again: back to Triage
  await page.waitForTimeout(400);
  assert.ok(!(spared in await outcomes(page)));
  await page.click('#sortChips [data-sf="todo"]');
  assert.ok((await shown(page)).includes(spared));
  await card(page, 'sortList', spared).locator('[data-outcome="keep"]').click();
  await page.waitForTimeout(400);
  assert.equal((await outcomes(page))[spared].outcome, 'keep');
  pass('Keep (one take, no dialog) leaves To sort and shows under Kept; Keep again there puts it back');

  // 8. The ? sheet lists the keys.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('?');
  const sheet = await page.locator('#keysDialog').innerText();
  assert.ok(sheet.includes('Triage: Keep') && sheet.includes('Triage: Remake') && sheet.includes('Triage: Trash'));
  await page.keyboard.press('Escape');
  pass('the ? key sheet lists Y keep, R remake, T trash');

  // 9. Reload: outcomes and filters stay, the selection does not.
  assert.ok(await page.locator('#bulkAll').isDisabled(), 'nothing shown, nothing to select');
  await page.selectOption('#sortSong', '');
  await page.click('#bulkAll');
  assert.equal(await page.locator('#bulkCount').innerText(), `${(await countLine(page))[0]} selected`);
  await page.reload(); await page.waitForSelector('#sortList');
  await page.click('#tabSort'); await page.waitForSelector('#viewSort:not(.hidden)');
  assert.equal(await page.locator('#tfVoice').inputValue(), 'mine');
  assert.equal(await page.locator('#bulkCount').innerText(), 'None selected');
  o = await outcomes(page);
  assert.equal(Object.values(o).filter(r => r.outcome === 'trash').length, n - 2);
  pass('after a reload the filters and outcomes are kept and the selection is cleared');
  if (process.env.SHOT) { await page.click('#bulkAll'); await page.screenshot({path:process.env.SHOT}); }
  if (process.env.SHOT_GRAVE) { await page.click('#tabGraveyard'); await page.screenshot({path:process.env.SHOT_GRAVE}); }
  await ctx.close();

  // 10. Phone: filters and bulk bar fit, no sideways scroll.
  ({ctx, page} = await newPage(browser, 'phone', {viewport:{width:390, height:844}}));
  await page.goto(BASE + '/studio/?view=sort'); await page.waitForSelector('#sortList .card[data-stem]');
  assert.ok(await page.locator('#bulkAll').isVisible()); assert.ok(await page.locator('#tfVoice').isVisible());
  assert.deepEqual(await page.$$eval('#bulkBar [data-bulk]', bs => bs.map(b => b.disabled)), [true, true, true], 'no selection, no bulk action');
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(over <= 1, `horizontal overflow ${over}px`);
  if (process.env.SHOT_PHONE) await page.screenshot({path:process.env.SHOT_PHONE});
  pass('phone: filters and bulk bar visible, no sideways scroll');
  await ctx.close();

  // 11. The old Audio Board page runs Triage without any of this.
  ({ctx, page} = await newPage(browser, 'audio board', {viewport:{width:1280, height:900}}));
  await page.goto(BASE + '/audio/album/'); await page.waitForSelector('#tabSort');
  await page.click('#tabSort'); await page.waitForSelector('#sortList .card[data-stem]');
  assert.equal(await page.locator('#sortList [data-outcome]').count(), 0);
  assert.equal(await page.locator('#sortList .pick-box').count(), 0);
  assert.ok(await page.locator('#sortType').isVisible());
  pass('Audio Board Triage is unchanged: no outcome buttons or checkboxes, the type filter is still there');
  await ctx.close();
  await browser.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log('ALL PASS');
})().catch(err => { console.error(err); if (errors.length) console.error('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); });
