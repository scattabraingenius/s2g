/* Studio Player mode: the parts with no DOM, so Node tests can run them.
     buildQueue    which takes a queue source plays (a song's takes, an album, a listening session, unscored takes)
     queue ops     next / previous / jump / shuffle / repeat, and removing and putting back one take
     scoreTake     the board's score rule (0 to 100, whole numbers, empty clears) written through planner.setRating,
                   the same call the take cards' score box makes, so it lands in the same Audio Board ratings key
     deleteTake    sets the planner's existing Delete tag through planner.toggleDelete (nothing happens on Suno)
     undoDelete    takes that one tag off again through planner.toggleDelete and puts the take back on the album it
                   left, without planner.undo (the planner keeps one undo step for any edit, so by then it may belong
                   to a different change). Other plan changes made in between are kept.
     batch         the Unscored queue is the next 10 / 20 / 50 / all unscored takes (default 20); repeat all loops that batch only
     custom queue  takes added with "Add to queue" (customAdd / customRemove / customClear on a plain list of stems)
     loadNext      the Load next timer for takes that only play in the Suno embed (no ended event to listen for)
   Writes only go through the planner functions passed in; this file never touches storage itself. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StudioPlayerCore = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";
  const SOURCES = ["song", "album", "session", "unscored", "custom"];
  const BATCH_SIZES = [10, 20, 50, "all"], DEFAULT_BATCH = 20;
  const LOAD_NEXT_GRACE_MS = 3000;
  const REPEATS = ["off", "all", "one"];
  const UNDO_MS = 5000;

  // The batch an Unscored source asks for: 10, 20, 50 or "all". Anything else is the default (20).
  const batchOf = b => BATCH_SIZES.includes(b) ? b : BATCH_SIZES.includes(Number(b)) ? Number(b) : DEFAULT_BATCH;
  // data: {songTakes(key) -> stems, allTakes() -> stems, custom() -> stems, plan, ratings, known(stem) -> bool, playable(stem) -> bool}
  // A take tagged Delete, or marked deleted on Suno, never enters a new queue.
  function buildQueue(source, data) {
    const plan = data.plan || {}, ratings = data.ratings || {}, item = s => plan.considered?.[s] || {};
    const keep = s => (data.known ? data.known(s) : true) && !item(s).delDone && !item(s).del && (data.playable ? data.playable(s) : true);
    const uniq = list => [...new Set(list)];
    let stems = [];
    switch (source?.kind) {
      case "song": stems = data.songTakes ? data.songTakes(source.key) : []; break;
      case "album": stems = plan.albums?.[source.id]?.order || []; break;
      case "session": stems = plan.sessions?.[source.id]?.members || []; break;
      case "unscored": stems = (data.allTakes ? data.allTakes() : []).filter(s => !Number.isFinite(ratings[s]?.score)); break;
      case "custom": stems = data.custom ? data.custom() : []; break;
      default: return [];
    }
    const out = uniq(stems.filter(keep));
    if (source.kind !== "unscored") return out;
    const n = batchOf(source.batch);   // the next N unscored takes that can play, in the list's order
    return n === "all" ? out : out.slice(0, n);
  }

  // ---------- queue ----------
  // items: the queue in its listed order. order: the play order (items' indexes), shuffled or not. pos: index into order.
  function createQueue(items, {start = 0, source = null, shuffle = false, repeat = "off", rng = Math.random} = {}) {
    const q = {items:[...items], order:items.map((_, i) => i), pos:0, shuffle:false, repeat:REPEATS.includes(repeat) ? repeat : "off", source};
    q.pos = Math.max(0, Math.min(items.length - 1, typeof start === "string" ? Math.max(0, items.indexOf(start)) : start));
    if (shuffle) setShuffle(q, true, rng);
    return q;
  }
  const current = q => q && q.items.length ? q.items[q.order[q.pos]] : null;
  const indexOf = (q, stem) => q.order.findIndex(i => q.items[i] === stem);
  // Next track. auto = the audio ended by itself: repeat one replays, and the end of the queue stops unless repeat all.
  // A button press with repeat one still moves on (like most phone players).
  function next(q, {auto = false} = {}) {
    if (!q?.items.length) return null;
    if (auto && q.repeat === "one") return current(q);
    if (q.pos + 1 < q.order.length) { q.pos++; return current(q); }
    if (q.repeat === "all" || (!auto && q.repeat === "one")) { q.pos = 0; return current(q); }
    return null;
  }
  function prev(q) {
    if (!q?.items.length) return null;
    if (q.pos > 0) q.pos--; else if (q.repeat !== "off") q.pos = q.order.length - 1;
    return current(q);
  }
  function jump(q, stem) { const p = indexOf(q, stem); if (p < 0) return null; q.pos = p; return current(q); }
  // Shuffle keeps the playing take where it is and shuffles the rest after it. Off goes back to listed order at the same take.
  function setShuffle(q, on, rng = Math.random) {
    const playing = q.order[q.pos];
    if (on) {
      const rest = q.items.map((_, i) => i).filter(i => i !== playing);
      for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
      q.order = playing == null ? rest : [playing, ...rest]; q.pos = 0;
    } else { q.order = q.items.map((_, i) => i); q.pos = playing == null ? 0 : playing; }
    q.shuffle = !!on;
    return q;
  }
  function cycleRepeat(q) { q.repeat = REPEATS[(REPEATS.indexOf(q.repeat) + 1) % REPEATS.length]; return q.repeat; }
  // Take one stem out (after a Delete tag). Returns what is needed to put it back exactly where it was.
  function remove(q, stem) {
    const i = q.items.indexOf(stem); if (i < 0) return null;
    const saved = {stem, item:i, pos:q.pos, order:[...q.order], wasCurrent:current(q) === stem};
    q.items.splice(i, 1);
    const p = q.order.indexOf(i);
    q.order = q.order.filter(x => x !== i).map(x => x > i ? x - 1 : x);
    if (p < q.pos) q.pos--;
    // The removed take was the last in play order: wrap with repeat all, otherwise there is nothing after it.
    saved.atEnd = saved.wasCurrent && q.pos >= q.order.length;
    if (q.pos >= q.order.length) q.pos = saved.atEnd && q.repeat === "all" ? 0 : Math.max(0, q.order.length - 1);
    // What plays now: the take that moved into its place (or null when the queue has run out).
    saved.nextStem = !q.items.length ? null : saved.wasCurrent && saved.atEnd && q.repeat !== "all" ? null : current(q);
    return saved;
  }
  // Put a removed take back at its listed and play-order places. The queue may have moved on (or been shuffled) since,
  // so this does not rewind to the old position: it keeps what plays now, unless resume asks for the take back.
  function restore(q, saved, {resume = true} = {}) {
    if (!saved || q.items.includes(saved.stem)) return;
    const playing = current(q), i = Math.max(0, Math.min(saved.item, q.items.length));
    q.items.splice(i, 0, saved.stem);
    const order = q.order.map(x => x >= i ? x + 1 : x), at = saved.order.indexOf(saved.item);
    order.splice(at < 0 ? order.length : Math.min(at, order.length), 0, i);
    q.order = order;
    const p = indexOf(q, resume || playing == null ? saved.stem : playing);
    q.pos = p < 0 ? 0 : p;
  }

  // ---------- custom queue (a plain list of stems; kept in memory or sessionStorage by the page, never synced) ----------
  const customAdd = (list, stem) => (!stem || list.includes(stem)) ? {list, added:false} : {list:[...list, stem], added:true};
  const customRemove = (list, stem) => ({list:list.filter(x => x !== stem), removed:list.includes(stem)});
  const customClear = () => [];
  // Put one more take at the end of a running queue (also last in play order, so shuffle doesn't move what plays next).
  function append(q, stem) {
    if (!q || q.items.includes(stem)) return false;
    q.items.push(stem); q.order.push(q.items.length - 1);
    return true;
  }

  // ---------- Load next ----------
  // Takes that only play in the Suno embed give the page no ended event, and nothing may be scripted inside the iframe.
  // So Load next counts the take's known length plus 3 s of visible, un-paused time, then calls onFire once.
  // Time while the page is hidden or the timer is paused is not counted, and it never starts counting while hidden.
  // The clock functions are passed in so tests can fake them.
  function createLoadNext({now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, hidden = () => false, onFire = () => {}, enabled = () => true, graceMs = LOAD_NEXT_GRACE_MS} = {}) {
    const t = {active:false, paused:false, hidden:!!hidden(), remaining:0, since:null, handle:null, stem:null};
    const disarm = () => { if (t.handle != null) clearTimer(t.handle); t.handle = null; };
    const tick = () => { if (t.since != null) t.remaining = Math.max(0, t.remaining - (now() - t.since)); t.since = null; };
    const arm = () => {
      disarm();
      if (!t.active || t.paused || t.hidden) return;
      t.since = now();
      t.handle = setTimer(() => { t.handle = null; tick(); t.active = false; t.remaining = 0; onFire(t.stem); }, t.remaining);
    };
    return {
      // enabled(): the Load next (timer) switch. Off means start() never sets a timer.
      // seconds: the take's known length; anything unknown (0, missing) means no timer. Returns whether a timer is set.
      start(stem, seconds) {
        disarm(); t.since = null; t.stem = stem; t.paused = false;
        if (!enabled() || !Number.isFinite(seconds) || !(seconds > 0)) { t.active = false; t.remaining = 0; return false; }
        t.active = true; t.remaining = Math.round(seconds * 1000) + graceMs; arm(); return true;
      },
      cancel() { disarm(); t.active = false; t.since = null; t.remaining = 0; t.stem = null; t.paused = false; },
      pause() { if (!t.active) return; tick(); disarm(); t.paused = true; },
      resume() { if (!t.active || !t.paused) return; t.paused = false; arm(); },
      setHidden(h) { h = !!h; if (h === t.hidden) return; if (h) { tick(); disarm(); t.hidden = true; } else { t.hidden = false; arm(); } },
      remainingMs() { return !t.active ? 0 : t.since != null ? Math.max(0, t.remaining - (now() - t.since)) : t.remaining; },
      get active() { return t.active; }, get paused() { return t.paused; }, get stem() { return t.stem; },
    };
  }

  // ---------- Load next (timer) preference ----------
  // On or off, remembered on this device only, under its own studioPlayer.* key. Default ON. Nothing is synced.
  const LOAD_NEXT_PREF_KEY = "studioPlayer.loadNextTimer";
  function loadNextPref(storage) {
    const read = () => { try { return storage?.getItem(LOAD_NEXT_PREF_KEY) !== "off"; } catch (err) { return true; } };
    return {
      get: read,
      set(on) { try { storage?.setItem(LOAD_NEXT_PREF_KEY, on ? "on" : "off"); } catch (err) {} return !!on; },
    };
  }

  // ---------- writes, only through the planner ----------
  // Same rule as the take card's score box (planner.js commitScore): empty clears, otherwise 0 to 100, rounded.
  function cleanScore(raw) {
    const text = String(raw ?? "").trim();
    if (text === "") return {ok:true, value:null};
    const n = Number(text);
    if (!Number.isFinite(n)) return {ok:false, value:null};
    return {ok:true, value:Math.max(0, Math.min(100, Math.round(n)))};
  }
  function scoreTake(planner, stem, raw) {
    const s = cleanScore(raw); if (!s.ok) return {changed:false, value:planner.rating(stem).score ?? null};
    if ((planner.rating(stem).score ?? null) === s.value) return {changed:false, value:s.value};
    planner.setRating(stem, {score:s.value});
    return {changed:true, value:s.value};
  }
  function noteTake(planner, stem, text) {
    const v = String(text ?? "");
    if ((planner.rating(stem).note || "") === v) return false;
    planner.setRating(stem, {note:v});
    return true;
  }
  // The plan without its sync bookkeeping, to tell whether anything else changed it between Delete and Undo.
  const planPrint = planner => { const {_sync, ...plan} = planner.state || {}; return JSON.stringify(plan); };
  const albumWith = (planner, stem) => Object.entries(planner.state?.albums || {}).find(([, a]) => a.order?.includes(stem));
  // Tag the take with the planner's Delete tag and take it out of the queue. The planner's own toggleDelete also takes
  // it off any album tracklist, exactly as the Delete button on a take card does. Returns an undo token recording what
  // this one Delete changed. playing: it is the take playing now, so Undo plays it again from time.
  function deleteTake(planner, q, stem, {time = 0, now = Date.now(), playing = true} = {}) {
    if (!stem || planner.tagged(stem) || planner.item(stem).delDone) return null;
    const on = albumWith(planner, stem), place = on ? {id:on[0], index:on[1].order.indexOf(stem)} : null;
    planner.toggleDelete(stem);
    if (!planner.tagged(stem)) return null;
    if (place) place.after = [...(planner.state.albums[place.id]?.order || [])];
    const saved = q && q.items.includes(stem) ? remove(q, stem) : null;
    return {stem, time, saved, place, playing:!!playing, print:planPrint(planner), at:now, until:now + UNDO_MS, used:false};
  }
  // Undo within the window, for this take only: toggleDelete takes its tag off (only if it still has it), and it goes
  // back to the album place it left if that tracklist hasn't changed since. Other plan edits stay as they are.
  // Returns {ok:true, stem, time, resume, others, albumKept} or {ok:false, reason} (none, used, late, deleted, failed).
  function undoDelete(planner, q, token, {now = Date.now()} = {}) {
    if (!token) return {ok:false, reason:"none"};
    if (token.used) return {ok:false, reason:"used"};
    if (now > token.until) return {ok:false, reason:"late"};
    token.used = true;
    const stem = token.stem;
    if (planner.item(stem).delDone) return {ok:false, reason:"deleted"};   // marked deleted on Suno meanwhile: leave it
    const others = planPrint(planner) !== token.print;   // some other plan change happened in between
    if (planner.tagged(stem)) planner.toggleDelete(stem);
    if (planner.tagged(stem)) return {ok:false, reason:"failed"};
    let albumKept = null;
    const p = token.place, a = p && planner.state.albums[p.id];
    if (p && a && !albumWith(planner, stem) && JSON.stringify(a.order) === JSON.stringify(p.after)) {
      a.order.splice(Math.min(p.index, a.order.length), 0, stem);
      planner.save(false);
    } else if (p && !albumWith(planner, stem)) albumKept = a ? a.name || p.id : p.id;   // tracklist changed or album gone
    if (q) restore(q, token.saved, {resume:token.playing});
    return {ok:true, stem, time:token.time, resume:token.playing, others, albumKept};
  }
  return {SOURCES, REPEATS, UNDO_MS, BATCH_SIZES, DEFAULT_BATCH, LOAD_NEXT_GRACE_MS, LOAD_NEXT_PREF_KEY, loadNextPref, batchOf, customAdd, customRemove, customClear, append, createLoadNext, buildQueue, createQueue, current, indexOf, next, prev, jump, setShuffle, cycleRepeat, remove, restore, cleanScore, scoreTake, noteTake, deleteTake, undoDelete};
});
