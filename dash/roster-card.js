/* Read-only Roster "On deck" summary for the S2G dashboard.
   Reuses ListSync store (grind.roster.v2 / planners/the-grind-scattabrain-2026/rosterSync/accounts/<uid>)
   and S2GRosterModel without ever writing to storage. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrindRosterCard = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";

  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* Read-only merge of ListStore's local cache (grind.roster.v2) and any pending local edits
     (grind.roster.pending.*) without ever mutating storage. */
  function readLocal(storage, listSync) {
    if (!storage || !listSync) return [];
    let records = {};
    try {
      const raw = storage.getItem("grind.roster.v2");
      if (raw) records = listSync.recordsOf(JSON.parse(raw), "Roster");
    } catch {}
    try {
      const prefix = "grind.roster.pending.";
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const itemKey = k.slice(prefix.length).split("~")[0];
        const rec = JSON.parse(storage.getItem(k));
        if (listSync.valid(itemKey, rec)) records = listSync.merge(records, { [itemKey]: rec });
      }
    } catch {}
    return readRecords(records, listSync);
  }

  /* ListSync records -> what the Roster board itself reads, including edits an older version's Reset marked deleted. */
  function readRecords(records, listSync, modelApi) {
    const M = modelApi || globalThis.S2GRosterModel;
    const live = listSync.items(records);
    return M ? M.boardRecords(live, listSync.deletedItems(records)) : live;
  }

  function selectLineup(records, modelApi) {
    const M = modelApi || globalThis.S2GRosterModel;
    if (!M) return { seats: [], models: [], totalOnDash: 0, totalActive: 0, totalCore: 0, totalOnCall: 0, totalHold: 0, totalBenched: 0, hiddenCount: 0 };
    const state = M.mergeState(records);
    const sel = M.selectOnDash(state.seats);
    return Object.assign({ models: state.models }, sel);
  }

  function roomColor(roomName, modelApi) {
    const rooms = modelApi && Array.isArray(modelApi.ROOMS) ? modelApi.ROOMS : [];
    const found = rooms.find(r => r.name === roomName);
    return found ? found.color : "#c084fc";
  }

  function renderHtml(opts) {
    const {
      seats = [],
      models = [],
      hiddenCount = 0,
      signedIn = false,
      error = "",
      source = "",
      modelApi = null
    } = opts || {};
    const M = modelApi || globalThis.S2GRosterModel;

    if (error) return `<p class="empty">${esc(error)}</p>`;
    if (!signedIn) return `<p class="empty">Sign in with your S2G account to see your active roster.</p>`;
    if (!seats.length) return `<p class="empty">No seats selected for the dashboard. Pick seats on Roster.</p>`;

    const rows = seats.map(seat => {
      const mInfo = M && typeof M.modelByName === "function" ? M.modelByName(seat.activeModel, models) : null;
      const mindCode = mInfo && !seat.fixed ? mInfo.mind : "";
      const mindMeta = M && M.MIND_META && mindCode ? M.MIND_META[mindCode] : null;
      const dotCls = mindMeta ? mindMeta.cls : "mind-c";
      const rc = roomColor(seat.room, M);
      const displayModel = mInfo && mInfo.shortName && !seat.fixed ? mInfo.shortName : seat.activeModel;
      const lvl = Number.isFinite(seat.level) ? `<span class="ro-lvl">L${seat.level}</span>` : "";
      const statusTag = (seat.status === "Hold" || seat.status === "Benched" || seat.status === "On call")
        ? `<span class="ro-trial" title="${esc(seat.status)}">${esc(seat.status)}</span>`
        : "";
      const trial = seat.trial ? `<span class="ro-trial" title="Trial">Trial</span>` : "";
      return `<li class="ro-row">
        <a class="ro-link" href="../roster/#seat-${encodeURIComponent(seat.id)}">
          <span class="ro-seat">
            <span class="ro-room-dot" style="background:${esc(rc)}" title="${esc(seat.room)}" aria-hidden="true"></span>
            <span class="ro-name">${esc(seat.name)}</span>
            ${statusTag}
            ${trial}
          </span>
          <span class="ro-model">
            ${mindMeta ? `<span class="ro-mind-dot ${esc(dotCls)}" title="${esc(mindMeta.label)}" aria-hidden="true"></span>` : ""}
            <span class="ro-model-name">${esc(displayModel)}</span>
            ${lvl}
          </span>
        </a>
      </li>`;
    }).join("");

    const footParts = [`${seats.length} on deck`];
    if (hiddenCount > 0) footParts.push(`${hiddenCount} hidden/benched`);
    if (source === "local") footParts.push("from this browser");
    return `<ul class="ro-list">${rows}</ul><div class="ro-foot small muted">${esc(footParts.join(" · "))}</div>`;
  }

  return { readLocal, readRecords, selectLineup, renderHtml };
});
