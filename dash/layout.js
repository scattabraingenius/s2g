/* Dashboard layout: which cards show, in what order, and how wide, per named layout.

   Saved in grind.dashboard.v1 under `layouts[name]`, on this browser only (never synced). The name
   comes from ?layout=<name>, so two dashboard windows in one browser profile can each keep their own
   arrangement. Widths are stored as a fraction of the row, not a column count, so one layout reads
   the same on a phone, a 1920 monitor and a 4K wall screen: "half the row" stays half the row.

   The pure functions are exported for tests. mount() wires the DOM: column count from the grid's
   own width, card order and spans, and an Edit layout mode: drag the handle to move a card, drag the
   bottom-right corner to resize it, Hide to hide it.

   Width snaps to a quarter of a column (the grid runs FINE sub-columns per column), and height is
   free in pixels with a magnetic snap to the bottom edges of other cards, so cards can be lined up. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrindLayout = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";
  const MIN_COL = 280, GAP = 14, MAX_COLS = 8, FINE = 4, MIN_H = 60, MAX_H = 2400, SNAP_PX = 10;
  /* Sub-columns the grid really runs: a phone (one column) keeps every card full width. */
  const fineFor = cols => cols > 1 ? cols * FINE : 1;
  const clampH = h => Math.round(Math.max(MIN_H, Math.min(MAX_H, h)));

  function colsFor(width, min = MIN_COL, gap = GAP, max = MAX_COLS) {
    if (!Number.isFinite(width) || width <= 0) return 1;
    return Math.max(1, Math.min(max, Math.floor((width + gap) / (min + gap))));
  }
  function layoutName(search) {
    let raw = "";
    try { raw = new URLSearchParams(search || "").get("layout") || ""; } catch (e) {}
    const name = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
    return name || "default";
  }
  const clampFrac = f => Number.isFinite(f) ? Math.min(1, Math.max(0.01, f)) : null;

  /* Saved layout + card registry -> a complete layout. Unknown ids are dropped, cards added to the
     registry later are appended at the end with their default width, and bad widths fall back.
     If a saved layout references any id in opts.legacyIds (e.g. an old pre-split card), fall back
     cleanly to the new defaults so old saved layouts never produce a broken grid. */
  function hasLegacyIds(saved, legacyIds) {
    if (!saved || typeof saved !== "object" || !Array.isArray(legacyIds) || !legacyIds.length) return false;
    const old = new Set(legacyIds);
    if (Array.isArray(saved.order) && saved.order.some(id => old.has(id))) return true;
    if (Array.isArray(saved.hidden) && saved.hidden.some(id => old.has(id))) return true;
    if (saved.frac && typeof saved.frac === "object" && Object.keys(saved.frac).some(id => old.has(id))) return true;
    return false;
  }
  function resolve(saved, registry, opts) {
    const ids = registry.map(c => c.id);
    const s = saved && typeof saved === "object" && !hasLegacyIds(saved, opts && opts.legacyIds) ? saved : {};
    const order = (Array.isArray(s.order) ? s.order : []).filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i);
    for (const id of ids) if (!order.includes(id)) order.push(id);
    const frac = {};
    for (const c of registry) frac[c.id] = clampFrac(s.frac && s.frac[c.id]) ?? c.frac;
    const hidden = (Array.isArray(s.hidden) ? s.hidden : []).filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i);
    const height = {};
    for (const c of registry) {
      const h = s.height && s.height[c.id];
      if (Number.isFinite(h)) height[c.id] = clampH(h);
    }
    return {order, frac, hidden, height};
  }
  /* Halves round down (1.5 columns -> 1), so a row of shares that adds up to 1 (a quarter, a quarter,
     a half) still fits on one row at 6 columns instead of spilling over. */
  function spanFor(frac, cols) { return Math.max(1, Math.min(cols, Math.ceil(frac * cols - 0.5))); }
  /* Spans for the visible cards in order. When the next card does not fit on a row, the row's last
     card stretches to the end, so no screen width leaves a hole beside a card. The very last card
     keeps its own width, so "Narrower" on it always does something visible. Order never changes. */
  function packSpans(layout, cols) {
    const ids = layout.order.filter(id => !layout.hidden.includes(id)), out = {};
    let used = 0, last = null;
    for (const id of ids) {
      const s = spanFor(layout.frac[id], cols);
      if (used + s > cols) { if (last) out[last] += cols - used; used = 0; }
      out[id] = s; used += s; last = id;
    }
    return out;
  }

  /* Move a card one place earlier (-1) or later (+1) among the visible cards. */
  function move(layout, id, delta) {
    const visible = layout.order.filter(x => !layout.hidden.includes(x));
    const i = visible.indexOf(id), j = i + delta;
    if (i < 0 || j < 0 || j >= visible.length) return layout;
    const other = visible[j], order = layout.order.slice();
    const a = order.indexOf(id), b = order.indexOf(other);
    order[a] = other; order[b] = id;
    return {...layout, order};
  }
  /* Place `id` directly before `beforeId` (or at the end when beforeId is null). */
  function place(layout, id, beforeId) {
    if (id === beforeId) return layout;
    const order = layout.order.filter(x => x !== id);
    const at = beforeId == null ? order.length : order.indexOf(beforeId);
    order.splice(at < 0 ? order.length : at, 0, id);
    return {...layout, order};
  }
  /* Wider or narrower by one of the current columns. */
  function resize(layout, id, delta, cols) {
    const span = Math.max(1, Math.min(cols, spanFor(layout.frac[id], cols) + delta));
    return {...layout, frac: {...layout.frac, [id]: span / cols}};
  }
  /* Set a card's height in px (null = fit its content). */
  function setHeight(layout, id, h) {
    const height = {...layout.height};
    if (h == null || !Number.isFinite(h)) delete height[id]; else height[id] = clampH(h);
    return {...layout, height};
  }
  /* Pointer position -> width in sub-columns, rounded to the nearest one. */
  function spanFromWidth(width, gridWidth, fine, gap = GAP) {
    const col = (gridWidth - (fine - 1) * gap) / fine;
    if (!(col > 0)) return 1;
    return Math.max(1, Math.min(fine, Math.round((width + gap) / (col + gap))));
  }
  /* Height that lands within SNAP_PX of another card's bottom edge (relative to this card's top)
     sticks to it, so neighbours line up exactly. */
  function snapHeight(h, edges, px = SNAP_PX) {
    let best = null;
    for (const e of edges || []) if (Math.abs(e - h) <= px && (best == null || Math.abs(e - h) < Math.abs(best - h))) best = e;
    return clampH(best ?? h);
  }
  function setHidden(layout, id, hide) {
    const hidden = layout.hidden.filter(x => x !== id);
    if (hide) hidden.push(id);
    return {...layout, hidden};
  }

  /* ---------------- DOM ---------------- */
  function mount(opts) {
    const {grid, registry, prefs, save, search, onResize, bar, toggle, legacyIds} = opts;
    const name = layoutName(search);
    const store = () => { prefs.layouts = prefs.layouts && typeof prefs.layouts === "object" ? prefs.layouts : {}; return prefs.layouts; };
    const saved = store()[name];
    let layout = resolve(saved, registry, {legacyIds}), cols = 4, editing = false;
    if (hasLegacyIds(saved, legacyIds)) { delete store()[name]; save(); }
    const cards = new Map(registry.map(c => [c.id, grid.querySelector(`[data-card="${c.id}"]`)]).filter(([, el]) => el));
    const title = id => (registry.find(c => c.id === id) || {}).title || id;

    function persist() { store()[name] = {order: layout.order, frac: layout.frac, hidden: layout.hidden, height: layout.height}; save(); }
    function apply() {
      const fine = fineFor(cols);
      grid.style.setProperty("--cols", fine);
      const want = layout.order.map(id => cards.get(id)).filter(Boolean);
      if (want.some((el, i) => grid.children[i] !== el)) for (const el of want) grid.appendChild(el);
      const spans = packSpans(layout, fine);
      for (const id of layout.order) {
        const el = cards.get(id); if (!el) continue;
        const isHidden = layout.hidden.includes(id);
        el.hidden = isHidden;
        el.dataset.layoutHidden = isHidden ? "1" : "";
        el.style.gridColumn = isHidden ? "" : `span ${spans[id]}`;
        const h = layout.height[id];
        el.style.height = h ? `${h}px` : "";
        el.classList.toggle("sized", !!h);
      }
      if (editing) paintBar();
    }
    function measure() {
      const next = colsFor(grid.clientWidth);
      if (next !== cols) { cols = next; apply(); }
    }

    /* Edit mode: a small toolbar (drag handle, Hide) and a resize corner on each card, plus a bar
       listing hidden cards with Reset and Done. */
    function tools(id) {
      const t = document.createElement("div");
      t.className = "card-tools";
      t.innerHTML = `<button type="button" class="ct-drag" data-act="drag" aria-label="Drag ${title(id)}" title="Drag to move">⠿ Move</button>
        <button type="button" data-act="hide" aria-label="Hide ${title(id)}" title="Hide">Hide</button>`;
      t.addEventListener("click", e => {
        const act = e.target.closest("button")?.dataset.act;
        if (act !== "hide") return;
        layout = setHidden(layout, id, true);
        persist(); apply();
        bar.querySelector("button")?.focus();
      });
      t.querySelector(".ct-drag").addEventListener("pointerdown", e => startDrag(e, id));
      return t;
    }
    function corner(id) {
      const c = document.createElement("button");
      c.type = "button";
      c.className = "card-resize";
      c.setAttribute("aria-label", `Resize ${title(id)}. Arrow keys change width and height; double-click fits height to content.`);
      c.title = "Drag to resize · double-click to fit height";
      c.addEventListener("pointerdown", e => startResize(e, id));
      c.addEventListener("dblclick", () => { layout = setHeight(layout, id, null); persist(); apply(); });
      c.addEventListener("keydown", e => {
        const fine = fineFor(cols), el = cards.get(id);
        let span = packSpans(layout, fine)[id] || 1, h = layout.height[id] || Math.round(el.getBoundingClientRect().height);
        const step = e.shiftKey ? 40 : 8;
        if (e.key === "ArrowLeft") span -= 1; else if (e.key === "ArrowRight") span += 1;
        else if (e.key === "ArrowUp") h -= step; else if (e.key === "ArrowDown") h += step;
        else return;
        e.preventDefault();
        span = Math.max(1, Math.min(fine, span));
        layout = {...layout, frac: {...layout.frac, [id]: span / fine}};
        if (e.key === "ArrowUp" || e.key === "ArrowDown") layout = setHeight(layout, id, h);
        persist(); apply();
      });
      return c;
    }
    /* Corner drag: width snaps to the nearest sub-column, height follows the pointer and sticks to
       other cards' bottom edges. Saved on release. */
    function startResize(e, id) {
      e.preventDefault(); e.stopPropagation();
      const el = cards.get(id), handle = globalThis;
      el.classList.add("resizing");
      const others = [...cards.entries()].filter(([oid, o]) => oid !== id && !o.hidden);
      const moveTo = ev => {
        const box = el.getBoundingClientRect(), fine = fineFor(cols);
        const span = spanFromWidth(ev.clientX - box.left, grid.clientWidth, fine);
        const edges = others.map(([, o]) => o.getBoundingClientRect().bottom - box.top).filter(v => v > 0);
        layout = {...layout, frac: {...layout.frac, [id]: span / fine}};
        layout = setHeight(layout, id, snapHeight(ev.clientY - box.top, edges));
        apply();
      };
      const end = () => {
        el.classList.remove("resizing");
        handle.removeEventListener("pointermove", moveTo);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        persist();
      };
      handle.addEventListener("pointermove", moveTo);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    }
    function paintBar() {
      const hidden = layout.hidden.filter(id => cards.has(id));
      bar.innerHTML = `<span class="lb-name">Editing layout <b>${name}</b></span>
        ${hidden.length ? `<span class="lb-hidden">Hidden: ${hidden.map(id => `<button type="button" class="chip" data-show-card="${id}">+ ${title(id)}</button>`).join(" ")}</span>` : ""}
        <span class="lb-actions"><button type="button" class="chip" data-lb="reset">Reset</button><button type="button" class="chip on" data-lb="done">Done</button></span>`;
    }
    bar.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.showCard) { layout = setHidden(layout, b.dataset.showCard, false); persist(); apply(); }
      else if (b.dataset.lb === "reset") { delete store()[name]; save(); layout = resolve(null, registry); apply(); }
      else if (b.dataset.lb === "done") setEditing(false);
    });
    function setEditing(on) {
      editing = on;
      document.body.classList.toggle("editing", on);
      bar.hidden = !on;
      toggle.setAttribute("aria-pressed", String(on));
      for (const [id, el] of cards) {
        el.querySelector(":scope > .card-tools")?.remove();
        el.querySelector(":scope > .card-resize")?.remove();
        if (on) { el.prepend(tools(id)); el.append(corner(id)); }
      }
      if (on) paintBar(); else toggle.focus();
    }
    toggle.addEventListener("click", () => setEditing(!editing));

    /* Drag: hovering another card moves this one before or after it, depending on which half of that
       card the pointer is over. Saved on release. Listens on the window rather than capturing the
       pointer, because moving the card in the DOM would drop a capture mid-drag. */
    function startDrag(e, id) {
      e.preventDefault();
      const el = cards.get(id), handle = globalThis;
      el.classList.add("dragging");
      const moveTo = ev => {
        const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-card]");
        if (!target || target === el || target.hidden) return;
        const box = target.getBoundingClientRect(), after = ev.clientX > box.left + box.width / 2;
        const tid = target.dataset.card, order = layout.order.filter(x => x !== id);
        const next = after ? order[order.indexOf(tid) + 1] ?? null : tid;
        layout = place(layout, id, next); apply();
      };
      const end = () => {
        el.classList.remove("dragging");
        handle.removeEventListener("pointermove", moveTo);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        persist();
      };
      handle.addEventListener("pointermove", moveTo);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    }

    /* Column count follows the grid's own width; each card also reports its own size changes so its
       charts redraw when only the card changes (a wider span, edit mode), not just the window. */
    globalThis.addEventListener?.("resize", measure);   // window resizes re-measure at once, before observers run
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(measure).observe(grid);
      const seen = new Map();
      const ro = new ResizeObserver(entries => {
        for (const en of entries) {
          const id = en.target.dataset.card, w = Math.round(en.contentRect.width);
          if (seen.get(id) === w) continue;
          seen.set(id, w);
          onResize?.(id);
        }
      });
      for (const el of cards.values()) ro.observe(el);
    }
    measure(); apply();
    return {name, get layout() { return layout; }, get cols() { return cols; }, setEditing};
  }

  return {colsFor, fineFor, layoutName, resolve, spanFor, packSpans, move, place, resize, setHeight, spanFromWidth, snapHeight, setHidden, mount, MIN_COL, MAX_COLS, FINE};
});
