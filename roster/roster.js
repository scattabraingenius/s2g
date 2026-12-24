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
  const drafts = new Map();         // seatId -> pending selected model {id, name}
  const pendingConfirm = new Set(); // seatIds showing inline writer-guard confirmation
  let filterMode = "all";
  let searchQuery = "";
  let editRules = false;
  let activeTab = "levels";
  let editingModelId = null;        // model id currently open for inline edit
  let editingModel = null;          // that model as last seen in the catalog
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

  const records = () => M.boardRecords(store.items(), store.deleted());
  const stateNow = () => M.mergeState(records());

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

  /* The only ways this page writes. Records are added, never changed or deleted (see "saved records" in
     roster-model.js), so an older version of this page can't destroy them. Returns the new ids. */
  const token = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  function addRecords(recs) {
    if (!recs.length) return [];
    const now = records();
    store.commitList(store.items().concat(M.stampRecords(modelCopies(recs, now).concat(recs), now, Date.now())));
    return recs.map(r => r.id);
  }
  /* A custom model that only an older version's record holds would go with that version's Reset, so an edit that
     uses one adds a record for it. That record changes nothing; stampRecords puts the model's details in `base`. */
  function modelCopies(recs, now) {
    const used = new Set(recs.map(r => r.pick).filter(Boolean));
    return used.size ? M.mergeState(now).models.filter(m => m.savedByOlder && used.has(m.id))
      .map(m => ({ id: `model-edit:${token()}`, modelId: m.id })) : [];
  }
  function undoRecords(ids) {
    return addRecords(ids.map(id => ({ id: `undo:${id}`, at: Date.now() })));
  }
  /* The part of a seat edit that moves the seat to this model: by id, so a later rename or a reused name can't. */
  const pickModel = m => ({ activeModel: m.name, ...(M.builtInModel(m.id) ? {} : { pick: m.id }) });
  /* Why this can't be a model's name (or short label), or "". */
  function nameProblem(name, models, exceptId, isShort) {
    if (!/[\p{L}\p{N}]/u.test(name)) return `${isShort ? "Short labels" : "Model names"} need a letter or number.`;
    const own = M.builtInModel(name), taken = M.nameTaken(name, models, exceptId);
    if (own) return `${own.name} is a built-in model. Pick another ${isShort ? "short label" : "name"}.`;
    if (!taken) return "";
    const sameName = [taken.name, taken.savedName].some(n => n && M.nameKey(n) === M.nameKey(name));
    return sameName ? `${taken.name} is already in the catalog. Pick another ${isShort ? "short label" : "name"}: case, spaces and punctuation don't count as a difference.`
      : `"${name}" is already the short label of ${taken.name}. Pick another ${isShort ? "short label" : "name"}, or change that label first.`;
  }

  /* ---------- edits saved before this baseline ----------
     Copied to their own records on open and whenever synced data arrives, before anything else is written, and
     incomplete copies are filled in. If an older version's Reset deleted the copies, they are restored. */
  const KEPT_SEEN_KEY = "s2g.roster.keptSeen.v1";
  let keeping = false, keptOpen = false;
  let keptSeen = new Set();
  try { keptSeen = new Set(JSON.parse(localStorage.getItem(KEPT_SEEN_KEY) || "[]")); } catch {}

  function keepEarlierEdits() {
    if (keeping) return;
    keeping = true;
    try {
      for (const it of store.deleted()) if (it.id.startsWith("kept:")) store.restore(it.id);
      saveKept(M.keepStale(records(), [], store.deleted()));
    } finally { keeping = false; }
  }
  function saveKept(copies) {
    if (!copies.length) return;
    ensureAlive(copies.map(k => k.id));
    const ids = new Set(copies.map(k => k.id));
    store.commitList(store.items().filter(it => !ids.has(it.id)).concat(copies));
  }
  /* Whether the account has every copy: only once the server confirmed it, never from the local save alone. */
  function keptSavedText(ids, what) {
    const waiting = ids.filter(id => store.isPending(id)).length;
    if (!waiting) return `${what} are saved in your account.`;
    const st = store.status();
    const where = st.storageFailed ? "They are only in this open page, so keep it open or use Download." : "They are on this device for now.";
    return st.cloud === "error"
      ? `${what} could not be saved to your account. ${where}`
      : `${what} are not saved in your account yet. ${where}`;
  }

  /* Edits set aside by a new baseline, and edits that lost to one made at the same time on another device. */
  function keptEntries(state) {
    return state.kept.concat(state.conflicts).map(k => {
      const conflict = k.values.baseline === M.MODEL_BASELINE;
      if (k.seatId.startsWith("model:")) {
        const modelId = k.seatId.slice(6), plan = M.modelPlan(modelId, k.values, state.models);
        const name = plan.target ? plan.target.name : String(k.values.name || k.values.modelName || modelId);
        const missing = !plan.target && !!k.values.name;
        return { ...k, modelId, name, plan, conflict, missing, aside: missing && k.id.startsWith("kept:"), differs: plan.changes.length > 0 };
      }
      const seat = state.seats.find(s => s.id === k.seatId) || null;
      const plan = M.reapplyPlan(seat, k.values, state.models, k.pickId);
      return { ...k, seat, name: seat ? seat.name : k.seatId, plan, conflict, differs: !seat || plan.changes.length > 0 };
    }).filter(k => k.differs || !k.conflict).concat(state.choices.map(c => {
      if (c.type === "name") return { ...c, plan: { changes: [], patch: {} }, differs: true };
      const seat = state.seats.find(s => s.id === c.seatId);
      return { ...c, seat, differs: true, plan: { patch: { minds: JSON.stringify(c.minds) },
        changes: [{ label: "Minds", from: seat.minds.join(" "), to: c.minds.join(" "), allowed: true }] } };
    }));
  }

  function renderKept(state) {
    const box = $("kept-notice"), menuBtn = $("kept-btn");
    if (!box) return;
    const all = keptEntries(state);
    if (menuBtn) menuBtn.hidden = !all.length;
    const differing = all.filter(k => k.differs);
    const show = all.length > 0 && (keptOpen || differing.some(k => !keptSeen.has(k.id)));
    box.hidden = !show;
    if (!show) { box.innerHTML = ""; return; }
    const namesOf = list => [...new Set(list.map(k => k.name))].join(", ");
    const saved = all.filter(k => !k.type), twins = all.filter(k => k.type === "name"), minds = all.filter(k => k.type === "mind");
    const old = saved.filter(k => !k.conflict), gone = saved.filter(k => k.conflict && k.missing && !k.aside);
    const aside = saved.filter(k => k.conflict && k.aside), both = saved.filter(k => k.conflict && !k.missing);
    const idsOf = list => list.map(k => k.source || k.id);
    const names = namesOf(old.filter(k => k.differs)), text = [];
    if (names) text.push(`The Dec 23 baseline replaced settings saved before it for ${names}. ${keptSavedText(old.map(k => k.id), "The earlier settings")}`);
    else if (old.length) text.push("Settings saved before the Dec 23 baseline match the roster now.");
    if (both.length) text.push(`Changed on two devices before they synced: ${namesOf(both)}. The roster uses one change and lists the other here. ${keptSavedText(idsOf(both), "The listed changes")}`);
    if (gone.length) text.push(`No longer in the model catalog, but still chosen by an edit made on another device: ${namesOf(gone)}. Reapply adds it back with the details listed here. ${keptSavedText(idsOf(gone), "The model details")}`);
    if (aside.length) text.push(`In a backup but not in the model catalog: ${namesOf(aside)}. Reapply adds it, once its name is free. ${keptSavedText(idsOf(aside), "The model details")}`);
    if (twins.length) text.push(`Saved under a name another model already had: ${twins.map(k => `${k.savedName}, shown as ${k.name}`).join("; ")}. Both models are kept and seats stay on the one they had. Rename one to tell them apart.`);
    if (minds.length) text.push(`Needs a choice: ${minds.map(k => `${k.name} is set to ${k.model}, but its Minds leave out ${M.MIND_META[k.mind].label}`).join("; ")}. Allow that Mind, or choose another model on the seat's card.`);
    const rows = all.map(k => {
      if (k.type === "name") {
        return `<li class="kept-item" data-kept="${esc(k.id)}">
        <div class="kept-head"><b>${esc(k.name)}</b>
          <button type="button" class="btn xs" data-act="edit-model" data-model-id="${esc(k.modelId)}">Rename</button></div>
        <ul><li>Saved as ${esc(k.savedName)}. ${esc(k.otherName)} is a different model.</li></ul>
      </li>`;
      }
      const can = Object.keys(k.plan.patch).length > 0;
      const list = !k.seat && k.modelId === undefined ? `<li>This seat is no longer on the roster.</li>`
        : k.plan.changes.length
          ? k.plan.changes.map(c => `<li>${esc(c.label)}: ${esc(c.from)} → <b>${esc(c.to)}</b>${c.allowed ? "" : ` <span class="dim">(not allowed: ${esc(c.reason)})</span>`}</li>`).join("")
          : `<li class="dim">Same as the current settings.</li>`;
      return `<li class="kept-item" data-kept="${esc(k.id)}">
        <div class="kept-head"><b>${esc(k.name)}</b>${k.savedAt ? ` <span class="dim small">saved ${esc(fmtTime(k.savedAt))}</span>` : ""}
          ${can ? `<button type="button" class="btn xs" data-kept-act="reapply" data-kept-id="${esc(k.id)}" ${k.type === "mind" ? `>Allow ${esc(M.MIND_META[k.mind].label)}` : `aria-label="Reapply earlier edits to ${esc(k.name)}">Reapply`}</button>` : ""}</div>
        <ul>${list}</ul>
      </li>`;
    }).join("");
    const heading = old.length ? "Earlier edits were set aside"
      : both.length ? (both.some(k => k.modelId === undefined) ? "Two devices changed the same seat" : "Two devices changed the same model")
        : gone.length ? "A model in use left the catalog" : aside.length ? "A model from a backup was set aside"
          : minds.length ? "A seat needs a choice" : "Two models have the same name";
    box.innerHTML = `<div class="kept-top">
        <div class="kept-text"><h2>${heading}</h2>
          <p>${esc(text.join(" "))}</p></div>
        <div class="kept-btns">
          <button type="button" class="btn sm" data-kept-act="view" aria-expanded="${keptOpen}">${keptOpen ? "Hide edits" : "View edits"}</button>
          <button type="button" class="btn sm" data-kept-act="download">Download</button>
          <button type="button" class="btn sm" data-kept-act="dismiss">Dismiss</button>
        </div>
      </div>${keptOpen ? `<ul class="kept-list">${rows}</ul>` : ""}`;
  }

  function reapplyKept(id) {
    const state = stateNow();
    const k = keptEntries(state).find(x => x.id === id);
    if (k && k.type === "mind") {
      updateSeatRule(k.seat, k.plan.patch, `${k.name} may now run ${M.MIND_META[k.mind].label} models`);
      return;
    }
    if (k && k.modelId !== undefined) {
      const { patch, target, changes } = k.plan;
      if (patch.removed) { deleteModel(target.id); return; }
      if (!Object.keys(patch).length) return;
      changeModelDetails(k.modelId, patch);
      const kept = changes.filter(c => !c.allowed).map(c => c.label);
      showToast((target ? `Reapplied earlier edits to ${k.name}` : `Added ${k.name} back to the catalog`) + (kept.length ? ` · unchanged: ${kept.join(", ")}` : ""));
      return;
    }
    if (!k || !k.seat) return;
    const patch = { ...k.plan.patch };
    /* A writer's model still goes through the card's own mid-round confirmation. */
    const writerModel = k.seat.writerGuard ? patch.activeModel : null;
    if (writerModel) delete patch.activeModel;
    if (Object.keys(patch).length) {
      const now = Date.now();
      const updates = [seatEdit(k.seat, { ...patch, changedAt: now })];
      if (patch.activeModel) {
        updates.push({
          id: `change:${token()}`,
          seatId: k.seat.id, seatName: k.seat.name, fromModel: k.seat.activeModel, toModel: patch.activeModel,
          note: "Reapplied earlier edit", at: now
        });
      }
      drafts.delete(k.seat.id);
      pendingConfirm.delete(k.seat.id);
      addRecords(updates);
    }
    const left = k.plan.changes.filter(c => !c.allowed).map(c => c.label);
    if (writerModel) {
      drafts.set(k.seat.id, { id: M.builtInModel(writerModel).id, name: writerModel });
      pendingConfirm.add(k.seat.id);
      render();
      const card = document.getElementById(`seat-${k.seat.id}`);
      if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
      showToast(`Confirm ${writerModel} on ${k.name}'s card.`);
      return;
    }
    showToast(`Reapplied earlier edits to ${k.name}` + (left.length ? ` · unchanged: ${left.join(", ")}` : ""));
  }

  function downloadJson(payload, filename) {
    const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadKept() {
    const now = new Date().toISOString();
    const file = `s2g-roster-earlier-edits-${now.slice(0, 10)}.json`;
    downloadJson({
      format: "s2g-roster-earlier-edits-v1",
      exportedAt: now,
      currentBaseline: M.MODEL_BASELINE,
      edits: M.exportKept(keptEntries(stateNow()).filter(k => !k.type))
    }, file);
    showToast(`Downloaded ${file}`);
  }

  /* One edit: only the fields it changes, so edits to different fields on two devices both count. A seat hidden by
     an older version's record says so, and stays hidden if that record is deleted. */
  function seatEdit(seat, patch) {
    return {
      id: `${M.seatRecordId(seat.id)}:${token()}`,
      baseline: M.MODEL_BASELINE,
      ...(seat.hiddenBefore && patch.onDash === undefined ? { hiddenBefore: true } : {}),
      ...patch
    };
  }

  function applyModelChange(seat, model) {
    if (!seat || seat.fixed || !model || M.isOnModel(seat, model)) return;
    const nextModel = model.name;
    if (!M.seatAllowsModel(seat, nextModel, stateNow().models)) {
      drafts.delete(seat.id);
      pendingConfirm.delete(seat.id);
      render();
      showToast(`${nextModel} isn't allowed on ${seat.name}.`);
      return;
    }
    const now = Date.now();
    const logRec = {
      id: `change:${token()}`,
      seatId: seat.id,
      seatName: seat.name,
      fromModel: seat.activeModel,
      toModel: nextModel,
      note: "",
      at: now
    };
    drafts.delete(seat.id);
    pendingConfirm.delete(seat.id);
    const added = addRecords([seatEdit(seat, { ...pickModel(model), changedAt: now }), logRec]);
    showToast(`Switched ${seat.name} to ${nextModel}`, () => {
      undoRecords(added);
      const back = stateNow().seats.find(s => s.id === seat.id);
      const same = back.modelRef || seat.modelRef ? !!back.modelRef && !!seat.modelRef && back.modelRef.id === seat.modelRef.id : back.activeModel === seat.activeModel;
      showToast(same ? `Reverted ${seat.name} back to ${back.activeModel}`
        : `Undone, but ${seat.name} was also changed elsewhere and is on ${back.activeModel}`);
    });
  }

  function toggleOnDash(seat) {
    const nextDash = !seat.onDash;
    const added = addRecords([seatEdit(seat, { onDash: nextDash, changedAt: Date.now() })]);
    const label = nextDash ? `Added ${seat.name} to Dashboard` : `Removed ${seat.name} from Dashboard`;
    showToast(label, () => {
      undoRecords(added);
      const back = stateNow().seats.find(s => s.id === seat.id);
      showToast(!!back.onDash === !!seat.onDash ? `Restored ${seat.name} Dashboard setting`
        : `Undone, but ${seat.name}'s Dashboard setting was also changed elsewhere`);
    });
  }

  function updateSeatRule(seat, patch, label) {
    addRecords([seatEdit(seat, { changedAt: Date.now(), ...patch })]);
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

  /* The name shown as chosen for a seat: its pending pick, else the model it runs. */
  const chosenName = (seat, models) => (drafts.has(seat.id) ? (models.find(m => m.id === drafts.get(seat.id).id) || drafts.get(seat.id)).name : seat.activeModel);
  /* A pending pick whose model was deleted meanwhile can't be made any more. */
  function dropDeletedPicks(state) {
    const lost = [...drafts].filter(([, d]) => !state.models.some(m => m.id === d.id));
    for (const [seatId] of lost) { drafts.delete(seatId); pendingConfirm.delete(seatId); }
    if (lost.length) showToast(`${lost.map(([, d]) => d.name).join(", ")} left the catalog before you pressed Change. Choose another model.`);
  }

  function renderSelectHtml(seat, models) {
    const elig = M.eligibleModels(seat, models);
    const active = seat.activeModel;
    const draft = chosenName(seat, models);
    const optHtml = m => {
      const label = m.shortName || m.name;
      const parts = [label];
      if (Number.isFinite(m.level)) parts.push(`L${m.level}`);
      if (Number.isFinite(m.score)) parts.push(`#${m.score}`);
      const sel = m.name === draft ? " selected" : "";
      return `<option value="${esc(m.name)}" data-model-id="${esc(m.id)}"${sel}>${esc(parts.join(" · "))}</option>`;
    };

    const groups = [];
    /* The model it runs can be outside the list: deleted, or of a Mind the seat no longer allows. */
    if (elig.all.length && !elig.all.some(m => m.name === active)) {
      groups.push(`<optgroup label="Current"><option value="${esc(active)}"${draft === active ? " selected" : ""}>${esc(active)}</option></optgroup>`);
    }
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
    const mInfo = M.seatModel(seat, models);
    const mMeta = mInfo && M.MIND_META[mInfo.mind] ? M.MIND_META[mInfo.mind] : M.MIND_META.Custom;
    const rMeta = roomMeta(seat.room);
    const draft = chosenName(seat, models);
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
        const draft = chosenName(roadies, state.models);
        const dirty = draft !== roadies.activeModel;
        const mInfo = M.seatModel(roadies, state.models);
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

  /* What is typed in an open model row but not saved, put back when synced data redraws the table. Says so when
     another device has changed the same field meanwhile, as saving would replace that. */
  function typedModelFields() {
    const row = document.querySelector("tr.model-edit-row");
    if (!row) return { count: 0, restore() {} };
    const id = row.dataset.modelId;
    const initial = el => (el.tagName === "SELECT" ? ([...el.options].find(o => o.defaultSelected) || el.options[0]).value : el.defaultValue);
    const typed = [...row.querySelectorAll("[data-me]")].filter(el => el.value !== initial(el)).map(el => [el.dataset.me, el.value, initial(el)]);
    const focus = row.contains(document.activeElement) ? document.activeElement.dataset.me : "";
    return { count: typed.length, restore() {
      const next = [...document.querySelectorAll("tr.model-edit-row")].find(r => r.dataset.modelId === id);
      if (!next) return;
      const clash = [];
      for (const [field, value, before] of typed) {
        const el = next.querySelector(`[data-me="${field}"]`);
        if (initial(el) !== before && initial(el) !== value) clash.push(`${el.getAttribute("aria-label")} (now ${initial(el) || "none"})`);
        el.value = value;
      }
      const again = focus && next.querySelector(`[data-me="${focus}"]`);
      if (again) again.focus();
      if (clash.length) showToast(`Changed on another device while you were editing: ${clash.join(", ")}. Save replaces it.`);
    } };
  }
  /* The same for the Add model form. */
  function typedAddForm() {
    const form = $("add-model-form");
    if (!form) return () => {};
    const values = [...form.querySelectorAll("input, select")].map(el => [el.id, el.value]);
    const focus = form.contains(document.activeElement) ? document.activeElement.id : "";
    return () => {
      for (const [id, value] of values) if ($(id)) $(id).value = value;
      if (focus && $(focus)) $(focus).focus();
    };
  }

  function renderRefPanels(state) {
    /* A model that leaves the catalog while its row is open: what was typed stays, and Save adds the model back. */
    const typed = typedModelFields(), restoreAddForm = typedAddForm();
    let goneRow = null;
    if (editingModelId) {
      const live = state.models.find(m => m.id === editingModelId);
      if (live) editingModel = live;
      else if (typed.count && editingModel) {
        goneRow = editingModel;
        if (!document.querySelector(".model-gone-row")) showToast(`${goneRow.name} left the catalog while you were editing it. Your changes are still in the table: Save adds it back.`);
      } else {
        if (editingModel) showToast(`${editingModel.name} left the catalog, so its edit row was closed.`);
        editingModelId = null;
      }
    }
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

    const catalogRows = (goneRow ? [goneRow] : []).concat(sortedModels).map(m => {
      const meta = M.MIND_META[m.mind] || M.MIND_META.Custom;
      if (editingModelId === m.id) {
        const fixed = M.builtInModel(m.id) ? ` disabled title="Built-in name and Mind are fixed"` : "";
        const lvOpts = [5, 4, 3, 2, 1].map(lv => `<option value="${lv}"${m.level === lv ? " selected" : ""}>L${lv}</option>`).join("")
          + `<option value=""${m.level == null ? " selected" : ""}>—</option>`;
        return `${m === goneRow ? `<tr class="model-gone-row"><td colspan="7" style="color:#fde68a">${esc(m.name)} was deleted or reset while you were editing it. Save adds it back with what you typed; Cancel drops your changes.</td></tr>` : ""}<tr class="model-edit-row" data-model-id="${esc(m.id)}">
          <td>
            <input class="me-input" data-me="name" type="text" maxlength="60" value="${esc(m.name)}" placeholder="Model name" aria-label="Model name"${fixed}>
            <input class="me-input me-sub" data-me="shortName" type="text" maxlength="40" value="${esc(m.shortName || m.name)}" placeholder="Short label" aria-label="Short name"${fixed}>
          </td>
          <td><select class="me-input" data-me="mind" aria-label="Mind"${fixed}>${M.MIND_ORDER.map(c => `<option value="${c}"${m.mind === c ? " selected" : ""}>${c}</option>`).join("")}</select></td>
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
      const inUse = state.seats.filter(s => M.isOnModel(s, m)).length;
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
      <p class="small muted">Built-in names and Minds are fixed. Models you add work on every seat except the three sealed writers.</p>
      ${state.ignoredModels.length ? `<p class="small" id="ignored-models" style="color:#fde68a">Ignored saved entries that tried to replace a built-in model: ${esc(state.ignoredModels.join(", "))}.</p>` : ""}
      <table class="ref-table"><thead><tr><th>Model</th><th>Mind</th><th>Level</th><th>Score</th><th>Access</th><th>Notes</th><th>Actions</th></tr></thead><tbody>${catalogRows}</tbody></table>
      ${addModelForm}
      <h3 class="ref-subhead">Levels summary (Dec 21, 2026)</h3>
      <table class="ref-table"><thead><tr><th>Level</th><th>Models</th><th>Basis</th></tr></thead><tbody>${summaryRows}</tbody></table>`;
    restoreAddForm();
    typed.restore();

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
    dropDeletedPicks(state);
    renderKept(state);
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
    downloadJson(payload, `s2g-roster-on-deck-${date}.json`);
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
        const live = stateNow();
        const sameBaseline = data.modelBaseline === M.MODEL_BASELINE;
        const models = M.importModels(data, live);
        for (const edit of models.edits) updates.push({ id: `model-edit:${token()}`, ...edit, at: Date.now() });
        const skipped = [], unnamed = [];
        let importedSeats = 0;
        if (sameBaseline) {
          const defaultIds = new Set(M.DEFAULT_SEATS.map(s => s.id));
          const validStatuses = new Set(Array.isArray(M.STATUSES) ? M.STATUSES : ["Core", "On call", "Hold", "Benched", "Active"]);
          for (const s of data.allSeats) {
            if (!s || !defaultIds.has(s.id)) continue;
            const current = live.seats.find(x => x.id === s.id);
            const importedMinds = M.normalizeMinds(Array.isArray(s.minds) ? s.minds : []);
            const minds = current && current.writerGuard
              ? (current.minds || [])
              : (importedMinds && importedMinds.length ? importedMinds : (current ? current.minds : []));
            /* Same rule as the dropdown: a seat may only run a model from one of its allowed Minds. A backup marks a
               seat that was already outside them (needsChoice), and that comes back as it was, notice included. */
            const pick = current.fixed ? null : models.resolve(s);
            const fits = !!pick && !pick.refused && (current.writerGuard ? !pick.id && M.seatAllowsModel(current, pick.name)
              : minds.includes(pick.mind) || s.needsChoice === true);
            if (pick && !fits) (pick.refused ? unnamed : skipped).push(current.name);
            const status = validStatuses.has(s.status) ? s.status : (current ? current.status : "Core");
            const want = { onDash: !!s.onDash, level: s.level ?? null, minds: JSON.stringify(minds), status };
            const now = { onDash: !!current.onDash, level: current.level ?? null, minds: JSON.stringify(current.minds || []), status: current.status };
            const patch = Object.fromEntries(Object.entries(want).filter(([k, v]) => v !== null && v !== now[k]));
            const moved = fits && (pick.id ? !(current.modelRef && current.modelRef.id === pick.id) : !!current.modelRef || pick.name !== current.activeModel);
            if (moved) Object.assign(patch, { activeModel: pick.name, ...(pick.id ? { pick: pick.id } : {}), ...(pick.model ? { model: pick.model } : {}) });
            if (Object.keys(patch).length) {
              updates.push(seatEdit(current, { ...patch, changedAt: s.changedAt ? Date.parse(s.changedAt) || Date.now() : Date.now() }));
            }
            importedSeats++;
          }
        }
        if (Array.isArray(data.recentChanges)) {
          const haveLogs = new Set(live.logs.map(l => l.id));
          for (const l of data.recentChanges) {
            if (l && l.id && /^(?:log|change):/.test(String(l.id)) && !haveLogs.has(String(l.id))) {
              haveLogs.add(String(l.id));
              updates.push({
                id: `change:${token()}`,
                logId: String(l.id),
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
        const have = new Set(records().map(r => r.id));
        const earlier = M.keptFromBackup(data, records(), models.ids);
        for (const k of models.kept) if (!have.has(k.id) && !earlier.some(x => x.id === k.id)) earlier.push(k);
        const added = addRecords(updates);
        saveKept(earlier);
        const menu = $("data-menu");
        if (menu) menu.open = false;
        const list = names => [...new Set(names)].join(", ");
        const refused = (unnamed.length ? ` · kept current model for ${list(unnamed)} (its model wasn't added)` : "")
          + (models.refused.length ? ` · ignored changes to built-in ${list(models.refused)}` : "")
          + (models.taken.length ? ` · name already used by another model: ${list(models.taken)}` : "")
          + (models.updated.length ? ` · updated ${list(models.updated)}` : "")
          + (earlier.length ? ` · ${earlier.length} added to Earlier edits` : "");
        const undo = added.length ? () => { undoRecords(added); showToast("Undid the import"); } : null;
        if (!sameBaseline) {
          showToast("Backup came from another baseline — kept current seats (imported custom models and logs)." + refused, undo);
        } else {
          showToast(`Imported ${importedSeats} roster seats` + (skipped.length ? ` · kept current model for ${skipped.join(", ")} (Mind not allowed)` : "") + refused, undo);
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
        drafts.set(seatId, { id: t.selectedOptions[0].dataset.modelId, name: t.value });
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
    const inUseSeats = state.seats.filter(s => M.isOnModel(s, target));
    const added = addRecords([{ id: `model-edit:${token()}`, modelId, name: target.name, removed: true, usedBy: JSON.stringify(inUseSeats.map(s => s.id)), at: Date.now() }]);
    const warn = inUseSeats.length ? ` (${inUseSeats.length} seat${inUseSeats.length === 1 ? "" : "s"} still set to it)` : "";
    showToast(`Deleted ${target.name}${warn}`, () => {
      undoRecords(added);
      showToast(stateNow().models.some(m => m.id === modelId) ? `Restored ${target.name}` : `Undone, but ${target.name} was also deleted elsewhere`);
    });
  }

  /* One catalog edit: only the fields it changes, so edits to different fields on two devices both count. Seats hold
     the model's id, so a rename doesn't touch them. */
  function changeModelDetails(modelId, patch) {
    return addRecords([{ id: `model-edit:${token()}`, modelId, ...patch, at: Date.now() }]);
  }

  function saveModelEdit(modelId, row) {
    const state = stateNow();
    const listed = state.models.find(m => m.id === modelId);
    const existing = listed || (editingModelId === modelId ? editingModel : null);
    if (!existing || !row) return;
    const own = M.builtInModel(modelId);
    const name = own ? own.name : row.querySelector('[data-me="name"]').value.trim();
    if (!name) { showToast("Model name cannot be empty."); return; }
    let shortName = own ? own.shortName : row.querySelector('[data-me="shortName"]').value.trim() || name;
    /* A label that just repeated the old name follows the rename, and so frees that name. */
    if (!own && shortName === existing.shortName && M.nameKey(shortName) === M.nameKey(existing.name)) shortName = name;
    const mind = own ? own.mind : row.querySelector('[data-me="mind"]').value;
    const rawLv = row.querySelector('[data-me="level"]').value;
    const rawScore = row.querySelector('[data-me="score"]').value;
    const where = row.querySelector('[data-me="where"]').value.trim() || "Custom";
    const note = row.querySelector('[data-me="note"]').value.trim();
    const level = rawLv ? Number(rawLv) : null;
    const score = rawScore !== "" ? Number(rawScore) : null;

    const next = { name, shortName, mind, level, score, where, note };
    /* A model that left the catalog is added back whole. */
    const patch = Object.fromEntries(M.MODEL_FIELDS.map(f => [f, M.modelValue(f, next[f])])
      .filter(([f, v]) => (listed ? v !== M.modelValue(f, existing[f]) : !own || !["name", "shortName", "mind"].includes(f))));
    if (!own) {
      const problem = (patch.name && nameProblem(name, state.models, modelId))
        || (patch.shortName && M.nameKey(shortName) !== M.nameKey(name) && nameProblem(shortName, state.models, modelId, true));
      if (problem) { showToast(problem); return; }
    }
    if (!Object.keys(patch).length) {
      editingModelId = null;
      renderRefPanels(state);
      showToast(`No changes to ${name}`);
      return;
    }
    editingModelId = null;
    const added = changeModelDetails(modelId, patch);
    showToast(`Saved ${name}`, () => {
      undoRecords(added);
      const back = stateNow().models.find(m => m.id === modelId);
      showToast(back ? `Undid the changes to ${back.name}` : `Undone. ${name} isn't in the catalog`);
    });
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
    const keptAct = btn.dataset.keptAct;
    if (keptAct) {
      if (keptAct === "reapply") reapplyKept(btn.dataset.keptId);
      else if (keptAct === "download") downloadKept();
      else {
        keptOpen = keptAct === "view" ? !keptOpen : false;
        if (keptAct === "dismiss") {
          keptSeen = new Set(keptEntries(stateNow()).map(k => k.id));
          try { localStorage.setItem(KEPT_SEEN_KEY, JSON.stringify([...keptSeen])); } catch {}
          showToast("Earlier edits stay under Data → Earlier edits.");
        }
        renderKept(stateNow());
        const again = document.querySelector('[data-kept-act="view"]');
        if (keptAct === "view" && again) again.focus();
      }
      return;
    }
    const act = btn.dataset.act;
    const modelId = btn.dataset.modelId;
    if (act === "edit-model" && modelId) {
      if (editingModelId && editingModelId !== modelId && typedModelFields().count) {
        showToast(`Save or cancel your changes to ${editingModel.name} first.`);
        return;
      }
      activeTab = "levels";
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
      const next = drafts.has(seatId) && state.models.find(m => m.id === drafts.get(seatId).id);
      if (!next || M.isOnModel(seat, next)) return;
      if (seat.writerGuard) {
        pendingConfirm.add(seatId);
        render();
      } else {
        applyModelChange(seat, next);
      }
    } else if (act === "confirm-change") {
      const next = drafts.has(seatId) && state.models.find(m => m.id === drafts.get(seatId).id);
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
    const own = M.builtInModel(name);
    if (own) {
      if (stateNow().models.some(m => m.id === own.id)) { showToast(`${own.name} is already in the catalog.`); return; }
      addRecords([{ id: `model-edit:${token()}`, modelId: own.id, cleared: true, at: Date.now() }]);
      showToast(`Restored ${own.name} with its built-in details. Edit it in the table to change them.`);
      return;
    }
    const models = stateNow().models;
    const problem = nameProblem(name, models) || (M.nameKey(shortName) !== M.nameKey(name) && nameProblem(shortName, models, "", true));
    if (problem) { showToast(problem); return; }     // the form keeps what was typed
    e.target.reset();
    const added = addRecords([{
      id: `model-edit:${token()}`,
      modelId: M.newModelId(token()),
      name,
      shortName,
      mind,
      level: M.modelValue("level", rawLv),
      score: M.modelValue("score", rawScore),
      where,
      note,
      at: Date.now()
    }]);
    showToast(`Added ${name} (${mind}${rawLv ? ` · L${rawLv}` : ""})`, () => { undoRecords(added); showToast(`Undone. ${name} was not added`); });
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
  const keptBtn = $("kept-btn");
  if (keptBtn) {
    keptBtn.addEventListener("click", () => {
      keptOpen = true;
      const menu = $("data-menu");
      if (menu) menu.open = false;
      renderKept(stateNow());
      $("kept-notice").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
  $("reset-btn").addEventListener("click", () => {
    keepEarlierEdits();
    const menu = $("data-menu");
    if (menu) menu.open = false;
    if (!stateNow().hasEdits) {
      showToast("Already at Dec 23 defaults.");
      return;
    }
    const added = addRecords(M.resetCovers(records()).map(covers => ({ id: `reset:${token()}`, at: Date.now(), covers })));
    drafts.clear();
    pendingConfirm.clear();
    showToast("Reset to Dec 23, 2026 defaults", () => {
      undoRecords(added);
      showToast(M.stillReset(records(), added) ? "Undone, but another reset still applies" : "Restored previous roster settings");
    });
  });

  // Wire outside-click close for Data menu
  document.addEventListener("click", e => {
    const menu = $("data-menu");
    if (menu && menu.open && !menu.contains(e.target)) menu.open = false;
  });

  // Sync subscription
  keepEarlierEdits();
  store.subscribe(() => { keepEarlierEdits(); render(); });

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
