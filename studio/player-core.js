/* Studio Player mode: the parts with no DOM, so Node tests can run them.
     buildQueue    which takes a queue source plays (a song's takes, an album, a listening session, unscored takes)
     queue ops     next / previous / jump / shuffle / repeat, and removing and putting back one take
     scoreTake     the board's score rule (0 to 100, whole numbers, empty clears) written through planner.setRating,
                   the same call the take cards' score box makes, so it lands in the same Audio Board ratings key
     deleteTake    sets the planner's existing Delete tag through planner.toggleDelete (nothing happens on Suno)
     undoDelete    puts the tag state back through planner.undo and returns the take and position to resume
   Writes only go through the planner functions passed in; this file never touches storage itself. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StudioPlayerCore = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";
  const SOURCES = ["song", "album", "session", "unscored"];
  const REPEATS = ["off", "all", "one"];
  const UNDO_MS = 5000;

  // data: {songTakes(key) -> stems, allTakes() -> stems, plan, ratings, known(stem) -> bool, playable(stem) -> bool}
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
      default: return [];
    }
    return uniq(stems.filter(keep));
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
  function restore(q, saved) {
    if (!saved || q.items.includes(saved.stem)) return;
    q.items.splice(saved.item, 0, saved.stem);
    q.order = saved.order; q.pos = saved.pos;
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
  // Tag the take with the planner's Delete tag and take it out of the queue. The planner's own toggleDelete also takes
  // it off any album tracklist, exactly as the Delete button on a take card does. Returns an undo token.
  function deleteTake(planner, q, stem, {time = 0, now = Date.now()} = {}) {
    if (!stem || planner.tagged(stem) || planner.item(stem).delDone) return null;
    planner.toggleDelete(stem);
    if (!planner.tagged(stem)) return null;
    const saved = q ? remove(q, stem) : null;
    return {stem, time, saved, at:now, until:now + UNDO_MS, used:false};
  }
  // Undo within the window: the planner's undo restores the plan snapshot it took just before the tag (tag and album
  // places), then the queue gets the take back at its old place. Returns {stem, time} to resume, or null.
  function undoDelete(planner, q, token, {now = Date.now()} = {}) {
    if (!token || token.used || now > token.until) return null;
    token.used = true;
    if (planner.tagged(token.stem)) planner.undo();
    if (planner.tagged(token.stem)) return null;   // something else changed the plan in between; leave it alone
    if (q) restore(q, token.saved);
    if (q) jump(q, token.stem);
    return {stem:token.stem, time:token.time};
  }
  return {SOURCES, REPEATS, UNDO_MS, buildQueue, createQueue, current, indexOf, next, prev, jump, setShuffle, cycleRepeat, remove, restore, cleanScore, scoreTake, noteTake, deleteTake, undoDelete};
});
