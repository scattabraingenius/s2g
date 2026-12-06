// Studio Player mode, no browser:  node tests/studio-player.test.cjs
// Queue building, queue moves, the Delete tag + Undo round trip, and that a score lands in the same Audio Board ratings
// record the board's take cards read. Synthetic ids only.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
globalThis.AlbumSync = require('../lyrics/sync.js');
globalThis.PlannerSync = require('../audio/album/planner-sync.js');
globalThis.StudioSync = require('../studio/studio-sync.js');
const Stores = require('../studio/stores.js');
const C = require('../studio/player-core.js');
const ROOT = path.join(__dirname, '..');
const pass = m => console.log('PASS ' + m);
const id = n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const [A, B, Cc, D, E, F] = [1, 2, 3, 4, 5, 6].map(id);
const clone = v => JSON.parse(JSON.stringify(v));

// ---- queue building ----
{
  const plan = {albums:{debut:{name:'Album 1', order:[D, A, F], cut:[]}}, sessions:{s1:{name:'Night', members:[B, Cc, E, B]}},
    considered:{[E]:{added:1, del:true}, [F]:{added:1, delDone:5}}};
  const ratings = {[A]:{score:80}, [B]:{score:0}, [D]:{note:'no score yet'}};
  const data = {plan, ratings, known:s => s !== Cc, songTakes:() => [A, B, Cc, E], allTakes:() => [A, B, Cc, D, E, F]};
  assert.deepEqual(C.buildQueue({kind:'song', key:'x'}, data), [A, B], 'song: unknown, Delete-tagged and stems (known=false) are left out');
  assert.deepEqual(C.buildQueue({kind:'album', id:'debut'}, data), [D, A], 'album: tracklist order, deleted-on-Suno left out');
  assert.deepEqual(C.buildQueue({kind:'session', id:'s1'}, data), [B], 'session: members once each, minus unknown and tagged');
  assert.deepEqual(C.buildQueue({kind:'unscored'}, data), [D], 'unscored: a note without a score is still unscored; 0 is a score');
  assert.deepEqual(C.buildQueue({kind:'album', id:'nope'}, data), []);
  assert.deepEqual(C.buildQueue({kind:'suno-playlist'}, data), [], 'no other sources (no Suno playlist import)');
  assert.deepEqual(C.SOURCES, ['song', 'album', 'session', 'unscored', 'custom']);
  pass('queues build from a song, an album, a session and unscored takes, without tagged or deleted takes');
}

// ---- queue moves ----
{
  const q = C.createQueue([A, B, Cc], {start:B});
  assert.equal(C.current(q), B);
  assert.equal(C.next(q), Cc); assert.equal(C.next(q, {auto:true}), null, 'end of queue stops with repeat off');
  assert.equal(C.current(q), Cc);
  assert.equal(C.prev(q), B); assert.equal(C.prev(q), A); assert.equal(C.prev(q), A, 'previous at the start stays put');
  q.repeat = 'all'; assert.equal(C.prev(q), Cc, 'repeat all wraps backwards'); assert.equal(C.next(q, {auto:true}), A, 'and forwards');
  assert.equal(C.cycleRepeat(q), 'one'); assert.equal(C.next(q, {auto:true}), A, 'repeat one replays when the take ends');
  assert.equal(C.next(q), B, 'but Next still moves on');
  assert.equal(C.cycleRepeat(q), 'off');
  let seed = 7; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const big = C.createQueue([A, B, Cc, D, E, F], {start:Cc});
  C.setShuffle(big, true, rng);
  assert.equal(C.current(big), Cc, 'shuffle keeps the playing take');
  assert.deepEqual([...big.order].sort(), [0, 1, 2, 3, 4, 5]); assert.equal(big.order[0], 2);
  C.next(big); const now = C.current(big);
  C.setShuffle(big, false); assert.equal(C.current(big), now, 'shuffle off keeps the playing take too'); assert.deepEqual(big.order, [0, 1, 2, 3, 4, 5]);
  assert.equal(C.jump(big, F), F); assert.equal(C.jump(big, 'missing'), null);
  pass('next, previous, repeat off/all/one, shuffle and jump');
}

// A stand-in for the hosted planner with the same Delete and undo rules as audio/album/planner.js:
// toggleDelete snapshots the plan, sets considered[stem].del and takes the stem off every album tracklist; undo restores the snapshot.
function fakePlanner(plan, audio = {ratings:{}}) {
  let snap = null;
  const p = {state:plan, audio, calls:[],
    item:s => plan.considered[s] || {}, tagged:s => !!plan.considered[s]?.del && !plan.considered[s]?.delDone,
    rating:s => audio.ratings[s] || {},
    setRating(s, patch) { p.calls.push(['setRating', s, patch]); audio.ratings[s] = {...(audio.ratings[s] || {}), ...patch, at:Date.now()}; },
    toggleDelete(s) {
      p.calls.push(['toggleDelete', s]);
      const i = plan.considered[s] ||= {added:1}; snap = clone(plan);
      if (i.del) { delete i.del; return; }
      i.del = true; for (const a of Object.values(plan.albums)) a.order = a.order.filter(m => m !== s);
    },
    undo() { p.calls.push(['undo']); if (!snap) return; for (const k of Object.keys(plan)) delete plan[k]; Object.assign(plan, clone(snap)); snap = null; },
    save() { p.calls.push(['save']); },
  };
  return p;
}

// ---- Delete tag + Undo round trip ----
{
  const plan = {albums:{debut:{name:'Album 1', order:[A, B, Cc], cut:[]}}, sessions:{}, considered:{}};
  const before = clone(plan);
  const pl = fakePlanner(plan);
  const q = C.createQueue([A, B, Cc], {start:B, source:{kind:'album', id:'debut'}});
  const token = C.deleteTake(pl, q, B, {time:42.5, now:1000});
  assert.ok(token, 'tagging returns an undo token');
  assert.equal(plan.considered[B].del, true, 'the planner Delete tag is set (item.del)');
  assert.deepEqual(plan.albums.debut.order, [A, Cc], 'and, like the board, the take leaves the album tracklist');
  assert.deepEqual(q.items, [A, Cc]); assert.equal(token.saved.nextStem, Cc, 'skips to the next take');
  assert.equal(C.current(q), Cc);
  assert.deepEqual(pl.calls.map(c => c[0]), ['toggleDelete'], 'Delete only goes through planner.toggleDelete');
  assert.deepEqual(C.undoDelete(pl, q, token, {now:1000 + C.UNDO_MS + 1}), {ok:false, reason:'late'}, 'no undo after the window');
  const back = C.undoDelete(pl, q, token, {now:1000 + C.UNDO_MS - 1});
  assert.deepEqual(back, {ok:true, stem:B, time:42.5, resume:true, others:false, albumKept:null}, 'undo hands back the take and position to resume');
  assert.ok(!pl.calls.some(c => c[0] === 'undo'), 'never the planner\'s one-step undo');
  assert.equal(plan.considered[B].del, undefined, 'the Delete tag is gone');
  assert.deepEqual(plan.albums, before.albums, 'the album place is back');
  // planner.toggleDelete creates the take's planner record before its snapshot, so undo keeps {added} (the board's
  // own Delete button + Undo behaves the same way).
  assert.deepEqual(Object.keys(plan.considered[B]), ['added']);
  assert.deepEqual(q.items, [A, B, Cc]); assert.equal(C.current(q), B, 'the queue has the take back where it was, playing');
  assert.deepEqual(C.undoDelete(pl, q, token, {now:1001}), {ok:false, reason:'used'}, 'one undo per token');
  // The last take in the queue: nothing comes after it unless repeat all.
  const q2 = C.createQueue([A, B], {start:B}); const t2 = C.deleteTake(fakePlanner({albums:{}, sessions:{}, considered:{}}), q2, B, {now:1});
  assert.equal(t2.saved.nextStem, null);
  const q3 = C.createQueue([A, B], {start:B, repeat:'all'}); const t3 = C.deleteTake(fakePlanner({albums:{}, sessions:{}, considered:{}}), q3, B, {now:1});
  assert.equal(t3.saved.nextStem, A);
  // Already tagged or already deleted on Suno: nothing to do.
  const pl4 = fakePlanner({albums:{}, sessions:{}, considered:{[A]:{del:true}, [B]:{delDone:3}}});
  assert.equal(C.deleteTake(pl4, C.createQueue([A, B]), A), null); assert.equal(C.deleteTake(pl4, C.createQueue([A, B]), B), null);
  assert.equal(pl4.calls.length, 0);
  // Shuffled queues put the take back in the same play order.
  let seed = 3; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const q5 = C.createQueue([A, B, Cc, D, E], {start:A}); C.setShuffle(q5, true, rng); C.next(q5); C.next(q5);
  const order5 = q5.order.map(i => q5.items[i]), playing5 = C.current(q5);
  const pl5 = fakePlanner({albums:{}, sessions:{}, considered:{}}), t5 = C.deleteTake(pl5, q5, playing5, {now:1});
  C.undoDelete(pl5, q5, t5, {now:2});
  assert.deepEqual(q5.order.map(i => q5.items[i]), order5); assert.equal(C.current(q5), playing5);
  pass('Delete sets the planner Delete tag and skips; Undo restores the tag, album place, take and position');
}

// ---- Undo only reverses the player's own Delete (Tripwire PR #34 finding 2) ----
{
  // Player Delete C, then another planner action tags A (overwriting the planner's one-step undo), then player Undo.
  const plan = {albums:{debut:{name:'Album 1', order:[A, B, Cc], cut:[]}}, sessions:{}, considered:{}};
  const pl = fakePlanner(plan), q = C.createQueue([A, B, Cc, D], {start:Cc});
  const token = C.deleteTake(pl, q, Cc, {time:5, now:0});
  pl.toggleDelete(A);   // the competing board edit
  const res = C.undoDelete(pl, q, token, {now:1});
  assert.equal(res.ok, true); assert.equal(res.others, true, 'reports that another plan change happened');
  assert.equal(pl.tagged(Cc), false, 'C (the player\'s Delete) is restored');
  assert.equal(pl.tagged(A), true, 'A keeps its tag (the unrelated edit is preserved)');
  assert.ok(!pl.calls.some(c => c[0] === 'undo'), 'planner.undo is never called');
  assert.deepEqual(plan.albums.debut.order, [B], 'A left the album with its own tag; C stays off because that tracklist changed');
  assert.equal(res.albumKept, 'Album 1', 'and the player says C was not put back on that album');
  assert.deepEqual(q.items, [A, B, Cc, D]); assert.equal(C.current(q), Cc);

  // Album unchanged since: C goes back to its exact track number.
  const plan2 = {albums:{debut:{name:'Album 1', order:[A, Cc, B], cut:[]}}, sessions:{s:{name:'x', members:[D]}}, considered:{}};
  const pl2 = fakePlanner(plan2), t2 = C.deleteTake(pl2, null, Cc, {now:0});
  plan2.sessions.s.note = 'edited elsewhere';   // a plan change that does not touch the album
  const r2 = C.undoDelete(pl2, null, t2, {now:1});
  assert.deepEqual(plan2.albums.debut.order, [A, Cc, B]); assert.equal(r2.albumKept, null); assert.equal(r2.others, true);
  assert.equal(plan2.sessions.s.note, 'edited elsewhere'); assert.ok(pl2.calls.some(c => c[0] === 'save'));

  // Someone already took C's tag off (e.g. the board's own Undo or Cleanup): nothing else is touched.
  const plan3 = {albums:{}, sessions:{}, considered:{}}, pl3 = fakePlanner(plan3), t3 = C.deleteTake(pl3, null, Cc, {now:0});
  pl3.toggleDelete(Cc); pl3.toggleDelete(A); const n3 = pl3.calls.length;
  assert.equal(C.undoDelete(pl3, null, t3, {now:1}).ok, true);
  assert.equal(pl3.calls.length, n3, 'no write when the tag is already gone'); assert.equal(pl3.tagged(A), true);

  // Marked deleted on Suno meanwhile: refuse without writing.
  const plan4 = {albums:{}, sessions:{}, considered:{}}, pl4 = fakePlanner(plan4), t4 = C.deleteTake(pl4, null, Cc, {now:0});
  plan4.considered[Cc].delDone = 9; const n4 = pl4.calls.length;
  assert.deepEqual(C.undoDelete(pl4, null, t4, {now:1}), {ok:false, reason:'deleted'}); assert.equal(pl4.calls.length, n4);
  pass('player Undo reverses only its own Delete, keeps other edits, and refuses when the take was deleted on Suno');
}

// ---- Delete of a take that is no longer playing (sheet opened for A, queue moved on to B) ----
{
  const plan = {albums:{}, sessions:{}, considered:{}}, pl = fakePlanner(plan);
  const q = C.createQueue([A, B, Cc]); C.next(q, {auto:true});   // A ended, B plays
  const token = C.deleteTake(pl, q, A, {time:0, playing:false});
  assert.equal(pl.tagged(A), true); assert.equal(pl.tagged(B), false, 'B is not tagged');
  assert.equal(C.current(q), B, 'B keeps playing'); assert.deepEqual(q.items, [B, Cc]);
  C.next(q, {auto:true});   // B ends, C plays, then Undo
  const res = C.undoDelete(pl, q, token, {now:token.at + 1});
  assert.equal(res.resume, false, 'Undo does not interrupt playback for a take that was not playing');
  assert.deepEqual(q.items, [A, B, Cc]); assert.equal(C.current(q), Cc, 'the queue keeps its place (no rewind)');
  pass('Delete pinned to a take that is no longer playing tags that take and leaves playback alone');
}

// ---- score writes go where the board reads them ----
{
  const store = {}, storage = {getItem:k => (k in store ? store[k] : null), setItem:(k, v) => { store[k] = String(v); }, removeItem:k => { delete store[k]; }};
  const pl = fakePlanner({albums:{}, sessions:{}, considered:{}});
  const stores = Stores.create({storage, firebase:null, planner:() => pl});
  const takeRating = stem => stores.audio().ratings?.[stem] || {};   // studio/app.js's own reader, copied below as a check
  assert.deepEqual(C.scoreTake(pl, A, '87.4'), {changed:true, value:87});
  assert.equal(takeRating(A).score, 87, 'the board reads the player\'s score');
  assert.deepEqual(pl.calls.at(-1), ['setRating', A, {score:87}], 'through planner.setRating with the take card\'s patch');
  assert.deepEqual(C.scoreTake(pl, A, '87'), {changed:false, value:87}, 'same score: no write');
  assert.deepEqual(C.scoreTake(pl, A, '150'), {changed:true, value:100}); assert.deepEqual(C.scoreTake(pl, A, '-3'), {changed:true, value:0});
  assert.deepEqual(C.scoreTake(pl, A, 'abc'), {changed:false, value:0}, 'not a number: unchanged');
  assert.deepEqual(C.scoreTake(pl, A, ''), {changed:true, value:null}, 'empty clears, like the card');
  assert.equal(C.noteTake(pl, A, 'hook lands'), true); assert.equal(takeRating(A).note, 'hook lands'); assert.equal(C.noteTake(pl, A, 'hook lands'), false);
  // Tie the check to the real code: the board reads stores.audio().ratings, stores.audio() is the planner's audio store
  // (grind.audio.v1), and the take card's score box writes setRating(stem, {score:n}).
  const app = fs.readFileSync(path.join(ROOT, 'studio/app.js'), 'utf8'), planner = fs.readFileSync(path.join(ROOT, 'audio/album/planner.js'), 'utf8');
  const storesSrc = fs.readFileSync(path.join(ROOT, 'studio/stores.js'), 'utf8');
  const has = (src, re, msg) => assert.ok(re.test(src), msg);   // no source dump on failure
  has(app, /const takeRating = stem => stores\.audio\(\)\.ratings\?\.\[stem\] \|\| \{\};/, 'board reads stores.audio().ratings');
  has(storesSrc, /audio:\(\) => planner\(\)\?\.audio/, 'stores.audio() is the planner audio store');
  has(planner, /const AUDIO_KEY = "grind\.audio\.v1";/, 'planner audio store key');
  has(planner, /function commitScore[\s\S]*?setRating\(stem, \{score:n\}\);/, 'take card score box writes setRating(stem, {score:n})');
  const exported = /window\.PlannerApp = \{([\s\S]*?)\n\};/.exec(planner)[1];
  for (const fn of ['setRating', 'rating', 'placeTake', 'toggleDelete', 'save', 'tagged', 'item']) has(exported, new RegExp(`\\b${fn}\\b`), 'PlannerApp exports ' + fn);
  pass('a player score goes through planner.setRating into the Audio Board ratings the take cards read');
}

// ---- guard rails in the player code ----
{
  const ui = fs.readFileSync(path.join(ROOT, 'studio/player-mode.js'), 'utf8'), core = fs.readFileSync(path.join(ROOT, 'studio/player-core.js'), 'utf8');
  const transport = /<div class="pm-transport">([\s\S]*?)<\/div>/.exec(ui)[1];
  assert.doesNotMatch(transport, /delete/i, 'Delete is not in the transport row');
  assert.deepEqual([...transport.matchAll(/data-pm="([a-z-]+)"/g)].map(m => m[1]), ['shuffle', 'prev', 'play', 'next', 'repeat']);
  const swipe = /const endPress = e => \{([\s\S]*?)\n    \};/.exec(ui)[1];
  assert.doesNotMatch(swipe, /delete|tagDelete/i, 'no swipe maps to Delete'); assert.match(swipe, /go\(dx < 0 \? 1 : -1\)/);
  assert.equal((ui.match(/(?<!function )tagDelete\(\)/g) || []).length, 1, 'Delete runs from one place: the ⋯ sheet button');
  assert.match(ui, /if \(act === "delete"\) return tagDelete\(\);/);
  assert.equal((ui.match(/data-pm="delete"/g) || []).length, 1, 'one Delete button, in the ⋯ / long-press sheet');
  assert.match(/function openMoreSheet[\s\S]*?\n    \}/.exec(ui)[0], /data-pm="delete"/);
  for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto']) assert.match(ui, new RegExp(`setHandler\\("${a}"`), 'Media Session handler ' + a);
  assert.match(ui, /audio\.addEventListener\("ended"/, 'the queue advances on ended');
  // The one allowed use: the Load next (timer) switch reads/writes root.localStorage under studioPlayer.loadNextTimer (see its own test below).
  assert.equal((ui.match(/localStorage/g) || []).length, 1, 'one localStorage use in the UI: the Load next (timer) switch'); assert.match(ui, /C\.loadNextPref\(\(\(\) => \{ try \{ return root\.localStorage;/);
  for (const src of [ui.replace('root.localStorage', ''), core]) { assert.doesNotMatch(src, /localStorage|firebase|fetch\(|XMLHttpRequest/, 'no direct storage, sync or network'); assert.doesNotMatch(src, /api\.suno|studio-api/i); }
  pass('Delete is not on the transport row or a swipe; Media Session handlers and ended are wired; no direct storage');
}

// ---- unscored batch size ----
{
  const takes = Array.from({length:60}, (_, i) => 'take-' + i);
  const ratings = {'take-1':{score:70}, 'take-2':{score:0}};   // two scored (0 counts as scored)
  const data = {plan:{}, ratings, allTakes:() => takes};
  const ids = src => C.buildQueue(src, data);
  assert.deepEqual(C.BATCH_SIZES, [10, 20, 50, 'all']); assert.equal(C.DEFAULT_BATCH, 20);
  assert.equal(ids({kind:'unscored'}).length, 20, 'no batch given: default 20');
  assert.equal(ids({kind:'unscored', batch:10}).length, 10);
  assert.equal(ids({kind:'unscored', batch:50}).length, 50);
  assert.equal(ids({kind:'unscored', batch:'all'}).length, 58, 'all = every unscored take (60 minus 2 scored)');
  assert.equal(ids({kind:'unscored', batch:'7'}).length, 20, 'an unknown size falls back to the default');
  assert.equal(ids({kind:'unscored', batch:'10'}).length, 10, 'a size that came back from a data attribute as text still works');
  assert.deepEqual(ids({kind:'unscored', batch:10}), ['take-0', 'take-3', 'take-4', 'take-5', 'take-6', 'take-7', 'take-8', 'take-9', 'take-10', 'take-11'], 'the NEXT unscored takes in list order, skipping scored ones');
  assert.equal(C.buildQueue({kind:'unscored', batch:50}, {...data, allTakes:() => takes.slice(0, 5)}).length, 3, 'fewer unscored than the batch: just those');
  assert.equal(C.buildQueue({kind:'song', key:'x', batch:2}, {...data, songTakes:() => takes.slice(0, 5)}).length, 5, 'batch only applies to Unscored');
  // Repeat all loops only the batch.
  const q = C.createQueue(ids({kind:'unscored', batch:10}), {repeat:'all'});
  const seen = []; for (let i = 0; i < 25; i++) { seen.push(C.current(q)); C.next(q, {auto:true}); }
  assert.equal(new Set(seen).size, 10, 'repeat all cycles through the 10-take batch and never reaches take 11+');
  assert.equal(seen[10], seen[0], 'and wraps to the first');
  const sh = C.createQueue(ids({kind:'unscored', batch:10}), {repeat:'all', shuffle:true, rng:() => 0.3});
  const seen2 = new Set(); for (let i = 0; i < 40; i++) { seen2.add(C.current(sh)); C.next(sh, {auto:true}); }
  assert.equal(seen2.size, 10, 'shuffle + repeat all stays inside the batch');
  pass('Unscored batch: 10 / 20 / 50 / all, default 20, next unscored in order, repeat all loops only the batch');
}

// ---- custom queue ----
{
  let list = [];
  let r = C.customAdd(list, A); assert.deepEqual([r.list, r.added], [[A], true]); list = r.list;
  r = C.customAdd(list, B); list = r.list; r = C.customAdd(list, Cc); list = r.list;
  r = C.customAdd(list, A); assert.equal(r.added, false, 'adding twice is a no-op'); assert.deepEqual(list, [A, B, Cc]);
  assert.equal(C.customAdd(list, '').added, false, 'an empty id is not added');
  const data = {plan:{considered:{[Cc]:{added:1, del:true}}}, ratings:{}, known:s => s !== D, custom:() => [A, D, Cc, B, A]};
  assert.deepEqual(C.buildQueue({kind:'custom'}, data), [A, B], 'custom keeps add order, once each, minus unknown and Delete-tagged');
  assert.deepEqual(C.buildQueue({kind:'custom'}, {plan:{}}), [], 'no custom list: empty');
  r = C.customRemove(list, B); assert.deepEqual([r.list, r.removed], [[A, Cc], true]); assert.deepEqual(list, [A, B, Cc], 'remove does not change the old list');
  assert.equal(C.customRemove(list, D).removed, false);
  assert.deepEqual(C.customClear(), []);
  assert.deepEqual(C.buildQueue({kind:'custom'}, {plan:{}, custom:() => C.customClear()}), []);

  // a running custom queue with shuffle + repeat all: add joins the end, remove takes one out, nothing is lost or repeated early
  const q = C.createQueue([A, B, Cc], {source:{kind:'custom'}, repeat:'all', shuffle:true, rng:() => 0.5});
  assert.equal(C.append(q, D), true); assert.equal(C.append(q, D), false, 'append is once only');
  assert.equal(q.items.length, 4); assert.equal(q.order.length, 4); assert.equal(q.order[q.order.length - 1], 3, 'the new take is last in play order');
  const cycle = []; for (let i = 0; i < 4; i++) { cycle.push(C.current(q)); C.next(q, {auto:true}); }
  assert.deepEqual([...cycle].sort(), [A, B, Cc, D].sort(), 'one full cycle plays all four once');
  assert.equal(C.current(q), cycle[0], 'repeat all wraps back');
  const saved = C.remove(q, B);
  assert.equal(q.items.length, 3); const cycle2 = []; for (let i = 0; i < 3; i++) { cycle2.push(C.current(q)); C.next(q, {auto:true}); }
  assert.deepEqual([...cycle2].sort(), [A, Cc, D].sort(), 'after Remove the queue cycles without it');
  C.setShuffle(q, false); assert.deepEqual(q.items, [A, Cc, D]);
  C.restore(q, saved, {resume:false}); assert.equal(q.items.length, 4);
  // the queue left empty
  const one = C.createQueue([A], {repeat:'all'}); const gone = C.remove(one, A); assert.equal(gone.nextStem, null); assert.equal(C.current(one), null);
  pass('Custom queue: add (no duplicates), remove, clear, play order with shuffle + repeat all, append to a running queue');
}

// ---- Load next timer, fake clock ----
{
  const clock = {t:0, timers:[], hiddenNow:false};
  const fake = {now:() => clock.t, setTimer:(fn, ms) => { const h = {fn, at:clock.t + ms}; clock.timers.push(h); return h; }, clearTimer:h => { clock.timers = clock.timers.filter(x => x !== h); }};
  const advance = ms => { const end = clock.t + ms; for (;;) { const due = clock.timers.filter(h => h.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; clock.timers = clock.timers.filter(h => h !== due); clock.t = due.at; due.fn(); } clock.t = end; };
  const mk = () => { clock.t = 0; clock.timers = []; clock.hiddenNow = false; const fired = []; const ln = C.createLoadNext({...fake, hidden:() => clock.hiddenNow, onFire:s => fired.push(s)}); return {ln, fired}; };

  let {ln, fired} = mk();
  assert.equal(C.LOAD_NEXT_GRACE_MS, 3000);
  assert.equal(ln.start(A, 120), true);
  advance(122999); assert.deepEqual(fired, [], 'not before duration + 3 s');
  advance(1); assert.deepEqual(fired, [A], 'fires at duration + 3 s');
  advance(600000); assert.deepEqual(fired, [A], 'only once'); assert.equal(ln.active, false);

  ({ln, fired} = mk());
  assert.equal(ln.start(A, 0), false, 'unknown length: no timer'); assert.equal(ln.start(A, NaN), false); assert.equal(ln.start(A, undefined), false);
  advance(1e7); assert.deepEqual(fired, []);

  // paused does not advance
  ({ln, fired} = mk()); ln.start(A, 100);
  advance(50000); ln.pause(); assert.equal(ln.paused, true);
  advance(1e6); assert.deepEqual(fired, [], 'paused: never fires');
  assert.equal(ln.remainingMs(), 53000, 'and the 50 s already counted are kept');
  ln.resume(); advance(52999); assert.deepEqual(fired, []); advance(1); assert.deepEqual(fired, [A], 'resumes with the time that was left');

  // hidden does not advance, and does not start
  ({ln, fired} = mk()); ln.start(A, 100);
  advance(10000); ln.setHidden(true);
  advance(1e6); assert.deepEqual(fired, [], 'hidden: never fires');
  assert.equal(ln.remainingMs(), 93000);
  ln.setHidden(false); advance(92999); assert.deepEqual(fired, []); advance(1); assert.deepEqual(fired, [A], 'back visible: only the visible time counts');

  ({ln, fired} = mk()); clock.hiddenNow = true; ln = C.createLoadNext({...fake, hidden:() => clock.hiddenNow, onFire:s => fired.push(s)});
  ln.start(A, 10); assert.equal(clock.timers.length, 0, 'a timer started while hidden is not armed');
  advance(1e6); assert.deepEqual(fired, []);
  ln.setHidden(false); advance(12999); assert.deepEqual(fired, []); advance(1); assert.deepEqual(fired, [A], 'starts counting when the page becomes visible');

  // paused while hidden stays paused when visible again
  ({ln, fired} = mk()); ln.start(A, 10); ln.pause(); ln.setHidden(true); ln.setHidden(false); advance(1e6);
  assert.deepEqual(fired, [], 'visible again but still paused: no fire'); ln.resume(); advance(13000); assert.deepEqual(fired, [A]);

  // a new start replaces the old take's timer; cancel stops it
  ({ln, fired} = mk()); ln.start(A, 10); advance(5000); ln.start(B, 10); advance(12999); assert.deepEqual(fired, []); advance(1); assert.deepEqual(fired, [B], 'the second take only');
  ({ln, fired} = mk()); ln.start(A, 10); ln.cancel(); advance(1e6); assert.deepEqual(fired, [], 'cancel'); assert.equal(clock.timers.length, 0);
  ({ln, fired} = mk()); ln.start(A, 10); ln.pause(); ln.start(B, 10); assert.equal(ln.paused, false, 'a new take starts un-paused'); advance(13000); assert.deepEqual(fired, [B]);

  // wired to a queue: the fire loads the next take, wraps with repeat all
  const q = C.createQueue([A, B], {repeat:'all'}); const order = [];
  ({ln, fired} = mk()); ln = C.createLoadNext({...fake, onFire:() => { order.push(C.next(q, {auto:true})); ln.start(C.current(q), 10); }}); ln.start(A, 10);
  advance(13000 * 3); assert.deepEqual(order, [B, A, B], 'each take moves on to the next, and wraps with repeat all');
  pass('Load next: fires at duration + 3 s; paused and hidden time do not count; no start while hidden; once only');
}

// ---- Load next (timer) switch: off means nothing advances by itself; the choice persists ----
{
  const clock = {t:0, timers:[]};
  const fake = {now:() => clock.t, setTimer:(fn, ms) => { const h = {fn, at:clock.t + ms}; clock.timers.push(h); return h; }, clearTimer:h => { clock.timers = clock.timers.filter(x => x !== h); }};
  const advance = ms => { const end = clock.t + ms; for (;;) { const due = clock.timers.filter(h => h.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; clock.timers = clock.timers.filter(h => h !== due); clock.t = due.at; due.fn(); } clock.t = end; };
  const mem = () => { const m = new Map(); return {getItem:k => m.has(k) ? m.get(k) : null, setItem:(k, v) => m.set(k, String(v)), keys:() => [...m.keys()]}; };
  const store = mem();
  assert.equal(C.LOAD_NEXT_PREF_KEY, 'studioPlayer.loadNextTimer');
  assert.equal(C.loadNextPref(store).get(), true, 'default is on');
  const fired = []; const pref = C.loadNextPref(store);
  const ln = C.createLoadNext({...fake, enabled:() => pref.get(), onFire:s => fired.push(s)});
  pref.set(false);
  assert.equal(ln.start(A, 10), false, 'off: no timer is set'); assert.equal(clock.timers.length, 0);
  advance(1e7); assert.deepEqual(fired, [], 'off: nothing advances on the fake clock');
  assert.equal(C.loadNextPref(store).get(), false, 'a fresh reader (page reload) sees it off');
  pref.set(true); assert.equal(C.loadNextPref(store).get(), true, 'and on again');
  assert.equal(ln.start(A, 10), true); advance(13000); assert.deepEqual(fired, [A], 'on: fires as before');
  assert.deepEqual(store.keys(), ['studioPlayer.loadNextTimer'], 'only the one studioPlayer.* key is written');
  // storage that throws (private mode) falls back to on and does not break
  const bad = {getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }};
  assert.equal(C.loadNextPref(bad).get(), true); C.loadNextPref(bad).set(false); assert.equal(C.loadNextPref(null).get(), true);
  // the switch is in the queue sheet with the honest label, and only localStorage under studioPlayer.* is used
  const ui = fs.readFileSync(path.join(ROOT, 'studio/player-mode.js'), 'utf8'), core = fs.readFileSync(path.join(ROOT, 'studio/player-core.js'), 'utf8');
  assert.match(ui, /Load next \(timer\)/); assert.match(ui, /does not know about pauses or seeks inside Suno's player/);
  assert.match(ui, /data-load-next/); assert.match(ui, /enabled:\(\) => loadPref\.get\(\)/); assert.match(core, /"studioPlayer\.loadNextTimer"/);
  pass('Load next (timer) switch: default on, off sets no timer and nothing advances, choice persists in studioPlayer.loadNextTimer');
}

// ---- Load next wording, no iframe scripting, session-only queue ----
{
  const ui = fs.readFileSync(path.join(ROOT, 'studio/player-mode.js'), 'utf8'), app = fs.readFileSync(path.join(ROOT, 'studio/app.js'), 'utf8');
  assert.match(ui, /Load next/); assert.doesNotMatch(ui + app, /autoplay|auto-play/i, 'never labelled autoplay');
  assert.doesNotMatch(ui, /contentWindow|contentDocument|postMessage/, 'nothing is scripted inside the Suno iframe');
  assert.match(ui, /NotAllowedError/); assert.match(ui, /Tap to resume/); assert.match(ui, /Tap Play/);
  assert.match(ui, /doc\.hidden/, 'visibility is checked');
  assert.match(ui, /audio\.addEventListener\("ended"/, 'direct and attached audio still advance on ended');
  assert.match(app, /sessionStorage/); assert.doesNotMatch(app, /localStorage\.setItem\(QUEUE_KEY/);
  pass('Load next wording, NotAllowedError "Tap to resume", visibility check, no iframe scripting, session-only queue storage');
}
