// Restoring a lyric review backup: revision rules, safety checks and interruption. Synthetic data only.
// node --test tests/review-restore.test.cjs. Drafted by Cold Read (agy gemini-4-neon-medium).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
// Adapter: black-box tests were written against restore(backup, {read, write}, lib).
const lib = require('../lyrics/sync.js');
const restore = (backup, stores) => {
  const wrap = s => ({current:() => s.read(), saved:() => s.read(), write:next => s.write(next)});
  return lib.restoreReview(backup, {lyrics:wrap(stores.lyrics), audio:wrap(stores.audio)});
};

class Crash extends Error {
  constructor(message) {
    super(message);
    this.name = 'Crash';
  }
}

function makeState(owner = 'me') {
  const base = lib.prepare({
    ratings: {},
    custom: {},
    tracklist: [],
    collections: {},
    pick: {},
  });
  base._sync.owner = owner;
  return base;
}

function editState(before, mutate, device, now) {
  const next = structuredClone(before);
  mutate(next);
  const captured = lib.capture(before, next, device, now);
  return lib.project(captured, captured._sync.records, captured._sync.owner);
}

function makeBackup(lyrics, audio, overrides = {}) {
  return {
    app: 'lyric-review-backup',
    exported: 1700000000000,
    lyrics,
    audio,
    ...overrides,
  };
}

function seedMap(lyricsState, audioState, { lyricsKey = 'lyrics', audioKey = 'audio' } = {}) {
  const map = new Map();
  if (lyricsState != null) {
    const json = JSON.stringify(lyricsState);
    const owner = lyricsState._sync && lyricsState._sync.owner;
    if (owner != null) map.set(`${lyricsKey}.account.${owner}`, json);
    map.set(lyricsKey, json);
  }
  if (audioState != null) {
    const json = JSON.stringify(audioState);
    const owner = audioState._sync && audioState._sync.owner;
    if (owner != null) map.set(`${audioKey}.account.${owner}`, json);
    map.set(audioKey, json);
  }
  return map;
}

function createStorage(map = new Map(), options = {}) {
  const calls = [];
  let setItemCount = 0;
  let crashed = false;

  return {
    map,
    calls,
    get setItemCount() {
      return setItemCount;
    },
    get crashed() {
      return crashed;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      setItemCount += 1;
      if (options.onSetItem) {
        options.onSetItem({ key, value, count: setItemCount, map });
      }
      if (options.crashMode === 'before' && setItemCount === options.crashAt) {
        crashed = true;
        throw new Crash(`Crash before setItem #${setItemCount} (${key})`);
      }
      if (options.drop && options.drop(key, setItemCount)) {
        calls.push({ key, dropped: true });
        return;
      }
      map.set(key, String(value));
      calls.push({ key, dropped: false });
      if (options.crashMode === 'after' && setItemCount === options.crashAt) {
        crashed = true;
        throw new Crash(`Crash after setItem #${setItemCount} (${key})`);
      }
    },
  };
}

function createStores(storage, { lyricsKey = 'lyrics', audioKey = 'audio' } = {}) {
  function makeStore(key) {
    return {
      read() {
        const raw = storage.getItem(key);
        return raw == null ? null : JSON.parse(raw);
      },
      write(state) {
        const json = JSON.stringify(state);
        const owner = state && state._sync && state._sync.owner;
        if (owner != null) {
          storage.setItem(`${key}.account.${owner}`, json);
        }
        storage.setItem(key, json);
      },
    };
  }
  return {
    lyrics: makeStore(lyricsKey),
    audio: makeStore(audioKey),
  };
}

function quotaError() {
  const err = new Error('The quota has been exceeded.');
  err.name = 'QuotaExceededError';
  return err;
}

test('restores a missing score on both lyrics and audio', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 8 };
  }, 'devA', 1000);
  const backupAudio = editState(localAudio, s => {
    s.ratings.A1 = { score: 6 };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);
  const result = restore(makeBackup(backupLyrics, backupAudio), stores, lib);

  assert.deepEqual(result, {
    audioIncluded: true,
    audio: { restored: 1, keptDeleted: 0 },
    lyrics: { restored: 1, keptDeleted: 0 },
  });
  assert.equal(stores.lyrics.read().ratings.T1.score, 8);
  assert.equal(stores.audio.read().ratings.A1.score, 6);
});

test('restores falsy scores 0 and null accurately', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T0 = { score: 0 };
    s.ratings.TN = { score: null };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);
  const result = restore(makeBackup(backupLyrics, localAudio), stores, lib);

  assert.deepEqual(result.lyrics, { restored: 2, keptDeleted: 0 });
  const saved = stores.lyrics.read();
  assert.equal(saved.ratings.T0.score, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(saved.ratings.TN, 'score'), true);
  assert.equal(saved.ratings.TN.score, null);
});

test('deleted score newer than backup stays deleted even after a second restore', () => {
  const base = makeState('me');
  const backupLyrics = editState(base, s => {
    s.ratings.T1 = { score: 7 };
  }, 'devA', 1000);
  const localLyrics = editState(backupLyrics, s => {
    delete s.ratings.T1.score;
  }, 'devA', 2000);
  const emptyAudio = makeState('me');
  const backup = makeBackup(backupLyrics, emptyAudio);

  const storage = createStorage(seedMap(localLyrics, emptyAudio));
  const stores = createStores(storage);

  const first = restore(backup, stores, lib);
  assert.deepEqual(first.lyrics, { restored: 0, keptDeleted: 1 });
  assert.equal(stores.lyrics.read().ratings.T1, undefined);

  const second = restore(backup, stores, lib);
  assert.deepEqual(second.lyrics, { restored: 0, keptDeleted: 1 });
  assert.equal(stores.lyrics.read().ratings.T1, undefined);
});

test('deletion older than backup score is replaced', () => {
  const base = makeState('me');
  const initial = editState(base, s => {
    s.ratings.T1 = { score: 5 };
  }, 'devA', 1000);
  const localLyrics = editState(initial, s => {
    delete s.ratings.T1.score;
  }, 'devA', 2000);
  const backupLyrics = editState(base, s => {
    s.ratings.T1 = { score: 9 };
  }, 'devB', 3000);
  const emptyAudio = makeState('me');

  const storage = createStorage(seedMap(localLyrics, emptyAudio));
  const stores = createStores(storage);
  const result = restore(makeBackup(backupLyrics, emptyAudio), stores, lib);

  assert.deepEqual(result.lyrics, { restored: 1, keptDeleted: 0 });
  assert.equal(stores.lyrics.read().ratings.T1.score, 9);
});

test('whole-take deletion newer than backup stays deleted and older whole-take deletion is replaced', () => {
  const base = makeState('me');
  const backupLyrics = editState(base, s => {
    s.ratings.T1 = { score: 8, note: 'draft', status: 'keep' };
  }, 'devA', 1000);
  const localLyrics = editState(backupLyrics, s => {
    delete s.ratings.T1;
  }, 'devA', 2000);
  const emptyAudio = makeState('me');

  const storage = createStorage(seedMap(localLyrics, emptyAudio));
  const stores = createStores(storage);

  const res1 = restore(makeBackup(backupLyrics, emptyAudio), stores, lib);
  assert.deepEqual(res1.lyrics, { restored: 0, keptDeleted: 3 });
  assert.equal(stores.lyrics.read().ratings.T1, undefined);

  const newerBackupLyrics = editState(base, s => {
    s.ratings.T1 = { score: 9, note: 'revived' };
  }, 'devB', 3000);
  const res2 = restore(makeBackup(newerBackupLyrics, emptyAudio), stores, lib);
  assert.deepEqual(res2.lyrics, { restored: 2, keptDeleted: 0 });
  const saved = stores.lyrics.read();
  assert.equal(saved.ratings.T1.score, 9);
  assert.equal(saved.ratings.T1.note, 'revived');
  assert.equal(saved.ratings.T1.status, undefined);
});

test('newer local score wins over older backup score', () => {
  const base = makeState('me');
  const backupLyrics = editState(base, s => {
    s.ratings.T1 = { score: 4 };
  }, 'devA', 1000);
  const localLyrics = editState(base, s => {
    s.ratings.T1 = { score: 9 };
  }, 'devB', 2000);
  const emptyAudio = makeState('me');

  const storage = createStorage(seedMap(localLyrics, emptyAudio));
  const stores = createStores(storage);
  const result = restore(makeBackup(backupLyrics, emptyAudio), stores, lib);

  assert.deepEqual(result.lyrics, { restored: 0, keptDeleted: 0 });
  assert.equal(stores.lyrics.read().ratings.T1.score, 9);
});

test('same-millisecond revision ties are order-independent', () => {
  const base = makeState('me');
  const stateA = editState(base, s => {
    s.ratings.T1 = { score: 3 };
  }, 'devA', 5000);
  const stateB = editState(base, s => {
    s.ratings.T1 = { score: 8 };
  }, 'devB', 5000);
  const emptyAudio = makeState('me');

  const storageAB = createStorage(seedMap(stateA, emptyAudio));
  const storesAB = createStores(storageAB);
  restore(makeBackup(stateB, emptyAudio), storesAB, lib);

  const storageBA = createStorage(seedMap(stateB, emptyAudio));
  const storesBA = createStores(storageBA);
  restore(makeBackup(stateA, emptyAudio), storesBA, lib);

  const finalAB = storesAB.lyrics.read();
  const finalBA = storesBA.lyrics.read();
  assert.equal(lib.sameRecords(finalAB._sync.records, finalBA._sync.records), true);
  assert.equal(finalAB.ratings.T1.score, finalBA.ratings.T1.score);
});

test('undated legacy backup without _sync cannot revive a local deletion', () => {
  const base = makeState('me');
  const rated = editState(base, s => {
    s.ratings.T1 = { score: 7 };
  }, 'devA', 1000);
  const localLyrics = editState(rated, s => {
    delete s.ratings.T1.score;
  }, 'devA', 2000);
  const emptyAudio = makeState('me');

  const legacyLyrics = {
    ratings: { T1: { score: 7 }, T2: { score: 5 } },
    custom: {},
    tracklist: [],
    collections: {},
    pick: {},
  };

  const storage = createStorage(seedMap(localLyrics, emptyAudio));
  const stores = createStores(storage);
  const result = restore(makeBackup(legacyLyrics, null), stores, lib);

  assert.equal(result.audioIncluded, false);
  assert.deepEqual(result.lyrics, { restored: 1, keptDeleted: 1 });
  const saved = stores.lyrics.read();
  assert.equal(saved.ratings.T1, undefined);
  assert.equal(saved.ratings.T2.score, 5);
});

test('repeating the same restore is idempotent', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 7, note: 'solid' };
  }, 'devA', 1000);
  const backupAudio = editState(localAudio, s => {
    s.ratings.A1 = { score: 9 };
  }, 'devA', 1000);
  const backup = makeBackup(backupLyrics, backupAudio);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);

  const first = restore(backup, stores, lib);
  assert.deepEqual(first, {
    audioIncluded: true,
    audio: { restored: 1, keptDeleted: 0 },
    lyrics: { restored: 2, keptDeleted: 0 },
  });
  const afterFirstLyrics = stores.lyrics.read();
  const afterFirstAudio = stores.audio.read();

  const second = restore(backup, stores, lib);
  assert.deepEqual(second, {
    audioIncluded: true,
    audio: { restored: 0, keptDeleted: 0 },
    lyrics: { restored: 0, keptDeleted: 0 },
  });
  assert.equal(lib.sameRecords(stores.lyrics.read()._sync.records, afterFirstLyrics._sync.records), true);
  assert.equal(lib.sameRecords(stores.audio.read()._sync.records, afterFirstAudio._sync.records), true);
});

test('other fields such as note and other takes remain untouched', () => {
  const base = makeState('me');
  const localLyrics = editState(base, s => {
    s.ratings.T1 = { score: 4, note: 'keep this note' };
    s.ratings.T2 = { score: 10, note: 'other take' };
  }, 'devA', 1000);
  const backupLyrics = editState(base, s => {
    s.ratings.T1 = { score: 8 };
  }, 'devB', 2000);
  const emptyAudio = makeState('me');

  const storage = createStorage(seedMap(localLyrics, emptyAudio));
  const stores = createStores(storage);
  restore(makeBackup(backupLyrics, emptyAudio), stores, lib);

  const saved = stores.lyrics.read();
  assert.equal(saved.ratings.T1.score, 8);
  assert.equal(saved.ratings.T1.note, 'keep this note');
  assert.equal(saved.ratings.T2.score, 10);
  assert.equal(saved.ratings.T2.note, 'other take');
});

test('writes audio before lyrics', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 6 };
  }, 'devA', 1000);
  const backupAudio = editState(localAudio, s => {
    s.ratings.A1 = { score: 8 };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);
  restore(makeBackup(backupLyrics, backupAudio), stores, lib);

  const keys = storage.calls.map(c => c.key);
  const lastAudioIndex = Math.max(keys.lastIndexOf('audio'), keys.lastIndexOf('audio.account.me'));
  const firstLyricsIndex = Math.min(
    ...['lyrics', 'lyrics.account.me'].map(k => keys.indexOf(k)).filter(i => i >= 0)
  );
  assert.ok(lastAudioIndex >= 0, 'expected audio writes');
  assert.ok(firstLyricsIndex >= 0, 'expected lyrics writes');
  assert.ok(lastAudioIndex < firstLyricsIndex, `expected audio writes before lyrics, got ${JSON.stringify(keys)}`);
});

test('returns exact per-rating-field counts across mixed scenarios and ignores non-rating records in counts', () => {
  const base = makeState('me');
  const shared = editState(base, s => {
    s.ratings.SAME = { score: 5 };
    s.ratings.DEL_NEWER = { score: 6 };
    s.ratings.DEL_OLDER = { score: 4 };
    s.ratings.LOCAL_NEWER = { score: 3 };
    s.ratings.BACKUP_NEWER = { score: 2 };
  }, 'devA', 1000);

  let localLyrics = editState(shared, s => {
    delete s.ratings.DEL_OLDER.score;
  }, 'devA', 1500);
  localLyrics = editState(localLyrics, s => {
    delete s.ratings.DEL_NEWER.score;
    s.ratings.LOCAL_NEWER.score = 9;
  }, 'devA', 3000);

  const backupLyrics = editState(shared, s => {
    s.ratings.MISSING = { score: 7, note: 'hi' };
    s.ratings.DEL_OLDER.score = 8;
    s.ratings.BACKUP_NEWER.score = 10;
    s.tracklist = ['T1', 'T2'];
  }, 'devB', 2000);

  const localAudio = editState(base, s => {
    s.ratings.A_DEL = { score: 5 };
  }, 'devA', 1000);
  const localAudioDeleted = editState(localAudio, s => {
    delete s.ratings.A_DEL.score;
  }, 'devA', 3000);
  const backupAudio = editState(localAudio, s => {
    s.ratings.A_NEW = { score: 9 };
  }, 'devB', 2000);

  const storage = createStorage(seedMap(localLyrics, localAudioDeleted));
  const stores = createStores(storage);
  const result = restore(makeBackup(backupLyrics, backupAudio), stores, lib);

  // Lyrics: MISSING.score (+1), MISSING.note (+1), DEL_OLDER.score (+1), BACKUP_NEWER.score (+1) => restored 4
  //         DEL_NEWER.score => keptDeleted 1; SAME, LOCAL_NEWER, tracklist => 0
  // Audio: A_NEW.score => restored 1; A_DEL.score => keptDeleted 1
  assert.deepEqual(result, {
    audioIncluded: true,
    audio: { restored: 1, keptDeleted: 1 },
    lyrics: { restored: 4, keptDeleted: 1 },
  });
  assert.deepEqual(stores.lyrics.read().tracklist, ['T1', 'T2']);
});

test('audio null or omitted restores lyrics only with audioIncluded false and zero audio writes', () => {
  const localLyrics = makeState('me');
  const localAudio = editState(makeState('me'), s => {
    s.ratings.A1 = { score: 5 };
  }, 'devA', 1000);
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 8 };
  }, 'devA', 2000);

  const storage1 = createStorage(seedMap(localLyrics, localAudio));
  const stores1 = createStores(storage1);
  const resNull = restore(makeBackup(backupLyrics, null), stores1, lib);

  assert.equal(resNull.audioIncluded, false);
  assert.equal(resNull.audio, undefined);
  assert.deepEqual(resNull.lyrics, { restored: 1, keptDeleted: 0 });
  assert.equal(storage1.calls.some(c => c.key.startsWith('audio')), false);
  assert.equal(stores1.lyrics.read().ratings.T1.score, 8);
  assert.equal(stores1.audio.read().ratings.A1.score, 5);

  const storage2 = createStorage(seedMap(localLyrics, localAudio));
  const stores2 = createStores(storage2);
  const backupWithoutAudio = { app: 'lyric-review-backup', exported: 1700000000000, lyrics: backupLyrics };
  const resOmitted = restore(backupWithoutAudio, stores2, lib);

  assert.equal(resOmitted.audioIncluded, false);
  assert.equal(resOmitted.audio, undefined);
  assert.deepEqual(resOmitted.lyrics, { restored: 1, keptDeleted: 0 });
  assert.equal(storage2.calls.some(c => c.key.startsWith('audio')), false);
});

test('unowned backup (owner null) is allowed onto owned stores', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(makeState(null), s => {
    s.ratings.T1 = { score: 7 };
  }, 'devA', 1000);
  const backupAudio = editState(makeState(null), s => {
    s.ratings.A1 = { score: 6 };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);
  const result = restore(makeBackup(backupLyrics, backupAudio), stores, lib);

  assert.deepEqual(result, {
    audioIncluded: true,
    audio: { restored: 1, keptDeleted: 0 },
    lyrics: { restored: 1, keptDeleted: 0 },
  });
  assert.equal(stores.lyrics.read()._sync.owner, 'me');
  assert.equal(stores.audio.read()._sync.owner, 'me');
  assert.equal(stores.lyrics.read().ratings.T1.score, 7);
  assert.equal(stores.audio.read().ratings.A1.score, 6);
});

test('owner mismatch on lyrics side throws with zero writes', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(makeState('other-user'), s => {
    s.ratings.T1 = { score: 7 };
  }, 'devA', 1000);
  const backupAudio = editState(makeState('me'), s => {
    s.ratings.A1 = { score: 6 };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);

  assert.throws(() => restore(makeBackup(backupLyrics, backupAudio), stores, lib));
  assert.equal(storage.setItemCount, 0);
});

test('owner mismatch on audio side throws with zero writes', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(makeState('me'), s => {
    s.ratings.T1 = { score: 7 };
  }, 'devA', 1000);
  const backupAudio = editState(makeState('other-user'), s => {
    s.ratings.A1 = { score: 6 };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);

  assert.throws(() => restore(makeBackup(backupLyrics, backupAudio), stores, lib));
  assert.equal(storage.setItemCount, 0);
});

test('owner-bound backup onto signed-out store throws with zero writes', () => {
  const backupLyrics = editState(makeState('me'), s => {
    s.ratings.T1 = { score: 7 };
  }, 'devA', 1000);
  const backupAudio = editState(makeState('me'), s => {
    s.ratings.A1 = { score: 6 };
  }, 'devA', 1000);
  const backup = makeBackup(backupLyrics, backupAudio);

  // Lyrics signed out
  const storage1 = createStorage(seedMap(makeState(null), makeState('me')));
  assert.throws(() => restore(backup, createStores(storage1), lib));
  assert.equal(storage1.setItemCount, 0);

  // Audio signed out
  const storage2 = createStorage(seedMap(makeState('me'), makeState(null)));
  assert.throws(() => restore(backup, createStores(storage2), lib));
  assert.equal(storage2.setItemCount, 0);

  // Both signed out
  const storage3 = createStorage(seedMap(makeState(null), makeState(null)));
  assert.throws(() => restore(backup, createStores(storage3), lib));
  assert.equal(storage3.setItemCount, 0);
});

test('bad backup app identifier throws with zero writes', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 7 };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);

  assert.throws(() => restore(makeBackup(backupLyrics, localAudio, { app: 'wrong-app' }), stores, lib));
  assert.equal(storage.setItemCount, 0);
});

test('malformed record in backup lyrics throws with zero writes', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = makeState('me');
  backupLyrics._sync.records.not_a_valid_key = {
    kind: 'rating',
    id: 'T1',
    field: 'score',
    data: '8',
    rev: [1000, 'devA'],
  };
  const backupAudio = editState(localAudio, s => {
    s.ratings.A1 = { score: 6 };
  }, 'devA', 1000);

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);

  assert.throws(() => restore(makeBackup(backupLyrics, backupAudio), stores, lib));
  assert.equal(storage.setItemCount, 0);
});

test('malformed record in backup audio throws with zero writes', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 8 };
  }, 'devA', 1000);
  const backupAudio = makeState('me');
  backupAudio._sync.records[lib.keyOf('rating', 'A1', 'score')] = {
    kind: 'rating',
    id: 'A1',
    field: 'score',
    data: '{invalid-json',
    rev: [1000, 'devA'],
  };

  const storage = createStorage(seedMap(localLyrics, localAudio));
  const stores = createStores(storage);

  assert.throws(() => restore(makeBackup(backupLyrics, backupAudio), stores, lib));
  assert.equal(storage.setItemCount, 0);
});

test('malformed record in local store throws with zero writes', () => {
  const badLocalLyrics = makeState('me');
  badLocalLyrics._sync.records.corrupt = {
    kind: 'rating',
    id: 'T1',
    field: 'score',
    data: '5',
    rev: [1000, 'devA'],
  };
  const goodAudio = makeState('me');
  const backupLyrics = editState(makeState('me'), s => {
    s.ratings.T1 = { score: 8 };
  }, 'devA', 2000);

  const storage1 = createStorage(seedMap(badLocalLyrics, goodAudio));
  assert.throws(() => restore(makeBackup(backupLyrics, goodAudio), createStores(storage1), lib));
  assert.equal(storage1.setItemCount, 0);

  const badLocalAudio = makeState('me');
  badLocalAudio._sync.records.corrupt = {
    kind: 'rating',
    id: 'A1',
    field: 'score',
    data: '5',
    rev: [1000, 'devA'],
  };
  const storage2 = createStorage(seedMap(makeState('me'), badLocalAudio));
  assert.throws(() => restore(makeBackup(backupLyrics, goodAudio), createStores(storage2), lib));
  assert.equal(storage2.setItemCount, 0);
});

test('write throwing quota error reports what was restored and allows safe retry', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 8 };
  }, 'devA', 1000);
  const backupAudio = editState(localAudio, s => {
    s.ratings.A1 = { score: 7 };
  }, 'devA', 1000);
  const backup = makeBackup(backupLyrics, backupAudio);

  // Quota error during audio write: lyrics untouched
  const map1 = seedMap(localLyrics, localAudio);
  const storage1 = createStorage(map1, {
    onSetItem({ key }) {
      if (key === 'audio') throw quotaError();
    },
  });
  assert.throws(() => restore(backup, createStores(storage1), lib));
  assert.equal(storage1.calls.some(c => c.key.startsWith('lyrics')), false);

  // Quota error during lyrics write after audio succeeded: mentions audio, retry completes safely
  const map2 = seedMap(localLyrics, localAudio);
  const storage2 = createStorage(map2, {
    onSetItem({ key }) {
      if (key === 'lyrics') throw quotaError();
    },
  });
  assert.throws(
    () => restore(backup, createStores(storage2), lib),
    err => err instanceof Error && /Take scores restored/.test(err.message)
  );

  const retryStores = createStores(createStorage(map2));
  assert.equal(retryStores.audio.read().ratings.A1.score, 7);
  const retryResult = restore(backup, retryStores, lib);
  assert.deepEqual(retryResult, {
    audioIncluded: true,
    audio: { restored: 0, keptDeleted: 0 },
    lyrics: { restored: 1, keptDeleted: 0 },
  });
  assert.equal(retryStores.lyrics.read().ratings.T1.score, 8);
  assert.equal(retryStores.audio.read().ratings.A1.score, 7);
});

test('write silently dropping throws, reports what was restored, and allows safe retry', () => {
  const localLyrics = makeState('me');
  const localAudio = makeState('me');
  const backupLyrics = editState(localLyrics, s => {
    s.ratings.T1 = { score: 8 };
  }, 'devA', 1000);
  const backupAudio = editState(localAudio, s => {
    s.ratings.A1 = { score: 7 };
  }, 'devA', 1000);
  const backup = makeBackup(backupLyrics, backupAudio);

  // Audio write silently dropped: throws and never writes lyrics
  const map1 = seedMap(localLyrics, localAudio);
  const storage1 = createStorage(map1, {
    drop: key => key === 'audio',
  });
  assert.throws(() => restore(backup, createStores(storage1), lib));
  assert.equal(storage1.calls.some(c => c.key.startsWith('lyrics')), false);

  // Lyrics write silently dropped after audio succeeded: mentions audio, retry completes safely
  const map2 = seedMap(localLyrics, localAudio);
  const storage2 = createStorage(map2, {
    drop: key => key === 'lyrics',
  });
  assert.throws(
    () => restore(backup, createStores(storage2), lib),
    err => err instanceof Error && /Take scores restored/.test(err.message)
  );

  const retryStores = createStores(createStorage(map2));
  const retryResult = restore(backup, retryStores, lib);
  assert.deepEqual(retryResult, {
    audioIncluded: true,
    audio: { restored: 0, keptDeleted: 0 },
    lyrics: { restored: 1, keptDeleted: 0 },
  });
  assert.equal(retryStores.lyrics.read().ratings.T1.score, 8);
  assert.equal(retryStores.audio.read().ratings.A1.score, 7);
});

test('inputs are never mutated on success or failure', () => {
  const localLyrics = editState(makeState('me'), s => {
    s.ratings.T1 = { score: 4, note: 'local' };
  }, 'devA', 1000);
  const localAudio = makeState('me');
  const backupLyrics = editState(makeState('me'), s => {
    s.ratings.T1 = { score: 9 };
    s.ratings.T2 = { score: 6 };
  }, 'devB', 2000);
  const backupAudio = editState(makeState('me'), s => {
    s.ratings.A1 = { score: 5 };
  }, 'devB', 2000);

  const backup = makeBackup(backupLyrics, backupAudio);
  const backupSnapshot = structuredClone(backup);
  const storage = createStorage(seedMap(localLyrics, localAudio));
  restore(backup, createStores(storage), lib);
  assert.deepEqual(backup, backupSnapshot);

  const badBackup = makeBackup(editState(makeState('other'), s => {
    s.ratings.T1 = { score: 1 };
  }, 'devC', 3000), backupAudio);
  const badSnapshot = structuredClone(badBackup);
  assert.throws(() => restore(badBackup, createStores(storage), lib));
  assert.deepEqual(badBackup, badSnapshot);
});

test('crash BEFORE every Nth setItem recovers on restart to match uninterrupted run', () => {
  const base = makeState('me');
  const sharedLyrics = editState(base, s => {
    s.ratings.T1 = { score: 5, note: 'keep' };
    s.ratings.T2 = { score: 4 };
  }, 'devA', 1000);
  const localLyrics = editState(sharedLyrics, s => {
    delete s.ratings.T2.score;
  }, 'devA', 2000);
  const backupLyrics = editState(sharedLyrics, s => {
    s.ratings.T1.score = 9;
    s.ratings.T3 = { score: 0 };
  }, 'devB', 3000);

  const localAudio = editState(base, s => {
    s.ratings.A1 = { score: 3 };
  }, 'devA', 1000);
  const backupAudio = editState(base, s => {
    s.ratings.A1 = { score: 8 };
    s.ratings.A2 = { score: null };
  }, 'devB', 2000);

  const backup = makeBackup(backupLyrics, backupAudio);
  const initialMap = seedMap(localLyrics, localAudio);

  const baselineStorage = createStorage(new Map(initialMap));
  const baselineStores = createStores(baselineStorage);
  restore(backup, baselineStores, lib);
  const totalSetItems = baselineStorage.setItemCount;
  const expectedLyrics = baselineStores.lyrics.read();
  const expectedAudio = baselineStores.audio.read();
  assert.ok(totalSetItems >= 4, `expected at least 4 setItem calls, got ${totalSetItems}`);

  for (let n = 1; n <= totalSetItems; n += 1) {
    const liveMap = new Map(initialMap);
    const crashingStorage = createStorage(liveMap, { crashMode: 'before', crashAt: n });
    const crashingStores = createStores(crashingStorage);

    assert.throws(() => restore(backup, crashingStores, lib), `expected throw before setItem #${n}`);
    assert.equal(crashingStorage.crashed, true, `expected crash to trigger before setItem #${n}`);

    const restartedStores = createStores(createStorage(liveMap));
    restore(backup, restartedStores, lib);

    assert.equal(
      lib.sameRecords(restartedStores.lyrics.read()._sync.records, expectedLyrics._sync.records),
      true,
      `lyrics records diverged after crash before setItem #${n}`
    );
    assert.equal(
      lib.sameRecords(restartedStores.audio.read()._sync.records, expectedAudio._sync.records),
      true,
      `audio records diverged after crash before setItem #${n}`
    );
  }
});

test('crash AFTER every Nth setItem recovers on restart to match uninterrupted run', () => {
  const base = makeState('me');
  const sharedLyrics = editState(base, s => {
    s.ratings.T1 = { score: 5, note: 'keep' };
    s.ratings.T2 = { score: 4 };
  }, 'devA', 1000);
  const localLyrics = editState(sharedLyrics, s => {
    delete s.ratings.T2.score;
  }, 'devA', 2000);
  const backupLyrics = editState(sharedLyrics, s => {
    s.ratings.T1.score = 9;
    s.ratings.T3 = { score: 0 };
  }, 'devB', 3000);

  const localAudio = editState(base, s => {
    s.ratings.A1 = { score: 3 };
  }, 'devA', 1000);
  const backupAudio = editState(base, s => {
    s.ratings.A1 = { score: 8 };
    s.ratings.A2 = { score: null };
  }, 'devB', 2000);

  const backup = makeBackup(backupLyrics, backupAudio);
  const initialMap = seedMap(localLyrics, localAudio);

  const baselineStorage = createStorage(new Map(initialMap));
  const baselineStores = createStores(baselineStorage);
  restore(backup, baselineStores, lib);
  const totalSetItems = baselineStorage.setItemCount;
  const expectedLyrics = baselineStores.lyrics.read();
  const expectedAudio = baselineStores.audio.read();
  assert.ok(totalSetItems >= 4, `expected at least 4 setItem calls, got ${totalSetItems}`);

  for (let n = 1; n <= totalSetItems; n += 1) {
    const liveMap = new Map(initialMap);
    const crashingStorage = createStorage(liveMap, { crashMode: 'after', crashAt: n });
    const crashingStores = createStores(crashingStorage);

    assert.throws(() => restore(backup, crashingStores, lib), `expected throw after setItem #${n}`);
    assert.equal(crashingStorage.crashed, true, `expected crash to trigger after setItem #${n}`);

    const restartedStores = createStores(createStorage(liveMap));
    restore(backup, restartedStores, lib);

    assert.equal(
      lib.sameRecords(restartedStores.lyrics.read()._sync.records, expectedLyrics._sync.records),
      true,
      `lyrics records diverged after crash after setItem #${n}`
    );
    assert.equal(
      lib.sameRecords(restartedStores.audio.read()._sync.records, expectedAudio._sync.records),
      true,
      `audio records diverged after crash after setItem #${n}`
    );
  }
});

test('take scores and lyric reviews on different local accounts are refused with zero writes', () => {
  const storage = createStorage(seedMap(makeState('me'), makeState('other')));
  const backup = makeBackup(editState(makeState(null), s => { s.ratings.T1 = { score: 8 }; }, 'devA', 1000), makeState(null));
  assert.throws(() => restore(backup, createStores(storage), lib), /different accounts/);
  assert.equal(storage.setItemCount, 0);
});

test('a backup from a newer, unknown sync format is refused with zero writes', () => {
  const storage = createStorage(seedMap(makeState('me'), makeState('me')));
  const bad = makeState('me'); bad._sync.v = 2;
  assert.throws(() => restore(makeBackup(bad, makeState('me')), createStores(storage), lib), /can't be read/);
  assert.equal(storage.setItemCount, 0);
});

test('a save refused half way puts the account copy back', () => {
  for (const before of [null, 'old copy']) {
    const map = new Map(before === null ? [] : [['k.account.me', before]]);
    const storage = {getItem:k => map.has(k) ? map.get(k) : null, removeItem:k => map.delete(k),
      setItem(k, v) { if (k === 'k') throw Error('full'); map.set(k, v); }};
    assert.throws(() => lib.saveState(storage, 'k', makeState('me')), /full/);
    assert.equal(storage.getItem('k.account.me'), before);
  }
});
