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

  /* Exact column spans for visible cards without stretching the last card of a row. */
  function exactSpans(layout, cols) {
    const out = {};
    for (const id of layout.order) {
      if (layout.hidden.includes(id)) continue;
      out[id] = spanFor(layout.frac[id], cols);
    }
    return out;
  }

  /* ---------------- profiles ---------------- */
  const escHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cloneLayout = l => ({
    order: l.order.slice(),
    frac: { ...l.frac },
    hidden: l.hidden.slice(),
    height: { ...l.height },
  });
  function cleanProfileName(raw) {
    return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  }
  function humanizeId(id) {
    const clean = String(id || "default").trim();
    if (!clean || clean === "default") return "Default";
    return clean.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  }
  function profileIdFor(name, usedIds = [], suffix = "") {
    const used = new Set(Array.isArray(usedIds) ? usedIds : []);
    const slug = cleanProfileName(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "profile";
    const sfx = String(suffix ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
    const base = (sfx ? `${slug}-${sfx}` : slug).slice(0, 32).replace(/-+$/, "") || "profile";
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(`${base.slice(0, 28)}-${n}`)) n++;
    return `${base.slice(0, 28)}-${n}`;
  }
  function hasNameCollision(profiles, name, excludeId = null) {
    const target = cleanProfileName(name).toLowerCase();
    if (!target) return false;
    for (const [id, p] of Object.entries(profiles || {})) {
      if (id === excludeId) continue;
      if (cleanProfileName(p && p.name).toLowerCase() === target) return true;
    }
    return false;
  }
  function normalizeProfiles(rawLayouts, registry, opts = {}) {
    const out = {};
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    const src = rawLayouts && typeof rawLayouts === "object" ? rawLayouts : {};
    for (const [rawId, entry] of Object.entries(src)) {
      const id = String(rawId || "").trim().slice(0, 40);
      if (!id || !entry || typeof entry !== "object") continue;
      const r = resolve(entry, registry, { legacyIds: opts.legacyIds });
      const created = Number.isFinite(entry.created) ? entry.created : (id === "default" ? 0 : now);
      const updated = Number.isFinite(entry.updated) ? entry.updated : created;
      out[id] = {
        id,
        name: cleanProfileName(entry.name) || humanizeId(id),
        ...r,
        created,
        updated,
      };
    }
    if (opts.ensureId) {
      const eid = String(opts.ensureId).trim().slice(0, 40);
      if (eid && !out[eid]) {
        const r = resolve(null, registry);
        const created = eid === "default" ? 0 : now;
        out[eid] = { id: eid, name: humanizeId(eid), ...r, created, updated: created };
      }
    }
    if (!Object.keys(out).length) {
      out.default = { id: "default", name: "Default", ...resolve(null, registry), created: 0, updated: 0 };
    }
    return out;
  }
  function listProfiles(profiles) {
    return Object.values(profiles || {}).sort((a, b) =>
      (a.created || 0) - (b.created || 0) ||
      String(a.name || "").localeCompare(String(b.name || "")) ||
      String(a.id || "").localeCompare(String(b.id || ""))
    );
  }
  function createProfile(profiles, name, sourceLayout, registry, opts = {}) {
    const clean = cleanProfileName(name);
    if (!clean) return { error: "Enter a profile name." };
    if (hasNameCollision(profiles, clean)) return { error: "A profile with that name already exists." };
    const usedIds = [...Object.keys(profiles || {}), ...(Array.isArray(opts.reservedIds) ? opts.reservedIds : [])];
    const suffix = opts.suffix !== undefined ? opts.suffix : Math.random().toString(36).slice(2, 6);
    const id = profileIdFor(clean, usedIds, suffix);
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    const r = sourceLayout ? resolve(sourceLayout, registry) : resolve(null, registry);
    const profile = { id, name: clean, ...cloneLayout(r), created: now, updated: now };
    return { profiles: { ...(profiles || {}), [id]: profile }, profile };
  }
  function renameProfile(profiles, id, newName, opts = {}) {
    if (!profiles || !profiles[id]) return { error: "Profile not found." };
    const clean = cleanProfileName(newName);
    if (!clean) return { error: "Enter a profile name." };
    if (hasNameCollision(profiles, clean, id)) return { error: "A profile with that name already exists." };
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    const profile = { ...profiles[id], name: clean, updated: now };
    return { profiles: { ...profiles, [id]: profile }, profile };
  }
  function deleteProfile(profiles, id) {
    if (!profiles || !profiles[id]) return { error: "Profile not found." };
    const keys = Object.keys(profiles);
    if (keys.length <= 1) return { error: "Keep at least one profile." };
    const next = { ...profiles };
    delete next[id];
    const remaining = listProfiles(next);
    return { profiles: next, nextActiveId: remaining[0].id };
  }
  function duplicateNameFor(profiles, baseName) {
    const base = cleanProfileName(baseName) || "Profile";
    let candidate = `${base.slice(0, 35).trim()} copy`;
    if (!hasNameCollision(profiles, candidate)) return candidate;
    let n = 2;
    while (n < 100) {
      const sfx = ` copy ${n}`;
      candidate = `${base.slice(0, Math.max(1, 40 - sfx.length)).trim()}${sfx}`;
      if (!hasNameCollision(profiles, candidate)) return candidate;
      n++;
    }
    return candidate;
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
    const {
      grid, registry, prefs, save, search, onResize, bar, toggle, legacyIds,
      profileCtl, profileSelect, manageBtn, profilePanel, restricted, onProfilesChange, getSyncLabel,
    } = opts;
    let hasQueryLayout = false;
    try { hasQueryLayout = new URLSearchParams(search || "").has("layout"); } catch (e) {}
    const pinnedId = hasQueryLayout ? layoutName(search) : null;
    const lockedProfiles = !!restricted || hasQueryLayout;

    const rawLayouts = prefs.layouts && typeof prefs.layouts === "object" ? prefs.layouts : {};
    const hadLegacy = Object.values(rawLayouts).some(entry => hasLegacyIds(entry, legacyIds));
    let profiles = normalizeProfiles(rawLayouts, registry, { legacyIds, ensureId: pinnedId || undefined });
    const reservedIds = new Set();

    let activeId = pinnedId
      ? pinnedId
      : (prefs.activeProfile && profiles[prefs.activeProfile]
          ? prefs.activeProfile
          : (profiles.default ? "default" : listProfiles(profiles)[0].id));
    let layout = cloneLayout(resolve(profiles[activeId], registry));
    let cols = 4, editing = false, panelOpen = false;
    let renamingId = null, confirmDeleteId = null, panelError = "";

    const cards = new Map(registry.map(c => [c.id, grid.querySelector(`[data-card="${c.id}"]`)]).filter(([, el]) => el));
    const title = id => (registry.find(c => c.id === id) || {}).title || id;

    function writeStore(includeActive) {
      const serialized = {};
      for (const p of listProfiles(profiles)) {
        serialized[p.id] = {
          name: p.name,
          order: p.order.slice(),
          frac: { ...p.frac },
          hidden: p.hidden.slice(),
          height: { ...p.height },
          created: p.created,
          updated: p.updated,
        };
      }
      prefs.layouts = serialized;
      if (includeActive && !pinnedId) prefs.activeProfile = activeId;
      save();
    }
    if (hadLegacy) writeStore(false);

    function persistAll(notifyCloud = true) {
      writeStore(true);
      paintProfileControls();
      if (panelOpen) paintProfilePanel();
      if (notifyCloud && !lockedProfiles && typeof onProfilesChange === "function") {
        onProfilesChange(listProfiles(profiles));
      }
    }
    function persist(notifyCloud = true) {
      if (profiles[activeId]) {
        profiles[activeId] = {
          ...profiles[activeId],
          ...cloneLayout(layout),
          updated: Date.now(),
        };
      }
      persistAll(notifyCloud);
    }

    function notifyVisibleCards() {
      if (typeof onResize !== "function") return;
      for (const id of layout.order) {
        if (!layout.hidden.includes(id) && cards.has(id)) onResize(id);
      }
    }

    function updateToolFitButtons() {
      for (const [id, el] of cards) {
        const fitBtn = el.querySelector(':scope > .card-tools button[data-act="fit"]');
        if (fitBtn) fitBtn.hidden = !layout.height[id];
      }
    }

    function apply() {
      const fine = fineFor(cols);
      grid.style.setProperty("--cols", fine);
      const want = layout.order.map(id => cards.get(id)).filter(Boolean);
      if (want.some((el, i) => grid.children[i] !== el)) for (const el of want) grid.appendChild(el);
      const spans = exactSpans(layout, fine);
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
      if (editing) {
        updateToolFitButtons();
        paintBar();
      }
    }
    function measure() {
      const next = colsFor(grid.clientWidth);
      if (next !== cols) { cols = next; apply(); }
    }

    /* ---------------- profile controls & manager panel ---------------- */
    if (lockedProfiles) {
      if (profileCtl) profileCtl.hidden = true;
      if (profilePanel) profilePanel.hidden = true;
    }

    function paintProfileControls() {
      if (lockedProfiles || !profileSelect) return;
      const list = listProfiles(profiles);
      profileSelect.innerHTML = list.map(p =>
        `<option value="${escHtml(p.id)}"${p.id === activeId ? " selected" : ""}>${escHtml(p.name)}</option>`
      ).join("");
      profileSelect.value = activeId;
    }

    function setPanelOpen(on) {
      if (lockedProfiles || !profilePanel) return;
      panelOpen = !!on;
      profilePanel.hidden = !panelOpen;
      if (manageBtn) manageBtn.setAttribute("aria-expanded", String(panelOpen));
      if (panelOpen) {
        panelError = "";
        renamingId = null;
        confirmDeleteId = null;
        paintProfilePanel();
        profilePanel.querySelector("#profileNewName")?.focus();
      } else {
        renamingId = null;
        confirmDeleteId = null;
        panelError = "";
      }
    }

    function selectProfile(id) {
      if (!profiles[id]) return false;
      activeId = id;
      layout = cloneLayout(resolve(profiles[activeId], registry));
      writeStore(true);
      apply();
      paintProfileControls();
      if (panelOpen) paintProfilePanel();
      notifyVisibleCards();
      return true;
    }

    function paintProfilePanel() {
      if (lockedProfiles || !profilePanel) return;
      const list = listProfiles(profiles);
      const syncText = typeof getSyncLabel === "function" ? getSyncLabel() : "";
      const visibleTotal = registry.length;
      const rowsHtml = list.map(p => {
        const isActive = p.id === activeId;
        const hiddenCount = (p.hidden || []).filter(id => cards.has(id)).length;
        const visCount = Math.max(0, visibleTotal - hiddenCount);
        const meta = hiddenCount ? `${visCount} visible · ${hiddenCount} hidden` : `${visCount} visible`;
        if (renamingId === p.id) {
          return `<div class="pf-row${isActive ? " active" : ""}" data-pf-id="${escHtml(p.id)}">
            <form class="pf-rename-form" data-pf-rename="${escHtml(p.id)}">
              <input type="text" class="pf-input pf-rename-input" value="${escHtml(p.name)}" maxlength="40" aria-label="Profile name" required autocomplete="off">
              <button type="submit" class="chip on">Save</button>
              <button type="button" class="chip" data-pf-act="cancel-rename">Cancel</button>
            </form>
          </div>`;
        }
        const delHtml = confirmDeleteId === p.id
          ? `<span class="pf-del-confirm">
              <button type="button" class="chip danger" data-pf-act="confirm-del" data-pf-id="${escHtml(p.id)}">Confirm delete</button>
              <button type="button" class="chip" data-pf-act="cancel-del">Cancel</button>
            </span>`
          : `<button type="button" class="chip" data-pf-act="del" data-pf-id="${escHtml(p.id)}"${list.length <= 1 ? ' disabled title="Keep at least one profile"' : ""}>Delete</button>`;
        return `<div class="pf-row${isActive ? " active" : ""}" data-pf-id="${escHtml(p.id)}">
          <button type="button" class="pf-pick" data-pf-act="select" data-pf-id="${escHtml(p.id)}" aria-pressed="${String(isActive)}">
            <span class="pf-dot" aria-hidden="true"></span>
            <span class="pf-info">
              <span class="pf-name">${escHtml(p.name)}${isActive ? ' <span class="pf-badge">Active</span>' : ""}</span>
              <span class="pf-meta">${escHtml(meta)}</span>
            </span>
          </button>
          <div class="pf-row-actions">
            <button type="button" class="chip" data-pf-act="rename" data-pf-id="${escHtml(p.id)}">Rename</button>
            <button type="button" class="chip" data-pf-act="dup" data-pf-id="${escHtml(p.id)}">Duplicate</button>
            <button type="button" class="chip" data-pf-act="edit" data-pf-id="${escHtml(p.id)}">Edit</button>
            ${delHtml}
          </div>
        </div>`;
      }).join("");

      const errHtml = panelError ? `<p class="pf-err" role="alert">${escHtml(panelError)}</p>` : "";
      profilePanel.innerHTML = `
        <div class="pf-head">
          <span class="pf-title">Layout profiles</span>
          ${syncText ? `<span class="pf-sync small muted">${escHtml(syncText)}</span>` : ""}
          <button type="button" class="chip" data-pf-act="close">Close</button>
        </div>
        <form id="profileCreateForm" class="pf-create">
          <input type="text" id="profileNewName" class="pf-input" maxlength="40" placeholder="New profile (e.g. 4K Landscape, 2K Portrait, Phone)" aria-label="New profile name" autocomplete="off">
          <button type="submit" class="chip on" data-pf-create="copy">Save current as new</button>
          <button type="button" class="chip" data-pf-create="fresh">New blank</button>
        </form>
        ${errHtml}
        <div class="pf-list">${rowsHtml}</div>`;

      const createForm = profilePanel.querySelector("#profileCreateForm");
      const newInput = profilePanel.querySelector("#profileNewName");
      const doCreate = mode => {
        const nameVal = newInput ? newInput.value : "";
        const source = mode === "copy" ? layout : null;
        const res = createProfile(profiles, nameVal, source, registry, { reservedIds: [...reservedIds] });
        if (res.error) {
          panelError = res.error;
          paintProfilePanel();
          const retry = profilePanel.querySelector("#profileNewName");
          if (retry) { retry.value = nameVal; retry.focus(); }
          return;
        }
        panelError = "";
        profiles = res.profiles;
        activeId = res.profile.id;
        layout = cloneLayout(resolve(profiles[activeId], registry));
        persistAll(true);
        apply();
        notifyVisibleCards();
        profilePanel.querySelector("#profileNewName")?.focus();
      };
      createForm?.addEventListener("submit", e => { e.preventDefault(); doCreate("copy"); });
      profilePanel.querySelector('[data-pf-create="fresh"]')?.addEventListener("click", () => doCreate("fresh"));

      const renameForm = profilePanel.querySelector(".pf-rename-form");
      if (renameForm) {
        const rid = renameForm.dataset.pfRename;
        const rInput = renameForm.querySelector(".pf-rename-input");
        renameForm.addEventListener("submit", e => {
          e.preventDefault();
          const val = rInput ? rInput.value : "";
          const res = renameProfile(profiles, rid, val);
          if (res.error) {
            panelError = res.error;
            paintProfilePanel();
            const retry = profilePanel.querySelector(".pf-rename-input");
            if (retry) { retry.value = val; retry.focus(); }
            return;
          }
          panelError = "";
          profiles = res.profiles;
          renamingId = null;
          persistAll(true);
          if (editing) paintBar();
        });
      }
    }

    if (!lockedProfiles && profileSelect) {
      profileSelect.addEventListener("change", () => selectProfile(profileSelect.value));
    }
    if (!lockedProfiles && manageBtn) {
      manageBtn.addEventListener("click", () => setPanelOpen(!panelOpen));
    }
    if (!lockedProfiles && profilePanel) {
      profilePanel.addEventListener("click", e => {
        const btn = e.target.closest("button");
        if (!btn) return;
        const act = btn.dataset.pfAct;
        const id = btn.dataset.pfId;
        if (act === "close") { setPanelOpen(false); manageBtn?.focus(); return; }
        if (act === "select" && id) { panelError = ""; confirmDeleteId = null; selectProfile(id); return; }
        if (act === "rename" && id) {
          panelError = "";
          confirmDeleteId = null;
          renamingId = id;
          paintProfilePanel();
          const input = profilePanel.querySelector(".pf-rename-input");
          if (input) { input.focus(); input.select(); }
          return;
        }
        if (act === "cancel-rename") { panelError = ""; renamingId = null; paintProfilePanel(); return; }
        if (act === "dup" && id && profiles[id]) {
          panelError = "";
          confirmDeleteId = null;
          const dupName = duplicateNameFor(profiles, profiles[id].name);
          const res = createProfile(profiles, dupName, profiles[id], registry, { reservedIds: [...reservedIds] });
          if (res.error) { panelError = res.error; paintProfilePanel(); return; }
          profiles = res.profiles;
          activeId = res.profile.id;
          layout = cloneLayout(resolve(profiles[activeId], registry));
          renamingId = res.profile.id;
          persistAll(true);
          apply();
          notifyVisibleCards();
          const input = profilePanel.querySelector(".pf-rename-input");
          if (input) { input.focus(); input.select(); }
          return;
        }
        if (act === "edit" && id) {
          panelError = "";
          selectProfile(id);
          setPanelOpen(false);
          setEditing(true);
          return;
        }
        if (act === "del" && id) {
          panelError = "";
          renamingId = null;
          confirmDeleteId = id;
          paintProfilePanel();
          profilePanel.querySelector('[data-pf-act="confirm-del"]')?.focus();
          return;
        }
        if (act === "cancel-del") { panelError = ""; confirmDeleteId = null; paintProfilePanel(); return; }
        if (act === "confirm-del" && id) {
          const res = deleteProfile(profiles, id);
          if (res.error) { panelError = res.error; paintProfilePanel(); return; }
          panelError = "";
          confirmDeleteId = null;
          reservedIds.add(id);
          profiles = res.profiles;
          if (activeId === id) {
            activeId = res.nextActiveId;
            layout = cloneLayout(resolve(profiles[activeId], registry));
          }
          persistAll(true);
          apply();
          notifyVisibleCards();
          return;
        }
      });
      profilePanel.addEventListener("keydown", e => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        if (renamingId) {
          renamingId = null;
          panelError = "";
          paintProfilePanel();
        } else if (confirmDeleteId) {
          confirmDeleteId = null;
          paintProfilePanel();
        } else {
          setPanelOpen(false);
          manageBtn?.focus();
        }
      });
    }

    function syncProfiles(remoteItems, deletedIds) {
      if (lockedProfiles) return;
      const next = { ...profiles };
      for (const did of Array.isArray(deletedIds) ? deletedIds : []) {
        if (typeof did !== "string" || !did) continue;
        reservedIds.add(did);
        delete next[did];
      }
      for (const item of Array.isArray(remoteItems) ? remoteItems : []) {
        if (!item || typeof item.id !== "string" || !item.id) continue;
        const r = resolve(item, registry, { legacyIds });
        const created = Number.isFinite(item.created) ? item.created : (item.id === "default" ? 0 : Date.now());
        const updated = Number.isFinite(item.updated) ? item.updated : created;
        next[item.id] = {
          id: item.id,
          name: cleanProfileName(item.name) || humanizeId(item.id),
          ...r,
          created,
          updated,
        };
      }
      profiles = Object.keys(next).length ? next : normalizeProfiles(null, registry);
      if (!profiles[activeId]) {
        activeId = profiles.default ? "default" : listProfiles(profiles)[0].id;
      }
      layout = cloneLayout(resolve(profiles[activeId], registry));
      writeStore(true);
      apply();
      paintProfileControls();
      if (panelOpen) paintProfilePanel();
      notifyVisibleCards();
    }

    /* ---------------- edit mode: tools + 3 resize handles ---------------- */
    function tools(id) {
      const t = document.createElement("div");
      t.className = "card-tools";
      const hasH = !!layout.height[id];
      t.innerHTML = `<button type="button" class="ct-drag" data-act="drag" aria-label="Drag ${escHtml(title(id))}" title="Drag to move">⠿ Move</button>
        <button type="button" data-act="fit" aria-label="Fit ${escHtml(title(id))} height" title="Reset height to fit content"${hasH ? "" : " hidden"}>Fit</button>
        <button type="button" data-act="hide" aria-label="Hide ${escHtml(title(id))}" title="Hide">Hide</button>`;
      t.addEventListener("click", e => {
        const act = e.target.closest("button")?.dataset.act;
        if (act === "fit") {
          layout = setHeight(layout, id, null);
          persist(); apply(); onResize?.(id);
          return;
        }
        if (act !== "hide") return;
        layout = setHidden(layout, id, true);
        persist(); apply();
        bar.querySelector("button")?.focus();
      });
      t.querySelector(".ct-drag").addEventListener("pointerdown", e => startDrag(e, id));
      return t;
    }
    function edgeHandle(id, mode) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.resize = mode;
      if (mode === "e") {
        b.className = "card-resize-e";
        b.setAttribute("aria-label", `Resize ${title(id)} width`);
        b.title = "Drag right edge to resize width";
      } else {
        b.className = "card-resize-s";
        b.setAttribute("aria-label", `Resize ${title(id)} height. Double-click fits height to content.`);
        b.title = "Drag bottom edge to resize height · double-click to fit";
        b.addEventListener("dblclick", () => { layout = setHeight(layout, id, null); persist(); apply(); onResize?.(id); });
      }
      b.addEventListener("pointerdown", e => startResize(e, id, mode));
      return b;
    }
    function corner(id) {
      const c = document.createElement("button");
      c.type = "button";
      c.className = "card-resize";
      c.dataset.resize = "se";
      c.setAttribute("aria-label", `Resize ${title(id)}. Arrow keys change width and height; double-click fits height to content.`);
      c.title = "Drag to resize · double-click to fit height";
      c.addEventListener("pointerdown", e => startResize(e, id, "se"));
      c.addEventListener("dblclick", () => { layout = setHeight(layout, id, null); persist(); apply(); onResize?.(id); });
      c.addEventListener("keydown", e => {
        const fine = fineFor(cols), el = cards.get(id);
        let span = exactSpans(layout, fine)[id] || 1, h = layout.height[id] || Math.round(el.getBoundingClientRect().height);
        const step = e.shiftKey ? 40 : 8;
        if (e.key === "ArrowLeft") span -= 1; else if (e.key === "ArrowRight") span += 1;
        else if (e.key === "ArrowUp") h -= step; else if (e.key === "ArrowDown") h += step;
        else return;
        e.preventDefault();
        span = Math.max(1, Math.min(fine, span));
        layout = {...layout, frac: {...layout.frac, [id]: span / fine}};
        if (e.key === "ArrowUp" || e.key === "ArrowDown") layout = setHeight(layout, id, h);
        persist(); apply(); onResize?.(id);
      });
      return c;
    }
    /* Smooth resize anchored at pointer-down so drags never jump or rubber-band.
       mode: "e" (width only), "s" (height only), or "se" (both). */
    function startResize(e, id, mode = "se") {
      e.preventDefault(); e.stopPropagation();
      const el = cards.get(id), handle = globalThis;
      const box0 = el.getBoundingClientRect();
      const startX = e.clientX, startY = e.clientY;
      const startW = box0.width, startH = box0.height;
      const gridW = grid.clientWidth;
      const fine = fineFor(cols);
      const minSpan = fine > 1 ? Math.max(1, Math.min(fine, spanFromWidth(170, gridW, fine))) : 1;

      el.classList.add("resizing");
      document.body?.classList?.add("resizing-any", `resizing-${mode}`);
      const hud = document.createElement("div");
      hud.className = "resize-hud";
      el.appendChild(hud);
      const updateHud = (span, aligned) => {
        const wLabel = span >= fine ? "Full" : `${Math.round(span / fine * 100)}%`;
        const hVal = layout.height[id];
        const hLabel = hVal ? `${hVal}px${aligned ? " · aligned" : ""}` : "Auto";
        hud.textContent = `${wLabel} × ${hLabel}`;
      };
      updateHud(exactSpans(layout, fine)[id] || 1, false);

      const others = [...cards.entries()].filter(([oid, o]) => oid !== id && !o.hidden);
      const moveTo = ev => {
        let aligned = false;
        let span = exactSpans(layout, fine)[id] || 1;
        if (mode === "e" || mode === "se") {
          const targetW = startW + (ev.clientX - startX);
          span = Math.max(minSpan, Math.min(fine, spanFromWidth(targetW, gridW, fine)));
          layout = {...layout, frac: {...layout.frac, [id]: span / fine}};
        }
        if (mode === "s" || mode === "se") {
          const targetH = startH + (ev.clientY - startY);
          const curTop = el.getBoundingClientRect().top;
          const edges = others.map(([, o]) => Math.round(o.getBoundingClientRect().bottom - curTop)).filter(v => v >= MIN_H && v <= MAX_H);
          const rawH = clampH(targetH);
          const snappedH = snapHeight(rawH, edges);
          aligned = edges.some(ed => Math.abs(ed - rawH) <= SNAP_PX && clampH(ed) === snappedH);
          layout = setHeight(layout, id, snappedH);
        }
        updateHud(span, aligned);
        apply();
      };
      const end = () => {
        el.classList.remove("resizing");
        document.body?.classList?.remove("resizing-any", "resizing-e", "resizing-s", "resizing-se");
        hud.remove();
        handle.removeEventListener("pointermove", moveTo);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        persist();
        onResize?.(id);
      };
      handle.addEventListener("pointermove", moveTo);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    }
    function paintBar() {
      const hidden = layout.hidden.filter(id => cards.has(id));
      const activeName = (profiles[activeId] && profiles[activeId].name) || humanizeId(activeId);
      bar.innerHTML = `<span class="lb-name">Editing <b>${escHtml(activeName)}</b></span>
        ${hidden.length ? `<span class="lb-hidden">Hidden: ${hidden.map(id => `<button type="button" class="chip" data-show-card="${escHtml(id)}">+ ${escHtml(title(id))}</button>`).join(" ")}</span>` : ""}
        <span class="lb-actions">
          ${!lockedProfiles && profilePanel ? `<button type="button" class="chip" data-lb="save-as">Save as new</button>` : ""}
          <button type="button" class="chip" data-lb="reset">Reset</button>
          <button type="button" class="chip on" data-lb="done">Done</button>
        </span>`;
    }
    bar.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.showCard) { layout = setHidden(layout, b.dataset.showCard, false); persist(); apply(); onResize?.(b.dataset.showCard); }
      else if (b.dataset.lb === "reset") { layout = cloneLayout(resolve(null, registry)); persist(true); apply(); notifyVisibleCards(); }
      else if (b.dataset.lb === "save-as") { setPanelOpen(true); }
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
        el.querySelector(":scope > .card-resize-e")?.remove();
        el.querySelector(":scope > .card-resize-s")?.remove();
        el.querySelector(":scope > .resize-hud")?.remove();
        if (on) {
          el.prepend(tools(id));
          el.append(edgeHandle(id, "e"), edgeHandle(id, "s"), corner(id));
        }
      }
      if (on) paintBar(); else toggle.focus();
    }
    toggle.addEventListener("click", () => setEditing(!editing));

    /* Drag: hovering another card moves this one before or after it. Uses vertical midpoint when
       stacking in one column or over wide cards so phone/portrait dragging feels natural. */
    function startDrag(e, id) {
      e.preventDefault();
      const el = cards.get(id), handle = globalThis;
      el.classList.add("dragging");
      document.body?.classList?.add("dragging-any");
      const moveTo = ev => {
        const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-card]");
        if (!target || target === el || target.hidden) return;
        const box = target.getBoundingClientRect();
        const vertical = cols === 1 || box.width > grid.clientWidth * 0.75;
        const after = vertical ? (ev.clientY > box.top + box.height / 2) : (ev.clientX > box.left + box.width / 2);
        const tid = target.dataset.card, order = layout.order.filter(x => x !== id);
        const next = after ? order[order.indexOf(tid) + 1] ?? null : tid;
        layout = place(layout, id, next); apply();
      };
      const end = () => {
        el.classList.remove("dragging");
        document.body?.classList?.remove("dragging-any");
        handle.removeEventListener("pointermove", moveTo);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        persist();
      };
      handle.addEventListener("pointermove", moveTo);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    }

    /* Column count follows the grid's own width; each card reports both width and height changes
       so charts and the calendar redraw on vertical resizes too. */
    globalThis.addEventListener?.("resize", measure);
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(measure).observe(grid);
      const seen = new Map();
      const ro = new ResizeObserver(entries => {
        for (const en of entries) {
          const id = en.target.dataset.card;
          const dim = `${Math.round(en.contentRect.width)}x${Math.round(en.contentRect.height)}`;
          if (seen.get(id) === dim) continue;
          seen.set(id, dim);
          onResize?.(id);
        }
      });
      for (const el of cards.values()) ro.observe(el);
    }
    measure(); apply(); paintProfileControls();
    return {
      get name() { return activeId; },
      get profile() { return profiles[activeId]; },
      get profiles() { return listProfiles(profiles); },
      get layout() { return layout; },
      get cols() { return cols; },
      setEditing,
      selectProfile,
      syncProfiles,
      refreshPanel: () => { if (panelOpen) paintProfilePanel(); },
    };
  }

  return {
    colsFor, fineFor, layoutName, resolve, spanFor, packSpans, exactSpans,
    cleanProfileName, humanizeId, profileIdFor, hasNameCollision,
    normalizeProfiles, listProfiles, createProfile, renameProfile, deleteProfile,
    move, place, resize, setHeight, spanFromWidth, snapHeight, setHidden, mount,
    MIN_COL, MAX_COLS, FINE,
  };
});
