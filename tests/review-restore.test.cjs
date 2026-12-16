// Studio Board review backup restore: both lyrics and audio (take ratings).
// Pure Node, no browser:  node tests/review-restore.test.cjs
const assert = require('node:assert/strict');
globalThis.AlbumSync = require('../lyrics/sync.js');
globalThis.PlannerSync = require('../audio/album/planner-sync.js');
globalThis.StudioSync = require('../studio/studio-sync.js');
const Stores = require('../studio/stores.js');
const pass = m => console.log('PASS ' + m);

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const T3 = '33333333-3333-4333-8333-333333333333';
const T4 = '44444444-4444-4444-8444-444444444444';
const V1 = '2026-10-Cue-Rewrites/dearly-beloved_v01_Cue';
const V2 = '2026-10-Cue-Rewrites/dearly-beloved_v02_Cue';

const blankAudio = s => ({ratings:{}, tracklist:[], pick:{}, custom:{}, collections:{}, v:2, ...(s || {})});
function memStorage() {
  const m = new Map();
  return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => { m.set(k, String(v)); }};
}
function fakePlanner(initialAudio, {ok = true} = {}) {
  return {
    ok,
    audio: AlbumSync.prepare(blankAudio(initialAudio)),
    restoreAudio(incoming) {
      if (this.ok === false) return false;
      this.audio = AlbumSync.project(this.audio, AlbumSync.merge(this.audio._sync.records, incoming._sync.records), this.audio._sync.owner);
      return true;
    },
  };
}

// Build a source review backup containing both lyrics and take ratings.
const srcEmptyAudio = AlbumSync.prepare(blankAudio());
const srcAudio = AlbumSync.capture(srcEmptyAudio, {
  ...srcEmptyAudio,
  ratings: {
    [T1]: {score:0, note:'legacy zero', readiness:'rough', at:1000},
    [T2]: {score:null, note:'explicit blank', at:1000},
    [T3]: {score:8, readiness:'ready', at:1000},
  },
}, 'src-device', 1700000000000);
const srcPlanner = fakePlanner(srcAudio);
const srcStores = Stores.create({storage:memStorage(), planner:() => srcPlanner});
srcStores.setLyric(V1, {score:9, note:'hook hits', readiness:'ready'});
srcStores.setLyric(V2, {score:0, tags:['hook']});
const fullBackup = JSON.parse(JSON.stringify(srcStores.exportReview()));

// (a) Full backup restores both stores, keeps 0 and null distinct from missing, preserves IDs & revisions byte-for-byte.
{
  const storage = memStorage();
  const planner = fakePlanner();
  const stores = Stores.create({storage, planner:() => planner});
  const msg = stores.importLyric(fullBackup);
  assert.equal(msg, 'Review backup restored');
  assert.deepEqual(Object.keys(planner.audio.ratings).sort(), [T1, T2, T3].sort());
  assert.strictEqual(planner.audio.ratings[T1].score, 0);
  assert.equal(planner.audio.ratings[T1].note, 'legacy zero');
  assert.equal(planner.audio.ratings[T1].readiness, 'rough');
  assert.ok(Object.prototype.hasOwnProperty.call(planner.audio.ratings[T2], 'score'));
  assert.strictEqual(planner.audio.ratings[T2].score, null);
  assert.equal(planner.audio.ratings[T2].note, 'explicit blank');
  assert.strictEqual(planner.audio.ratings[T3].score, 8);
  assert.equal(planner.audio.ratings[T3].readiness, 'ready');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(planner.audio.ratings, T4), false);
  assert.equal(JSON.stringify(planner.audio._sync.records), JSON.stringify(fullBackup.audio._sync.records));
  assert.strictEqual(stores.lyric().ratings[V1].score, 9);
  assert.equal(stores.lyric().ratings[V1].note, 'hook hits');
  assert.strictEqual(stores.lyric().ratings[V2].score, 0);
  assert.deepEqual(stores.lyric().ratings[V2].tags, ['hook']);
  assert.equal(JSON.stringify(stores.lyric()._sync.records), JSON.stringify(fullBackup.lyrics._sync.records));
  pass('full backup restores lyrics and take ratings with exact IDs, 0/null/missing, and byte-identical revisions');
}

// (b) Lyric-only backup (audio null or absent) restores lyrics and returns the lyric-only message.
for (const variant of [{...fullBackup, audio:null}, {app:fullBackup.app, exported:fullBackup.exported, lyrics:fullBackup.lyrics}]) {
  const planner = fakePlanner();
  const stores = Stores.create({storage:memStorage(), planner:() => planner});
  const msg = stores.importLyric(variant);
  assert.equal(msg, 'Lyric-only backup restored (no take ratings in this file)');
  assert.strictEqual(stores.lyric().ratings[V1].score, 9);
  assert.deepEqual(planner.audio.ratings, {});
}
pass('lyric-only backup restores lyrics and reports lyric-only message');

// (c) Invalid audio section throws and leaves lyric store unchanged.
{
  const invalidAudios = [
    'not-an-object',
    [1, 2, 3],
    {_sync:{v:1, owner:null, records:{badkey:{kind:'rating', id:T1, field:'score', data:'5', rev:[1, 'd']}}}},
    {_sync:{v:99, owner:null, records:{}}},
  ];
  for (const badAudio of invalidAudios) {
    const storage = memStorage();
    const planner = fakePlanner();
    const stores = Stores.create({storage, planner:() => planner});
    stores.setLyric(V1, {score:4});
    const beforeLyric = JSON.stringify(stores.lyric());
    const beforeSaved = storage.getItem('grind.album.v1');
    assert.throws(() => stores.importLyric({...fullBackup, audio:badAudio}), /the backup's take ratings are invalid/);
    assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
    assert.equal(storage.getItem('grind.album.v1'), beforeSaved);
    assert.deepEqual(planner.audio.ratings, {});
  }
  pass('invalid audio section throws without modifying lyric or audio store');
}

// (d) Audio owner mismatch throws and leaves both stores unchanged.
{
  const storage = memStorage();
  const planner = fakePlanner({_sync:{v:1, owner:'uid-dest', records:{}}});
  const stores = Stores.create({storage, planner:() => planner});
  stores.setLyric(V1, {score:4});
  const beforeLyric = JSON.stringify(stores.lyric());
  const beforeAudio = JSON.stringify(planner.audio);
  const otherOwnerAudio = JSON.parse(JSON.stringify(fullBackup.audio));
  otherOwnerAudio._sync.owner = 'uid-other';
  assert.throws(() => stores.importLyric({...fullBackup, audio:otherOwnerAudio}), /that backup belongs to a different account/);
  assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
  assert.equal(JSON.stringify(planner.audio), beforeAudio);
  pass('audio owner mismatch throws without modifying either store');
}

// (e) Planner missing or lacking restoreAudio while audio is present throws and leaves lyric store unchanged.
for (const badPlanner of [() => null, () => ({audio:AlbumSync.prepare(blankAudio())})]) {
  const storage = memStorage();
  const stores = Stores.create({storage, planner:badPlanner});
  stores.setLyric(V1, {score:4});
  const beforeLyric = JSON.stringify(stores.lyric());
  assert.throws(() => stores.importLyric(fullBackup), /take ratings can't be restored until the board finishes loading/);
  assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
}
pass('missing planner throws without modifying lyric store');

// (f) restoreAudio returning false throws and leaves lyric store unchanged.
{
  const storage = memStorage();
  const planner = fakePlanner(null, {ok:false});
  const stores = Stores.create({storage, planner:() => planner});
  stores.setLyric(V1, {score:4});
  const beforeLyric = JSON.stringify(stores.lyric());
  const beforeAudio = JSON.stringify(planner.audio);
  assert.throws(() => stores.importLyric(fullBackup), /take ratings couldn't be saved on this device; nothing else was changed/);
  assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
  assert.equal(JSON.stringify(planner.audio), beforeAudio);
  pass('restoreAudio failure throws without modifying lyric store');
}
