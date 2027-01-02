"use strict";
/* The Grind dashboard: clock, Up next, Tracker, AI usage (split cards), weather, calendar, capture, deadline.

   Usage is written by scripts/usage-feed/push_usage.py on the Mac into a secret gist (one file,
   usage.json). FEED_GIST is that gist's id; ?feed=<url> overrides it for testing. The gist only
   holds percentages, reset times and plan names, because anyone with this page's source can read it. */
const FEED_USER = "scattabraingenius";
const FEED_GIST = "994158e57243b2b3faa16adc029f0e0d";
const FEED_FILE = "usage.json";
const FEED_POLL_MS = 2 * 60 * 1000;
const STORE_KEY = "grind.dashboard.v1";

if ("serviceWorker" in navigator) navigator.serviceWorker.register("../service-worker.js").catch(() => {});

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const prefs = (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } })();
/* Only what changed in this window is written over what is saved. Layouts are judged one by one. */
const prefParts = p => { const o = {}; for (const [k, v] of Object.entries(p)) { if (k === "layouts" && v && typeof v === "object") for (const [n, l] of Object.entries(v)) o["layouts/" + n] = JSON.stringify(l); else o[k] = JSON.stringify(v); } return o; };
let prefsSeen = prefParts(prefs);
const savePrefs = () => { try {
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch {}
  const mine = prefParts(prefs), out = prefParts(saved);
  for (const k of new Set([...Object.keys(mine), ...Object.keys(prefsSeen)])) if (mine[k] !== prefsSeen[k]) { if (mine[k] === undefined) delete out[k]; else out[k] = mine[k]; }
  const next = {}; for (const [k, v] of Object.entries(out)) if (k.startsWith("layouts/")) (next.layouts ??= {})[k.slice(8)] = JSON.parse(v); else if (v !== undefined) next[k] = JSON.parse(v);
  localStorage.setItem(STORE_KEY, JSON.stringify(next)); prefsSeen = mine;
} catch {} };
// Default city, rather than a device location prompt, on a new browser or cleared storage.
const DEFAULT_PLACE = {name:"Troy, MI", lat:42.606, lon:-83.150};
const validPlace = p => p && typeof p.name === "string" && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
const isRestricted = (() => {
  try {
    const framed = typeof window === "object" && window.top !== window.self;
    const namedLayout = new URLSearchParams(location.search || "").has("layout");
    return framed || namedLayout;
  } catch { return true; }
})();

/* ---------------- clock + calendar ---------------- */
let calDay = "", clockTimer = null;
/* Hours and minutes stay the hero; seconds and AM/PM are smaller and dimmer beside them. */
const CLOCK_FMT = new Intl.DateTimeFormat([], {hour:"numeric", minute:"2-digit", second:"2-digit"});
function clockHtml(now){
  const parts = CLOCK_FMT.formatToParts(now), part = type => parts.find(p => p.type === type)?.value || "";
  const ampm = part("dayPeriod");
  return `${esc(part("hour"))}:${esc(part("minute"))}<span class="sec">:${esc(part("second"))}</span>` + (ampm && prefs.showClockPeriod === true ? `<span class="ampm">${esc(ampm)}</span>` : "");
}
$("clockPeriod")?.setAttribute?.("aria-pressed", String(prefs.showClockPeriod === true));
$("clockPeriod")?.addEventListener?.("click", () => {
  prefs.showClockPeriod = prefs.showClockPeriod !== true;
  savePrefs();
  $("clockPeriod").setAttribute("aria-pressed", String(prefs.showClockPeriod));
  tickClock();
});
function tickClock(){
  const now = new Date();
  $("clockTime").innerHTML = clockHtml(now);
  fitClock();
  const day = now.toDateString();
  if(day !== calDay){ calDay = day; renderCalendar(now); }
}
/* Scale the time to fill the clock card's inner box (width or height, whichever runs out first).
   Measured at 100px and scaled, so it stays exact for any font, digit count or AM/PM setting. */
function fitClock(){
  const box = $("clockBody"), el = $("clockTime");
  if(!box || !el || !box.clientWidth) return;
  el.style.fontSize = "100px";
  const r = el.getBoundingClientRect();
  if(!r.width || !r.height) return;
  const size = Math.max(12, Math.floor(Math.min(box.clientWidth / r.width, box.clientHeight / r.height) * 100 * 0.96));
  el.style.fontSize = size + "px";
}
if(typeof ResizeObserver === "function" && $("clockBody")) new ResizeObserver(() => fitClock()).observe($("clockBody"));
/* Re-armed just after each whole second, so the display never visibly skips a second the way a
   drifting setInterval(1000) can. */
function runClock(){
  tickClock();
  globalThis.renderNext?.();   // the countdown ticks with the clock (defined further down; absent in tests)
  globalThis.clearTimeout?.(clockTimer);
  clockTimer = globalThis.setTimeout?.(runClock, 1000 - Date.now() % 1000 + 15);
}
function renderCalendar(now){
  $("calMonth").textContent = now.toLocaleDateString([], {month:"long", year:"numeric"});
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - first.getDay());
  let html = ["S","M","T","W","T","F","S"].map(d => `<div class="dow">${d}</div>`).join("");
  let cells = 0;
  for(let i = 0; i < 42; i++){
    const d = new Date(start); d.setDate(start.getDate() + i);
    if(i === 35 && d.getMonth() !== now.getMonth()) break;   // drop an all-next-month last row
    const cls = d.getMonth() !== now.getMonth() ? " out" : d.toDateString() === now.toDateString() ? " today" : "";
    html += `<div class="d${cls}">${d.getDate()}</div>`;
    cells++;
  }
  const grid = $("calGrid");
  grid.innerHTML = html;
  grid.style?.setProperty?.("--cal-weeks", String(Math.max(5, Math.ceil(cells / 7))));
  fitCalendar();
}
function fitCalendar(){
  const grid = $("calGrid");
  if(!grid || !grid.clientWidth) return;
  const card = grid.closest?.("[data-card]");
  const sized = !!card?.classList?.contains("sized");
  const weeks = Number(grid.style?.getPropertyValue?.("--cal-weeks")) || 5;
  const cellW = grid.clientWidth / 7;
  let daySize, circleR;
  if(sized && grid.clientHeight > 40){
    const dowH = grid.querySelector?.(".dow")?.getBoundingClientRect?.().height || 18;
    const cellH = Math.max(16, (grid.clientHeight - dowH - 4 * weeks) / weeks);
    daySize = Math.max(12, Math.min(cellW * 0.48, cellH * 0.50, 46));
    circleR = Math.max(10, Math.min(cellW * 0.43, cellH * 0.43, daySize * 1.12));
  } else {
    daySize = Math.max(12, Math.min(cellW * 0.38, 26));
    circleR = Math.max(10, Math.min(cellW * 0.42, daySize * 1.10));
  }
  grid.style.setProperty("--cal-fs", `${Math.round(daySize * 10) / 10}px`);
  grid.style.setProperty("--cal-dow-fs", `${Math.max(10, Math.round(daySize * 0.62))}px`);
  grid.style.setProperty("--cal-today-r", `${Math.round(circleR * 10) / 10}px`);
}
if(typeof ResizeObserver === "function" && $("calGrid")) new ResizeObserver(() => fitCalendar()).observe($("calGrid"));

/* ---------------- weather (Open-Meteo, no key) ---------------- */
const WMO = [[0,"☀️","Clear"],[1,"🌤️","Mostly clear"],[2,"⛅","Partly cloudy"],[3,"☁️","Cloudy"],[45,"🌫️","Fog"],[48,"🌫️","Fog"],
  [51,"🌦️","Drizzle"],[53,"🌦️","Drizzle"],[55,"🌧️","Drizzle"],[56,"🌧️","Freezing drizzle"],[57,"🌧️","Freezing drizzle"],
  [61,"🌧️","Light rain"],[63,"🌧️","Rain"],[65,"🌧️","Heavy rain"],[66,"🌨️","Freezing rain"],[67,"🌨️","Freezing rain"],
  [71,"🌨️","Light snow"],[73,"🌨️","Snow"],[75,"❄️","Heavy snow"],[77,"🌨️","Snow grains"],[80,"🌦️","Showers"],[81,"🌧️","Showers"],
  [82,"⛈️","Heavy showers"],[85,"🌨️","Snow showers"],[86,"🌨️","Snow showers"],[95,"⛈️","Thunderstorm"],[96,"⛈️","Thunderstorm"],[99,"⛈️","Thunderstorm"]];
const wmo = code => { const m = WMO.find(w => w[0] === code) || [0,"🌡️","—"]; return {icon:m[1], text:m[2]}; };
const units = () => prefs.units === "c" ? "c" : "f";

let wxSetupOpen = false;
function weatherSetup(msg){
  wxSetupOpen = true;
  $("wxPlace").textContent = "Weather";
  $("wxBody").innerHTML = `<div class="wx-setup">${msg ? `<span>${esc(msg)}</span>` : ""}
    <button type="button" id="wxLocate">Use my location</button>
    <input id="wxCity" type="search" placeholder="or type a city" aria-label="City">
    ${validPlace(prefs.place) ? '<button type="button" id="wxCancel">Cancel</button>' : ''}
  </div>`;
  if($("wxCancel")) $("wxCancel").onclick = () => loadWeather();
  $("wxLocate").onclick = () => navigator.geolocation.getCurrentPosition(
    pos => { prefs.place = {name:"My location", lat:+pos.coords.latitude.toFixed(3), lon:+pos.coords.longitude.toFixed(3)}; savePrefs(); loadWeather(); },
    () => weatherSetup("Location was blocked."), {timeout:10000});
  $("wxCity").onkeydown = async e => {
    if(e.key !== "Enter" || !e.target.value.trim()) return;
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(e.target.value.trim())}`).then(r => r.json());
      const g = r.results && r.results[0];
      if(!g) return weatherSetup("No city by that name.");
      prefs.place = {name:g.name, lat:g.latitude, lon:g.longitude}; savePrefs(); loadWeather();
    } catch { weatherSetup("Could not reach the weather service."); }
  };
}
/* The last forecast is kept so the hourly slots and strip can move on every minute without a new
   request; the forecast itself is refetched every 30 minutes. */
let lastWx = null;
const H = () => globalThis.GrindHourly;
const wxSlots = () => H() ? H().normSlots(prefs.wxSlots) : [7, 12, 16, 20];
async function loadWeather(){
  wxSetupOpen = false;
  $("wxUnits").textContent = units() === "c" ? "°C" : "°F";
  if(!validPlace(prefs.place)){ prefs.place = {...DEFAULT_PLACE}; savePrefs(); }
  const p = prefs.place;
  try {
    const q = new URLSearchParams({latitude:p.lat, longitude:p.lon, timezone:"auto", forecast_days:"5",
      current:"temperature_2m,weather_code", daily:"weather_code,temperature_2m_max,temperature_2m_min",
      hourly:"temperature_2m,apparent_temperature,precipitation_probability,weather_code",
      temperature_unit: units() === "c" ? "celsius" : "fahrenheit"});
    const w = await fetch("https://api.open-meteo.com/v1/forecast?" + q).then(r => { if(!r.ok) throw 0; return r.json(); });
    lastWx = w;
    $("wxPlace").innerHTML = `${esc(p.name)} <button type="button" class="chip" id="wxChange" title="Change place">Change</button>`;
    $("wxChange").onclick = () => weatherSetup();
    renderWeather();
  } catch { lastWx = null; $("wxBody").innerHTML = `<div class="empty">Weather is unavailable right now.</div>`; }
}
function renderWeather(){
  const w = lastWx; if(!w || wxSetupOpen) return;   // never wipe the place picker while it is open
  const now = wmo(w.current.weather_code), d = w.daily, r = Math.round;
  $("wxBody").innerHTML = `<div class="wx-now"><div class="wx-temp">${r(w.current.temperature_2m)}°</div>
      <div class="wx-icon" aria-hidden="true">${now.icon}</div>
      <div><div class="wx-cond">${now.text}</div><div class="wx-hilo">H ${r(d.temperature_2m_max[0])}° · L ${r(d.temperature_2m_min[0])}°</div></div></div>
    ${slotsHtml(w)}
    <div class="wx-strip" id="wxStrip"></div>
    <div class="wx-days">${d.time.map((t, i) => { const c = wmo(d.weather_code[i]);
      const name = i ? new Date(t + "T12:00").toLocaleDateString([], {weekday:"short"}) : "Today";
      return `<div><div class="day">${name}</div><div class="ic" title="${c.text}">${c.icon}</div><div>${r(d.temperature_2m_max[i])}° <span class="lo">${r(d.temperature_2m_min[i])}°</span></div></div>`; }).join("")}</div>`;
  drawStrip();
}
function slotsHtml(w){
  const pick = H()?.pickSlots(w.hourly, w.utc_offset_seconds, Date.now(), prefs.wxSlots);
  if(!pick) return "";
  const r = Math.round, day = pick.tomorrow ? new Date(pick.date + "T12:00").toLocaleDateString([], {weekday:"short"}) + " " : "";
  return `<div class="wx-slots" role="list" aria-label="${pick.tomorrow ? "Tomorrow" : "Today"} by the hour">${pick.slots.map(s => {
    const label = day + H().hourLabel(s.hour, true);
    if(s.missing) return `<div class="wx-slot" role="listitem"><div class="when">${label}</div><div class="feels">No data</div></div>`;
    const c = wmo(s.code);
    return `<div class="wx-slot${s.passed ? " passed" : ""}${s.current ? " current" : ""}" role="listitem">
      <div class="when">${label}</div>
      <div class="ic" title="${c.text}" aria-label="${c.text}">${c.icon}</div>
      <div class="t">${r(s.temp)}°</div>
      <div class="feels">Feels ${r(s.feels)}°</div>
      <div class="rain" title="Chance of rain">💧 ${Number.isFinite(s.rain) ? r(s.rain) : "–"}%</div></div>`; }).join("")}</div>`;
}
function drawStrip(){
  const host = $("wxStrip"), w = lastWx; if(!host || !w || !H()) return;
  const pts = H().stripWindow(w.hourly, w.utc_offset_seconds, Date.now(), 24);
  host.innerHTML = H().stripSvg(pts, host.clientWidth || 320, prefs.wxSlots);
}
/* Times editor: pick the hourly check-in slots (whole hours), saved on this device. */
function wxTimesEditor(open){
  const box = $("wxTimesEdit"), btn = $("wxTimes");
  box.hidden = !open; btn.setAttribute("aria-expanded", String(open));
  if(!open) return;
  const opts = sel => Array.from({length:24}, (_, h) => `<option value="${h}"${h === sel ? " selected" : ""}>${H() ? H().hourLabel(h, true) : h}</option>`).join("");
  const cur = wxSlots();
  box.innerHTML = `<span>Check-in times</span>${[0,1,2,3].map(i => `<select aria-label="Time ${i + 1}" data-slot="${i}">${opts(cur[i] ?? [7,12,16,20][i])}</select>`).join("")}
    <button type="button" class="chip" id="wxTimesSave">Save</button><button type="button" class="chip" id="wxTimesReset">Default</button>`;
  $("wxTimesSave").onclick = () => {
    prefs.wxSlots = wxSlotsFrom([...box.querySelectorAll("select")].map(s => +s.value)); savePrefs();
    wxTimesEditor(false); renderWeather();
  };
  $("wxTimesReset").onclick = () => { delete prefs.wxSlots; savePrefs(); wxTimesEditor(false); renderWeather(); };
}
const wxSlotsFrom = arr => H() ? H().normSlots(arr) : arr;
$("wxTimes").onclick = () => wxTimesEditor($("wxTimesEdit").hidden);
$("wxUnits").onclick = () => { prefs.units = units() === "c" ? "f" : "c"; savePrefs(); loadWeather(); };

/* ---------------- usage feed (split across 7 movable cards) ---------------- */
let feed = null, feedError = "";

function feedUrls(){
  const override = new URLSearchParams(location.search).get("feed");
  if(override) return [{url:override, raw:true}];
  if(!FEED_GIST) return [];
  // The API answers fresh data; a browser revalidation that comes back 304 does not use up the
  // 60-an-hour anonymous limit. The raw file is the fallback when the limit is hit anyway.
  return [{url:`https://api.github.com/gists/${FEED_GIST}`},
          {url:`https://gist.githubusercontent.com/${FEED_USER}/${FEED_GIST}/raw/${FEED_FILE}?t=${Date.now()}`, raw:true}];
}
async function loadFeed(){
  const urls = feedUrls();
  if(!urls.length){ feedError = "setup"; return renderUsage(); }
  for(const {url, raw} of urls){
    try {
      const r = await fetch(url, {cache:"no-cache"});
      if(!r.ok) throw new Error(r.status);
      const body = await r.json();
      feed = raw ? body : JSON.parse(body.files[FEED_FILE].content);
      feedError = "";
      return renderUsage();
    } catch(e) { feedError = "unreachable"; }
  }
  renderUsage();
}

function fmtLeft(ms){
  if(ms <= 0) return "now";
  const m = Math.round(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), mm = m % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`;
}

// The feed supplies only the current Gemini snapshot. Keep just this cycle's
// measured weekly points on this device; never synthesize a starting balance.
function withGeminiHistory(feed,now){
  const G=globalThis.GrindWidgets;
  const ag=feed?.antigravity, w=ag?.windows?.weekly;
  const t=Date.parse(ag?.observedAt), end=Date.parse(w?.resetsAt), week=7*86400000;
  if(!G.pct(w?.remainingPercent)||!(end>now && t>=end-week && t<end && t<=now+60000 && now-t<=1800000))return feed;
  const key='dash.gemini.week.v1', used=Number((100-w.remainingPercent).toFixed(2));
  let rows=[];
  try{
    const cache=JSON.parse(localStorage.getItem(key));
    if(cache?.end===end && Array.isArray(cache.rows))rows=cache.rows.filter(row=>Array.isArray(row)&&Number.isFinite(row[0])&&row[0]>=end-week&&row[0]<t&&G.pct(row[1]));
  }catch{}
  const history=rows.map(([time,value])=>({t:new Date(time).toISOString(),u:{antigravity:{weekly:value}},r:{antigravity:{weekly:w.resetsAt}}}));
  const last=rows.at(-1);
  if(!last||last[1]!==used||t-last[0]>=3600000){
    rows.push([t,used]);
    try{localStorage.setItem(key,JSON.stringify({end,rows}));}catch{}
  }
  return {...feed,history:[...(feed.history||[]),...history]};
}
const PROV_HOSTS = {codex:"usageProvCodex", claude:"usageProvClaude", antigravity:"usageProvAntigravity"};
const widthOf = id => Math.max(240, Math.round($(id)?.clientWidth || 560));
let usageModel = null;

function renderProviderCard(id){
  const host = $(PROV_HOSTS[id]), G = globalThis.GrindWidgets;
  if(!host) return;
  if(!usageModel?.ready){
    host.innerHTML = `<p class="empty">${feedError ? "Usage feed unavailable." : feed ? "No provider data in the feed." : "Loading…"}</p>`;
    return;
  }
  if(!usageModel.P[id]){
    host.innerHTML = `<p class="empty">No data in feed for this provider.</p>`;
    return;
  }
  host.innerHTML = G.tile(usageModel, id);
}

function renderUsage(){
  const now = Date.now(), G = globalThis.GrindWidgets;
  if(typeof G?.usageModel !== "function") return;
  usageModel = G.usageModel(feedError ? feed : withGeminiHistory(feed, now), now, !!feedError);
  if($("resetNotice")) $("resetNotice").innerHTML = G.resetNotice(usageModel);
  for(const id of Object.keys(PROV_HOSTS)) renderProviderCard(id);
  if(!usageModel.ready){
    $("usageVerdict").textContent = feedError ? "Usage feed unavailable. Try Refresh." : feed ? "No provider data in the feed." : "Loading usage…";
    for(const id of ["runway","runwayLegend","usageInsights","dailyChart","tokenChart"]) if($(id)) $(id).innerHTML = "";
    if($("usageAlertsEmpty")) $("usageAlertsEmpty").hidden = false;
    return;
  }
  $("usageVerdict").innerHTML = G.verdict(usageModel);
  drawRunway();
  const insHtml = G.insightsHtml(usageModel);
  if($("usageInsights")) $("usageInsights").innerHTML = insHtml;
  if($("usageAlertsEmpty")) $("usageAlertsEmpty").hidden = !!insHtml;
  if($("dailyChart")) $("dailyChart").innerHTML = G.dailyChart(usageModel, widthOf("dailyChart"));
  if($("tokenChart")) $("tokenChart").innerHTML = G.tokenChart(usageModel, widthOf("tokenChart"));
}
function drawRunway(){
  const G = globalThis.GrindWidgets, host = $("runway"), tip = $("runwayTip");
  if(!host || !usageModel?.ready) return;
  const card = host.closest?.("[data-card]");
  const wrapH = card?.classList?.contains("sized") ? ($("runwayWrap")?.clientHeight || 0) : 0;
  const chartH = wrapH >= 140 ? Math.min(720, Math.round(wrapH)) : null;
  const r = G.runway(usageModel, widthOf("runway"), "both", chartH);
  host.innerHTML = r.svg;
  if($("runwayLegend")) $("runwayLegend").innerHTML = G.runwayLegend(usageModel, "both");
  if(tip) tip.hidden = true;
  const svg = host.querySelector?.("svg"); if(!svg || !r.t1) return;
  const xh = svg.querySelector(".xhair");
  const move = e => {
    const box = svg.getBoundingClientRect(), px = (e.clientX - box.left) * (r.W / box.width);
    const t = r.t0 + (px - r.pad.l) / (r.W - r.pad.l - r.pad.r) * (r.t1 - r.t0);
    if(t < r.t0 || t > r.t1) return leave();
    xh.setAttribute("x1", px); xh.setAttribute("x2", px); xh.setAttribute("opacity", ".4");
    tip.innerHTML = G.runwayTip(usageModel, t, "both"); tip.hidden = false;
    const wrap = $("runwayWrap").getBoundingClientRect(), tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(0, e.clientX - wrap.left - tw / 2), Math.max(0, wrap.width - tw)) + "px";
  };
  const leave = () => { tip.hidden = true; xh.setAttribute("opacity", "0"); };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerdown", move);
  svg.addEventListener("pointerleave", leave);
}
let resizeTimer;
globalThis.addEventListener?.("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => usageModel?.ready && renderUsage(), 150); });
if($("refreshUsage")) $("refreshUsage").onclick = () => loadFeed();

/* ---------------- layout ---------------- */
/* Card registry. `frac` is the default width as a share of the row (layout.js turns it into columns
   for 1920=6, 1440=4, 1024=3, 390=1). Saved layouts from the old unsplit version (referencing
   "usage") fall back cleanly to these defaults. */
const ALL_CARDS = [
  {id:"clock",             title:"Clock",              frac:0.17},
  {id:"up-next",           title:"Up next",            frac:0.33, privateCard:true},
  {id:"tracker",           title:"Tracker",            frac:0.50, privateCard:true},
  {id:"usage-summary",     title:"AI usage",           frac:0.33},
  {id:"usage-chart",       title:"Weekly quota",       frac:0.67},
  {id:"weather",           title:"Weather",            frac:0.50},
  {id:"calendar",          title:"Calendar",           frac:0.25},
  {id:"roster",            title:"On deck",            frac:0.25, privateCard:true},
  {id:"usage-codex",       title:"Codex",              frac:0.33},
  {id:"usage-claude",      title:"Claude",             frac:0.33},
  {id:"usage-antigravity", title:"Antigravity",        frac:0.33},
  {id:"usage-alerts",      title:"Usage alerts",       frac:0.33},
  {id:"usage-daily",       title:"Quota per day",      frac:0.34},
  {id:"usage-logs",        title:"Local log activity", frac:0.33},
  {id:"capture",           title:"Capture",            frac:0.50},
  {id:"next",              title:"Next deadline",      frac:0.50},
];
const CARDS = isRestricted ? ALL_CARDS.filter(c => !c.privateCard) : ALL_CARDS;
if(isRestricted && $("trackerCard")) $("trackerCard").hidden = true;
if(isRestricted && $("rosterCard")) $("rosterCard").hidden = true;

/* ---------------- sign-in, Capture card, Next deadline, Tracker card, Roster card ---------------- */
/* Same Google sign-in as the main app (reused automatically on this site and browser). The dashboard
   only READS planner tasks, Tracker items and Roster state, and writes Vault records through VaultStore
   plus dashboard layout profiles through ListStore (dashLayouts). */
const vaultStore = globalThis.VaultStore?.create() || null;
let captureUI = null, tasksRef = null, cloudTasks = null, tasksSource = "none", tasksError = "";
let trackerRef = null, trackerItems = null, trackerSource = "none", trackerError = "", signedInUser = null;
let rosterRef = null, rosterRecords = null, rosterSource = "none", rosterError = "";
let layoutStore = null, layoutCtl = null, syncingLayouts = false;

function renderTracker(){
  const host = $("trackerBody"), countEl = $("trackerCount"), T = globalThis.GrindTrackerCard;
  if(!host || !T || isRestricted) return;
  let items = trackerItems, src = trackerSource;
  if(signedInUser && items == null && globalThis.ListSync){
    items = T.readLocal(localStorage, globalThis.ListSync);
    src = items.length ? "local" : "none";
  }
  const sel = T.selectOpen(items || [], 5);
  if(countEl) countEl.textContent = sel.totalOpen ? `${sel.totalOpen} open` : "";
  host.innerHTML = T.renderHtml({
    items: sel.items,
    totalOpen: sel.totalOpen,
    signedIn: !!signedInUser,
    error: trackerError,
    source: src,
  });
}

function renderRoster(){
  const host = $("rosterBody"), countEl = $("rosterCount"), R = globalThis.GrindRosterCard, M = globalThis.S2GRosterModel;
  if(!host || !R || !M || isRestricted) return;
  let records = rosterRecords, src = rosterSource;
  if(signedInUser && records == null && globalThis.ListSync){
    records = R.readLocal(localStorage, globalThis.ListSync);
    src = records.length ? "local" : "none";
  }
  const lineup = R.selectLineup(records || [], M);
  if(countEl) countEl.textContent = signedInUser && lineup.totalOnDash ? `${lineup.totalOnDash}` : "";
  host.innerHTML = R.renderHtml({
    seats: lineup.seats,
    models: lineup.models,
    hiddenCount: lineup.hiddenCount,
    signedIn: !!signedInUser,
    error: rosterError,
    source: src,
    modelApi: M,
  });
}

const cloud = globalThis.GrindCloud?.create({
  onUser(user){
    signedInUser = user || null;
    if(tasksRef){ try { tasksRef.off(); } catch {} tasksRef = null; }
    if(trackerRef){ try { trackerRef.off(); } catch {} trackerRef = null; }
    if(rosterRef){ try { rosterRef.off(); } catch {} rosterRef = null; }
    if(user){
      vaultStore?.attach(cloud.ref(VaultSync.PATH + user.uid));
      if(!isRestricted && layoutStore && globalThis.ListSync){
        layoutStore.attach(cloud.ref(ListSync.pathFor("dashLayouts") + user.uid));
      }
      tasksRef = cloud.plannerRef("tasks");
      tasksRef.on("value", snap => { const v = snap.val(); cloudTasks = Array.isArray(v) ? v : Object.values(v || {}); tasksSource = "cloud"; tasksError = ""; renderNext(true); },
        err => { tasksSource = "local"; tasksError = err?.code === "PERMISSION_DENIED" ? "This account can't read The Grind." : "Tasks could not be read."; renderNext(true); });
      if(!isRestricted && globalThis.ListSync){
        trackerRef = cloud.ref(ListSync.pathFor("tracker") + user.uid);
        trackerRef.on("value", snap => {
          try {
            const recs = ListSync.recordsOf(snap.val(), "Tracker");
            trackerItems = ListSync.items(recs);
            trackerSource = "cloud";
            trackerError = "";
          } catch {
            trackerItems = globalThis.GrindTrackerCard?.readLocal(localStorage, ListSync) || [];
            trackerSource = "local";
            trackerError = "";
          }
          renderTracker();
        }, err => {
          trackerItems = globalThis.GrindTrackerCard?.readLocal(localStorage, ListSync) || [];
          trackerSource = trackerItems.length ? "local" : "none";
          trackerError = trackerItems.length ? "" : (err?.code === "PERMISSION_DENIED" ? "This account can't read Tracker." : "Tracker could not be read.");
          renderTracker();
        });
        rosterRef = cloud.ref(ListSync.pathFor("roster") + user.uid);
        rosterRef.on("value", snap => {
          try {
            const recs = ListSync.recordsOf(snap.val(), "Roster");
            rosterRecords = globalThis.GrindRosterCard?.readRecords(recs, ListSync) || [];
            rosterSource = "cloud";
            rosterError = "";
          } catch {
            rosterRecords = globalThis.GrindRosterCard?.readLocal(localStorage, ListSync) || [];
            rosterSource = "local";
            rosterError = "";
          }
          renderRoster();
        }, err => {
          rosterRecords = globalThis.GrindRosterCard?.readLocal(localStorage, ListSync) || [];
          rosterSource = rosterRecords.length ? "local" : "none";
          rosterError = rosterRecords.length ? "" : (err?.code === "PERMISSION_DENIED" ? "This account can't read Roster." : "Roster could not be read.");
          renderRoster();
        });
      }
    } else {
      vaultStore?.detach(); cloudTasks = null; tasksSource = "local"; renderNext(true);
      layoutStore?.detach();
      trackerItems = null; trackerSource = "none"; trackerError = ""; renderTracker();
      rosterRecords = null; rosterSource = "none"; rosterError = ""; renderRoster();
    }
    captureUI?.refresh();
    layoutCtl?.refreshPanel?.();
  },
  onConnected(on){ vaultStore?.setOffline(!on); layoutStore?.setOffline(!on); captureUI?.refresh(); layoutCtl?.refreshPanel?.(); },
  onState(state){ if(state === "unavailable"){ tasksSource = "local"; renderNext(true); renderTracker(); renderRoster(); } captureUI?.refresh(); layoutCtl?.refreshPanel?.(); },
}) || null;
function localTasks(){ try { const v = JSON.parse(localStorage.getItem("grind.plan.v1") || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } }
let nextHtml = "";
function renderNext(force){
  const host = $("nextBody"), N = globalThis.GrindNextTask; if(!host || !N) return;
  const now = Date.now(), fromCloud = tasksSource === "cloud";
  const tasks = fromCloud ? cloudTasks : localTasks();
  const {next, overdue} = N.select(tasks, now);
  const note = tasksError ? `<span class="warn">${esc(tasksError)}</span>` : fromCloud ? "" : tasks.length ? "From this browser · may be out of date" : "";
  let html = "";
  if(next) html += `<div class="nx-count${next.dueNow ? " due" : ""}">${esc(N.countdown(next, now))}</div>
      <div class="nx-title">${esc(next.task.task || "Untitled task")}</div>
      <div class="nx-when">${esc(N.whenLabel(next, now))}${next.task.priority ? ` · priority ${esc(next.task.priority)}` : ""}</div>`;
  else html += `<div class="nx-empty">${tasks.length || fromCloud ? "No upcoming deadlines." : cloud && cloud.state !== "unavailable" && !cloud.user && cloud.authReady ? "Sign in to see your Grind deadlines." : "Your Grind deadlines appear here."}</div>`;
  if(overdue.length) html += `<div class="nx-overdue">${overdue.length} overdue · oldest: ${esc(overdue[0].task.task || "Untitled task")} (${esc(N.whenLabel(overdue[0], now))})</div>`;
  $("nextSource").innerHTML = note;
  if(force || html !== nextHtml){ nextHtml = html; host.innerHTML = html; }
}
globalThis.addEventListener?.("storage", e => {
  if(e.key === "grind.plan.v1" && tasksSource !== "cloud") renderNext(true);
  if((e.key === "grind.tracker.v2" || e.key?.startsWith("grind.tracker.pending.")) && trackerSource !== "cloud") renderTracker();
  if((e.key === "grind.roster.v2" || e.key?.startsWith("grind.roster.pending.")) && rosterSource !== "cloud") renderRoster();
});
if(vaultStore && globalThis.GrindCapture && $("dashCapture").nodeType){
  /* No entry text on the wall screen (decided 2026-11-09): status and counts only. */
  captureUI = GrindCapture.mount($("dashCapture"), {store: vaultStore, cloud, recent: 0, rows: 2, draftKey: "dash",
    onRefresh(){ const n = vaultStore.entries().length; $("captureCount").textContent = n ? `${n} in the Vault` : ""; }});
}
renderTracker();
renderRoster();
/* A card that changes size redraws its own charts or scales its calendar. One frame of batching
   keeps a drag or a span change to a single redraw. Kept here rather than in usage-widgets.js,
   which the Stream Deck plugin ships a copy of. */
const redrawQueued = new Set();
function cardResized(id){
  if(redrawQueued.has(id)) return;
  redrawQueued.add(id);
  (globalThis.requestAnimationFrame || (f => f()))(() => {
    redrawQueued.delete(id);
    if(usageModel?.ready){
      const G = globalThis.GrindWidgets;
      if(id === "usage-chart") drawRunway();
      if(id === "usage-daily" && $("dailyChart")) $("dailyChart").innerHTML = G.dailyChart(usageModel, widthOf("dailyChart"));
      if(id === "usage-logs" && $("tokenChart")) $("tokenChart").innerHTML = G.tokenChart(usageModel, widthOf("tokenChart"));
    }
    if(id === "weather") drawStrip();
    if(id === "calendar") fitCalendar();
  });
}
function layoutSyncLabel(){
  if(!layoutStore) return "Saved on this browser";
  const st = layoutStore.status();
  if(st.cloud === "synced") return st.pending ? `Synced · ${st.pending} waiting` : "Synced across signed-in devices";
  if(st.cloud === "syncing") return "Syncing profiles…";
  if(st.cloud === "offline") return st.pending ? `Offline · ${st.pending} waiting` : "Offline · saved locally";
  if(st.cloud === "error") return "Saved locally · sync error";
  return signedInUser ? "Saved locally" : "Saved locally · sign in to sync";
}
if(globalThis.GrindLayout && document.querySelector){
  const canSyncLayouts = !isRestricted && globalThis.ListStore && typeof localStorage?.key === "function";
  if(canSyncLayouts){
    layoutStore = ListStore.create({
      list: "dashLayouts",
      label: "Dashboard layouts",
      groups: [["order", "frac", "hidden", "height"]],
    });
    const raw = prefs.layouts && typeof prefs.layouts === "object" ? prefs.layouts : {};
    const seedList = [];
    for(const [id, entry] of Object.entries(raw)){
      if(!entry || typeof entry !== "object") continue;
      const legacy = (Array.isArray(entry.order) && entry.order.includes("usage")) ||
        (Array.isArray(entry.hidden) && entry.hidden.includes("usage")) ||
        (entry.frac && typeof entry.frac === "object" && Object.prototype.hasOwnProperty.call(entry.frac, "usage"));
      if(legacy) continue;
      const r = GrindLayout.resolve(entry, CARDS);
      seedList.push({
        id,
        name: GrindLayout.cleanProfileName(entry.name) || GrindLayout.humanizeId(id),
        order: r.order,
        frac: r.frac,
        hidden: r.hidden,
        height: r.height,
        created: Number.isFinite(entry.created) ? entry.created : (id === "default" ? 0 : 0),
      });
    }
    if(seedList.length) layoutStore.importLegacy(seedList);
  }
  let committingLayouts = false;
  const syncFromStore = () => {
    if(committingLayouts || !layoutStore || !layoutCtl) return;
    syncingLayouts = true;
    try {
      const items = layoutStore.items();
      const deletedIds = layoutStore.deleted().map(d => d.id);
      if(items.length || deletedIds.length) layoutCtl.syncProfiles(items, deletedIds);
      else layoutCtl.refreshPanel?.();
    } finally {
      syncingLayouts = false;
    }
  };
  layoutCtl = GrindLayout.mount({
    grid: document.querySelector("main.grid"),
    registry: CARDS,
    prefs,
    save: savePrefs,
    search: location.search,
    onResize: cardResized,
    bar: $("layoutBar"),
    toggle: $("editLayout"),
    legacyIds: ["usage"],
    profileCtl: $("profileCtl"),
    profileSelect: $("profileSelect"),
    manageBtn: $("manageProfiles"),
    profilePanel: $("profilePanel"),
    restricted: isRestricted,
    getSyncLabel: layoutSyncLabel,
    onProfilesChange(list){
      if(syncingLayouts || !layoutStore) return;
      committingLayouts = true;
      try {
        layoutStore.items();
        layoutStore.commitList(list.map(p => ({
          id: p.id,
          name: p.name,
          order: p.order,
          frac: p.frac,
          hidden: p.hidden,
          height: p.height,
          created: p.created,
        })));
      } finally {
        committingLayouts = false;
      }
      layoutCtl?.refreshPanel?.();
    },
  });
  if(layoutStore){
    if(layoutStore.items().length || layoutStore.deleted().length) syncFromStore();
    layoutStore.subscribe(syncFromStore);
  }
}
cloud?.start();

/* ---------------- start ---------------- */
runClock();
loadWeather(); setInterval(loadWeather, 30 * 60 * 1000);
setInterval(renderWeather, 60 * 1000);   // Move the hourly slots and strip along between forecasts.
loadFeed(); setInterval(loadFeed, FEED_POLL_MS);
setInterval(renderUsage, 60 * 1000);   // Update countdowns; measurement timestamps stay fixed.
document.addEventListener("visibilitychange", () => { if(!document.hidden){ loadFeed(); runClock(); renderWeather(); } });
