/* Album Board account sync. Local records survive offline edits and reloads.
   Each rating field has its own revision; transactions merge records, never replace a planner. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AlbumSync = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";
  const copy = value => JSON.parse(JSON.stringify(value));
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const fields = ["score", "songScore", "status", "note", "readiness", "tags", "colorLabels"];
  const ratingField = field => fields.includes(field) || /^mark:[a-z0-9-]+$/i.test(field);
  const keyOf = (kind, id, field = "") => Array.from(new TextEncoder().encode(JSON.stringify([kind, id, field])), n => n.toString(16).padStart(2, "0")).join("");
  // Firebase may reorder object properties. Compare record contents consistently.
  const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
  const equal = (a, b) => canonical(a) === canonical(b);
  function content(state) {
    const records = {};
    for (const [id, rating] of Object.entries(state.ratings || {})) {
      for (const field of Object.keys(rating)) if (ratingField(field)) {
        records[keyOf("rating", id, field)] = {kind:"rating", id, field, data:JSON.stringify(rating[field])};
      }
    }
    for (const [slug, versions] of Object.entries(state.custom || {})) {
      for (const version of versions) records[keyOf("custom", version.stem)] = {kind:"custom", id:version.stem, slug, data:JSON.stringify(version)};
    }
    (state.tracklist || []).forEach((id, index) => { records[keyOf("track", id)] = {kind:"track", id, data:JSON.stringify(index)}; });
    for (const [id, session] of Object.entries(state.collections || {})) {
      records[keyOf("collection", id)] = {kind:"collection", id, data:JSON.stringify({name:session.name, created:session.created})};
      for (const stem of new Set(session.members || [])) records[keyOf("member", stem, id)] = {kind:"member", id:stem, field:id, data:"true"};
    }
    return records;
  }
  function validRecord(key, record) {
    let value;
    try { if (!record?.deleted) { if (typeof record?.data !== "string") return false; value = JSON.parse(record.data); } } catch (err) { return false; }
    return record && typeof record.id === "string" && record.id.length < 4096 &&
      ["rating", "custom", "track", "collection", "member"].includes(record.kind) &&
      key === keyOf(record.kind, record.id, record.field || "") &&
      Array.isArray(record.rev) && Number.isFinite(record.rev[0]) && typeof record.rev[1] === "string" &&
      (record.deleted === true || (
        (record.kind !== "rating" || ratingField(record.field)) &&
        (record.kind !== "custom" || (typeof record.slug === "string" && value?.stem === record.id && value.custom === true)) &&
        (record.kind !== "track" || Number.isFinite(value)) &&
        (record.kind !== "collection" || (typeof value?.name === "string" && Number.isFinite(value.created))) &&
        (record.kind !== "member" || (typeof record.field === "string" && value === true))));
  }
  function recordsOf(envelope) {
    if (envelope == null) return {};
    if (envelope.v !== 1 || !envelope.records || typeof envelope.records !== "object" || Array.isArray(envelope.records)) throw Error("Unsupported board cloud data. Local data is safe; export a backup.");
    const entries = Object.entries(envelope.records);
    if (entries.some(([key, value]) => !validRecord(key, value))) throw Error("Invalid board cloud data. Local data is safe; export a backup.");
    return Object.fromEntries(entries);
  }
  function compare(a, b) {
    const left = canonical(a), right = canonical(b);
    return a.rev[0] - b.rev[0] || (a.rev[1] < b.rev[1] ? -1 : a.rev[1] > b.rev[1] ? 1 : left < right ? -1 : left > right ? 1 : 0);
  }
  function merge(a, b) {
    const result = {...a};
    for (const [key, value] of Object.entries(b)) if (!own(result, key) || compare(value, result[key]) > 0) result[key] = copy(value);
    return result;
  }
  function prepare(state) {
    const result = copy(state);
    if (result._sync?.v === 1) { recordsOf(result._sync); return result; }
    const records = content(result);
    for (const record of Object.values(records)) {
      // Undated legacy lists/copies must not resurrect a later deletion on another device.
      record.rev = [record.kind === "rating" ? Number(result.ratings[record.id].at) || 0 : 0, "legacy"];
    }
    result._sync = {v:1, owner:null, records};
    return result;
  }
  function capture(before, state, device, now = Date.now()) {
    const result = prepare(state), prior = content(before), next = content(state);
    const records = {...result._sync.records};
    const time = Math.max(now, ...Object.values(records).map(record => record.rev[0] + 1));
    for (const key of new Set([...Object.keys(prior), ...Object.keys(next)])) {
      if (equal(prior[key], next[key])) continue;
      records[key] = next[key] ? {...next[key], rev:[time, device]} : {...prior[key], deleted:true, rev:[time, device]};
    }
    result._sync.records = records;
    return result;
  }
  function project(state, records, owner) {
    const result = {...state, ratings:{}, custom:{}, tracklist:[], collections:{}, _sync:{v:1, owner, records:copy(records)}};
    const ratings = new Map(), customs = new Map(), tracks = [], collections = new Map(), members = new Map();
    for (const record of Object.values(records)) {
      if (record.deleted) continue;
      const value = JSON.parse(record.data);
      if (record.kind === "rating") {
        const rating = ratings.get(record.id) || {};
        rating[record.field] = value; rating.at = Math.max(rating.at || 0, record.rev[0]); ratings.set(record.id, rating);
      } else if (record.kind === "custom") {
        const list = customs.get(record.slug) || []; list.push(value); customs.set(record.slug, list);
      } else if (record.kind === "track") tracks.push({...record, value});
      else if (record.kind === "collection") collections.set(record.id, value);
      else if (record.kind === "member") { const list = members.get(record.field) || []; list.push(record.id); members.set(record.field, list); }
    }
    result.ratings = Object.fromEntries(ratings);
    result.custom = Object.fromEntries([...customs].map(([slug, list]) => [slug, list.sort((a,b) => (a.created || 0) - (b.created || 0) || a.stem.localeCompare(b.stem))]));
    result.tracklist = tracks.sort((a,b) => a.value - b.value || a.id.localeCompare(b.id)).map(record => record.id);
    result.collections = Object.fromEntries([...collections].map(([id, session]) => [id, {...session, members:(members.get(id) || []).sort()}]));
    const customIds = new Set(Object.values(result.custom).flat().map(version => version.stem));
    result.pick = Object.fromEntries(Object.entries(state.pick || {}).filter(([, stem]) => !stem.startsWith("mine-") || customIds.has(stem)));
    return result;
  }
  function sameRecords(a, b) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => equal(a[key], b[key]));
  }
  /* Restore a "lyric-review-backup" (lyric reviews plus take scores) into both stores. Records merge by revision,
     so a later edit or deletion on this device beats an older backup. Both sides are checked before the first write
     and every write is confirmed from saved storage, so success is never reported for something that was not kept.
     stores.lyrics / stores.audio: current() = this tab's state joined with what is saved; write(state) saves it with
     saveState() first and only then shows or syncs it; saved() = the state in storage. Everything is synchronous. Repeating the same restore is safe. */
  function saveState(storage, key, state) {   // throws when storage refuses, unlike each board's own save
    const text = JSON.stringify(state), account = state._sync.owner ? key + ".account." + state._sync.owner : null;
    const before = account && storage.getItem(account);
    if (account) storage.setItem(account, text);
    try { storage.setItem(key, text); }
    catch (err) {   // a failed save must not leave the restored copy behind to be loaded later
      if (account) try { if (before === null) storage.removeItem(account); else storage.setItem(account, before); } catch (_) {}
      throw err;
    }
  }
  function restoreReview(backup, stores) {
    if (backup?.app !== "lyric-review-backup") throw Error("Choose a lyric review backup");
    const object = value => value && typeof value === "object" && !Array.isArray(value);
    const plan = backup.audio == null ? [] : [{key:"audio", label:"Take scores"}];
    plan.push({key:"lyrics", label:"Lyric reviews"});
    const local = part => {
      const state = prepare(stores[part.key].current());
      if (part.started && (state._sync.owner ?? null) !== part.owner) throw Error("the signed-in account changed");
      return state;
    };
    for (const part of plan) {
      const raw = backup[part.key];
      if (!object(raw) || (raw._sync != null && raw._sync.v !== 1)) throw Error(part.label + " in this backup can't be read");
      const incoming = prepare(raw), from = incoming._sync.owner ?? null, state = local(part);
      if (from !== null && (typeof from !== "string" || !from)) throw Error(part.label + " in this backup can't be read");
      part.owner = state._sync.owner ?? null; part.started = true;
      if (from !== null && part.owner === null) throw Error("sign in to the account this backup came from, then restore it again");
      if (from !== null && from !== part.owner) throw Error("that backup belongs to a different account");
      part.incoming = incoming._sync.records; part.before = state._sync.records;
    }
    if (plan.some(part => part.owner !== plan[0].owner)) throw Error("take scores and lyric reviews are on different accounts here. Reload this page first");
    const done = [];
    for (const part of plan) {
      let reason = "it did not save on this device";
      for (let attempt = 0; attempt < 3 && !part.records; attempt++) {
        try {
          const state = local(part), records = merge(state._sync.records, part.incoming);
          stores[part.key].write(project(state, records, part.owner));
          // Another tab may add newer records at the same moment; ours must be there at the same or a newer revision.
          const saved = stores[part.key].saved();
          if (saved?._sync?.v === 1 && (saved._sync.owner ?? null) === part.owner) {
            const kept = recordsOf(saved._sync);
            if (sameRecords(merge(kept, records), kept)) part.records = kept;
          }
        } catch (err) { reason = err.name === "QuotaExceededError" ? "this browser's storage is full" : String(err.message).replace(/\.+$/, ""); break; }
      }
      if (!part.records) throw Error(`${part.label} not restored: ${reason}. ${done.length ? done.join(" and ") + " restored. " : ""}Keep the backup file and restore it again; repeating is safe`);
      done.push(part.label);
    }
    const report = {audioIncluded:plan.length === 2};
    for (const part of plan) {
      const count = {restored:0, keptDeleted:0};
      for (const [key, record] of Object.entries(part.incoming)) {
        if (record.kind !== "rating" || record.deleted) continue;
        const was = own(part.before, key) ? part.before[key] : null, now = part.records[key];
        if (now.deleted) count.keptDeleted++;
        else if ((!was || was.deleted || !equal(JSON.parse(was.data), JSON.parse(now.data))) && equal(JSON.parse(now.data), JSON.parse(record.data))) count.restored++;
      }
      report[part.key] = count;
    }
    return report;
  }
  function restoreMessage(report) {
    const n = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
    const deleted = report.lyrics.keptDeleted + (report.audio?.keptDeleted || 0);
    return `Backup restored. ${report.audioIncluded ? `Takes: ${n(report.audio.restored, "rating detail")} brought back. ` : "This backup has no take scores. "}Lyrics: ${n(report.lyrics.restored, "review detail")} brought back.` +
      (deleted ? ` ${n(deleted, "newer deletion")} kept.` : "");
  }
  function create(options) {
    const {firebase, config, read, replace, selectAccount, status, account} = options;
    let user = null, ref = null, connection = null, ready = false, connected = false;
    let remote = {}, timer = null, writing = false, generation = 0, error = "", authBusy = false;
    const auth = firebase.auth();
    const boardName = options.board === "audio" ? "Audio Board" : "Lyric Board";
    const accountPath = options.board === "audio" ? "planners/the-grind-scattabrain-2026/album/audio/accounts/" : "planners/the-grind-scattabrain-2026/album/accounts/";
    function report() {
      account(user, authBusy);
      if (error) return status(error, true);
      if (!user) return status("Saved on this device. Sign in with Google to sync across your phone and PCs.");
      if (!connected) return status("Saved on this device. Offline — changes will sync when connected.");
      if (!ready) return status("Loading your account’s "+boardName+"…");
      if (writing || !sameRecords(remote, read()._sync.records)) return status("Saving to your account…");
      status("Synced across devices · " + (user.email || user.displayName || "Google account"));
    }
    function stop() {
      generation++; clearTimeout(timer); timer = null;
      if (ref) ref.off(); if (connection) connection.off();
      ref = connection = null; ready = connected = writing = false; remote = {};
    }
    function fail(err, token) {
      if (token !== generation) return;
      error = /permission/i.test((err?.code || "") + (err?.message || "")) ? "This Google account is not authorized to sync. Your local data is safe." : "Sync failed. Your local changes are kept; retry sync when connected.";
      report();
    }
    function schedule() {
      clearTimeout(timer);
      if (!ref || !ready || !connected || writing || error || sameRecords(remote, read()._sync.records)) { report(); return; }
      const token = generation;
      report();
      timer = setTimeout(async () => {
        timer = null;
        if (token !== generation) return;
        const sent = copy(read()._sync.records), target = ref;
        writing = true; report();
        try {
          const result = await target.transaction(current => ({v:1, records:merge(recordsOf(current), sent)}), undefined, false);
          if (token !== generation) return;
          if (!result.committed) throw Error("Sync transaction was not committed");
          remote = recordsOf(result.snapshot.val());
          const combined = merge(remote, read()._sync.records);
          replace(project(read(), combined, user.uid));
        } catch (err) { fail(err, token); }
        if (token !== generation) return;
        writing = false; report(); schedule();
      }, options.delay ?? 250);
    }
    function attach(nextUser) {
      stop(); user = nextUser || null; error = ""; authBusy = false;
      if (!user) { report(); return; }
      const token = generation;
      try { selectAccount(user.uid); }
      catch (err) { error = err.message; report(); return; }
      // Existing planner rules apply at this child; nothing reads/writes unrelated planner fields.
      ref = firebase.database().ref(accountPath + user.uid);
      connection = firebase.database().ref(".info/connected");
      connection.on("value", snapshot => {
        if (token !== generation) return;
        connected = snapshot.val() === true;
        if (connected) schedule(); else report();
      });
      ref.on("value", snapshot => {
        if (token !== generation) return;
        try {
          remote = recordsOf(snapshot.val());
          ready = true; error = "";
          const current = read(), combined = merge(remote, current._sync.records);
          if (current._sync.owner !== user.uid || !sameRecords(combined, current._sync.records)) replace(project(current, combined, user.uid));
          schedule();
        } catch (err) { ready = false; error = err.message; report(); }
      }, err => { ready = false; fail(err, token); });
      report();
    }
    async function signIn() {
      if (authBusy) return;
      authBusy = true; error = ""; report();
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters && provider.setCustomParameters({ prompt: "select_account" });
      try { await auth.signInWithPopup(provider); }
      catch (err) {
        if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(err.code)) {
          try { await auth.signInWithRedirect(provider); }
          catch (redirectError) { authBusy = false; error = "Sign-in failed. Your local data is safe."; report(); }
        } else { authBusy = false; error = err.code === "auth/popup-closed-by-user" ? "" : "Sign-in failed. Your local data is safe."; report(); }
      }
    }
    const isOwner = async u => { // the same check as sync/owner-board.js, and "no" whenever it cannot be made
      try { const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("s2g-owner/v1:" + u.uid))); return Array.from(b, x => x.toString(16).padStart(2, "0")).join("") === "8488b6cf4df16ca7464026634e39fdab0416ecab82033fb56f666860ac521dee"; } catch (e) { return false; }
    };
    let check = 0;
    async function arrive(u) { // only S2G's own account is ever connected
      const id = ++check;
      if (!u || (user && u.uid !== user.uid)) attach(null);
      if (!u) return;
      const mine = await isOwner(u);
      if (id !== check) return; // a later sign-in or sign-out came in the meantime
      if (mine) return attach(u);
      attach(null); error = "That Google account is not the one S2G uses. Nothing was sent. Sign in again and pick the other one."; report();
    }
    const unsubscribe = auth.onAuthStateChanged(arrive, err => { error = "Sign-in could not be restored. Your local data is safe."; report(); });
    auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {});
    return {changed:schedule, signIn, signOut:() => auth.signOut().catch(() => { error = "Sign-out failed. Please retry."; report(); }), retry:() => arrive(auth.currentUser), stop:() => { check++; stop(); unsubscribe(); }};
  }
  return {prepare, capture, merge, project, recordsOf, sameRecords, keyOf, saveState, restoreReview, restoreMessage, create};
});
