/* Desk Sync v1 merge rules (studio/desk/desk-sync.js on top of sync/list-store.js). No browser, no network:
   each "device" is a ListStore with its own in-memory storage, all sharing one in-memory cloud node.
   node --test tests/desk-sync.test.cjs
   Optional, with real Desk backups (kept outside the repo): DESK_EXPORTS="first.json:second.json" */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ListSync = require("../sync/list-sync.js");
globalThis.ListSync = ListSync;
const ListStore = require("../sync/list-store.js");
const DeskSync = require("../studio/desk/desk-sync.js");

/* One shared cloud value with the parts of the compat SDK ListStore uses. */
function cloud() {
  let value = null, online = true;
  const listeners = new Set(), copy = v => v == null ? null : JSON.parse(JSON.stringify(v));
  const snap = v => ({ val: () => copy(v) });
  return {
    read: () => copy(value),
    setOnline(v) { online = v; },
    ref() {
      return {
        async transaction(update) {
          if (!online) throw Object.assign(Error("offline"), { code: "offline" });
          const next = update(copy(value));
          if (next !== undefined) { value = copy(next); for (const fn of listeners) queueMicrotask(() => fn(snap(value))); }
          return { committed: next !== undefined, snapshot: snap(value) };
        },
        on(event, fn) { listeners.add(fn); if (online) queueMicrotask(() => fn(snap(value))); return fn; },
        off(event, fn) { listeners.delete(fn); },
      };
    },
  };
}
function memoryStorage() {
  const m = new Map();
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k),
    key: i => [...m.keys()][i] ?? null, get length() { return m.size; }, keys: () => [...m.keys()] };
}
const settle = () => new Promise(r => setTimeout(r, 5));
let tick = 1000;
const ctx = { isTake: id => /^t/.test(id), isSong: id => /^s/.test(id), takeOfSong: () => true, inkValid: () => true };

/* The same steps desk.js takes, without the page: seed on first visit, commit what changed since base,
   then show the store's merged copy. */
function device(db, local) {
  const storage = memoryStorage();
  const store = ListStore.create({ list: DeskSync.LIST, label: "Desk", groups: DeskSync.GROUPS, storage, listen: false, now: () => ++tick });
  const dev = { store, storage, d: JSON.parse(JSON.stringify(local)), base: null };
  const seed = DeskSync.seedItems(dev.d, { defaultInk: { labels: ["a", "b", "c", "d", "e", "f"], inkOrder: [0, 5, 4, 1, 2, 3], extraIds: [0] } });
  if (seed.length) store.importLegacy(seed, { file: true, rank: DeskSync.seedRank });
  dev.check = {}; for (const { id, ...f } of seed) dev.check[id] = f;
  dev.conflicts = () => { const r = DeskSync.seedConflicts(dev.check, id => store.record(id)); dev.check = r.left; return r.conflicts; };
  dev.base = DeskSync.itemsOf(dev.d);
  dev.edit = fn => { fn(dev.d); const cur = DeskSync.itemsOf(dev.d), ch = DeskSync.changes(dev.base, cur); dev.base = cur; if (Object.keys(ch).length) store.commitList(DeskSync.overlay(store.items(), ch)); };
  dev.show = () => { dev.edit(() => {}); dev.d = DeskSync.apply(store.items(), dev.d, ctx); dev.base = DeskSync.itemsOf(dev.d); return dev.d; };
  store.attach(db.ref());
  return dev;
}
const blank = (extra = {}) => ({ version: 1, weights: [30, 30, 20, 20], ratings: [], notes: [], labels: ["a", "b", "c", "d", "e", "f"], inkOrder: [0, 5, 4, 1, 2, 3], extraIds: [0], pen: 0, penMode: "word", marks: [], retired: [],
  albumNames: ["Classic picks · local copy", "Shortlist", "Alternates"], mode: "all", sort: "order", albums: [[], [], []], album: 0, targets: [], song: null, lyric: null, last: null, pair: ["t1", "t2"], ...extra });
const rating = (d, id) => (new Map(d.ratings)).get(id);

test('archive values are validated, Restore is explicit and backup merge ignores archive',()=>{
  const active=DeskSync.itemsOf(blank()), hidden=DeskSync.itemsOf(blank({retired:['s1','t1']}));
  assert.deepEqual(DeskSync.changes(hidden,active),{'archive:s1':{hidden:false},'archive:t1':{hidden:false}});
  assert.deepEqual(DeskSync.additive(DeskSync.changes(active,hidden)),{});
  assert.deepEqual(DeskSync.additive(DeskSync.changes(hidden,active)),{});
  assert.deepEqual(DeskSync.apply([{id:'archive:bogus',hidden:true},{id:'archive:s1',hidden:'true'}],blank(),ctx).retired,[]);
});

test("a device with nothing never blanks another device's scores", async () => {
  const db = cloud();
  const A = device(db, blank({ ratings: [["tA", [90, 80, null, 70]]] }));
  await settle();
  const B = device(db, blank());
  await settle();
  assert.deepEqual(rating(B.show(), "tA"), [90, 80, null, 70], "B receives A's scores, null stays null");
  assert.deepEqual(rating(A.show(), "tA"), [90, 80, null, 70]);
  const stored = JSON.parse(db.read().records[ListSync.keyOf("take:tA")].fields.hook?.v ?? "null");
  assert.equal(stored, null, "an unset field is not written as 0");
});

test("edits to different fields of one take on two devices both survive", async () => {
  const db = cloud();
  const A = device(db, blank({ ratings: [["tX", [50, 50, 50, 50]]] }));
  await settle();
  const B = device(db, blank()); await settle(); B.show();
  db.setOnline(false);
  A.edit(d => { d.ratings = [["tX", [95, 50, 50, 50]]]; });
  B.edit(d => { d.ratings = [["tX", [50, 50, 50, 99]]]; });
  db.setOnline(true); await A.store.sync(); await B.store.sync(); await settle();
  assert.deepEqual(rating(A.show(), "tX"), [95, 50, 50, 99]);
  assert.deepEqual(rating(B.show(), "tX"), [95, 50, 50, 99]);
});

test("clearing a score clears it everywhere, as null; a later edit wins over an earlier one", async () => {
  const db = cloud();
  const A = device(db, blank({ ratings: [["tY", [70, 71, 72, 73]]] }));
  await settle();
  const B = device(db, blank()); await settle(); B.show();
  B.edit(d => { d.ratings = [["tY", [70, null, 72, 73]]]; }); await settle();
  assert.deepEqual(rating(A.show(), "tY"), [70, null, 72, 73]);
  A.edit(d => { d.ratings = [["tY", [70, 0, 72, 73]]]; }); await settle();
  assert.deepEqual(rating(B.show(), "tY"), [70, 0, 72, 73], "0 is a score and syncs as 0");
  A.edit(d => { d.ratings = []; }); await settle();
  assert.equal(rating(B.show(), "tY"), undefined, "all four cleared on A: B has no rating left");
});

test("albums, picks, weights, labels and targets merge; deleting an album deletes it everywhere", async () => {
  const db = cloud();
  const A = device(db, blank({ albumNames: ["Classic picks · local copy", "Shortlist", "Alternates", "Devil"], albums: [["s1"], [], [], ["s2"]], targets: [["s1", "t9"]] }));
  await settle();
  const B = device(db, blank({ weights: [40, 30, 20, 10], labels: ["a", "b", "c", "d", "e", "f", "g"], inkOrder: [0, 1, 2, 3, 4, 5, 6], extraIds: [0, 2] }));
  await settle();
  const b = B.show(), a = A.show();
  for (const d of [a, b]) {
    assert.deepEqual(d.albumNames, ["Classic picks · local copy", "Shortlist", "Alternates", "Devil"]);
    assert.deepEqual(d.albums, [["s1"], [], [], ["s2"]]);
    assert.deepEqual(d.weights, [40, 30, 20, 10]);
    assert.deepEqual(d.extraIds, [0, 2]);
    assert.deepEqual(new Map(d.targets).get("s1"), "t9");
  }
  B.edit(d => { d.albumNames.splice(3, 1); d.albums.splice(3, 1); d.albums[1].push("s3"); }); await settle();
  const a2 = A.show();
  assert.deepEqual(a2.albumNames, ["Classic picks · local copy", "Shortlist", "Alternates"]);
  assert.deepEqual(a2.albums, [["s1"], ["s3"], []]);
});

test("an offline edit survives the page closing before it was sent", async () => {
  const db = cloud();
  const A = device(db, blank()); await settle();
  db.setOnline(false);
  A.edit(d => { d.ratings = [["tZ", [88, null, null, null]]]; });
  assert.ok(A.store.pendingCount() > 0, "change is waiting in a durable pending key");
  /* "Reload": a new store over the same storage, then reconnect. */
  const again = ListStore.create({ list: DeskSync.LIST, label: "Desk", groups: DeskSync.GROUPS, storage: A.storage, listen: false, now: () => ++tick });
  db.setOnline(true); again.attach(db.ref()); await settle();
  const C = device(db, blank()); await settle();
  assert.deepEqual(rating(C.show(), "tZ"), [88, null, null, null]);
});

test("a restored backup adds and updates but never clears (additive)", () => {
  const ch = DeskSync.changes(DeskSync.itemsOf(blank({ ratings: [["t1", [1, 2, 3, 4]]], albumNames: ["A", "B"], albums: [["s1"], []] })),
    DeskSync.itemsOf(blank({ ratings: [["t2", [5, null, null, null]]], albumNames: ["A"], albums: [[]] })));
  assert.deepEqual(DeskSync.additive(ch), { "take:t2": { writing: 5 } });
});

test("seed conflicts: the higher score wins in either order, and the losing device lists it", async () => {
  for (const [x, y] of [[50, 100], [100, 50], [100, 99], [99, 100]]) {
    const db = cloud();
    const A = device(db, blank({ ratings: [["tS", [x, 10, null, 7]]], notes: [["tS", "short"]] }));
    await settle();
    const B = device(db, blank({ ratings: [["tS", [y, 10, 30, null]]], notes: [["tS", "a longer note"]] }));
    await settle();
    const hi = Math.max(x, y);
    assert.deepEqual(rating(A.show(), "tS"), [hi, 10, 30, 7], `${x} vs ${y}: A keeps ${hi}, other fields unioned`);
    assert.deepEqual(rating(B.show(), "tS"), [hi, 10, 30, 7], `${x} vs ${y}: B keeps ${hi}`);
    assert.equal(new Map(A.show().notes).get("tS"), "a longer note", "the longer note wins");
    const loser = x < y ? A : B, winner = x < y ? B : A;
    const lost = loser.conflicts();
    assert.deepEqual(lost.find(c => c.field === "writing"), { id: "take:tS", field: "writing", mine: Math.min(x, y), kept: hi });
    assert.deepEqual(winner.conflicts().filter(c => c.field === "writing"), [], "the winning device has nothing to re-check");
    assert.deepEqual(loser.conflicts(), [], "each conflict is reported once");
  }
});

test("a real edit beats every seed, and is not reported as a seed conflict", async () => {
  const db = cloud();
  const A = device(db, blank({ ratings: [["tR", [40, null, null, null]]] }));
  await settle();
  A.show(); A.edit(d => { d.ratings = [["tR", [41, null, null, null]]]; }); await settle();
  const B = device(db, blank({ ratings: [["tR", [100, null, null, null]]] }));
  await settle();
  assert.deepEqual(rating(B.show(), "tR"), [41, null, null, null], "a timestamped edit outranks a 100 seed");
  assert.deepEqual(A.conflicts(), [], "A's seed was replaced by its own edit, not a seed");
  assert.equal(B.conflicts().length, 0, "losing to a real edit is not a seed conflict");
});

test("highlight labels come whole from one device's seed", async () => {
  const db = cloud();
  const A = device(db, blank({ labels: ["a", "b", "c", "d", "e", "f", "g"], inkOrder: [6, 0, 1, 2, 3, 4, 5], extraIds: [0, 1] }));
  await settle();
  const B = device(db, blank({ labels: ["a", "b", "c", "d", "e", "f", "h"], inkOrder: [0, 1, 2, 3, 4, 5, 6], extraIds: [0, 2] }));
  await settle();
  const a = A.show(), b = B.show(), pick = d => JSON.stringify([d.labels, d.inkOrder, d.extraIds]);
  assert.equal(pick(a), pick(b), "both devices agree");
  assert.ok([pick(blank({ labels: ["a", "b", "c", "d", "e", "f", "g"], inkOrder: [6, 0, 1, 2, 3, 4, 5], extraIds: [0, 1] })),
    pick(blank({ labels: ["a", "b", "c", "d", "e", "f", "h"], inkOrder: [0, 1, 2, 3, 4, 5, 6], extraIds: [0, 2] }))].includes(pick(a)), "not a mix of the two");
  const lost = [...A.conflicts(), ...B.conflicts()];
  assert.equal(lost.length, 1, "one device lists the label group once");
  assert.equal(lost[0].field, "labels");
});

/* Real Desk backups, if given: both browsers' desks merge with nothing lost. */
const exportsGiven = (process.env.DESK_EXPORTS || "").split(":").filter(Boolean);
test("both exports merge: every score from both, nulls kept, both devices identical", { skip: exportsGiven.length !== 2 && "set DESK_EXPORTS=first.json:second.json" }, async () => {
  const [first, second] = exportsGiven.map(p => JSON.parse(fs.readFileSync(p, "utf8")));
  for (const order of [[first, second], [second, first]]) {
    const db = cloud();
    const A = device(db, order[0]); await settle();
    const B = device(db, order[1]); await settle();
    const a = A.show(), b = B.show();
    assert.equal(JSON.stringify(a.ratings.slice().sort()), JSON.stringify(b.ratings.slice().sort()), "both devices show the same scores");
    const merged = new Map(a.ratings);
    for (const src of order) for (const [id, vals] of src.ratings) {
      const got = merged.get(id);
      assert.ok(got, "rating for " + id + " kept");
      vals.forEach((v, i) => {
        if (v === null) return;
        assert.notEqual(got[i], null, id + " field " + i + " not blanked");
        const other = order.map(s => (new Map(s.ratings)).get(id)?.[i]).filter(x => x != null);
        assert.ok(other.includes(got[i]), id + " field " + i + " is one of the devices' values");
        assert.equal(got[i], Math.max(...other), id + " field " + i + ": the higher seed score is kept");
      });
      vals.forEach((v, i) => { if (v === null && order.every(s => ((new Map(s.ratings)).get(id)?.[i] ?? null) === null)) assert.equal(got[i], null, "null stays null"); });
    }
    for (const src of order) for (const [id, note] of src.notes) assert.equal(new Map(a.notes).get(id), note, "note kept");
    for (const src of order) src.albumNames.forEach((name, i) => {
      const j = a.albumNames.findIndex(n => DeskSync.albumKey(n) === DeskSync.albumKey(name));
      assert.ok(j >= 0, "album " + i + " kept");
      for (const sid of src.albums[i]) assert.ok(a.albums[j].includes(sid), "pick kept");
    });
    assert.equal(JSON.stringify(a.albumNames), JSON.stringify(b.albumNames));
    assert.equal(JSON.stringify(a.targets.slice().sort()), JSON.stringify(b.targets.slice().sort()));
    const lost = [...A.conflicts(), ...B.conflicts()];
    const scoreLost = lost.filter(c => DeskSync.SCORES.includes(c.field));
    for (const c of scoreLost) assert.ok(c.kept > c.mine, "a lost seed score lost to a higher one");
    console.log(`# exports merged (order ${order[0] === first ? "1,2" : "2,1"}): ${a.ratings.length} rated takes, ${a.notes.length} notes, ${a.albumNames.length} albums, ${a.targets.length} targets; seed conflicts listed: ${lost.map(c => c.id.slice(0, 14) + " " + c.field + " kept " + JSON.stringify(c.kept) + " over " + JSON.stringify(c.mine)).join("; ") || "none"}`);
  }
});
