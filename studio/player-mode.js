/* Studio Player mode: a full-screen, always-dark now-playing view over the Studio Board.
   It drives the board's one persistent player (#playerAudio in the dock, played through app.js playTake), so opening
   or closing it, rating, or moving around the board never restarts the audio.
   Writes go through the hosted planner only (see player-core.js): score and note through planner.setRating (the take
   cards' Audio Board ratings), Add to album through planner.placeTake, Delete through planner.toggleDelete (the
   planner's Delete tag, the same list as Cleanup). Nothing is ever deleted on Suno from here.
   Delete is only in the ⋯ sheet (also opened by pressing and holding the artwork). No swipe deletes. */
(function (root) {
  "use strict";
  const C = root.StudioPlayerCore;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const clock = s => { s = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
  // Simple line icons drawn for this board.
  const ICON = {
    play:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
    pause:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>',
    prev:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM20 5.5v13L9.5 12z" fill="currentColor"/></svg>',
    next:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5.5v13L14.5 12z" fill="currentColor"/></svg>',
    shuffle:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h3.5c2 0 3.3 1 4.5 2.7l2 2.6c1.2 1.7 2.5 2.7 4.5 2.7H21M3 17h3.5c1.4 0 2.4-.5 3.3-1.4M14.2 8.4c.9-.9 1.9-1.4 3.3-1.4H21M18 4l3 3-3 3M18 14l3 3-3 3"/></svg>',
    repeat:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3"/></svg>',
    album:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2"/><path d="M19 3v6M16 6h6"/></svg>',
    queue:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h12M4 11h12M4 16h7M15 15.5v-5l5 2.5z"/></svg>',
    more:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>',
    down:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  };
  const LONG_PRESS_MS = 550, SWIPE_PX = 60, EDGE_PX = 28;

  function mount(app) {
    if (!C || !app?.audio) return null;
    const audio = app.audio, P = () => app.planner();
    const doc = root.document;
    // sheetStem: the take an open sheet was opened for. Its actions (Delete, score, note, album, file) act on that take
    // even if the queue moves on while the sheet is open.
    let q = null, isOpen = false, undoToken = null, undoTimer = null, pendingSeek = null, sheet = null, sheetStem = null, statusText = "";
    // batch: how many unscored takes the Unscored queue takes (10 / 20 / 50 / all). In memory, per page load.
    // embedNote: what the status line says while a take plays in the Suno embed. tapState: "resume" when the browser
    // refused to start the audio by itself and a tap is needed.
    let batch = C.DEFAULT_BATCH, embedNote = "", tapState = "", countdown = null;
    // Load next: the take plays in the Suno embed, which can't tell this page when it ends and can't be scripted. After the
    // take's known length + 3 s of visible, un-paused time the next take is loaded in the dock, ready for a tap on Play.
    // The "Load next (timer)" switch in the queue sheet. On by default; remembered on this device (studioPlayer.loadNextTimer).
    const loadPref = C.loadNextPref((() => { try { return root.localStorage; } catch (err) { return null; } })());
    const loadNext = C.createLoadNext({hidden:() => !!doc.hidden, onFire:() => fireLoadNext(), enabled:() => loadPref.get()});

    const el = doc.createElement("div");
    el.id = "pmRoot"; el.className = "pm"; el.hidden = true;
    el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Player");
    el.innerHTML = `
      <header class="pm-top">
        <button class="pm-icon" type="button" data-pm="close" aria-label="Close player (the music keeps playing)">${ICON.down}</button>
        <div class="pm-source"><small>Playing from</small><b id="pmSource"></b></div>
        <span class="pm-pos" id="pmPos"></span>
      </header>
      <div class="pm-art-wrap">
        <div class="pm-art" id="pmArt" tabindex="0" role="img" aria-roledescription="artwork" aria-label="Artwork. Swipe left or right for the next or previous take. Press and hold for actions."></div>
      </div>
      <div class="pm-embed-slot" id="pmEmbedSlot" hidden></div>
      <div class="pm-meta"><div class="pm-title" id="pmTitle"></div><div class="pm-sub" id="pmSub"></div></div>
      <div class="pm-seek">
        <input type="range" id="pmSeek" min="0" max="1000" step="1" value="0" aria-label="Seek">
        <div class="pm-times"><span id="pmElapsed">0:00</span><span id="pmRemain">-0:00</span></div>
      </div>
      <div class="pm-transport">
        <button class="pm-icon" type="button" data-pm="shuffle" aria-pressed="false" aria-label="Shuffle">${ICON.shuffle}</button>
        <button class="pm-icon pm-skip" type="button" data-pm="prev" aria-label="Previous take">${ICON.prev}</button>
        <button class="pm-play" type="button" data-pm="play" id="pmPlay" aria-label="Play">${ICON.play}</button>
        <button class="pm-icon pm-skip" type="button" data-pm="next" aria-label="Next take">${ICON.next}</button>
        <button class="pm-icon" type="button" data-pm="repeat" id="pmRepeat" aria-label="Repeat off">${ICON.repeat}<i></i></button>
      </div>
      <div class="pm-secondary">
        <button class="pm-chip" type="button" data-pm="score" id="pmScore" aria-label="Score">–</button>
        <button class="pm-icon pm-small" type="button" data-pm="album" aria-label="Add to album">${ICON.album}</button>
        <button class="pm-icon pm-small" type="button" data-pm="queue" aria-label="Queue">${ICON.queue}</button>
        <button class="pm-icon pm-small" type="button" data-pm="more" aria-label="More actions">${ICON.more}</button>
      </div>
      <p class="pm-status" id="pmStatus" role="status" aria-live="polite"></p>
      <div class="pm-undo" id="pmUndo" role="status" aria-live="polite" hidden><span id="pmUndoText"></span><button type="button" data-pm="undo">Undo</button></div>
      <div class="pm-scrim" id="pmScrim" hidden></div>
      <section class="pm-sheet" id="pmSheet" role="dialog" aria-modal="true" aria-labelledby="pmSheetTitle" hidden></section>`;
    doc.body.appendChild(el);
    const $ = id => doc.getElementById(id);

    // ---------- the take on screen ----------
    const stem = () => q ? C.current(q) : app.current();
    const sourceLabel = src => !src ? "" : src.kind === "song" ? app.songTitle(src.key) + " · takes" : src.kind === "album" ? (P()?.state.albums[src.id]?.name || "Album")
      : src.kind === "session" ? (P()?.state.sessions[src.id]?.name || "Session")
      : src.kind === "custom" ? "Your queue" : "Unscored takes · " + batchText(src.batch);
    const batchText = b => { const n = C.batchOf(b); return n === "all" ? "all" : "next " + n; };
    function hue(text) { let h = 0; for (const c of String(text)) h = (h * 31 + c.codePointAt(0)) % 360; return h; }
    function artHtml(s) {
      const t = app.take(s), img = t?.imageUrl || t?.image;
      if (img) return `<img src="${esc(img)}" alt="" draggable="false">`;
      const base = app.songTitle(app.songOf(s)) || t?.baseTitle || t?.title || "?", h = hue(base);
      const letters = base.replace(/^[^\p{L}\p{N}]+/u, "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "♪";
      return `<div class="pm-ph" style="--h:${h}"><span>${esc(letters)}</span></div>`;
    }
    function render() {
      if (!isOpen) return;
      const s = stem(), t = s ? app.take(s) : null, pl = P();
      $("pmSource").textContent = q ? sourceLabel(q.source) : s ? "Now playing" : "Nothing playing";
      $("pmPos").textContent = q && q.items.length ? `${q.pos + 1} / ${q.order.length}` : "";
      $("pmArt").innerHTML = s ? artHtml(s) : `<div class="pm-ph" style="--h:270"><span>♪</span></div>`;
      $("pmTitle").textContent = s ? app.titleOf(s) : "Pick a queue";
      $("pmTitle").title = $("pmTitle").textContent;
      $("pmSub").textContent = s ? [app.songTitle(app.songOf(s)), t ? pl?.takeLabel(t) : ""].filter(Boolean).join(" · ") : "Open the queue to choose takes to play";
      $("pmSub").title = $("pmSub").textContent;
      const sc = s ? pl?.rating(s).score : null;
      $("pmScore").textContent = Number.isFinite(sc) ? "★ " + sc : "Score";
      $("pmScore").classList.toggle("set", Number.isFinite(sc));
      $("pmScore").setAttribute("aria-label", Number.isFinite(sc) ? "Score " + sc + ". Change score" : "Score this take");
      el.querySelector('[data-pm="shuffle"]').setAttribute("aria-pressed", String(!!q?.shuffle));
      const rep = q?.repeat || "off";
      $("pmRepeat").dataset.mode = rep; $("pmRepeat").setAttribute("aria-label", {off:"Repeat off", all:"Repeat queue", one:"Repeat this take"}[rep]);
      $("pmRepeat").querySelector("i").textContent = rep === "one" ? "1" : "";
      renderPlay(); renderTime(); placeEmbed(); renderSheetNote();
      showStatus();
    }
    function showStatus() {
      const t = $("pmStatus"); if (!t) return;
      const left = loadNext.active ? " Load next " + (loadNext.paused ? "is paused." : "in " + clock(loadNext.remainingMs() / 1000) + ".") : "";
      t.textContent = statusText || (tapState === "resume" ? "Tap to resume. The browser didn't start the audio by itself." : embedNote ? embedNote + left : "");
    }
    // An open sheet keeps naming its own take; when playback has moved on, say so in the sheet.
    function renderSheetNote() {
      const n = $("pmSheetNote"); if (!n) return;
      const s = stem(), moved = !!(sheetStem && s && s !== sheetStem);
      n.hidden = !moved;
      n.textContent = moved ? `Now playing ${app.titleOf(s)}. This sheet still changes ${app.titleOf(sheetStem)}.` : "";
    }
    function renderPlay() {
      if (!isOpen) return;
      // A take in the Suno embed: this button pauses and resumes Load next (the Suno player has its own Pause button).
      const embed = audio.hidden && app.embed && !app.embed.hidden && loadNext.active;
      const playing = embed ? !loadNext.paused : !audio.hidden && !audio.paused;
      $("pmPlay").innerHTML = playing ? ICON.pause : ICON.play;
      $("pmPlay").setAttribute("aria-label", embed ? (playing ? "Pause Load next" : "Resume Load next") : playing ? "Pause" : tapState === "resume" ? "Tap to resume" : "Play");
      $("pmPlay").classList.toggle("tap", tapState === "resume" && !playing);
    }
    let seeking = false;
    function renderTime() {
      if (!isOpen) return;
      const d = audio.hidden ? 0 : audio.duration, c = audio.hidden ? 0 : audio.currentTime;
      const known = Number.isFinite(d) && d > 0;
      if (!seeking) $("pmSeek").value = known ? Math.round(c / d * 1000) : 0;
      $("pmSeek").disabled = !known;
      $("pmElapsed").textContent = clock(c);
      $("pmRemain").textContent = known ? "-" + clock(d - c) : "-0:00";
    }
    // A take with no direct audio plays in the Suno embed: show that embed where the controls are.
    function placeEmbed() {
      const on = isOpen && app.embed && !app.embed.hidden;
      doc.body.classList.toggle("pm-embed", on);
      $("pmEmbedSlot").hidden = !on;
      embedNote = on ? "No direct audio for this take, so it plays in the Suno player here." + (loadNext.active ? "" : loadPref.get() ? " Load next isn't set for it." : " Load next (timer) is off.") : "";
      if (!on) { app.embed?.style.removeProperty("--pm-top"); return; }
      const r = $("pmEmbedSlot").getBoundingClientRect();
      for (const [k, v] of Object.entries({"--pm-top":r.top + "px", "--pm-left":r.left + "px", "--pm-width":r.width + "px", "--pm-height":r.height + "px"})) app.embed.style.setProperty(k, v);
    }

    // ---------- playing ----------
    function playStem(s, {seek = null} = {}) {
      if (!s) return false;
      pendingSeek = seek;
      tapState = ""; statusText = "";
      const ok = app.play(s, {fromPlayer:true});
      if (ok && seek != null && !audio.hidden && audio.readyState >= 1) { audio.currentTime = seek; pendingSeek = null; }
      syncLoadNext(); render(); updateMedia();
      return ok;
    }
    // ---------- Load next ----------
    // Set (or clear) the timer for the take now on screen: only for a take playing in the Suno embed, only when the queue
    // has something after it, and only when its length is known. Called again for the same take it does nothing.
    function syncLoadNext() {
      const s = app.current(), embed = !!s && audio.hidden && app.embed && !app.embed.hidden;
      const hasNext = !!q && (q.items.length > 1 || q.repeat !== "off");
      if (!embed || !hasNext || !loadPref.get() || C.current(q) !== s) { loadNext.cancel(); stopCountdown(); return; }
      if (loadNext.stem === s && loadNext.active) return;
      if (loadNext.start(s, app.durationOf?.(s))) startCountdown(); else stopCountdown();
    }
    function startCountdown() { stopCountdown(); countdown = setInterval(() => { if (isOpen && !doc.hidden) { showStatus(); } }, 1000); }
    function stopCountdown() { if (countdown) clearInterval(countdown); countdown = null; }
    // The take's time is up: load the next take in the dock. It is not started for you ("Tap Play"): the Suno player and
    // the browser both want a tap. With repeat one the same take is shown again for a tap.
    function fireLoadNext() {
      stopCountdown();
      if (!q) return;
      const before = C.current(q), s = C.next(q, {auto:true});
      if (!s) { statusText = "End of the queue."; return render(); }
      if (s === before) { statusText = "Repeat one: tap Play in the Suno player to hear it again."; return render(); }
      playStem(s);
      statusText = "Loaded next: " + app.titleOf(s) + ". Tap Play.";
      render();
    }
    doc.addEventListener("visibilitychange", () => { loadNext.setHidden(doc.hidden); if (!doc.hidden) { if (loadNext.active) startCountdown(); showStatus(); renderPlay(); } });
    function go(dir, {auto = false} = {}) {
      if (!q) return;
      if (dir < 0 && !audio.hidden && audio.currentTime > 3) { audio.currentTime = 0; return; }
      const before = C.current(q), s = dir < 0 ? C.prev(q) : C.next(q, {auto});
      if (!s) { if (auto) { statusText = "End of the queue."; render(); } return; }
      if (s === before && !audio.hidden) { audio.currentTime = 0; playAudio(); render(); return; }
      playStem(s);
    }
    // audio.play(), where a refusal by the browser (NotAllowedError: no tap yet) shows "Tap to resume" instead of a silent stall.
    function playAudio() { audio.play().catch(err => { if (err?.name === "NotAllowedError") needsTap(); }); }
    function needsTap() { if (audio.hidden) return; tapState = "resume"; render(); }
    function setQueue(source, {start = null, play = true} = {}) {
      const pl = P(); if (!pl) return;
      const items = C.buildQueue(source, app.queueData());
      clearUndo();
      if (!items.length) { q = null; statusText = "Nothing to play in " + sourceLabel(source) + "."; render(); return; }
      const keep = q ? {shuffle:q.shuffle, repeat:q.repeat} : {};
      q = C.createQueue(items, {start:start && items.includes(start) ? start : 0, source, ...keep});
      if (play) playStem(C.current(q)); else { syncLoadNext(); render(); }
    }
    function togglePlay() {
      if (!stem()) return openQueueSheet();
      if (audio.hidden) {
        if (app.current() !== stem()) return playStem(stem());
        // In the Suno embed this button is the Load next pause: it can't pause the Suno player itself.
        if (loadNext.active) {
          if (loadNext.paused) { loadNext.resume(); statusText = ""; } else { loadNext.pause(); statusText = "Load next paused. Pause the Suno player too if it is playing."; }
        } else statusText = "Use the Suno player's own Play button.";
        return render();
      }
      if (audio.paused) { tapState = ""; playAudio(); render(); } else audio.pause();
    }

    // ---------- Media Session (lock screen, headset and car controls) ----------
    const MS = root.navigator?.mediaSession;
    function updateMedia() {
      if (!MS || !root.MediaMetadata) return;
      const s = stem(); if (!s) return;
      const t = app.take(s);
      try {
        MS.metadata = new root.MediaMetadata({title:app.titleOf(s), artist:[app.songTitle(app.songOf(s)), t?.writer && t.writer !== "Unknown" ? t.writer : ""].filter(Boolean).join(" · ") || "Scatta",
          album:q ? sourceLabel(q.source) : "Studio Board", artwork:[...(t?.imageUrl ? [{src:t.imageUrl}] : []), {src:"../icon-192.png", sizes:"192x192", type:"image/png"}, {src:"../icon-512.png", sizes:"512x512", type:"image/png"}]});
      } catch (err) {}
    }
    function setHandler(action, fn) { try { MS.setActionHandler(action, fn); } catch (err) {} }   // unsupported actions throw
    if (MS) {
      setHandler("play", () => { if (!audio.hidden) { tapState = ""; playAudio(); } });
      setHandler("pause", () => audio.pause());
      setHandler("previoustrack", () => q ? go(-1) : (audio.currentTime = 0));
      setHandler("nexttrack", () => { if (q) go(1); });
      setHandler("seekto", d => { if (audio.hidden || !Number.isFinite(d?.seekTime)) return; if (d.fastSeek && audio.fastSeek) audio.fastSeek(d.seekTime); else audio.currentTime = d.seekTime; positionState(); });
      setHandler("seekbackward", d => { if (!audio.hidden) audio.currentTime = Math.max(0, audio.currentTime - (d?.seekOffset || 10)); });
      setHandler("seekforward", d => { if (!audio.hidden) audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d?.seekOffset || 10)); });
    }
    function positionState() {
      if (!MS?.setPositionState || audio.hidden || !Number.isFinite(audio.duration) || !(audio.duration > 0)) return;
      try { MS.setPositionState({duration:audio.duration, playbackRate:audio.playbackRate || 1, position:Math.min(audio.currentTime, audio.duration)}); } catch (err) {}
    }

    // The queue moves on by itself when a take ends, open or not, screen on or off.
    audio.addEventListener("ended", () => { if (q && C.current(q) === app.current()) go(1, {auto:true}); });
    audio.addEventListener("loadedmetadata", () => { if (pendingSeek != null) { try { audio.currentTime = pendingSeek; } catch (err) {} pendingSeek = null; } positionState(); renderTime(); });
    audio.addEventListener("timeupdate", renderTime);
    audio.addEventListener("play", () => { if (MS) MS.playbackState = "playing"; if (tapState) { tapState = ""; showStatus(); } renderPlay(); });
    audio.addEventListener("pause", () => { if (MS) MS.playbackState = "paused"; renderPlay(); });
    audio.addEventListener("durationchange", () => { positionState(); renderTime(); });
    audio.addEventListener("seeked", positionState);

    // The board played a take some other way (a card's Play, the song list): follow it, or drop a queue it isn't in.
    function boardPlayed(s) {
      if (q && !q.items.includes(s)) { q = null; clearUndo(); }
      else if (q) C.jump(q, s);
      tapState = ""; syncLoadNext(); updateMedia(); render();
    }
    function stopped() { q = null; tapState = ""; loadNext.cancel(); stopCountdown(); clearUndo(); if (MS) { try { MS.metadata = null; MS.playbackState = "none"; } catch (err) {} } render(); }

    // ---------- Delete with Undo ----------
    function clearUndo() { clearTimeout(undoTimer); undoToken = null; if ($("pmUndo")) $("pmUndo").hidden = true; }
    // Tags the take the ⋯ sheet was opened for. If that take is no longer the one playing (the queue moved on while
    // the sheet was open), it is tagged and taken out of the queue, and playback carries on untouched.
    function tagDelete(s = sheetStem || stem()) {
      const pl = P(); if (!s || !pl) return;
      closeSheet();
      const playing = app.current() === s;
      if (!q && playing) q = C.createQueue([s], {source:null});
      const time = playing && !audio.hidden ? audio.currentTime : 0, name = app.titleOf(s);
      const token = C.deleteTake(pl, q, s, {time, playing});
      if (!token) { statusText = "Couldn't tag that take."; return render(); }
      undoToken = token;
      $("pmUndoText").textContent = `Tagged ${name} to delete on Suno (Cleanup list).`;
      $("pmUndo").hidden = false;
      clearTimeout(undoTimer); undoTimer = setTimeout(clearUndo, C.UNDO_MS);
      app.refresh();
      if (!playing) { statusText = ""; return render(); }
      const nextStem = token.saved?.nextStem;
      if (nextStem) playStem(nextStem); else { audio.pause(); loadNext.cancel(); stopCountdown(); statusText = "That was the last take in the queue."; render(); }
    }
    // Undo puts back only this Delete (see player-core.js undoDelete); any other plan edit since then is kept.
    function undoDelete() {
      const pl = P(); if (!pl || !undoToken) return;
      const res = C.undoDelete(pl, q, undoToken);
      clearUndo();
      if (!res.ok) {
        statusText = res.reason === "deleted" ? "That take was marked deleted on Suno meanwhile, so it stays off."
          : res.reason === "failed" ? "Couldn't remove the Delete tag here. Remove it from Cleanup." : "Too late to undo here. Remove the tag from Cleanup.";
        return render();
      }
      app.refresh();
      const notes = [res.others ? "Your other plan changes since are kept." : "", res.albumKept ? `It wasn't put back on ${res.albumKept} because that tracklist changed. Add it again with Add to album.` : ""].filter(Boolean);
      statusText = notes.length ? `Put back ${app.titleOf(res.stem)}. ` + notes.join(" ") : "";
      if (res.resume) { const keep = statusText; playStem(res.stem, {seek:res.time}); statusText = keep; }
      render();
    }

    // ---------- sheets ----------
    function openSheet(kind, html, title, forStem = null) {
      sheet = kind; sheetStem = forStem;
      $("pmSheet").innerHTML = `<div class="pm-grab" aria-hidden="true"></div><h2 id="pmSheetTitle">${esc(title)}</h2><p class="pm-hint pm-sheet-note" id="pmSheetNote" role="status" hidden></p>${html}<button class="pm-sheet-done" type="button" data-pm="sheet-close">Done</button>`;
      $("pmSheet").hidden = false; $("pmScrim").hidden = false;
      doc.body.classList.add("pm-sheet");   // the Suno embed sits above the player, so it steps aside while a sheet is open
      renderSheetNote();
      ($("pmSheet").querySelector("input, [data-focus]") || $("pmSheet").querySelector("button"))?.focus();
    }
    function closeSheet() {
      // A score or note typed but not yet committed (Escape, Done, a tap on the scrim) is saved for the sheet's take.
      if (sheet === "score" && sheetStem) {
        const sc = $("pmScoreIn"), nt = $("pmNoteIn");
        if (sc) commitScore(sc.value);
        if (nt && C.noteTake(P(), sheetStem, nt.value)) app.refresh();
      }
      sheet = null; sheetStem = null; doc.body.classList.remove("pm-sheet"); $("pmSheet").hidden = true; $("pmScrim").hidden = true; $("pmSheet").innerHTML = "";
    }
    function openScoreSheet(s = stem()) {
      if (!s) return;
      const r = P().rating(s), chips = [40, 50, 60, 70, 75, 80, 85, 90, 95];
      openSheet("score", `<div class="pm-score-row"><input id="pmScoreIn" type="number" min="0" max="100" step="1" inputmode="numeric" value="${r.score ?? ""}" placeholder="–" aria-label="Score, 0 to 100">
        <button type="button" class="pm-btn" data-pm="score-clear">Clear</button></div>
        <div class="pm-chips">${chips.map(n => `<button type="button" class="pm-btn${r.score === n ? " on" : ""}" data-score="${n}">${n}</button>`).join("")}</div>
        <label class="pm-note">Note<textarea id="pmNoteIn" rows="3" maxlength="20000" placeholder="Listening note for this take">${esc(r.note || "")}</textarea></label>
        <p class="pm-hint">Same score and note as the take card on the board.</p>`, "Score " + app.titleOf(s), s);
    }
    // Only while the score sheet is open, for its take: a late change event (the input losing focus as the sheet
    // closes) must not fall through to whatever is playing now.
    function commitScore(raw) {
      const s = sheet === "score" ? sheetStem : null; if (!s) return;
      const res = C.scoreTake(P(), s, raw);
      const input = $("pmScoreIn"); if (input) input.value = res.value ?? "";
      for (const b of $("pmSheet").querySelectorAll("[data-score]")) b.classList.toggle("on", Number(b.dataset.score) === res.value);
      if (res.changed) app.refresh();
      render();
    }
    function openAlbumSheet(s = stem()) {
      const pl = P(); if (!s || !pl) return;
      const albums = Object.entries(pl.state.albums).sort(([, x], [, y]) => x.created - y.created);
      openSheet("album", `<div class="pm-list">${albums.map(([id, a]) => { const n = a.order.indexOf(s); return `<button type="button" class="pm-row${n >= 0 ? " on" : ""}" data-album="${esc(id)}"${n >= 0 ? ' aria-disabled="true"' : ""}><b>${esc(a.name)}</b><small>${n >= 0 ? "On it, track " + (n + 1) : a.order.length + " tracks"}</small></button>`; }).join("")}</div>
        <p class="pm-hint">Adds it the same way the board does. If the song already has a take on that album, the board asks first.</p>`, "Add " + app.titleOf(s) + " to", s);
    }
    function openQueueSheet() {
      const pl = P(); if (!pl) return;
      const s = stem(), song = s ? app.songOf(s) : app.currentSong();
      const albums = Object.entries(pl.state.albums).sort(([, x], [, y]) => x.created - y.created);
      const sessions = Object.entries(pl.state.sessions || {}).sort(([, x], [, y]) => (y.created || 0) - (x.created || 0));
      const count = src => C.buildQueue(src, app.queueData()).length;
      const src = (label, source, note = "") => { const n = count(source); return `<button type="button" class="pm-row" data-source='${esc(JSON.stringify(source))}'${n ? "" : " disabled"}><b>${esc(label)}</b><small>${n} take${n === 1 ? "" : "s"}${note ? " · " + esc(note) : ""}</small></button>`; };
      // Your queue: takes added with "Add to queue" on the board. Play queue starts it; Clear queue empties it.
      const mine = C.buildQueue({kind:"custom"}, app.queueData());
      const mineRows = mine.map(x => `<div class="pm-crow"><span><b>${esc(app.titleOf(x))}</b><small>${esc(app.songTitle(app.songOf(x)))}</small></span><button type="button" class="pm-btn" data-custom-remove="${esc(x)}" aria-label="Remove ${esc(app.titleOf(x))} from your queue">Remove</button></div>`).join("");
      const unscoredAll = count({kind:"unscored", batch:"all"});
      const batchBtns = C.BATCH_SIZES.map(b => `<button type="button" class="pm-btn${C.batchOf(batch) === b ? " on" : ""}" data-batch="${b}" aria-pressed="${C.batchOf(batch) === b}">${b === "all" ? "All" : b}</button>`).join("");
      const upNext = q ? q.order.map((i, p) => { const x = q.items[i]; return `<button type="button" class="pm-row${p === q.pos ? " now" : ""}" data-jump="${esc(x)}"><b>${p === q.pos ? "▶ " : ""}${esc(app.titleOf(x))}</b><small>${esc(app.songTitle(app.songOf(x)))}</small></button>`; }).join("") : "";
      openSheet("queue", `${q ? `<h3>Up next</h3><div class="pm-list pm-upnext">${upNext}</div>` : ""}
        <h3>Your queue</h3>
        ${mine.length ? `<div class="pm-list pm-mine">${mineRows}</div>` : `<p class="pm-hint">Empty. Use Add to queue on a take card or a take row on the board.</p>`}
        <div class="pm-chips"><button type="button" class="pm-btn" data-pm="play-queue"${mine.length ? "" : " disabled"}>Play queue (${mine.length})</button><button type="button" class="pm-btn" data-pm="clear-queue"${mine.length ? "" : " disabled"}>Clear queue</button></div>
        <h3>Load next (timer)</h3>
        <div class="pm-chips"><button type="button" class="pm-btn${loadPref.get() ? " on" : ""}" data-load-next="${loadPref.get() ? "off" : "on"}" role="switch" aria-checked="${loadPref.get()}" id="pmLoadNextSwitch">Load next (timer): ${loadPref.get() ? "On" : "Off"}</button></div>
        <p class="pm-hint">Timer based: it counts the take's length and does not know about pauses or seeks inside Suno's player, so it can load the next take while you have paused there. Turn it off and nothing loads by itself; Next still works.</p>
        <h3>Unscored batch</h3>
        <div class="pm-chips" role="group" aria-label="Unscored batch size">${batchBtns}</div>
        <h3>Play from</h3><div class="pm-list">
        ${song ? src(app.songTitle(song) + ": all takes", {kind:"song", key:song}) : ""}
        ${src("Unscored takes · " + batchText(batch), {kind:"unscored", batch}, unscoredAll > count({kind:"unscored", batch}) ? unscoredAll + " unscored in all" : "")}
        ${albums.map(([id, a]) => src("Album: " + a.name, {kind:"album", id})).join("")}
        ${sessions.map(([id, x]) => src("Session: " + x.name, {kind:"session", id})).join("")}</div>`, "Queue");
      $("pmSheet").querySelector(".pm-row.now")?.scrollIntoView?.({block:"center"});
    }
    function openMoreSheet(title, s = stem()) {
      if (!s) return;
      const pl = P(), tagged = pl.tagged(s);
      openSheet("more", `<div class="pm-list">
        <button type="button" class="pm-row" data-pm="open-song"><b>Open the song page</b><small>${esc(app.songTitle(app.songOf(s)))}</small></button>
        <a class="pm-row" href="${esc(app.sunoUrl(s))}" target="_blank" rel="noopener"><b>Open in Suno ↗</b><small>Opens the take on suno.com</small></a>
        <button type="button" class="pm-row" data-pm="file"><b>Play a file instead</b><small>An audio file on this device, for this take</small></button>
        ${tagged ? `<p class="pm-hint">This take is already tagged Delete. Remove the tag from Cleanup.</p>` : `<button type="button" class="pm-row pm-danger" data-pm="delete" data-focus><b>Delete</b><small>Tags it for the Suno cleanup list and skips to the next take. Nothing is deleted on Suno from here.</small></button>`}
      </div>`, title || app.titleOf(s), s);
    }

    // ---------- your queue (the list lives in app.js: memory + sessionStorage only) ----------
    // A take added while the custom queue is playing joins the end of it.
    function queueAdded(s) {
      if (q?.source?.kind === "custom" && C.append(q, s)) { if (isOpen) render(); if (sheet === "queue") openQueueSheet(); }
    }
    function removeCustom(s) {
      app.custom.remove(s);
      if (q?.source?.kind === "custom" && q.items.includes(s)) {
        const wasCurrent = C.current(q) === s, saved = C.remove(q, s);
        if (!q.items.length) { q = null; loadNext.cancel(); stopCountdown(); }
        else if (wasCurrent) { if (saved.nextStem) playStem(saved.nextStem); else { audio.pause(); loadNext.cancel(); stopCountdown(); statusText = "That was the last take in the queue."; } }
      }
      render(); if (sheet === "queue") openQueueSheet();
    }
    function clearCustom() {
      app.custom.clear();
      // What is playing keeps playing; it just isn't in a queue any more.
      if (q?.source?.kind === "custom") { q = null; loadNext.cancel(); stopCountdown(); }
      render(); if (sheet === "queue") openQueueSheet();
    }
    // The dock's media changed under the queue (a file was picked, or a direct audio failed over to the Suno embed).
    function mediaChanged() { syncLoadNext(); render(); }

    // ---------- open / close ----------
    function open(source = null) {
      if (!isOpen) {
        isOpen = true; el.hidden = false; doc.body.classList.add("pm-open");
        try { root.history.pushState({...(root.history.state || {}), playerMode:true}, "", root.location.href); } catch (err) {}
      }
      if (source) setQueue(source);
      else if (!q) {
        const now = app.current(), song = now ? app.songOf(now) : app.currentSong();
        if (now && song) setQueue({kind:"song", key:song}, {start:now, play:false});
        else if (song) setQueue({kind:"song", key:song}, {play:false});
      }
      render(); updateMedia();
      el.querySelector('[data-pm="play"]').focus({preventScroll:true});
    }
    function close({fromHistory = false, keepHistory = false} = {}) {
      if (!isOpen) return;
      isOpen = false; closeSheet(); el.hidden = true; doc.body.classList.remove("pm-open", "pm-embed");
      app.embed?.style.removeProperty("--pm-top");
      if (!fromHistory && root.history.state?.playerMode) {
        if (keepHistory) { const {playerMode, ...st} = root.history.state; root.history.replaceState(st, "", root.location.href); }
        else root.history.back();
      }
    }
    root.addEventListener("popstate", () => { if (isOpen && !root.history.state?.playerMode) close({fromHistory:true}); });
    root.addEventListener("resize", placeEmbed);
    el.addEventListener("scroll", placeEmbed, {passive:true});   // on a short screen the player scrolls; the embed follows its slot

    // ---------- input ----------
    el.addEventListener("click", e => {
      const t = e.target.closest("button, a"); if (!t) { if (e.target === $("pmScrim")) closeSheet(); return; }
      const act = t.dataset.pm;
      if (act === "close") return close();
      if (act === "play") return togglePlay();
      if (act === "prev") return go(-1);
      if (act === "next") return go(1);
      if (act === "shuffle") { if (q) { C.setShuffle(q, !q.shuffle); render(); } return; }
      if (act === "repeat") { if (q) { C.cycleRepeat(q); render(); } return; }
      if (act === "score") return openScoreSheet();
      if (act === "album") return openAlbumSheet();
      if (act === "queue") return openQueueSheet();
      if (act === "more") return openMoreSheet();
      if (act === "sheet-close") return closeSheet();
      if (act === "play-queue") { closeSheet(); return setQueue({kind:"custom"}); }
      if (act === "clear-queue") return clearCustom();
      if (act === "undo") return undoDelete();
      if (act === "delete") return tagDelete();
      if (act === "score-clear") return commitScore("");
      if (act === "file") { const s = sheetStem || stem(); closeSheet(); return app.pickFile(s); }
      if (act === "open-song") { const s = sheetStem || stem(); close({keepHistory:true}); return app.openSong(app.songOf(s), s); }
      if (t.dataset.score) return commitScore(t.dataset.score);
      if (t.dataset.album && t.getAttribute("aria-disabled") !== "true") {
        const s = sheetStem || stem(); if (!s) return;
        P().placeTake(s, t.dataset.album); app.refresh(); return openAlbumSheet(s);
      }
      if (t.dataset.loadNext) { loadPref.set(t.dataset.loadNext === "on"); syncLoadNext(); render(); return openQueueSheet(); }
      if (t.dataset.batch) { batch = C.batchOf(t.dataset.batch); return openQueueSheet(); }
      if (t.dataset.customRemove) return removeCustom(t.dataset.customRemove);
      if (t.dataset.jump) { closeSheet(); C.jump(q, t.dataset.jump); return playStem(t.dataset.jump); }
      if (t.dataset.source) { closeSheet(); return setQueue(JSON.parse(t.dataset.source)); }
    });
    $("pmScrim").addEventListener("click", closeSheet);
    el.addEventListener("change", e => {
      if (e.target.id === "pmScoreIn") commitScore(e.target.value);
      if (e.target.id === "pmNoteIn") { const s = sheet === "score" ? sheetStem : null; if (s && C.noteTake(P(), s, e.target.value)) app.refresh(); }
    });
    el.addEventListener("keydown", e => { if (e.target.id === "pmScoreIn" && e.key === "Enter") { e.preventDefault(); commitScore(e.target.value); closeSheet(); } });
    const seek = $("pmSeek");
    seek.addEventListener("input", () => { seeking = true; const d = audio.duration; if (Number.isFinite(d)) $("pmElapsed").textContent = clock(seek.value / 1000 * d); });
    seek.addEventListener("change", () => { seeking = false; const d = audio.duration; if (!audio.hidden && Number.isFinite(d)) { audio.currentTime = seek.value / 1000 * d; positionState(); } renderTime(); });
    // Keys while open: Space play/pause, arrows next/previous, Escape closes a sheet, then the player. The board's own
    // take keys (S, M, A, C...) are held back so they can't act on a card hidden under the player.
    root.addEventListener("keydown", e => {
      if (!isOpen || e.ctrlKey || e.metaKey || e.altKey) return;
      if (doc.querySelector("dialog[open]")) return;
      const typing = e.target.closest?.("input:not([type=range]),textarea,select,[contenteditable]");
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return sheet ? closeSheet() : close(); }
      if (typing) return;
      const keys = {" ":togglePlay, "k":togglePlay, "ArrowRight":() => go(1), "ArrowLeft":() => go(-1), "j":() => go(1)};
      if (keys[e.key] && !(e.key === " " && e.target.closest?.("button, a"))) { e.preventDefault(); keys[e.key](); }
      if (e.key.length === 1 || keys[e.key]) e.stopPropagation();
    }, true);

    // Artwork: swipe = next/previous only; press and hold (or right-click) = the actions sheet. Touches that start at the
    // screen edges are left alone for the system back gesture.
    const art = $("pmArt");
    let press = null;
    art.addEventListener("pointerdown", e => {
      if (e.button > 0) return;
      if (e.clientX < EDGE_PX || e.clientX > root.innerWidth - EDGE_PX) { press = null; return; }
      press = {x:e.clientX, y:e.clientY, long:false, timer:setTimeout(() => { if (press) { press.long = true; openMoreSheet(app.titleOf(stem() || "")); } }, LONG_PRESS_MS)};
    });
    art.addEventListener("pointermove", e => { if (press && !press.long && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) clearTimeout(press.timer); });
    const endPress = e => {
      if (!press) return;
      clearTimeout(press.timer);
      const dx = e.clientX - press.x, dy = e.clientY - press.y, long = press.long;
      press = null;
      if (long || e.type === "pointercancel") return;
      if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
    };
    art.addEventListener("pointerup", endPress);
    art.addEventListener("pointercancel", endPress);
    art.addEventListener("contextmenu", e => { e.preventDefault(); if (press) { clearTimeout(press.timer); press = null; } openMoreSheet(); });
    art.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === "ContextMenu") { e.preventDefault(); openMoreSheet(); } });

    return {open, close, boardPlayed, stopped, queueAdded, mediaChanged, needsTap, get loadNext() { return loadNext; }, get queue() { return q; }, get isOpen() { return isOpen; }, setQueue, render, tagDelete, undoDelete, get undoToken() { return undoToken; }};
  }
  root.StudioPlayerMode = {mount};
})(typeof window === "object" ? window : globalThis);
