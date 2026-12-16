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
  return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }};
}
function fakePlanner(initialAudio, {ok = true, storage = memStorage()} = {}) {
  return {
    ok,
    storage,
    audio: AlbumSync.prepare(blankAudio(initialAudio)),
    restoreAudio(incoming) {
      if (this.ok === false) return false;
      const res = Stores.restoreAudio({audio: this.audio, incoming, storage: this.storage, key: 'grind.audio.v1', AlbumSync});
      if (!res.ok) return false;
      this.audio = res.audio;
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

// (g) Local tombstone newer than backup's record stays deleted after restore (C-03).
{
  const withoutT3 = {...srcAudio, ratings: {[T1]: srcAudio.ratings[T1], [T2]: srcAudio.ratings[T2]}};
  const destAudio = AlbumSync.capture(srcAudio, withoutT3, 'dest-device', 1800000000000);
  const planner = fakePlanner(destAudio);
  const stores = Stores.create({storage: memStorage(), planner: () => planner});
  const msg = stores.importLyric(fullBackup);
  assert.equal(msg, 'Review backup restored');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(planner.audio.ratings, T3), false);
  const tomb = planner.audio._sync.records[AlbumSync.keyOf('rating', T3, 'score')];
  assert.strictEqual(tomb.deleted, true);
  assert.equal(tomb.rev[0], 1800000000000);
  assert.strictEqual(planner.audio.ratings[T1].score, 0);
  pass('local tombstone newer than backup record stays deleted after restore');
}

// (h) Invalid legacy-format audio (collection with non-string name) is rejected with nothing written.
{
  const storage = memStorage();
  const plannerStorage = memStorage();
  const planner = fakePlanner(null, {storage: plannerStorage});
  const stores = Stores.create({storage, planner: () => planner});
  stores.setLyric(V1, {score: 4});
  const beforeLyric = JSON.stringify(stores.lyric());
  const beforeSaved = storage.getItem('grind.album.v1');
  const badLegacyAudio = {
    ratings: {[T1]: {score: 7, at: 1000}},
    collections: {c1: {name: 123, created: 1, members: [T1]}},
  };
  assert.throws(() => stores.importLyric({...fullBackup, audio: badLegacyAudio}), /the backup's take ratings are invalid/);
  assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
  assert.equal(storage.getItem('grind.album.v1'), beforeSaved);
  assert.strictEqual(plannerStorage.getItem('grind.audio.v1'), null);
  assert.deepEqual(planner.audio.ratings, {});
  pass('invalid legacy-format audio is rejected with nothing written');
}

// (i) Storage whose second setItem throws: Stores.restoreAudio returns ok:false and both keys keep pre-restore values.
{
  const key = 'grind.audio.v1';
  const acctKey = key + '.account.uid-1';
  const initialAudio = AlbumSync.prepare({...blankAudio(), _sync:{v:1, owner:'uid-1', records:{}}});
  const ownedIncoming = JSON.parse(JSON.stringify(fullBackup.audio));
  ownedIncoming._sync.owner = 'uid-1';
  for (const hadAcct of [true, false]) {
    const base = memStorage();
    const origMain = JSON.stringify(initialAudio);
    const origAcct = hadAcct ? JSON.stringify({...initialAudio, ratings:{[T4]:{score:3}}}) : null;
    base.setItem(key, origMain);
    if (hadAcct) base.setItem(acctKey, origAcct);
    let writes = 0;
    const flaky = {
      getItem: k => base.getItem(k),
      removeItem: k => base.removeItem(k),
      setItem: (k, v) => {
        writes++;
        if (writes === 2) throw new Error('QuotaExceededError');
        base.setItem(k, v);
      },
    };
    const res = Stores.restoreAudio({audio: initialAudio, incoming: ownedIncoming, storage: flaky, key, AlbumSync});
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.audio, initialAudio);
    assert.equal(base.getItem(key), origMain);
    assert.strictEqual(base.getItem(acctKey), origAcct);
  }
  pass('second setItem failure returns ok:false and restores both storage keys');
}

// (j) Signed-out device refuses owned backups (audio and lyric); signed-out backup into signed-in device stays allowed.
{
  const storage = memStorage();
  const planner = fakePlanner();
  const stores = Stores.create({storage, planner: () => planner});
  stores.setLyric(V1, {score: 4});
  const beforeLyric = JSON.stringify(stores.lyric());
  const beforeAudio = JSON.stringify(planner.audio);
  const ownedAudio = JSON.parse(JSON.stringify(fullBackup.audio));
  ownedAudio._sync.owner = 'uid-owner';
  assert.throws(() => stores.importLyric({...fullBackup, audio: ownedAudio}), /sign in with the account that made this backup and wait for it to sync, then restore/);
  assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
  assert.equal(JSON.stringify(planner.audio), beforeAudio);
  const ownedLyrics = JSON.parse(JSON.stringify(fullBackup.lyrics));
  ownedLyrics._sync.owner = 'uid-owner';
  assert.throws(() => stores.importLyric({...fullBackup, lyrics: ownedLyrics, audio: null}), /sign in with the account that made this backup and wait for it to sync, then restore/);
  assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
  assert.equal(JSON.stringify(planner.audio), beforeAudio);
  const signedInStorage = memStorage();
  signedInStorage.setItem('grind.album.v1', JSON.stringify(AlbumSync.prepare({...blankAudio(), _sync:{v:1, owner:'uid-signed-in', records:{}}})));
  const signedInPlanner = fakePlanner({_sync:{v:1, owner:'uid-signed-in', records:{}}});
  const signedInStores = Stores.create({storage: signedInStorage, planner: () => signedInPlanner});
  assert.equal(signedInStores.importLyric(fullBackup), 'Review backup restored');
  assert.strictEqual(signedInPlanner.audio.ratings[T1].score, 0);
  assert.strictEqual(signedInPlanner.audio._sync.owner, 'uid-signed-in');
  assert.strictEqual(signedInStores.lyric().ratings[V1].score, 9);
  assert.strictEqual(signedInStores.lyric()._sync.owner, 'uid-signed-in');
  pass('signed-out device refuses owned backups; signed-out backup into signed-in device allowed');
}

// (k) Records written to the audio key by another tab survive the restore.
{
  const plannerStorage = memStorage();
  const planner = fakePlanner(null, {storage: plannerStorage});
  const tabBase = AlbumSync.prepare(blankAudio());
  const otherTabAudio = AlbumSync.capture(tabBase, {
    ...tabBase,
    ratings: {[T4]: {score: 10, note: 'from other tab', at: 2000}},
  }, 'other-tab-device', 1750000000000);
  plannerStorage.setItem('grind.audio.v1', JSON.stringify(otherTabAudio));
  const stores = Stores.create({storage: memStorage(), planner: () => planner});
  assert.equal(stores.importLyric(fullBackup), 'Review backup restored');
  assert.strictEqual(planner.audio.ratings[T4].score, 10);
  assert.equal(planner.audio.ratings[T4].note, 'from other tab');
  assert.strictEqual(planner.audio.ratings[T1].score, 0);
  assert.strictEqual(planner.audio.ratings[T3].score, 8);
  const persisted = JSON.parse(plannerStorage.getItem('grind.audio.v1'));
  assert.strictEqual(persisted.ratings[T4].score, 10);
  assert.strictEqual(persisted.ratings[T1].score, 0);
  pass('records written to audio key by another tab survive restore');
}

// (l) Invalid old-format lyrics (collection with non-string name) are rejected with nothing written to either store.
{
  const storage = memStorage();
  const plannerStorage = memStorage();
  const planner = fakePlanner(null, {storage: plannerStorage});
  const stores = Stores.create({storage, planner: () => planner});
  stores.setLyric(V1, {score: 4});
  const beforeLyric = JSON.stringify(stores.lyric());
  const beforeSaved = storage.getItem('grind.album.v1');
  const badLegacyLyrics = {
    ratings: {[V1]: {score: 9, at: 1000}},
    collections: {c1: {name: 123, created: 1, members: [V1]}},
  };
  assert.throws(() => stores.importLyric({...fullBackup, lyrics: badLegacyLyrics}), /the backup's lyrics are invalid/);
  assert.equal(JSON.stringify(stores.lyric()), beforeLyric);
  assert.equal(storage.getItem('grind.album.v1'), beforeSaved);
  assert.strictEqual(plannerStorage.getItem('grind.audio.v1'), null);
  assert.deepEqual(planner.audio.ratings, {});
  pass('invalid old-format lyrics are rejected with nothing written to either store');
}

// (m) Lyric save failure on a full backup reports that take ratings were restored but lyrics could not be saved.
{
  const base = memStorage();
  const plannerStorage = memStorage();
  const planner = fakePlanner(null, {storage: plannerStorage});
  let failLyricSave = false;
  const flakyLyricStorage = {
    getItem: k => base.getItem(k),
    removeItem: k => base.removeItem(k),
    setItem: (k, v) => {
      if (failLyricSave && k === 'grind.album.v1') throw new Error('QuotaExceededError');
      base.setItem(k, v);
    },
  };
  const statuses = [];
  const stores = Stores.create({storage: flakyLyricStorage, planner: () => planner, onStatus: (who, text, failed) => statuses.push({who, text, failed})});
  failLyricSave = true;
  const msg = stores.importLyric(fullBackup);
  assert.equal(msg, "Take ratings restored; lyrics couldn't be saved on this device");
  assert.strictEqual(planner.audio.ratings[T1].score, 0);
  assert.ok(plannerStorage.getItem('grind.audio.v1'));
  assert.ok(statuses.some(s => s.who === 'lyric' && s.failed));
  pass('lyric save failure gives the take-ratings-restored / lyrics-not-saved message');
}
