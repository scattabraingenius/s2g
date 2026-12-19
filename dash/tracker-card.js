/* Read-only Tracker summary for the S2G dashboard.
   Reuses tracker/tracker.js's profile inference and ListSync store (grind.tracker.v2 /
   planners/the-grind-scattabrain-2026/trackerSync/accounts/<uid>) without ever writing to it. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrindTrackerCard = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";

  const PROFILES = [["life", "Life"], ["studio", "Studio"], ["allcaps", "ALL CAPS"], ["work", "Work"]];
  const PROFILE_IDS = PROFILES.map(p => p[0]);
  const PROFILE_LABELS = Object.fromEntries(PROFILES);
  const LANE_RANK = { active: 0, ready: 1, later: 2, waiting: 3, blocked: 4 };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function inferProfile(project) {
    const p = String(project || "").toLowerCase().trim();
    if (/^(studio|seeds?|music|lyrics|audio)\b/.test(p)) return "studio";
    if (/^(thce|work)\b/.test(p)) return "work";
    if (/^(hermes|s2g|runway|lab|4 ?elements|all caps|tracker)\b/.test(p)) return "allcaps";
    return "life";
  }

  function profileOf(item) {
    const space = item && typeof item.space === "string" ? item.space.trim().toLowerCase() : "";
    return PROFILE_IDS.includes(space) ? space : inferProfile(item && item.project);
  }

  function profileLabel(id) {
    return PROFILE_LABELS[id] || "Life";
  }

  function validDate(s) {
    return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
  }

  function laneRank(state) {
    const s = String(state || "ready").toLowerCase();
    return Object.prototype.hasOwnProperty.call(LANE_RANK, s) ? LANE_RANK[s] : 1;
  }

  function selectOpen(items, limit = 5) {
    const list = Array.isArray(items) ? items : [];
    const open = list.filter(it => it && typeof it.title === "string" && it.title.trim() && String(it.state || "").toLowerCase() !== "done");
    const sorted = open.slice().sort((a, b) => {
      const lr = laneRank(a.state) - laneRank(b.state);
      if (lr !== 0) return lr;
      const da = validDate(a.due) ? a.due : "9999-99-99";
      const db = validDate(b.due) ? b.due : "9999-99-99";
      if (da !== db) return da < db ? -1 : 1;
      return (b.updated || 0) - (a.updated || 0) || String(a.id || "").localeCompare(String(b.id || ""));
    });
    return {
      totalOpen: open.length,
      items: sorted.slice(0, limit).map(it => {
        const pf = profileOf(it);
        return {
          id: it.id || "",
          title: it.title.trim(),
          profile: pf,
          profileLabel: profileLabel(pf),
          state: String(it.state || "ready").toLowerCase(),
          due: validDate(it.due) ? it.due : "",
          project: typeof it.project === "string" ? it.project.trim() : "",
        };
      }),
    };
  }

  /* Read-only merge of ListStore's local cache (grind.tracker.v2) and any pending local edits
     (grind.tracker.pending.*) without ever mutating storage. */
  function readLocal(storage, listSync) {
    if (!storage || !listSync) return [];
    let records = {};
    try {
      const raw = storage.getItem("grind.tracker.v2");
      if (raw) records = listSync.recordsOf(JSON.parse(raw), "Tracker");
    } catch {}
    try {
      const prefix = "grind.tracker.pending.";
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const itemKey = k.slice(prefix.length).split("~")[0];
        const rec = JSON.parse(storage.getItem(k));
        if (listSync.valid(itemKey, rec)) records = listSync.merge(records, { [itemKey]: rec });
      }
    } catch {}
    return listSync.items(records);
  }

  function renderHtml(opts) {
    const { items = [], totalOpen = 0, signedIn = false, error = "", source = "" } = opts || {};
    if (error) return `<p class="empty">${esc(error)}</p>`;
    if (!items.length) {
      if (!signedIn) return `<p class="empty">Sign in with your S2G account to see open Tracker items.</p>`;
      return `<p class="empty">No open Tracker items.</p>`;
    }
    const rows = items.map(it => {
      const meta = [it.due ? `Due ${it.due}` : "", it.state === "waiting" || it.state === "blocked" ? it.state : ""].filter(Boolean).join(" · ");
      const href = it.id ? `../tracker/#item-${encodeURIComponent(it.id)}` : "../tracker/";
      return `<li class="tr-row">
        <a class="tr-link" href="${href}">
          <span class="tr-title" dir="auto">${esc(it.title)}</span>
          ${meta ? `<span class="tr-meta">${esc(meta)}</span>` : ""}
        </a>
        <span class="tr-pf pf-${esc(it.profile)}">${esc(it.profileLabel)}</span>
      </li>`;
    }).join("");
    const more = totalOpen > items.length ? `<div class="tr-foot small muted">+${totalOpen - items.length} more open${source === "local" ? " · from this browser" : ""}</div>`
      : source === "local" ? `<div class="tr-foot small muted">From this browser</div>` : "";
    return `<ul class="tr-list">${rows}</ul>${more}`;
  }

  return { inferProfile, profileOf, profileLabel, selectOpen, readLocal, renderHtml };
});
