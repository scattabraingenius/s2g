/* Lower Education Roster board (owner-gated, synced via ListStore to rosterSync/accounts/<uid>). */
(function () {
  "use strict";

  const owner = window.s2gOwner;
  const M = window.S2GRosterModel;
  const LS = window.ListStore;
  const Sync = window.ListSync;
  if (!owner || typeof owner.ok !== "function" || !owner.ok() || !M || !LS || !Sync) return;

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const LAYOUT_KEY = "s2g.roster.layout.v1";
  const store = LS.create({ list: "roster", label: "Roster" });
  const drafts = new Map();         // seatId -> pending selected model name
  const pendingConfirm = new Set(); // seatIds showing inline writer-guard confirmation
  let filterMode = "all";
  let searchQuery = "";
  let editRules = false;
  let activeTab = "levels";
  let editingModelId = null;        // model id currently open for inline edit
  let lastUndo = null;              // { kind, seatId, prevRecord, logId, label }
  let toastTimer = 0;
  let connected = false;
  let connRef = null;
  let hashHandled = false;

  function loadLayout() {
    try {
      const raw = localStorage.getItem(LAYOUT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            view: parsed.view === "rooms" ? "rooms" : "grid",
            order: Array.isArray(parsed.order) ? parsed.order.filter(x => typeof x === "string") : []
          };
        }
      }
    } catch {}
    return { view: "grid", order: [] };
  }
  function saveLayout() {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layoutPrefs)); } catch {}
  }
  const layoutPrefs = loadLayout();

  function orderedSeats(seats) {
    const base = seats.filter(s => !s.fixed && !s.helper);
    if (!layoutPrefs.order.length) return base;
    const rank = new Map(layoutPrefs.order.map((id, i) => [id, i]));
    return base.slice().sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : 1000 + (a.num || 0);
      const rb = rank.has(b.id) ? rank.get(b.id) : 1000 + (b.num || 0);
      return ra - rb;
    });
  }

  function roomMeta(roomName) {
    return M.ROOMS.find(r => r.name === roomName) || { id: "all", name: roomName, color: "#9333ea", cls: "room-all" };
  }

  const stateNow = () => M.mergeState(store.items());

  function fmtTime(ms) {
    if (!ms) return "";
    try {
      return new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    } catch {
      return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
    }
  }

  function announce(msg) {
    const live = $("live");
    if (live) live.textContent = msg;
  }

  function showToast(msg, undoAction) {
    const el = $("toast");
    if (!el) return;
    clearTimeout(toastTimer);
    if (undoAction) {
      el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn xs" id="toast-undo-btn">Undo</button>`;
      $("toast-undo-btn").onclick = () => {
        el.hidden = true;
        clearTimeout(toastTimer);
        undoAction();
      };
    } else {
      el.textContent = msg;
    }
    el.hidden = false;
    announce(msg);
    toastTimer = setTimeout(() => { el.hidden = true; }, undoAction ? 9000 : 4500);
  }

  function updateSyncPill() {
    const pill = $("sync-pill"), text = $("sync-text");
    if (!pill || !text) return;
    const st = store.status();
    pill.classList.remove("ok", "warn", "err");
    if (st.cloud === "error") {
      pill.classList.add("err");
      text.textContent = "Sync error" + (st.pending ? ` · ${st.pending} waiting` : "");
      pill.title = st.error || "Could not sync Roster";
    } else if (st.cloud === "offline" || (!connected && st.cloud !== "off")) {
      pill.classList.add("warn");
      text.textContent = "Offline" + (st.pending ? ` · ${st.pending} waiting` : "");
      pill.title = "Changes stay safe on this device and sync on reconnect.";
    } else if (st.cloud === "syncing") {
      pill.classList.add("warn");
      text.textContent = "Syncing…";
      pill.title = "";
    } else if (st.cloud === "synced") {
      pill.classList.add("ok");
      text.textContent = st.pending ? `Synced · ${st.pending} waiting` : "Synced";
      pill.title = st.lastSynced ? `Last synced ${fmtTime(st.lastSynced)}` : "";
    } else {
      text.textContent = st.pending ? `Local · ${st.pending} waiting` : "Local";
      pill.title = "Local cache only";
    }
  }

  function ensureAlive(ids) {
    for (const id of ids || []) {
      const rec = store.record(id);
      if (rec && Sync.isDeleted(rec)) store.restore(id);
    }
  }

  function upsertRecord(record) {
    ensureAlive([record.id]);
    const items = store.items().slice();
    const idx = items.findIndex(it => it.id === record.id);
    if (idx >= 0) items[idx] = record;
    else items.push(record);
    return store.commitList(items);
  }

  function upsertRecords(updates, removeIds) {
    ensureAlive((updates || []).map(r => r.id));
    const rm = new Set(removeIds || []);
    const map = new Map();
    for (const it of store.items()) {
      if (!rm.has(it.id)) map.set(it.id, it);
    }
    for (const rec of updates || []) {
      map.set(rec.id, rec);
    }
    return store.commitList(Array.from(map.values()));
  }

  function seatToRecord(seat, patch) {
    const base = {
      id: `seat:${seat.id}`,
      /* Build from the merged seat, never from a potentially stale stored record. */
      activeModel: seat.activeModel,
      onDash: !!seat.onDash,
      level: seat.level ?? null,
      minds: JSON.stringify(Array.isArray(seat.minds) ? seat.minds : []),
      status: seat.status,
      changedAt: seat.changedAt || 0,
      baseline: M.MODEL_BASELINE
    };
    return Object.assign(base, patch);
  }

  function applyModelChange(seat, nextModel) {
    if (!seat || seat.fixed || !nextModel || nextModel === seat.activeModel) return;
    const prevItem = store.items().find(it => it.id === `seat:${seat.id}`) || null;
    const now = Date.now();
    const logId = `log:${now}-${Math.random().toString(36).slice(2, 6)}`;
    const seatRec = seatToRecord(seat, { activeModel: nextModel, changedAt: now });
    const logRec = {
      id: logId,
      seatId: seat.id,
      seatName: seat.name,
      fromModel: seat.activeModel,
      toModel: nextModel,
      note: "",
      at: now
    };
    drafts.delete(seat.id);
    pendingConfirm.delete(seat.id);
    upsertRecords([seatRec, logRec]);

    const prevModel = seat.activeModel;
    lastUndo = {
      label: `Switched ${seat.name} to ${nextModel}`,
      run() {
        const curItems = store.items().filter(it => it.id !== logId);
        if (prevItem) {
          const i = curItems.findIndex(it => it.id === prevItem.id);
          if (i >= 0) curItems[i] = prevItem;
          else curItems.push(prevItem);
        } else {
          const i = curItems.findIndex(it => it.id === `seat:${seat.id}`);
          if (i >= 0) curItems.splice(i, 1);
        }
        store.commitList(curItems);
        showToast(`Reverted ${seat.name} back to ${prevModel}`);
      }
    };
    showToast(lastUndo.label, lastUndo.run);
  }

  function toggleOnDash(seat) {
    const prevItem = store.items().find(it => it.id === `seat:${seat.id}`) || null;
    const nextDash = !seat.onDash;
    const rec = seatToRecord(seat, { onDash: nextDash, changedAt: Date.now() });
    upsertRecord(rec);
    const label = nextDash ? `Added ${seat.name} to Dashboard` : `Removed ${seat.name} from Dashboard`;
    showToast(label, () => {
      const items = store.items().filter(it => it.id !== `seat:${seat.id}`);
      if (prevItem) items.push(prevItem);
      store.commitList(items);
      showToast(`Restored ${seat.name} Dashboard setting`);
    });
  }

  function updateSeatRule(seat, patch, label) {
    const rec = seatToRecord(seat, Object.assign({ changedAt: Date.now() }, patch));
    upsertRecord(rec);
    drafts.delete(seat.id);
    pendingConfirm.delete(seat.id);
    showToast(label || `Updated rules for ${seat.name}`);
  }

  function matchesFilter(seat) {
    if (filterMode === "core" && seat.status !== "Core") return false;
    if (filterMode === "oncall" && seat.status !== "On call") return false;
    if (filterMode === "ondash" && !seat.onDash) return false;
    if (filterMode === "hold" && seat.status !== "Hold") return false;
    if (filterMode === "benched" && seat.status !== "Benched") return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const hay = [
        seat.name, seat.aka, seat.role, seat.job, seat.room,
        seat.activeModel, seat.status, seat.hermesId, seat.formerly,
        seat.runBy, (seat.minds || []).join(" "), seat.notes
      ].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function renderMindBadges(minds) {
    if (!Array.isArray(minds) || !minds.length) return "";
    return minds.map(code => {
      const meta = M.MIND_META[code] || { code, label: code, cls: "mind-c" };
      return `<span class="tag ${esc(meta.cls)}" title="Allowed Mind: ${esc(meta.label)}">${esc(meta.code)}</span>`;
    }).join("");
  }

  function renderSelectHtml(seat, models) {
    const elig = M.eligibleModels(seat, models);
    const active = seat.activeModel;
    const draft = drafts.has(seat.id) ? drafts.get(seat.id) : active;
    const optHtml = m => {
      const label = m.shortName || m.name;
      const parts = [label];
      if (Number.isFinite(m.level)) parts.push(`L${m.level}`);
      if (Number.isFinite(m.score)) parts.push(`#${m.score}`);
      const sel = m.name === draft ? " selected" : "";
      return `<option value="${esc(m.name)}"${sel}>${esc(parts.join(" · "))}</option>`;
    };

    const groups = [];
    if (elig.primary.length) {
      groups.push(`<optgroup label="Recommended">${elig.primary.map(optHtml).join("")}</optgroup>`);
    }
    if (elig.stepDown.length) {
      groups.push(`<optgroup label="Step-down (same Mind)">${elig.stepDown.map(optHtml).join("")}</optgroup>`);
    }
    if (!elig.all.length) {
      groups.push(`<option value="${esc(active)}" selected>${esc(active)}</option>`);
    }
    return `<select class="model-select" data-seat="${esc(seat.id)}" aria-label="Choose active model for ${esc(seat.name)}">${groups.join("")}</select>`;
  }

  function statusClass(status) {
    if (status === "Core") return "core";
    if (status === "On call") return "oncall";
    if (status === "Hold") return "hold";
    if (status === "Benched") return "benched";
    if (status === "Active") return "active";
    return "core";
  }

  function renderRulesBox(seat) {
    if (!editRules || seat.fixed) return "";
    const levelOpts = [5, 4, 3, 2, 1].map(lv =>
      `<option value="${lv}"${seat.level === lv ? " selected" : ""}>Level ${lv}</option>`
    ).join("");
    const dis = seat.writerGuard ? " disabled" : "";
    const mindChecks = M.MIND_ORDER.map(code => {
      const checked = (seat.minds || []).includes(code) ? " checked" : "";
      const meta = M.MIND_META[code];
      return `<label><input type="checkbox" data-rule-mind="${esc(code)}" data-seat="${esc(seat.id)}"${checked}${dis}>${esc(meta.code)}</label>`;
    }).join("");
    const statuses = Array.isArray(M.STATUSES) && M.STATUSES.length
      ? M.STATUSES
      : ["Core", "On call", "Hold", "Benched", "Active"];
    const statusOpts = statuses.map(st =>
      `<option value="${esc(st)}"${seat.status === st ? " selected" : ""}>${esc(st)}</option>`
    ).join("");
    return `<div class="rules-box" aria-label="Rules for ${esc(seat.name)}">
      <div class="rules-row">
        <label>Level <select data-rule-level="${esc(seat.id)}" aria-label="Seat level for ${esc(seat.name)}">${levelOpts}</select></label>
        <label>Status <select data-rule-status="${esc(seat.id)}" aria-label="Status for ${esc(seat.name)}">${statusOpts}</select></label>
      </div>
      <div class="rules-row"><span class="dim">Minds:</span>${mindChecks}${seat.writerGuard ? `<span class="dim small">Pinned</span>` : ""}</div>
    </div>`;
  }

  function renderAvatar(seat, extraCls) {
    const cls = extraCls ? ` ${extraCls}` : "";
    if (seat.logo) {
      return `<div class="seat-logo-wrap${cls}" aria-hidden="true"><img class="seat-logo" src="${esc(seat.logo)}" alt="" loading="lazy" decoding="async"></div>`;
    }
    const initials = seat.initials
      || (seat.id === "customs" ? "Cu" : seat.name.split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase().slice(0, 2));
    const rc = roomMeta(seat.room).color;
    return `<div class="avatar-badge${cls}" style="--av:${esc(rc)}" aria-hidden="true">${esc(initials)}</div>`;
  }

  function renderSeatCard(seat, models) {
    const mInfo = M.modelByName(seat.activeModel, models);
    const mMeta = mInfo && M.MIND_META[mInfo.mind] ? M.MIND_META[mInfo.mind] : M.MIND_META.Custom;
    const rMeta = roomMeta(seat.room);
    const draft = drafts.has(seat.id) ? drafts.get(seat.id) : seat.activeModel;
    const dirty = draft !== seat.activeModel;
    const statusText = seat.status || "Active";
    const statusCls = statusClass(statusText);
    const cardStateCls = seat.status === "Benched" ? " benched" : (seat.status === "Hold" ? " hold" : "");
    const confirming = pendingConfirm.has(seat.id) && dirty;

    const confirmHtml = confirming ? `
      <div class="writer-confirm" role="alert">
        <span>Never swap a writer mid-round. Confirm switching <b>${esc(seat.name)}</b> to <b>${esc(draft)}</b>?</span>
        <div class="writer-confirm-btns">
          <button type="button" class="btn xs primary" data-act="confirm-change" data-seat="${esc(seat.id)}">Confirm</button>
          <button type="button" class="btn xs" data-act="cancel-change" data-seat="${esc(seat.id)}">Cancel</button>
        </div>
      </div>` : "";

    const notesParts = [];
    if (seat.job) notesParts.push(`<p class="seat-job">${esc(seat.job)}</p>`);
    if (seat.notes) notesParts.push(`<p class="seat-note-text">${esc(seat.notes)}</p>`);
    if (seat.audioGuard) notesParts.push(`<p class="small" style="color:#fde68a">On hold. No audio authority until blind qualification passes.</p>`);

    return `<article class="seat-card${cardStateCls}" id="seat-${esc(seat.id)}" data-seat-id="${esc(seat.id)}" data-room="${esc(seat.room)}" style="--rc:${esc(rMeta.color)}">
      <div class="seat-top">
        ${renderAvatar(seat, "sm")}
        <div class="seat-id">
          <div class="seat-name-row">
            <h3 class="seat-name">${esc(seat.name)}</h3>
            <span class="tag ${statusCls}">${esc(statusText)}</span>
            ${seat.writerGuard ? `<span class="tag sealed">Sealed writer${seat.credit ? ` · ${esc(seat.credit)}` : ""}</span>` : ""}
            ${seat.roleCard ? `<span class="tag card">Role card</span>` : ""}
            ${seat.trial ? `<span class="tag trial">Trial</span>` : ""}
          </div>
          <div class="seat-role">${esc(seat.role)}</div>
        </div>
        <div class="seat-top-actions">
          <button type="button" class="dash-switch" role="switch" aria-checked="${seat.onDash ? "true" : "false"}" data-act="toggle-dash" data-seat="${esc(seat.id)}" title="Show or hide ${esc(seat.name)} on the Dashboard On deck card">
            <span class="sw-dot" aria-hidden="true"></span><span>On Dash</span>
          </button>
          <button type="button" class="card-drag" data-drag-seat="${esc(seat.id)}" aria-label="Drag to reorder ${esc(seat.name)}. Use arrow keys to move." title="Drag to move card">⠿</button>
        </div>
      </div>
      <div class="seat-meta">
        <span class="tag room-pill" style="--rc:${esc(rMeta.color)}">${esc(seat.room)}</span>
        ${seat.level != null ? `<span class="tag lvl">L${seat.level}</span>` : ""}
        ${renderMindBadges(seat.minds)}
      </div>
      <div class="active-line">
        <span class="active-label">${seat.roleCard ? "First choice" : "Active"}</span>
        <span class="active-val">
          <span class="mind-dot ${esc(mMeta.cls)}" aria-hidden="true"></span>
          <span>${esc(seat.activeModel)}</span>
        </span>
      </div>
      <div class="switch-row">
        ${renderSelectHtml(seat, models)}
        <button type="button" class="btn sm change-btn" data-act="change-model" data-seat="${esc(seat.id)}"${dirty ? "" : " disabled"}>Change</button>
      </div>
      ${confirmHtml}
      ${renderRulesBox(seat)}
      <div class="seat-notes" aria-label="Details for ${esc(seat.name)}">
        ${notesParts.join("")}
        <dl class="seat-kv">
          <dt>ID</dt><dd>${esc(seat.hermesId)}</dd>
          ${seat.roleCard && seat.runBy ? `<dt>Runs via</dt><dd>${esc(seat.runBy)}</dd>` : ""}
          <dt>Aka</dt><dd>${esc(seat.aka || "—")}</dd>
          <dt>Was</dt><dd>${esc(seat.formerly || "—")}</dd>
          ${seat.changedAt ? `<dt>Updated</dt><dd>${esc(fmtTime(seat.changedAt))}</dd>` : ""}
        </dl>
      </div>
    </article>`;
  }

  function renderHeroAndHelper(state) {
    const scatta = state.seats.find(s => s.id === "scatta");
    const scattaSlot = $("scatta-slot");
    if (scattaSlot) {
      if (scatta && matchesFilter(scatta)) {
        scattaSlot.hidden = false;
        scattaSlot.innerHTML = `<article class="hero-seat" id="seat-scatta" data-seat-id="scatta">
          <div class="hero-left">
            ${renderAvatar(scatta, "lg")}
            <div class="hero-meta">
              <h2>${esc(scatta.name)} <span class="tag core">${esc(scatta.status || "Owner")}</span></h2>
              <p>${esc(scatta.role)} · ${esc(scatta.job)}</p>
            </div>
          </div>
          <div class="hero-controls">
            <span class="tag">${esc(scatta.activeModel)}</span>
            <button type="button" class="dash-switch" role="switch" aria-checked="${scatta.onDash ? "true" : "false"}" data-act="toggle-dash" data-seat="scatta" title="Show or hide Scatta on the Dashboard On deck card">
              <span class="sw-dot" aria-hidden="true"></span><span>On Dash</span>
            </button>
          </div>
        </article>`;
      } else {
        scattaSlot.hidden = true;
        scattaSlot.innerHTML = "";
      }
    }

    const roadies = state.seats.find(s => s.id === "roadies");
    const roadiesSlot = $("roadies-slot");
    if (roadiesSlot) {
      if (roadies && matchesFilter(roadies)) {
        const draft = drafts.has(roadies.id) ? drafts.get(roadies.id) : roadies.activeModel;
        const dirty = draft !== roadies.activeModel;
        const mInfo = M.modelByName(roadies.activeModel, state.models);
        const mMeta = mInfo && M.MIND_META[mInfo.mind] ? M.MIND_META[mInfo.mind] : M.MIND_META.Custom;
        roadiesSlot.hidden = false;
        roadiesSlot.innerHTML = `<article class="helper-seat" id="seat-roadies" data-seat-id="roadies">
          <div class="helper-left">
            ${renderAvatar(roadies, "lg helper")}
            <div class="helper-meta">
              <h2>${esc(roadies.name)} <span class="tag lvl">L${roadies.level}</span> ${renderMindBadges(roadies.minds)} <span class="tag">Helper setting</span></h2>
              <p>${esc(roadies.job)} · Active: <span class="mind-dot ${esc(mMeta.cls)}" aria-hidden="true"></span> <b>${esc(roadies.activeModel)}</b></p>
            </div>
          </div>
          <div class="helper-controls">
            ${renderSelectHtml(roadies, state.models)}
            <button type="button" class="btn sm change-btn" data-act="change-model" data-seat="roadies"${dirty ? "" : " disabled"}>Change</button>
            <button type="button" class="dash-switch" role="switch" aria-checked="${roadies.onDash ? "true" : "false"}" data-act="toggle-dash" data-seat="roadies">
              <span class="sw-dot" aria-hidden="true"></span><span>On Dash</span>
            </button>
          </div>
          ${editRules ? `<div style="flex-basis:100%">${renderRulesBox(roadies)}</div>` : ""}
        </article>`;
      } else {
        roadiesSlot.hidden = true;
        roadiesSlot.innerHTML = "";
      }
    }
  }

  function renderRooms(state) {
    const grid = $("rooms-grid");
    if (!grid) return;
    const isGrid = layoutPrefs.view !== "rooms";
    grid.classList.toggle("view-grid", isGrid);
    grid.classList.toggle("view-rooms", !isGrid);
    const ordered = orderedSeats(state.seats);

    if (isGrid) {
      const visible = ordered.filter(matchesFilter);
      grid.innerHTML = visible.length
        ? visible.map(s => renderSeatCard(s, state.models)).join("")
        : `<p class="room-empty">No matching seats.</p>`;
      return;
    }

    grid.innerHTML = M.ROOMS.map(room => {
      const members = ordered.filter(s => s.room === room.name && matchesFilter(s));
      const cardsHtml = members.length
        ? members.map(s => renderSeatCard(s, state.models)).join("")
        : `<p class="room-empty">No matching seats.</p>`;
      return `<section class="room-col ${esc(room.cls)}" style="--rc:${esc(room.color)}" aria-label="${esc(room.name)}">
        <div class="room-head">
          <h2>${esc(room.name)}</h2>
          <small>Lead: ${esc(room.lead)}</small>
        </div>
        <div class="room-cards">${cardsHtml}</div>
      </section>`;
    }).join("");
  }

  function renderRefPanels(state) {
    const legend = `<div class="legend-strip">
      <b>Minds:</b>
      ${M.MIND_ORDER.map(c => {
        const meta = M.MIND_META[c];
        return `<span class="tag ${esc(meta.cls)}"><span class="mind-dot ${esc(meta.cls)}" aria-hidden="true"></span>${esc(meta.code)} = ${esc(meta.label)}</span>`;
      }).join("")}
    </div>`;

    const summaryRows = M.MODEL_LEVEL_SUMMARY.map(r => `
      <tr>
        <td><span class="tag lvl">Level ${r.level}</span></td>
        <td><b>${esc(r.models)}</b></td>
        <td class="muted">${esc(r.basis)}</td>
      </tr>`).join("");

    const sortedModels = state.models.slice().sort((a, b) => {
      const la = Number.isFinite(a.level) ? a.level : -1;
      const lb = Number.isFinite(b.level) ? b.level : -1;
      if (lb !== la) return lb - la;
      const sa = Number.isFinite(a.score) ? a.score : -1;
      const sb = Number.isFinite(b.score) ? b.score : -1;
      return sb - sa || a.name.localeCompare(b.name);
    });

    const catalogRows = sortedModels.map(m => {
      const meta = M.MIND_META[m.mind] || M.MIND_META.Custom;
      if (editingModelId === m.id) {
        const lvOpts = [5, 4, 3, 2, 1].map(lv => `<option value="${lv}"${m.level === lv ? " selected" : ""}>L${lv}</option>`).join("")
          + `<option value=""${m.level == null ? " selected" : ""}>—</option>`;
        return `<tr class="model-edit-row" data-model-id="${esc(m.id)}">
          <td>
            <input class="me-input" data-me="name" type="text" maxlength="60" value="${esc(m.name)}" placeholder="Model name" aria-label="Model name">
            <input class="me-input me-sub" data-me="shortName" type="text" maxlength="40" value="${esc(m.shortName || m.name)}" placeholder="Short label" aria-label="Short name">
          </td>
          <td><select class="me-input" data-me="mind" aria-label="Mind">${M.MIND_ORDER.map(c => `<option value="${c}"${m.mind === c ? " selected" : ""}>${c}</option>`).join("")}</select></td>
          <td><select class="me-input" data-me="level" aria-label="Level">${lvOpts}</select></td>
          <td><input class="me-input me-num" data-me="score" type="number" min="0" max="100" step="1" value="${m.score != null ? esc(m.score) : ""}" placeholder="—" aria-label="Index score"></td>
          <td><input class="me-input" data-me="where" type="text" maxlength="80" value="${esc(m.where || "")}" placeholder="Provider" aria-label="Where available"></td>
          <td><input class="me-input" data-me="note" type="text" maxlength="180" value="${esc(m.note || "")}" placeholder="Notes" aria-label="Notes"></td>
          <td class="model-actions">
            <button type="button" class="btn xs primary" data-act="save-model" data-model-id="${esc(m.id)}">Save</button>
            <button type="button" class="btn xs" data-act="cancel-model-edit" data-model-id="${esc(m.id)}">Cancel</button>
          </td>
        </tr>`;
      }
      const inUse = state.seats.filter(s => !s.fixed && s.activeModel.toLowerCase() === m.name.toLowerCase()).length;
      return `<tr data-model-id="${esc(m.id)}">
        <td><b>${esc(m.name)}</b>${m.custom ? ` <span class="tag">Edited/Custom</span>` : ""}${inUse ? ` <span class="tag active" title="${inUse} seat(s) running this model">${inUse} active</span>` : ""}</td>
        <td><span class="tag ${esc(meta.cls)}">${esc(meta.code)}</span></td>
        <td>${m.level != null ? `<span class="tag lvl">L${m.level}</span>` : "—"}</td>
        <td>${m.score != null ? m.score : "—"}</td>
        <td class="muted">${esc(m.where)}</td>
        <td class="muted">${esc(m.note)}</td>
        <td class="model-actions">
          <button type="button" class="btn xs" data-act="edit-model" data-model-id="${esc(m.id)}" aria-label="Edit ${esc(m.name)}">Edit</button>
          <button type="button" class="btn xs danger" data-act="delete-model" data-model-id="${esc(m.id)}" aria-label="Delete ${esc(m.name)}">Delete</button>
        </td>
      </tr>`;
    }).join("");

    const addModelForm = `
      <form id="add-model-form" class="add-model-form">
        <label>Model name<input id="nm-name" type="text" maxlength="60" placeholder="e.g. Opus 5.7" required></label>
        <label>Short label (opt)<input id="nm-short" type="text" maxlength="40" placeholder="e.g. Opus 5.7"></label>
        <label>Mind<select id="nm-mind">${M.MIND_ORDER.map(c => `<option value="${c}">${c} · ${M.MIND_META[c].label}</option>`).join("")}</select></label>
        <label>Level<select id="nm-level"><option value="5">Level 5</option><option value="4" selected>Level 4</option><option value="3">Level 3</option><option value="2">Level 2</option><option value="1">Level 1</option><option value="">Unranked</option></select></label>
        <label>Score (opt)<input id="nm-score" type="number" min="0" max="100" step="1" placeholder="55"></label>
        <label>Where available<input id="nm-where" type="text" maxlength="80" placeholder="Provider / plan"></label>
        <label>Note (opt)<input id="nm-note" type="text" maxlength="160" placeholder="Added manually."></label>
        <button type="submit" class="btn sm primary">+ Add model</button>
      </form>`;

    $("panel-levels").innerHTML = `${legend}
      <h3 class="ref-subhead">Model catalog (${state.models.length} models) — add, edit, or delete anytime</h3>
      <table class="ref-table"><thead><tr><th>Model</th><th>Mind</th><th>Level</th><th>Score</th><th>Access</th><th>Notes</th><th>Actions</th></tr></thead><tbody>${catalogRows}</tbody></table>
      ${addModelForm}
      <h3 class="ref-subhead">Levels summary (Dec 21, 2026)</h3>
      <table class="ref-table"><thead><tr><th>Level</th><th>Models</th><th>Basis</th></tr></thead><tbody>${summaryRows}</tbody></table>`;

    $("panel-rooms").innerHTML = `<div class="rooms-ref-grid">${M.ROOMS.map(r => `
      <div class="room-ref-card" style="--rc:${esc(r.color)}">
        <h3>${esc(r.name)}</h3>
        <div class="small dim">Lead: ${esc(r.lead)}</div>
        <p>${esc(r.summary)}</p>
      </div>`).join("")}</div>`;

    const liveLogRows = state.logs.map(l => `
      <tr>
        <td class="small muted" style="white-space:nowrap">${esc(fmtTime(l.at))}</td>
        <td><b>${esc(l.seatName)}</b></td>
        <td>${esc(l.fromModel || "—")} → <b>${esc(l.toModel || "—")}</b>${l.note ? ` <span class="muted">(${esc(l.note)})</span>` : ""}</td>
      </tr>`).join("");
    const baseLogRows = M.BASELINE_HISTORY.map(h => `
      <tr>
        <td class="small muted" style="white-space:nowrap">${esc(h.date)}</td>
        <td><b>${esc(h.seat)}</b></td>
        <td class="muted">${esc(h.change)}</td>
      </tr>`).join("");
    $("panel-changelog").innerHTML = `
      <h3 class="ref-subhead">Model changes (${state.logs.length})</h3>
      ${liveLogRows
        ? `<table class="ref-table"><thead><tr><th>When</th><th>Seat</th><th>Change</th></tr></thead><tbody>${liveLogRows}</tbody></table>`
        : `<p class="log-empty">No model changes recorded on S2G yet.</p>`}
      <h3 class="ref-subhead">Baseline history</h3>
      <table class="ref-table"><thead><tr><th>Date</th><th>Seat</th><th>Note</th></tr></thead><tbody>${baseLogRows}</tbody></table>`;

    $("panel-open").innerHTML = `
      <table class="ref-table"><thead><tr><th>Item</th><th>Status</th><th>Next step</th><th>Added</th></tr></thead><tbody>
        ${M.OPEN_ITEMS.map(o => `<tr>
          <td><b>${esc(o.item)}</b></td>
          <td><span class="tag">${esc(o.status)}</span></td>
          <td class="muted">${esc(o.next)}</td>
          <td class="small muted" style="white-space:nowrap">${esc(o.added)}</td>
        </tr>`).join("")}
      </tbody></table>`;

    for (const btn of document.querySelectorAll(".ref-tab")) {
      const sel = btn.dataset.tab === activeTab;
      btn.setAttribute("aria-selected", String(sel));
    }
    for (const panel of document.querySelectorAll(".ref-panel")) {
      panel.hidden = panel.id !== `panel-${activeTab}`;
    }
  }

  function render() {
    const state = stateNow();
    const sel = M.selectOnDash(state.seats);
    const noteEl = $("baseline-note");
    if (noteEl) {
      const updated = state.lastChangedAt ? ` · Last change: ${fmtTime(state.lastChangedAt)}` : "";
      noteEl.textContent = `${sel.totalOnDash} on deck · ${sel.totalCore} core · ${sel.totalOnCall} on call · ${sel.totalHold} hold · ${sel.totalBenched} benched · ${M.BASELINE_NOTE}${updated}`;
    }
    for (const p of document.querySelectorAll(".f-pill[data-filter]")) {
      p.setAttribute("aria-pressed", String(p.dataset.filter === filterMode));
    }
    for (const p of document.querySelectorAll(".f-pill[data-view]")) {
      p.setAttribute("aria-pressed", String(p.dataset.view === layoutPrefs.view));
    }
    const resetOrderBtn = $("reset-order-btn");
    if (resetOrderBtn) resetOrderBtn.hidden = !layoutPrefs.order.length;
    renderHeroAndHelper(state);
    renderRooms(state);
    renderRefPanels(state);
    updateSyncPill();

    if (!hashHandled && /^#seat-[a-z0-9-]+$/i.test(location.hash)) {
      const target = document.getElementById(location.hash.slice(1));
      if (target) {
        hashHandled = true;
        target.classList.add("target");
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => target.classList.remove("target"), 3200);
      }
    }
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return fallbackCopy(text);
  }
  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } finally { ta.remove(); }
    return Promise.resolve();
  }

  function exportJson() {
    const payload = M.buildOnDeckExport(stateNow(), new Date());
    const date = payload.exportedAt.slice(0, 10);
    const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `s2g-roster-on-deck-${date}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported s2g-roster-on-deck-${date}.json`);
  }

  function importJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || ""));
        if (!data || data.format !== "s2g-roster-on-deck-v1" || !Array.isArray(data.allSeats)) {
          showToast("Unsupported JSON file (expected s2g-roster-on-deck-v1).");
          return;
        }
        const updates = [];
        if (Array.isArray(data.models)) {
          for (const m of data.models) {
            if (m && m.custom && m.name) {
              updates.push({
                id: `model:${m.id || M.slugify(m.name)}`,
                name: String(m.name),
                shortName: String(m.shortName || m.name),
                mind: m.mind || "Custom",
                level: m.level ?? null,
                score: m.score ?? null,
                where: m.where || "Custom",
                note: m.note || "Imported custom model."
              });
            }
          }
        }
        const sameBaseline = data.modelBaseline === M.MODEL_BASELINE;
        const skipped = [];
        let importedSeats = 0;
        if (sameBaseline) {
          const defaultIds = new Set(M.DEFAULT_SEATS.map(s => s.id));
          const validStatuses = new Set(Array.isArray(M.STATUSES) ? M.STATUSES : ["Core", "On call", "Hold", "Benched", "Active"]);
          const live = stateNow();
          const catalog = live.models.concat(updates.map(u => ({ ...u, id: u.id.slice(6) })));
          for (const s of data.allSeats) {
            if (!s || !defaultIds.has(s.id)) continue;
            const current = live.seats.find(x => x.id === s.id);
            const importedMinds = M.normalizeMinds(Array.isArray(s.minds) ? s.minds : []);
            const minds = current && current.writerGuard
              ? (current.minds || [])
              : (importedMinds && importedMinds.length ? importedMinds : (current ? current.minds : []));
            /* Same rule as the dropdown: a seat may only run a model from one of its allowed Minds. */
            const fits = typeof s.activeModel === "string" && s.activeModel.trim() && M.seatAllowsModel({ minds, writerGuard: !!(current && current.writerGuard) }, s.activeModel, catalog);
            if (!fits && typeof s.activeModel === "string" && s.activeModel.trim()) skipped.push(current ? current.name : s.id);
            const status = validStatuses.has(s.status) ? s.status : (current ? current.status : "Core");
            updates.push({
              id: `seat:${s.id}`,
              activeModel: fits ? s.activeModel : (current ? current.activeModel : ""),
              onDash: !!s.onDash,
              level: s.level ?? null,
              minds: JSON.stringify(minds),
              status,
              baseline: M.MODEL_BASELINE,
              changedAt: s.changedAt ? Date.parse(s.changedAt) || Date.now() : Date.now()
            });
            importedSeats++;
          }
        }
        if (Array.isArray(data.recentChanges)) {
          for (const l of data.recentChanges) {
            if (l && l.id && String(l.id).startsWith("log:")) {
              updates.push({
                id: String(l.id),
                seatId: String(l.seatId || ""),
                seatName: String(l.seatName || ""),
                fromModel: String(l.fromModel || ""),
                toModel: String(l.toModel || ""),
                note: String(l.note || ""),
                at: l.at ? Date.parse(l.at) || 0 : 0
              });
            }
          }
        }
        if (updates.length) upsertRecords(updates);
        const menu = $("data-menu");
        if (menu) menu.open = false;
        if (!sameBaseline) {
          showToast("Backup came from another baseline — kept current seats (imported custom models and logs).");
        } else {
          showToast(`Imported ${importedSeats} roster seats` + (skipped.length ? ` · kept current model for ${skipped.join(", ")} (Mind not allowed)` : ""));
        }
      } catch {
        showToast("Could not read JSON file.");
      }
    };
    reader.readAsText(file);
  }

  // Event delegation on #roster-app
  const app = $("roster-app");
  app.addEventListener("change", e => {
    const t = e.target;
    if (t.matches("select.model-select")) {
      const seatId = t.dataset.seat;
      const seat = stateNow().seats.find(s => s.id === seatId);
      if (!seat) return;
      if (t.value === seat.activeModel) {
        drafts.delete(seatId);
        pendingConfirm.delete(seatId);
      } else {
        drafts.set(seatId, t.value);
      }
      render();
      const sel = document.querySelector(`select.model-select[data-seat="${seatId}"]`);
      if (sel) sel.focus();
      return;
    }
    if (t.dataset.ruleLevel) {
      const seat = stateNow().seats.find(s => s.id === t.dataset.ruleLevel);
      if (seat) updateSeatRule(seat, { level: Number(t.value) }, `${seat.name} set to Level ${t.value}`);
      return;
    }
    if (t.dataset.ruleStatus) {
      const seat = stateNow().seats.find(s => s.id === t.dataset.ruleStatus);
      const allowed = Array.isArray(M.STATUSES) ? M.STATUSES : [];
      if (seat && (!allowed.length || allowed.includes(t.value))) {
        updateSeatRule(seat, { status: t.value }, `${seat.name} marked ${t.value}`);
      }
      return;
    }
    if (t.dataset.ruleMind) {
      const seatId = t.dataset.seat;
      const seat = stateNow().seats.find(s => s.id === seatId);
      if (!seat) return;
      if (seat.writerGuard) {
        t.checked = (seat.minds || []).includes(t.dataset.ruleMind);
        showToast(`${seat.name}'s Mind is pinned.`);
        return;
      }
      const code = t.dataset.ruleMind;
      const cur = new Set(seat.minds || []);
      if (t.checked) cur.add(code);
      else cur.delete(code);
      if (!cur.size) {
        t.checked = true;
        showToast(`${seat.name} needs at least one allowed Mind.`);
        return;
      }
      const next = M.normalizeMinds(Array.from(cur));
      updateSeatRule(seat, { minds: JSON.stringify(next) }, `${seat.name} allowed Minds: ${next.join(", ")}`);
    }
  });

  function deleteModel(modelId) {
    const state = stateNow();
    const target = state.models.find(m => m.id === modelId);
    if (!target) return;
    const prevRec = store.items().find(it => it.id === `model:${modelId}`) || null;
    const isBaseline = M.MODEL_CATALOG.some(m => m.id === modelId);
    const inUseSeats = state.seats.filter(s => !s.fixed && s.activeModel.toLowerCase() === target.name.toLowerCase());
    if (isBaseline) {
      upsertRecord({ id: `model:${modelId}`, name: target.name, removed: true });
    } else {
      const nextItems = store.items().filter(it => it.id !== `model:${modelId}`);
      store.commitList(nextItems);
    }
    if (editingModelId === modelId) editingModelId = null;
    const warn = inUseSeats.length ? ` (${inUseSeats.length} seat${inUseSeats.length === 1 ? "" : "s"} still set to it)` : "";
    showToast(`Deleted ${target.name}${warn}`, () => {
      const cur = store.items().filter(it => it.id !== `model:${modelId}`);
      if (prevRec) {
        ensureAlive([prevRec.id]);
        cur.push(prevRec);
      }
      store.commitList(cur);
      showToast(`Restored ${target.name}`);
    });
  }

  function saveModelEdit(modelId, row) {
    const state = stateNow();
    const existing = state.models.find(m => m.id === modelId);
    if (!existing || !row) return;
    const name = row.querySelector('[data-me="name"]').value.trim();
    if (!name) { showToast("Model name cannot be empty."); return; }
    const shortName = row.querySelector('[data-me="shortName"]').value.trim() || name;
    const mind = row.querySelector('[data-me="mind"]').value;
    const rawLv = row.querySelector('[data-me="level"]').value;
    const rawScore = row.querySelector('[data-me="score"]').value;
    const where = row.querySelector('[data-me="where"]').value.trim() || "Custom";
    const note = row.querySelector('[data-me="note"]').value.trim();
    const level = rawLv ? Number(rawLv) : null;
    const score = rawScore !== "" ? Number(rawScore) : null;

    const updates = [{
      id: `model:${modelId}`,
      name,
      shortName,
      mind,
      level,
      score,
      where,
      note,
      removed: false
    }];
    // Keep any seats referencing the old model name pointed to the renamed model.
    if (existing.name !== name) {
      for (const s of state.seats) {
        if (!s.fixed && s.activeModel.toLowerCase() === existing.name.toLowerCase()) {
          updates.push(seatToRecord(s, { activeModel: name, changedAt: Date.now() }));
        }
      }
    }
    editingModelId = null;
    upsertRecords(updates);
    showToast(`Saved ${name}`);
  }

  app.addEventListener("click", e => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.classList.contains("f-pill") && btn.dataset.filter) {
      filterMode = btn.dataset.filter || "all";
      render();
      return;
    }
    if (btn.classList.contains("f-pill") && btn.dataset.view) {
      layoutPrefs.view = btn.dataset.view === "rooms" ? "rooms" : "grid";
      saveLayout();
      render();
      return;
    }
    if (btn.classList.contains("ref-tab")) {
      activeTab = btn.dataset.tab || "levels";
      renderRefPanels(stateNow());
      return;
    }
    const act = btn.dataset.act;
    const modelId = btn.dataset.modelId;
    if (act === "edit-model" && modelId) {
      editingModelId = modelId;
      renderRefPanels(stateNow());
      const inp = document.querySelector(`tr.model-edit-row[data-model-id="${modelId}"] input[data-me="name"]`);
      if (inp) inp.focus();
      return;
    }
    if (act === "cancel-model-edit") {
      editingModelId = null;
      renderRefPanels(stateNow());
      return;
    }
    if (act === "save-model" && modelId) {
      saveModelEdit(modelId, btn.closest("tr"));
      return;
    }
    if (act === "delete-model" && modelId) {
      deleteModel(modelId);
      return;
    }
    const seatId = btn.dataset.seat;
    if (!act || !seatId) return;
    const state = stateNow();
    const seat = state.seats.find(s => s.id === seatId);
    if (!seat) return;

    if (act === "toggle-dash") {
      toggleOnDash(seat);
    } else if (act === "change-model") {
      const next = drafts.get(seatId);
      if (!next || next === seat.activeModel) return;
      if (seat.writerGuard) {
        pendingConfirm.add(seatId);
        render();
      } else {
        applyModelChange(seat, next);
      }
    } else if (act === "confirm-change") {
      const next = drafts.get(seatId);
      if (next) applyModelChange(seat, next);
    } else if (act === "cancel-change") {
      pendingConfirm.delete(seatId);
      render();
    }
  });

  // Drag-and-drop card reordering (pointer events matching dash/layout.js)
  function persistDomOrder() {
    const grid = $("rooms-grid");
    if (!grid) return;
    const domIds = Array.from(grid.querySelectorAll(".seat-card[data-seat-id]")).map(el => el.dataset.seatId);
    if (!domIds.length) return;
    const allIds = stateNow().seats.filter(s => !s.fixed && !s.helper).map(s => s.id);
    const seen = new Set(domIds);
    const merged = domIds.concat(allIds.filter(id => !seen.has(id)));
    layoutPrefs.order = merged;
    saveLayout();
    const resetBtn = $("reset-order-btn");
    if (resetBtn) resetBtn.hidden = false;
  }

  function startCardDrag(e, seatId) {
    const card = document.getElementById(`seat-${seatId}`);
    if (!card) return;
    e.preventDefault();
    card.classList.add("dragging");
    const sameContainerOnly = layoutPrefs.view === "rooms";
    const container = card.parentElement;

    const moveTo = ev => {
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".seat-card[data-seat-id]");
      if (!hit || hit === card) return;
      if (sameContainerOnly && hit.parentElement !== container) return;
      const box = hit.getBoundingClientRect();
      const after = sameContainerOnly
        ? ev.clientY > box.top + box.height / 2
        : (ev.clientY > box.top + box.height * 0.65 || (ev.clientY > box.top + box.height * 0.25 && ev.clientX > box.left + box.width / 2));
      if (after) hit.after(card);
      else hit.before(card);
    };
    const end = () => {
      card.classList.remove("dragging");
      window.removeEventListener("pointermove", moveTo);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      persistDomOrder();
      announce(`Moved ${seatId}`);
    };
    window.addEventListener("pointermove", moveTo);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  app.addEventListener("pointerdown", e => {
    const handle = e.target.closest("[data-drag-seat]");
    if (!handle || e.button !== 0) return;
    startCardDrag(e, handle.dataset.dragSeat);
  });

  app.addEventListener("keydown", e => {
    const handle = e.target.closest("[data-drag-seat]");
    if (!handle) return;
    const seatId = handle.dataset.dragSeat;
    const delta = (e.key === "ArrowLeft" || e.key === "ArrowUp") ? -1
      : (e.key === "ArrowRight" || e.key === "ArrowDown") ? 1 : 0;
    if (!delta) return;
    const card = document.getElementById(`seat-${seatId}`);
    if (!card || !card.parentElement) return;
    e.preventDefault();
    const sib = delta < 0 ? card.previousElementSibling : card.nextElementSibling;
    if (sib && sib.classList.contains("seat-card")) {
      if (delta < 0) sib.before(card);
      else sib.after(card);
      persistDomOrder();
      const nextHandle = card.querySelector("[data-drag-seat]");
      if (nextHandle) nextHandle.focus();
    }
  });

  app.addEventListener("submit", e => {
    if (e.target.id !== "add-model-form") return;
    e.preventDefault();
    const name = $("nm-name").value.trim();
    if (!name) return;
    const shortName = ($("nm-short") && $("nm-short").value.trim()) || name;
    const mind = $("nm-mind").value;
    const rawLv = $("nm-level").value;
    const rawScore = $("nm-score").value;
    const where = $("nm-where").value.trim() || "Custom";
    const note = ($("nm-note") && $("nm-note").value.trim()) || "Added manually.";
    const id = M.slugify(name);
    if (!id) return;
    upsertRecord({
      id: `model:${id}`,
      name,
      shortName,
      mind,
      level: rawLv ? Number(rawLv) : null,
      score: rawScore !== "" ? Number(rawScore) : null,
      where,
      note,
      removed: false
    });
    showToast(`Added ${name} (${mind}${rawLv ? ` · L${rawLv}` : ""})`);
  });

  $("roster-search").addEventListener("input", e => {
    searchQuery = e.target.value.trim();
    render();
  });

  const resetOrderBtn = $("reset-order-btn");
  if (resetOrderBtn) {
    resetOrderBtn.addEventListener("click", () => {
      layoutPrefs.order = [];
      saveLayout();
      render();
      showToast("Restored default card order");
    });
  }
  const manageModelsBtn = $("manage-models-btn");
  if (manageModelsBtn) {
    manageModelsBtn.addEventListener("click", () => {
      activeTab = "levels";
      renderRefPanels(stateNow());
      const sec = $("ref-section");
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      const nm = $("nm-name");
      if (nm) setTimeout(() => nm.focus(), 250);
    });
  }

  $("copy-ondeck-btn").addEventListener("click", () => {
    const md = M.formatOnDeckMarkdown(stateNow(), new Date());
    copyText(md).then(() => showToast("Copied On-Deck lineup (Markdown)"));
  });
  $("export-json-btn").addEventListener("click", exportJson);
  $("menu-export-btn").addEventListener("click", () => {
    exportJson();
    const menu = $("data-menu");
    if (menu) menu.open = false;
  });
  $("import-file").addEventListener("change", e => {
    const f = e.target.files && e.target.files[0];
    if (f) importJsonFile(f);
    e.target.value = "";
  });
  $("edit-rules-btn").addEventListener("click", () => {
    editRules = !editRules;
    $("edit-rules-btn").setAttribute("aria-pressed", String(editRules));
    render();
  });
  $("reset-btn").addEventListener("click", () => {
    const prev = store.items().slice();
    const menu = $("data-menu");
    if (menu) menu.open = false;
    if (!prev.length) {
      showToast("Already at Dec 23 defaults.");
      return;
    }
    store.commitList([]);
    drafts.clear();
    pendingConfirm.clear();
    editingModelId = null;
    showToast("Reset to Dec 23, 2026 defaults", () => {
      ensureAlive(prev.map(it => it.id));
      store.commitList(prev);
      showToast("Restored previous roster settings");
    });
  });

  // Wire outside-click close for Data menu
  document.addEventListener("click", e => {
    const menu = $("data-menu");
    if (menu && menu.open && !menu.contains(e.target)) menu.open = false;
  });

  // Sync subscription
  store.subscribe(() => render());

  try {
    if (window.firebase && typeof firebase.database === "function") {
      const db = firebase.database();
      connRef = db.ref(".info/connected");
      connRef.on("value", snap => {
        connected = !!snap.val();
        store.setOffline(!connected);
        updateSyncPill();
      });
      store.attach(db.ref(Sync.pathFor("roster") + owner.uid));
    }
  } catch {
    updateSyncPill();
  }

  render();
  window.s2gBoardReady = true;
})();
