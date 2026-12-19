/* Desk Sync v1: Studio Desk scores, notes, weights, highlight labels, albums and selected takes, shared by
   every device signed in to the owner's account. Pure mapping between the Desk's own backup format (the
   object desk.js `snapshot()` writes) and ListSync items. Storage, pending changes and the cloud are
   ListStore's job (sync/list-store.js), the same engine the Tracker, Tasks and Vault use.

   Cloud: planners/the-grind-scattabrain-2026/deskSync/accounts/<uid>, inside the planner node, the same
   place as trackerSync. The repo record (CHANGELOG, Tracker cloud sync) says the existing owner rule on
   that node covers it, so no new rule is expected; Switchboard confirms the live rules read-only before
   go-live. Classic stores (grind.audio.v1 and the rest) are never read or written here.

   Items (one revision per field, so two devices editing different fields both keep their change):
     take:<takeId>          writing, delivery, hook, production (0-100), note (edited take note)
     settings               weights; labels + inkOrder + extraIds (one group, always written together)
     archive:<id>           hidden (true = cleared song/retired take; false = explicit restore)
     target:<songId>        take (the selected take of a song)
     album:<name lowercase> name + pos (one group), gone (true once deleted)
     pick:<album>|<songId>  in (true = on the album, false = taken off)

   Rules that keep data safe:
   - Only fields this device actually changed are written (`changes(base, current)`), so a device that
     has not received the cloud copy yet can never send its blanks over someone else's scores.
   - A cleared score is written as null on purpose and clears it everywhere. A blank that was never
     touched is never written. 0 is a score, null is not.
   - The first signed-in visit of a browser (`seedItems`) sends only filled-in values, stamped at the
     lowest revision, so any real edit made anywhere wins over them and they can only add.
   - Seed conflicts (two browsers' first visits hold different values for one field). Desk keeps no save
     time, so "the most recently saved device" cannot be known; the rule is `seedRank`: the HIGHER score
     wins, the longer note wins, and a group (highlight labels, album name+position) is taken whole from
     one device (for labels, the one with more colors). Weights, selected take, album deleted and pick flags have no natural order and settle on
     a fixed order of their values, the same on every device. Each device lists the seed values it lost
     (`seedConflicts`) so the Desk can show "N seed conflicts resolved" once for Scatta to re-check. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DeskSync = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";
  const LIST = "desk";
  const SCORES = ["writing", "delivery", "hook", "production"];
  const INK = ["labels", "inkOrder", "extraIds"];
  const GROUPS = [INK, ["name", "pos"]];
  const DEFAULT_WEIGHTS = [30, 30, 20, 20];
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const albumKey = name => String(name).trim().toLowerCase();
  const isScore = x => x === null || (Number.isInteger(x) && x >= 0 && x <= 100);
  const validWeights = w => Array.isArray(w) && w.length === 4 && w.every(n => Number.isFinite(n) && n > 0);

  /* Desk backup object -> {itemId: {field: value}}. Fields this device has no value for are absent. */
  function itemsOf(d) {
    const out = {};
    const put = (id, field, value) => { (out[id] = out[id] || {})[field] = value; };
    for (const id of d.retired || []) put("archive:" + id, "hidden", true);
    for (const [id, a] of d.ratings || []) SCORES.forEach((k, i) => { if (a[i] !== null && a[i] !== undefined) put("take:" + id, k, a[i]); });
    for (const [id, note] of d.notes || []) if (typeof note === "string") put("take:" + id, "note", note);
    if (validWeights(d.weights)) put("settings", "weights", d.weights.slice());
    for (const k of INK) if (Array.isArray(d[k])) put("settings", k, d[k].slice());
    for (const [sid, tid] of d.targets || []) if (tid) put("target:" + sid, "take", tid);
    (d.albumNames || []).forEach((name, i) => {
      const key = albumKey(name);
      put("album:" + key, "name", name); put("album:" + key, "pos", i); put("album:" + key, "gone", false);
      for (const sid of (d.albums || [])[i] || []) put("pick:" + key + "|" + sid, "in", true);
    });
    return out;
  }

  /* What this device changed between two itemsOf() results: {itemId: {field: value}}. A removed score or
     note becomes null; a removed album becomes gone:true; a song taken off an album becomes in:false. */
  function changes(base, cur) {
    const out = {};
    for (const id of new Set([...Object.keys(base || {}), ...Object.keys(cur || {})])) {
      const a = (base || {})[id] || {}, b = (cur || {})[id] || {}, diff = {};
      for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (own(b, f)) { if (!own(a, f) || !same(a[f], b[f])) diff[f] = b[f]; continue; }
        if (id.startsWith("album:")) { if (f === "gone") diff.gone = true; }
        else if (id.startsWith("pick:")) { if (f === "in") diff.in = false; }
        else if (id.startsWith("archive:") && f === "hidden") diff.hidden = false;
        else diff[f] = null;
      }
      if (Object.keys(diff).length) out[id] = diff;
    }
    return out;
  }

  /* Only the values a change adds or sets: no cleared scores, deleted albums or removed picks. Used when a
     backup file is restored, so an old backup can add to the account but never blank another device. */
  function additive(ch) {
    const out = {};
    for (const [id, fields] of Object.entries(ch || {})) {
      if (id.startsWith("archive:")) continue; // Backups never change the live archive.
      const keep = {};
      for (const [f, v] of Object.entries(fields)) if (v !== null && !(f === "gone" && v === true) && !(f === "in" && v === false)) keep[f] = v;
      if (Object.keys(keep).length) out[id] = keep;
    }
    return out;
  }

  /* Store items (ListStore.items()) with these changes laid over them: the list to hand to commitList(),
     which then writes exactly the changed fields with a fresh revision. */
  function overlay(items, ch) {
    const byId = new Map((items || []).map(i => [i.id, { ...i }]));
    for (const [id, fields] of Object.entries(ch || {})) {
      const known = byId.has(id), it = known ? byId.get(id) : { id };
      for (const [f, v] of Object.entries(fields)) { if (v === null) delete it[f]; else it[f] = v; }
      if (known || Object.keys(it).some(k => k !== "id")) byId.set(id, it);
    }
    return [...byId.values()];
  }

  /* First signed-in visit: the filled-in local values as items. Values equal to the Desk's defaults are left
     out (opts.defaultTarget(songId), opts.defaultInk), so they never compete with a real choice. */
  function seedItems(d, opts = {}) {
    const items = itemsOf(d), out = [];
    for (const [id, fields] of Object.entries(items)) {
      const f = { ...fields };
      if (id === "settings") {
        if (same(f.weights, DEFAULT_WEIGHTS)) delete f.weights;
        if (opts.defaultInk && INK.every(k => same(f[k], opts.defaultInk[k]))) INK.forEach(k => delete f[k]);
      }
      if (id.startsWith("target:") && opts.defaultTarget && opts.defaultTarget(id.slice(7)) === f.take) continue;
      if (Object.keys(f).length) out.push({ id, ...f });
    }
    return out;
  }

  /* Seed revision rank for item field `f` (ListStore importLegacy {rank}). Compared as text after equal
     seed times, so it must sort the way the winner should: higher score, longer note, one hash per group
     (every field of a group gets the same rank, so the group comes whole from one device). */
  const hash = s => { let h = 2166136261; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36).padStart(7, "0"); };
  function seedRank(item, f) {
    if (SCORES.includes(f)) return Number.isInteger(item[f]) ? ":s" + String(item[f]).padStart(3, "0") : "";
    if (f === "note") return typeof item.note === "string" ? ":n" + String(item.note.length).padStart(6, "0") : "";
    const g = GROUPS.find(list => list.includes(f));
    if (!g) return "";
    /* Labels: the larger palette wins, so a color some device's marks use is not dropped. */
    const size = g === INK && Array.isArray(item.labels) ? String(item.labels.length).padStart(3, "0") : "";
    return ":g" + size + hash(JSON.stringify(g.map(k => item[k] ?? null)));
  }

  /* Which seeded values this device lost to another device's seed. `check` = {itemId: {field: value}}
     (this browser's seed), `recordOf(id)` = the store's merged record. A field that a real edit has
     changed since (revision time > 0) is no longer a seed conflict and is dropped. Grouped fields are
     reported once per group (labels, album name). Returns {conflicts: [{id, field, mine, kept}], left}. */
  function seedConflicts(check, recordOf) {
    const conflicts = [], left = {};
    for (const [id, fields] of Object.entries(check || {})) {
      const rec = recordOf(id);
      for (const [f, mine] of Object.entries(fields)) {
        const p = rec && rec.fields && rec.fields[f];
        if (!p) { (left[id] = left[id] || {})[f] = mine; continue; }
        if (p.rev[0] !== 0 || !String(p.rev[1]).startsWith("legacy")) continue;
        if (p.v === JSON.stringify(mine)) { (left[id] = left[id] || {})[f] = mine; continue; }
        const g = GROUPS.find(list => list.includes(f));
        if (!g || g[0] === f) { let kept = null; try { kept = JSON.parse(p.v); } catch (e) {} conflicts.push({ id, field: f, mine, kept }); }
      }
    }
    return { conflicts, left };
  }

  /* The synced items applied to a Desk backup object. Returns a new object; `d` is not changed.
     ctx: isTake(id), isSong(id), takeOfSong(songId, takeId), inkValid(labels, inkOrder, extraIds).
     The store is the truth for scores and notes (every local edit is committed before this runs); for
     settings, targets and albums a missing or invalid synced value keeps the local one. */
  function apply(items, d, ctx) {
    const out = JSON.parse(JSON.stringify(d));
    const byId = new Map((items || []).map(i => [i.id, i]));
    const retired = new Set(d.retired || []);
    for (const it of byId.values()) {
      if (!it.id.startsWith("archive:") || typeof it.hidden !== "boolean") continue;
      const id = it.id.slice(8);
      if (!ctx.isSong(id) && !ctx.isTake(id)) continue;
      if (it.hidden) retired.add(id); else retired.delete(id);
    }
    out.retired = [...retired];
    const ratings = [], notes = [];
    for (const it of byId.values()) {
      if (!it.id.startsWith("take:")) continue;
      const tid = it.id.slice(5);
      if (!ctx.isTake(tid)) continue;
      const a = SCORES.map(k => isScore(it[k]) ? (it[k] ?? null) : null);
      if (a.some(x => x !== null)) ratings.push([tid, a]);
      if (typeof it.note === "string") notes.push([tid, it.note]);
    }
    out.ratings = ratings; out.notes = notes;
    const s = byId.get("settings");
    if (s) {
      if (validWeights(s.weights)) out.weights = s.weights.slice();
      if (INK.every(k => Array.isArray(s[k])) && (!ctx.inkValid || ctx.inkValid(s.labels, s.inkOrder, s.extraIds))) INK.forEach(k => { out[k] = s[k].slice(); });
    }
    if (!out.inkOrder.includes(out.pen) && out.pen !== -1) out.pen = out.inkOrder[0];
    const targets = new Map(out.targets);
    for (const it of byId.values()) {
      if (!it.id.startsWith("target:")) continue;
      const sid = it.id.slice(7);
      if (typeof it.take === "string" && ctx.takeOfSong(sid, it.take)) targets.set(sid, it.take);
    }
    out.targets = [...targets];
    /* Albums: synced albums in their order, then any local album the account has never seen. A deleted
       album goes; membership = local picks + synced additions - synced removals. */
    const local = new Map((out.albumNames || []).map((name, i) => [albumKey(name), { name, pos: i, songs: new Set((out.albums || [])[i] || []) }]));
    const list = [];
    for (const it of byId.values()) {
      if (!it.id.startsWith("album:")) continue;
      const key = it.id.slice(6);
      if (it.gone === true || typeof it.name !== "string" || albumKey(it.name) !== key || !it.name.trim() || it.name.length > 60) continue;
      list.push({ key, name: it.name, pos: Number.isFinite(it.pos) ? it.pos : 1e9, songs: new Set(local.has(key) ? local.get(key).songs : []) });
    }
    list.sort((a, b) => a.pos - b.pos || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const synced = new Set(list.map(a => a.key));
    for (const [key, a] of local) if (!synced.has(key) && !byId.has("album:" + key)) list.push({ key, ...a });
    const index = new Map(list.map(a => [a.key, a]));
    for (const it of byId.values()) {
      if (!it.id.startsWith("pick:")) continue;
      const bar = it.id.lastIndexOf("|"), a = index.get(it.id.slice(5, bar)), sid = it.id.slice(bar + 1);
      if (!a || !ctx.isSong(sid)) continue;
      if (it.in === true) a.songs.add(sid); else if (it.in === false) a.songs.delete(sid);
    }
    if (list.length) {
      const selected = albumKey((out.albumNames || [])[out.album] ?? "");
      out.albumNames = list.map(a => a.name);
      out.albums = list.map(a => [...a.songs].filter(ctx.isSong));
      out.album = Math.max(0, out.albumNames.findIndex(n => albumKey(n) === selected));
    }
    return out;
  }

  return { LIST, SCORES, INK, GROUPS, DEFAULT_WEIGHTS, albumKey, itemsOf, changes, additive, overlay, seedItems, seedRank, seedConflicts, apply };
});
