/* S2G Blind Listening: score blind audio clips by opaque code, lock, then reveal the source.
   - The page only ever receives a batch manifest (codes and a SHA-256 commitment of the key file).
     The source key (Suno / Flow / local per code) is loaded by the owner only after the batch is locked,
     and must hash to the committed value.
   - Scores live in this browser only, under s2g.blind.v1.<scope>. Studio Desk ratings and every
     Firebase path are never read or written here.
   - Audio is the owner's local blind copies (files named by code), played full length from blob: URLs. */
'use strict';
(() => {
const $ = id => document.getElementById(id);
const esc = x => String(x).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
if (!window.s2gOwner?.ok() || window.top !== window.self) throw Error('Open the private board directly');

const METRICS = [['writing','Writing',30],['delivery','Delivery',30],['hook','Hook',20],['production','Production',20]];
const SOURCES = ['suno','flow','local'];
const SOURCE_NAME = {suno:'Suno', flow:'Flow Music', local:'Local'};
const TIE_POINTS = 5;                       // Design v2 proposal: a gap under 5 points is a practical tie.
const CODE = /^BL-\d{3,4}$/, BATCH_ID = /^[A-Za-z0-9._-]{1,64}$/, HEX64 = /^[a-f0-9]{64}$/;
const STORE_KEY = 's2g.blind.v1.' + s2gOwner.scope;

/* ---------- pure helpers (also used by tests through window.S2GBlind) ---------- */
function weighted(s) {
  if (!s || METRICS.some(([k]) => !Number.isInteger(s[k]))) return null;
  return Math.round(METRICS.reduce((sum, [k, , w]) => sum + s[k] * w, 0) / 100);
}
function exactKeys(obj, allowed, required) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const ks = Object.keys(obj);
  return ks.every(k => allowed.includes(k)) && required.every(k => ks.includes(k));
}
/* A manifest may carry nothing but codes. Any extra field (a source, a filename, a set) is refused,
   so a key accidentally merged into the manifest can never reach the page. */
function validateManifest(m) {
  const bad = why => { throw Error('Batch manifest refused: ' + why); };
  if (!exactKeys(m, ['format','id','title','keySha256','sessionSize','clips'], ['format','id','keySha256','clips'])) bad('unexpected or missing fields');
  if (m.format !== 's2g-blind-batch-v1') bad('format is not s2g-blind-batch-v1');
  if (!BATCH_ID.test(m.id)) bad('bad batch id');
  if (m.title !== undefined && (typeof m.title !== 'string' || m.title.length > 80)) bad('bad title');
  if (!HEX64.test(m.keySha256)) bad('keySha256 must be 64 lowercase hex characters');
  if (m.sessionSize !== undefined && !(Number.isInteger(m.sessionSize) && m.sessionSize >= 1 && m.sessionSize <= 100)) bad('bad sessionSize');
  if (!Array.isArray(m.clips) || !m.clips.length || m.clips.length > 300) bad('clips must be a list of 1 to 300');
  const seen = new Set();
  for (const c of m.clips) {
    if (!exactKeys(c, ['code'], ['code'])) bad('a clip carries fields other than its code');
    if (!CODE.test(c.code)) bad('bad clip code ' + String(c.code).slice(0, 12));
    if (seen.has(c.code)) bad('duplicate code ' + c.code);
    seen.add(c.code);
  }
  return {format: m.format, id: m.id, title: m.title || '', keySha256: m.keySha256, sessionSize: m.sessionSize || 10, clips: m.clips.map(c => ({code: c.code}))};
}
async function sha256Hex(buffer) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('');
}
/* The key is accepted only if its exact bytes hash to the manifest's commitment and it covers
   exactly the batch's codes. */
async function validateKey(buffer, manifest) {
  const bad = why => { throw Error('Source key refused: ' + why); };
  if (await sha256Hex(buffer) !== manifest.keySha256) bad('it does not match this batch (SHA-256 differs)');
  let k; try { k = JSON.parse(new TextDecoder().decode(buffer)); } catch { bad('not JSON'); }
  if (!exactKeys(k, ['format','batch','nonce','clips'], ['format','batch','nonce','clips'])) bad('unexpected or missing fields');
  if (k.format !== 's2g-blind-key-v1') bad('format is not s2g-blind-key-v1');
  if (k.batch !== manifest.id) bad('it is for batch ' + String(k.batch).slice(0, 64));
  if (typeof k.nonce !== 'string' || k.nonce.length < 16) bad('nonce too short');
  const codes = manifest.clips.map(c => c.code);
  if (!k.clips || typeof k.clips !== 'object' || Object.keys(k.clips).length !== codes.length || !codes.every(c => Object.hasOwn(k.clips, c))) bad('codes do not match the batch');
  const out = {};
  for (const c of codes) {
    const e = k.clips[c];
    if (!e || !SOURCES.includes(e.source) || typeof e.set !== 'string' || !e.set || e.set.length > 40) bad('bad entry for ' + c);
    out[c] = {source: e.source, set: e.set};   // only source and matched set are kept in the browser
  }
  return out;
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const sd = a => a.length < 2 ? 0 : Math.sqrt(a.reduce((s, x) => s + (x - mean(a)) ** 2, 0) / (a.length - 1));
const round1 = x => Math.round(x * 10) / 10;
/* Per-source summary, matched-set comparisons and a winner per metric.
   Clear win: leads the runner-up by TIE_POINTS+ on mean AND beats every other source in a majority
   of the matched sets where both appear. Otherwise "no clear winner". */
function analyze(scores, key) {
  const fields = [...METRICS.map(([k]) => k), 'overall'];
  const val = (code, f) => f === 'overall' ? weighted(scores[code]) : scores[code]?.[f];
  const present = SOURCES.filter(s => Object.values(key).some(e => e.source === s));
  const summary = {};
  for (const s of present) {
    const codes = Object.keys(key).filter(c => key[c].source === s);
    summary[s] = {n: codes.length};
    for (const f of fields) {
      const v = codes.map(c => val(c, f)).filter(Number.isFinite);
      summary[s][f] = v.length ? {mean: round1(mean(v)), sd: round1(sd(v)), min: Math.min(...v), max: Math.max(...v)} : null;
    }
  }
  const sets = {};
  for (const [code, e] of Object.entries(key)) ((sets[e.set] ||= {})[e.source] ||= []).push(code);
  const setMean = (codes, f) => { const v = codes.map(c => val(c, f)).filter(Number.isFinite); return v.length ? mean(v) : null; };
  const pairs = [];
  for (let i = 0; i < present.length; i++) for (let j = i + 1; j < present.length; j++) {
    const [a, b] = [present[i], present[j]];
    const rows = Object.keys(sets).sort().filter(set => sets[set][a] && sets[set][b]).map(set => ({set, a: setMean(sets[set][a], 'overall'), b: setMean(sets[set][b], 'overall')}));
    pairs.push({a, b, rows: rows.map(r => ({...r, a: round1(r.a), b: round1(r.b), delta: round1(r.a - r.b)}))});
  }
  const winners = {};
  for (const f of fields) {
    const ranked = present.filter(s => summary[s][f]).sort((x, y) => summary[y][f].mean - summary[x][f].mean);
    if (ranked.length < 2) { winners[f] = {winner: null, reason: 'needs two sources'}; continue; }
    const [lead, second] = ranked, gap = round1(summary[lead][f].mean - summary[second][f].mean);
    const majority = ranked.slice(1).every(o => {
      const shared = Object.values(sets).filter(g => g[lead] && g[o]);
      const wins = shared.filter(g => setMean(g[lead], f) > setMean(g[o], f)).length;
      return shared.length > 0 && wins * 2 > shared.length;
    });
    winners[f] = gap >= TIE_POINTS && majority ? {winner: lead, second, gap} : {winner: null, lead, second, gap, reason: gap < TIE_POINTS ? 'gap under ' + TIE_POINTS : 'no majority of matched sets'};
  }
  return {summary, pairs, winners, present};
}
window.S2GBlind = Object.freeze({weighted, validateManifest, validateKey, analyze, sha256Hex, STORE_KEY, METRICS, TIE_POINTS});

/* ---------- storage: this browser only ---------- */
function readStore() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (d && d.format === 's2g-blind-store-v1' && d.batches && typeof d.batches === 'object') return d;
  } catch {}
  return {format: 's2g-blind-store-v1', current: null, batches: {}};
}
let store = readStore();
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); return true; }
  catch { say('Could not save in this browser. Export your scores now.', true); return false; }
}
addEventListener('storage', e => { if (e.key === STORE_KEY) { store = readStore(); render(); } });

/* ---------- UI state ---------- */
const audio = new Map();       // code -> blob: URL, this page visit only
let currentCode = null, toastTimer;
function say(msg, err) { const t = $('toast'); t.textContent = msg; t.classList.toggle('err', !!err); t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 3200); }
const batch = () => store.batches[store.current] || null;
const isDone = (b, code) => weighted(b.scores[code]) !== null;
const doneCount = b => b.manifest.clips.filter(c => isDone(b, c.code)).length;

function render(keepClip) {
  const b = batch();
  const ids = Object.keys(store.batches);
  $('batchPick').hidden = ids.length < 2;
  $('batchPick').innerHTML = ids.map(id => `<option value="${esc(id)}"${id === store.current ? ' selected' : ''}>${esc(store.batches[id].manifest.title || id)}</option>`).join('');
  $('empty').hidden = !!b; $('board').hidden = !b;
  $('exportScores').disabled = $('loadAudio').disabled = !b;
  if (!b) { $('batchInfo').textContent = ''; return; }
  const codes = b.manifest.clips.map(c => c.code);
  if (!codes.includes(currentCode)) currentCode = codes.find(c => !isDone(b, c)) || codes[0];
  const n = doneCount(b);
  $('batchInfo').textContent = `${b.manifest.title || b.manifest.id} · ${codes.length} clips · audio ${codes.filter(c => audio.has(c)).length}/${codes.length}`;
  $('progress').textContent = b.key ? 'Revealed' : b.lockedAt ? 'Locked' : `Scored ${n}/${codes.length}`;
  const size = b.manifest.sessionSize;
  let html = '';
  codes.forEach((code, i) => {
    if (i % size === 0) html += `<div class="group tag">Session ${i / size + 1}</div>`;
    const s = b.scores[code], w = weighted(s), part = s ? METRICS.filter(([k]) => Number.isInteger(s[k])).length : 0;
    const state = w !== null ? `<span class="state done">${w}</span>` : `<span class="state">${part ? part + '/4' : '—'}</span>`;
    const src = b.key ? `<span class="src" data-source="${b.key[code].source}">${esc(SOURCE_NAME[b.key[code].source])}</span>` : '<span></span>';
    html += `<button class="clip${code === currentCode ? ' current' : ''}" data-code="${code}"><span class="mono">${code}</span><span class="dim">${audio.has(code) ? '♪' : 'no audio'}</span>${src}${state}</button>`;
  });
  $('clips').innerHTML = html;   // codes match CODE, sources come from SOURCES, titles and sets are escaped
  if (!keepClip) renderClip(b);
  renderLock(b);
  renderResults(b);
}

function renderClip(b) {
  const code = currentCode, s = b.scores[code] || {}, locked = !!b.lockedAt;
  $('code').textContent = code;
  $('code').dataset.code = code;
  const old = $('audioBox').querySelector('audio');
  if (!old || old.dataset.code !== code) {
    if (old) old.pause();
    $('audioBox').innerHTML = audio.has(code)
      ? `<audio controls preload="metadata" data-code="${code}" src="${audio.get(code)}"></audio>`
      : `<p class="dim" data-test="no-audio">Audio not loaded. Use <b>Load audio…</b> and pick the blind copies (named like <span class="mono">${code}.wav</span>).</p>`;
  }
  $('meters').innerHTML = METRICS.map(([k, label, w]) => {
    const v = Number.isInteger(s[k]) ? s[k] : null;
    return `<div class="metric"><label for="n-${k}">${label} <span class="dim">${w}%</span></label><input type="range" min="0" max="100" step="1" data-k="${k}" class="${v === null ? 'blank' : ''}" value="${v ?? 50}" ${locked ? 'disabled' : ''} aria-label="${label} slider"><input type="number" id="n-${k}" min="0" max="100" step="1" data-k="${k}" value="${v ?? ''}" placeholder="—" ${locked ? 'disabled' : ''}></div>`;
  }).join('');
  const w = weighted(s);
  $('overall').textContent = w === null ? '--' : w;
  if (document.activeElement !== $('note')) $('note').value = s.note || '';
  $('note').disabled = locked;
  const codes = b.manifest.clips.map(c => c.code), i = codes.indexOf(code);
  $('prev').disabled = i <= 0; $('next').disabled = i >= codes.length - 1;
}

function renderLock(b) {
  const total = b.manifest.clips.length, n = doneCount(b);
  if (b.key) { $('lockBar').innerHTML = `<span class="tag">Revealed</span><span class="dim">Locked ${new Date(b.lockedAt).toLocaleString()} · sources shown below</span>`; return; }
  if (b.lockedAt) {
    $('lockBar').innerHTML = `<span class="tag">Locked</span><span class="dim">Scores are final. Ask Switchboard for the source key file, then reveal.</span><span class="grow"></span><button id="reveal" class="hot">Reveal sources…</button>`;
    return;
  }
  $('lockBar').innerHTML = `<span class="dim">${n === total ? 'All clips scored.' : `${total - n} clip${total - n === 1 ? '' : 's'} still need all four scores.`} Sources stay hidden until you lock.</span><span class="grow"></span><button id="lock" class="hot" ${n === total ? '' : 'disabled'}>Lock scores</button>`;
}

function table(head, rows) {
  return `<div class="scrollx"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function renderResults(b) {
  const box = $('results');
  if (!b.key) { box.hidden = true; box.innerHTML = ''; return; }
  const a = analyze(b.scores, b.key), names = [...METRICS.map(m => m[1]), 'Overall'], fields = [...METRICS.map(m => m[0]), 'overall'];
  const cell = x => x ? `${x.mean} <small>±${x.sd} (${x.min}–${x.max})</small>` : '—';
  let html = '<h2>Per source · mean ± SD (range)</h2>' + table(['Source', 'Clips', ...names], a.present.map(s => [SOURCE_NAME[s], a.summary[s].n, ...fields.map(f => cell(a.summary[s][f]))]));
  html += '<h2>Winner per metric</h2>' + table(['Metric', 'Result'], fields.map((f, i) => {
    const w = a.winners[f];
    return [names[i], w.winner ? `<b data-winner="${f}">${SOURCE_NAME[w.winner]}</b> by ${w.gap} over ${SOURCE_NAME[w.second]}` : `<span class="tie" data-winner="${f}">No clear winner${w.lead ? ` (${SOURCE_NAME[w.lead]} leads ${SOURCE_NAME[w.second]} by ${w.gap}; ${w.reason})` : ''}</span>`];
  }));
  html += `<p class="dim">Rule (proposed in the design): a clear win needs a ${TIE_POINTS}+ point lead on mean and a majority of matched sets against each other source.</p>`;
  for (const p of a.pairs) html += `<h2>${SOURCE_NAME[p.a]} vs ${SOURCE_NAME[p.b]} · overall per matched set</h2>` + table(['Set', SOURCE_NAME[p.a], SOURCE_NAME[p.b], 'Δ'], p.rows.map(r => [esc(r.set), r.a, r.b, (r.delta > 0 ? '+' : '') + r.delta]));
  box.innerHTML = html; box.hidden = false;
}

/* ---------- actions ---------- */
function setScore(k, raw) {
  const b = batch(); if (!b || b.lockedAt) return;
  const s = b.scores[currentCode] ||= {};
  if (raw === '' || raw === null) delete s[k];
  else { const v = Math.round(Number(raw)); if (!Number.isFinite(v)) return; s[k] = Math.max(0, Math.min(100, v)); }
  if (!Object.keys(s).length) delete b.scores[currentCode];
  save();
}
$('meters').addEventListener('input', e => {
  const k = e.target.dataset.k; if (!k) return;
  setScore(k, e.target.value);
  const b = batch(), s = b.scores[currentCode] || {};
  const pair = [...$('meters').querySelectorAll(`[data-k="${k}"]`)];
  for (const el of pair) if (el !== e.target) el.value = Number.isInteger(s[k]) ? s[k] : (el.type === 'range' ? 50 : '');
  pair.find(el => el.type === 'range').classList.toggle('blank', !Number.isInteger(s[k]));
  const w = weighted(s); $('overall').textContent = w === null ? '--' : w;
});
$('meters').addEventListener('change', () => render(true));   // keep the inputs, so Tab moves to the next box
$('note').addEventListener('input', e => {
  const b = batch(); if (!b || b.lockedAt) return;
  const s = b.scores[currentCode] ||= {};
  if (e.target.value) s.note = e.target.value.slice(0, 2000); else delete s.note;
  if (!Object.keys(s).length) delete b.scores[currentCode];
  save();
});
function go(code) { currentCode = code; render(); }
$('clips').addEventListener('click', e => { const c = e.target.closest('[data-code]'); if (c) go(c.dataset.code); });
function step(d) { const b = batch(), codes = b.manifest.clips.map(c => c.code), i = codes.indexOf(currentCode) + d; if (codes[i]) go(codes[i]); }
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1);
$('batchPick').onchange = e => { store.current = e.target.value; currentCode = null; save(); render(); };

$('loadBatch').onclick = () => $('batchFile').click();
$('batchFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const m = validateManifest(JSON.parse(await f.text()));
    const had = store.batches[m.id];
    if (had && had.manifest.keySha256 !== m.keySha256) throw Error('A different batch with id ' + m.id + ' is already here. Export and remove it first.');
    if (!had) store.batches[m.id] = {manifest: m, scores: {}, lockedAt: null, key: null};
    store.current = m.id; currentCode = null;
    if (save()) say(had ? 'Batch already loaded; scores kept.' : `Loaded ${m.clips.length} clips.`);
    render();
  } catch (err) { say(err.message.startsWith('Batch') || err.message.startsWith('A different') ? err.message : 'Batch manifest refused: not valid JSON', true); }
};

$('loadAudio').onclick = () => $('audioFiles').click();
$('audioFiles').onchange = e => {
  const b = batch(); const files = [...e.target.files]; e.target.value = ''; if (!b) return;
  const codes = new Set(b.manifest.clips.map(c => c.code));
  let used = 0, ignored = 0;
  for (const f of files) {
    const stem = f.name.replace(/\.[^.]+$/, '').toUpperCase();
    if (!codes.has(stem)) { ignored++; continue; }     // non-code names are never shown
    if (audio.has(stem)) URL.revokeObjectURL(audio.get(stem));
    audio.set(stem, URL.createObjectURL(f)); used++;
  }
  $('audioBox').innerHTML = '';
  say(`Audio: ${used} clip${used === 1 ? '' : 's'} matched` + (ignored ? `, ${ignored} file${ignored === 1 ? '' : 's'} ignored (name is not a code in this batch)` : ''), !used);
  render();
};

$('lockBar').addEventListener('click', e => {
  const b = batch(); if (!b) return;
  if (e.target.id === 'lock') {
    if (doneCount(b) !== b.manifest.clips.length) return;
    if (!confirm('Lock all scores for this batch? They cannot be changed afterwards.')) return;
    b.lockedAt = Date.now(); save(); $('audioBox').querySelector('audio')?.pause(); say('Scores locked.'); render();
  }
  if (e.target.id === 'reveal' && b.lockedAt) $('keyFile').click();
});
$('keyFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; const b = batch(); if (!f || !b) return;
  if (!b.lockedAt) return say('Lock scores before revealing.', true);
  try { b.key = await validateKey(await f.arrayBuffer(), b.manifest); b.revealedAt = Date.now(); save(); say('Sources revealed.'); render(); }
  catch (err) { say(err.message, true); }
};

$('exportScores').onclick = () => {
  const b = batch(); if (!b) return;
  const out = {format: 's2g-blind-scores-v1', batch: b.manifest.id, keySha256: b.manifest.keySha256, weights: Object.fromEntries(METRICS.map(([k, , w]) => [k, w])),
    lockedAt: b.lockedAt ? new Date(b.lockedAt).toISOString() : null,
    clips: b.manifest.clips.map(({code}) => ({code, ...(b.scores[code] || {}), overall: weighted(b.scores[code]), ...(b.key ? b.key[code] : {})}))};
  const text = JSON.stringify(out, null, 2);
  window.__lastBlindExport = text;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
  a.download = `blind-scores-${b.manifest.id}${b.key ? '-revealed' : b.lockedAt ? '-locked' : ''}.json`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

addEventListener('keydown', e => {
  if (e.target.closest?.('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowDown' || e.key === 'j') { step(1); e.preventDefault(); }
  if (e.key === 'ArrowUp' || e.key === 'k') { step(-1); e.preventDefault(); }
  if (e.key === ' ') { const a = $('audioBox').querySelector('audio'); if (a) { a.paused ? a.play() : a.pause(); e.preventDefault(); } }
});

render();
window.s2gBoardReady = true;
})();
