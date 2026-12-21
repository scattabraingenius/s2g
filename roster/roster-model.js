/* Pure data and logic for the Lower Education Roster.
   UMD module: exposes window.S2GRosterModel in browsers and module.exports in Node.
   Zero external dependencies. Contains no private local paths or secrets. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.S2GRosterModel = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";

  const BASELINE_DATE = "2026-12-21";
  const BASELINE_NOTE = "Opus 5.6 & Sonnet 5.6 baseline (Dec 21, 2026). Changes here don't change Hermes.";
  /* Each saved seat record is stamped with the baseline it was written against. Records from an older baseline
     (including On Dash toggles, which snapshot the model) don't override activeModel, so a live-config refresh
     wins. Change this tag with each refresh. */
  const MODEL_BASELINE = "live-2026-12-21";
  const MIND_ORDER = ["A", "O", "G", "Custom"];

  const MIND_META = {
    A: { code: "A", label: "Anthropic", color: "#D4724A", cls: "mind-a" },
    O: { code: "O", label: "OpenAI", color: "#4C98E8", cls: "mind-o" },
    G: { code: "G", label: "Google", color: "#9EECC9", cls: "mind-g" },
    Custom: { code: "Custom", label: "Custom", color: "#F2C14E", cls: "mind-c" }
  };

  const ROOMS = [
    {
      id: "lab",
      name: "The Lab",
      lead: "Switchboard",
      color: "#3b82f6",
      cls: "room-lab",
      summary: "Switchboard sets priorities. Jig builds. Tripwire verifies and never fixes what it reviews."
    },
    {
      id: "booth",
      name: "The Booth",
      lead: "Talkback",
      color: "#a855f7",
      cls: "room-booth",
      summary: "Talkback runs the room. Cue and MisChief write separately from the same brief. Needle reports what it hears once blind qualification passes. Scatta makes the artistic call."
    },
    {
      id: "research",
      name: "Research Desk",
      lead: "Receipts",
      color: "#22c55e",
      cls: "room-research",
      summary: "Receipts checks public evidence. Ledger finds internal records and files approved material."
    },
    {
      id: "guest",
      name: "Guest",
      lead: "Switchboard",
      color: "#f59e0b",
      cls: "room-guest",
      summary: "Public, non-sensitive work only, never an automatic fallback. Cold Read tests independently. Customs checks public sources before a change. Radar is an optional scout."
    }
  ];

  const MODEL_LEVEL_SUMMARY = [
    {
      level: 5,
      models: "GPT Astra 6.3, Opus 5.6, Gemini Neon",
      basis: "Frontier. Astra (61) and Neon (59) lead scored plans; Opus 5.6 (released Dec 21) replaces Opus 5.5 for long agentic coding and writing."
    },
    {
      level: 4,
      models: "Gemini Helium, Gemini Carbon, GPT Sol 6.2, Sonnet 5.6",
      basis: "Strong, cheaper or faster. Index 52-55 (Sonnet 5.6 replaces Sonnet 5.5)."
    },
    {
      level: 3,
      models: "Gemini Hydrogen, GPT Terra 6.1",
      basis: "Solid everyday work. Index 47-50. Hydrogen is being replaced by Helium."
    },
    {
      level: 2,
      models: "DeepSeek V4.1 Flash, Haiku 5.5, DeepSeek V4.1 Flash Uncensored",
      basis: "Light work, helpers, second reads. Index 34-38."
    },
    {
      level: 1,
      models: "GPT Luna 6",
      basis: "Quick, short tasks only. Index 24."
    }
  ];

  const MODEL_CATALOG = [
    { id: "gpt-astra-6-3", name: "GPT Astra 6.3", shortName: "Astra 6.3", mind: "O", where: "ChatGPT / Codex", level: 5, score: 61, note: "OpenAI flagship, released Dec 11." },
    { id: "gemini-neon", name: "Gemini Neon", shortName: "Gemini Neon", mind: "G", where: "Google AI Pro: Gemini app, Antigravity (agy)", level: 5, score: 59, note: "Default in Antigravity. Released Nov 18." },
    { id: "opus-5-6", name: "Opus 5.6", shortName: "Opus 5.6", mind: "A", where: "Claude", level: 5, score: null, note: "Released Dec 21, 2026; replaces Opus 5.5 for long agentic coding and writing." },
    { id: "gemini-helium", name: "Gemini Helium", shortName: "Gemini Helium", mind: "G", where: "Gemini app, Antigravity", level: 4, score: 55, note: "New Dec 18; replaces Hydrogen. Higher hallucination rate (18% at xhigh)." },
    { id: "gemini-carbon", name: "Gemini Carbon", shortName: "Gemini Carbon", mind: "G", where: "Antigravity, AI Mode (Pro); Gemini app is Ultra-only", level: 4, score: 55, note: "Neon matches it at lower cost and higher speed." },
    { id: "gpt-sol-6-2", name: "GPT Sol 6.2", shortName: "Sol 6.2", mind: "O", where: "ChatGPT / Codex", level: 4, score: 54, note: "OpenAI's everyday model." },
    { id: "sonnet-5-6", name: "Sonnet 5.6", shortName: "Sonnet 5.6", mind: "A", where: "Claude", level: 4, score: null, note: "Replaces Sonnet 5.5 (Dec 21, 2026). Fast; strong at coding for its price." },
    { id: "gemini-hydrogen", name: "Gemini Hydrogen", shortName: "Gemini Hydrogen", mind: "G", where: "Gemini app, Antigravity", level: 3, score: 50, note: "Being replaced by Helium." },
    { id: "gpt-terra-6-1", name: "GPT Terra 6.1", shortName: "Terra 6.1", mind: "O", where: "OpenAI", level: 3, score: 47, note: "Visual reasoning and computer use." },
    { id: "deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash", shortName: "DeepSeek Flash", mind: "Custom", where: "OpenRouter", level: 2, score: 38, note: "Best open-weights pick here." },
    { id: "haiku-5-5", name: "Haiku 5.5", shortName: "Haiku 5.5", mind: "A", where: "Claude", level: 2, score: 34, note: "Fastest Claude; compression and helpers." },
    { id: "deepseek-v4-1-flash-uncensored", name: "DeepSeek V4.1 Flash Uncensored", shortName: "DeepSeek Unc", mind: "Custom", where: "Venice", level: 2, score: null, note: "No independent score; assumed at or below DeepSeek V4.1 Flash." },
    { id: "gpt-luna-6", name: "GPT Luna 6", shortName: "Luna 6", mind: "O", where: "ChatGPT Free/Go, API", level: 1, score: 24, note: "Lightweight." },
    { id: "openrouter-auto", name: "OpenRouter Auto", shortName: "OpenRouter Auto", mind: "Custom", where: "OpenRouter", level: null, score: null, note: "Not ranked: OpenRouter picks a different model per request." }
  ];

  const DEFAULT_SEATS = [
    {
      id: "scatta", num: 1, name: "ScattaBrain Genius", aka: "Scatta",
      logo: "logos/scatta.png",
      activeModel: "Brain", level: null, minds: [], modelOptions: [],
      room: "All", role: "Commander in Chief",
      job: "Plants every seed. Makes the final call on releases, spending and approvals.",
      status: "Active", hermesId: "(human)", formerly: "—",
      notes: "Nobody substitutes for his ear, his spending approval or his signature. Full name: ScattaBrain Genius.",
      onDash: false, fixed: true
    },
    {
      id: "switchboard", num: 2, name: "Switchboard", aka: "sb",
      logo: "logos/switchboard.png",
      activeModel: "GPT Astra 6.3", level: 5, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "GPT Sol 6.2", "Opus 5.6"],
      room: "The Lab", role: "Operations lead",
      job: "Assigns work across rooms, settles priorities, brings verified results to Scatta.",
      status: "Active", hermesId: "default", formerly: "Orch",
      notes: "Swaps between Claude and GPT by usage. Dec 19, 1 PM: moved to Astra 6.3 because it was ~95% of Claude burn and Claude was on pace to run out Wed (resets Fri 9 AM). ID stays default (Hermes can't rename it).",
      onDash: true
    },
    {
      id: "talkback", num: 3, name: "Talkback", aka: "talk",
      logo: "logos/talkback.png",
      activeModel: "Opus 5.6", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "GPT Sol 6.2", "Opus 5.6"],
      room: "The Booth", role: "Producer · Booth lead",
      job: "Sets the brief, directs revisions, decides what's ready for Scatta's listen.",
      status: "Active", hermesId: "talkback", formerly: "Studio / Studio Pro / prod-cue",
      notes: "Claude sign-in issue not yet re-verified (see Open Items).",
      onDash: true
    },
    {
      id: "cue", num: 4, name: "Cue", aka: "cue",
      logo: "logos/cue.png",
      activeModel: "Opus 5.6", level: 5, minds: ["A"],
      modelOptions: ["Opus 5.6"],
      room: "The Booth", role: "Writer · Claude voice",
      job: "Writes one independent take on the brief and owns its revisions.",
      status: "Active", hermesId: "cue", formerly: "—",
      notes: "Warrant = top expert who commands no one. Never swap a writer's model mid-round. Mind fixed to A (Dec 19 sheet had O).",
      onDash: true, writerGuard: true
    },
    {
      id: "mischief", num: 5, name: "MisChief", aka: "misc",
      activeModel: "GPT Astra 6.3", level: 5, minds: ["O"],
      modelOptions: ["GPT Astra 6.3", "GPT Sol 6.2"],
      room: "The Booth", role: "Writer · GPT voice",
      job: "Writes the other independent take on the same brief.",
      status: "Active", hermesId: "mischief", formerly: "Misc",
      notes: "Capital C. Old files keep the Misc credit. Never swap a writer's model mid-round. Mind fixed to O (Dec 19 sheet had A).",
      onDash: true, writerGuard: true
    },
    {
      id: "receipts", num: 6, name: "Receipts", aka: "rec",
      logo: "logos/receipts.png",
      activeModel: "Opus 5.6", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "GPT Sol 6.2", "Opus 5.6"],
      room: "Research Desk", role: "Research Desk lead · Fact-checker",
      job: "Checks public evidence and verifies claims before approval.",
      status: "Active", hermesId: "receipts", formerly: "Footnote / Rese / researcher-misc",
      notes: "Model rotates by usage.",
      onDash: true
    },
    {
      id: "tripwire", num: 7, name: "Tripwire", aka: "tw",
      logo: "logos/tripwire.png",
      activeModel: "Opus 5.6", level: 5, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "GPT Sol 6.2", "Opus 5.6"],
      room: "The Lab", role: "QA reviewer",
      job: "Reproduces failures in a build, or signs off that it passed. Never fixes what it reviews.",
      status: "Active", hermesId: "tripwire", formerly: "Check / Reviewer",
      notes: "Independent of Jig and outranks the builder, so review means something.",
      onDash: true
    },
    {
      id: "ledger", num: 8, name: "Ledger", aka: "led",
      activeModel: "Opus 5.6", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["Opus 5.6", "Sonnet 5.6"],
      room: "Research Desk", role: "Records custodian",
      job: "Finds the authoritative version, checks where it came from, files notes and sheets.",
      status: "Active", hermesId: "1st-press", formerly: "1st Press / Lib / Librarian",
      notes: "Can stop a filing when the source is unclear. Keep filed_by: librarian (it's the write-gate value, not a name).",
      onDash: true
    },
    {
      id: "jig", num: 9, name: "Jig", aka: "jig",
      logo: "logos/jig.png",
      activeModel: "Opus 5.6", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "GPT Sol 6.2", "Opus 5.6"],
      room: "The Lab", role: "Builder",
      job: "Builds code, tools and tests, and writes the handoff. Never signs off on its own fix.",
      status: "Active", hermesId: "jig", formerly: "Rivet / Breaksmith / Coder / Builder",
      notes: "Upgraded to Opus 5.6 on Dec 21. Astra 6.3 and Sol 6.2 are the other options.",
      onDash: true
    },
    {
      id: "needle", num: 10, name: "Needle", aka: "need",
      activeModel: "GPT Astra 6.3", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "GPT Sol 6.2", "Opus 5.6"],
      room: "The Booth", role: "Listening judge",
      job: "Listens blind and reports what changed, where in the take, and whether it helps.",
      status: "Active", trial: true, hermesId: "needle", formerly: "The Ear",
      notes: "Model settled: Astra 6.3 (Dec 17). Verdicts count only after blind qualification against Scatta's scores (on hold). A transcript is not a listen.",
      onDash: true, audioGuard: true
    },
    {
      id: "cold-read", num: 11, name: "Cold Read", aka: "cold",
      activeModel: "Gemini Neon", level: 4, minds: ["G"],
      modelOptions: ["Gemini Neon"],
      room: "Guest", role: "Default runner · Outside reader",
      job: "Does most bounded work for Switchboard: planning, builds, tests and reviews. Also challenges assumptions and runs model tests.",
      status: "Active", hermesId: "neon", formerly: "Bad News",
      notes: "Default executor since Dec 13 (Scatta: \"have Neon do most the work\"). Assignments run on Gemini Neon through Antigravity (agy, Google AI Pro), with no fallback. Standing approval for S2G and Studio work. The separate neon Hermes profile (OpenRouter) stays public and non-sensitive only. Took Unc's spot.",
      onDash: true
    },
    {
      id: "customs", num: 12, name: "Customs", aka: "cus",
      activeModel: "DeepSeek V4.1 Flash", level: 3, minds: ["Custom"],
      modelOptions: ["DeepSeek V4.1 Flash"],
      room: "Guest", role: "Pre-change checker",
      job: "Checks a planned change against public docs and code; returns a verdict per claim.",
      status: "Active", hermesId: "overseas", formerly: "Overseas",
      notes: "Public, non-sensitive only. Web tools only. Reports; doesn't approve or run the change. Runs via OpenRouter.",
      onDash: true
    },
    {
      id: "radar", num: 13, name: "Radar", aka: "rad",
      activeModel: "OpenRouter Auto", level: 2, minds: ["Custom"],
      modelOptions: ["OpenRouter Auto"],
      room: "Guest", role: "Model scout",
      job: "Lets OpenRouter pick the model per request, to catch new models worth a look.",
      status: "Benched", hermesId: "openr", formerly: "Substitute",
      notes: "Optional, never an automatic fallback. Public, non-sensitive only.",
      onDash: false
    },
    {
      id: "unc", num: 14, name: "Unc", aka: "unc",
      activeModel: "DeepSeek V4.1 Flash Uncensored", level: 2, minds: ["Custom"],
      modelOptions: ["DeepSeek V4.1 Flash Uncensored"],
      room: "Guest", role: "Uncensored second reader",
      job: "Gives uncensored second reads on public research.",
      status: "Benched", hermesId: "unc-deepseek", formerly: "—",
      notes: "Replaced by Cold Read for now. Public, non-sensitive only. Runs via Venice.",
      onDash: false
    },
    {
      id: "roadies", num: 15, name: "Roadies", aka: "road",
      logo: "logos/roadies.png",
      activeModel: "Haiku 5.5", level: 1, minds: ["A", "O", "G"],
      modelOptions: ["Haiku 5.5"],
      room: "All", role: "Context compression",
      job: "Compress long chats, carrying forward decisions, approvals, sources and open questions.",
      status: "Active", helper: true, hermesId: "(setting)", formerly: "Helpers",
      notes: "Not a profile: the compression setting inside each profile. No vote. Reject any summary that drops an approval or a source.",
      onDash: false
    }
  ];

  const BASELINE_HISTORY = [
    { date: "2026-12-21", seat: "Talkback, Cue, Receipts, Tripwire, Ledger, Jig", change: "Replaced Opus 5.5 → Opus 5.6 and Sonnet 5.5 → Sonnet 5.6 across catalog and active seats (Opus 5.6 released Dec 21)." },
    { date: "2026-12-19", seat: "Switchboard", change: "Quota plan: Opus 5.5 → GPT Astra 6.3. Claude 79% left but burning 18–19%/d against a 13.5%/d budget (out Wed, resets Fri); Codex 78% left, 6–12%/d against 15.2%/d. Other seats unchanged." },
    { date: "2026-12-19", seat: "Switchboard, Talkback, Tripwire, Jig", change: "Active model refreshed from live Hermes configs: GPT Astra 6.3 → Opus 5.5. Cold Read's role updated to default runner (Neon via agy since Dec 13)." },
    { date: "2026-12-19", seat: "All", change: "Baseline imported from Dec 19 Roster spreadsheet with Mind fix (Cue = A, MisChief = O) and Level 1-5 ranking (Artificial Analysis v5.1, Dec 18)." },
    { date: "2026-12-17", seat: "Needle", change: "Listening model settled on GPT Astra 6.3. Blind qualification stays pending while listening hold is active." },
    { date: "2026-12-11", seat: "All", change: "Updated roster defaults and model options; Roadies compression set to Haiku 5.5 across profiles." },
    { date: "2026-12-04", seat: "Roster", change: "Switched to dated roster files; added Active Model dropdown, Model Options, Unc row, and dark mode." }
  ];

  const OPEN_ITEMS = [
    { item: "Receipts job description", status: "To do", next: "Confirm the existing job text before replacing the placeholder.", added: "Dec 11" },
    { item: "Verify Talkback's Claude sign-in", status: "To do", next: "Live config runs Talkback on Opus 5.5 (Claude subscription) as of Dec 19. Run one test call before closing.", added: "Nov 23" },
    { item: "Roster workbook Active Model column", status: "To do", next: "Dec 19 workbook still lists Astra 6.3 for Switchboard, Talkback, Tripwire and Jig; live configs run Opus 5.5. Decide whether the sheet tracks intended or live models.", added: "Dec 19" },
    { item: "PC-side Misc seat naming", status: "To do", next: "Decide whether PC-side Misc shares the MisChief seat or stays separate.", added: "Nov 23" },
    { item: "Repoint remaining agent profiles to dated roster", status: "To do", next: "Update profile docs still referencing the legacy spreadsheet version.", added: "Dec 4" },
    { item: "Leftover profile folder review", status: "To do", next: "Review unused legacy profile folders before keeping or archiving.", added: "Nov 23" },
    { item: "Handles and profile IDs alignment", status: "In progress", next: "Display names updated; keep write-gate identifiers unchanged unless approved.", added: "Nov 27" }
  ];

  const SHORT_ALIASES = {
    "astra 6.3": "GPT Astra 6.3",
    "sol 6.2": "GPT Sol 6.2",
    "terra 6.1": "GPT Terra 6.1",
    "luna 6": "GPT Luna 6",
    "deepseek flash": "DeepSeek V4.1 Flash",
    "deepseek unc": "DeepSeek V4.1 Flash Uncensored"
  };

  const slugify = s => String(s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const clone = v => JSON.parse(JSON.stringify(v));

  function canonicalModelName(name, catalog) {
    const raw = String(name || "").trim();
    if (!raw) return "";
    const list = Array.isArray(catalog) && catalog.length ? catalog : MODEL_CATALOG;
    const low = raw.toLowerCase();
    const exact = list.find(m => m.name.toLowerCase() === low || (m.shortName && m.shortName.toLowerCase() === low));
    if (exact) return exact.name;
    const alias = SHORT_ALIASES[low];
    if (alias) return alias;
    return raw;
  }

  function inferMind(name) {
    const low = String(name || "").toLowerCase();
    if (/\b(opus|sonnet|haiku|claude)\b/.test(low)) return "A";
    if (/\b(gpt|astra|sol|terra|luna|openai|codex)\b/.test(low)) return "O";
    if (/\b(gemini|neon|helium|carbon|hydrogen|google)\b/.test(low)) return "G";
    return "Custom";
  }

  function modelByName(name, catalog) {
    const list = Array.isArray(catalog) && catalog.length ? catalog : MODEL_CATALOG;
    const canon = canonicalModelName(name, list);
    if (!canon) return null;
    const found = list.find(m => m.name.toLowerCase() === canon.toLowerCase());
    if (found) return found;
    return {
      id: slugify(canon) || "custom-model",
      name: canon,
      shortName: canon,
      mind: inferMind(canon),
      where: "Custom",
      level: null,
      score: null,
      note: "Not in baseline catalog."
    };
  }

  function sortModels(a, b) {
    const la = Number.isFinite(a.level) ? a.level : -1;
    const lb = Number.isFinite(b.level) ? b.level : -1;
    if (lb !== la) return lb - la;
    const sa = Number.isFinite(a.score) ? a.score : -1;
    const sb = Number.isFinite(b.score) ? b.score : -1;
    if (sb !== sa) return sb - sa;
    return String(a.name).localeCompare(String(b.name));
  }

  function eligibleModels(seat, catalog) {
    if (!seat || seat.fixed) return { primary: [], stepDown: [], all: [] };
    const list = Array.isArray(catalog) && catalog.length ? catalog : MODEL_CATALOG;
    const allowedMinds = new Set(Array.isArray(seat.minds) ? seat.minds : []);
    if (!allowedMinds.size) return { primary: [], stepDown: [], all: [] };

    const activeCanon = canonicalModelName(seat.activeModel, list);
    const optSet = new Set((seat.modelOptions || []).map(o => canonicalModelName(o, list).toLowerCase()));
    const seatLevel = Number.isFinite(seat.level) ? seat.level : null;

    const matching = list.filter(m => allowedMinds.has(m.mind));
    const primary = [];
    const stepDown = [];

    for (const m of matching) {
      const mLow = m.name.toLowerCase();
      const isOption = optSet.has(mLow);
      const isActive = activeCanon && mLow === activeCanon.toLowerCase();
      const meetsLevel = seatLevel == null
        ? false
        : seatLevel >= 4
          ? (Number.isFinite(m.level) && m.level >= seatLevel)
          : (Number.isFinite(m.level) && m.level === seatLevel);
      if (isOption || isActive || meetsLevel) primary.push(m);
      else stepDown.push(m);
    }

    primary.sort(sortModels);
    stepDown.sort(sortModels);
    return { primary, stepDown, all: primary.concat(stepDown) };
  }

  /* True when a model's Mind is one of the seat's allowed Minds (used to vet imported seats). */
  function modelFitsMinds(modelName, minds, catalog) {
    const allowed = Array.isArray(minds) ? minds : [];
    const m = modelByName(modelName, catalog);
    return !!(m && allowed.includes(m.mind));
  }

  function normalizeMinds(minds) {
    if (!Array.isArray(minds)) return null;
    const seen = new Set();
    const out = [];
    for (const m of minds) {
      const v = String(m || "").trim();
      if (Object.prototype.hasOwnProperty.call(MIND_META, v) && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    }
    out.sort((a, b) => MIND_ORDER.indexOf(a) - MIND_ORDER.indexOf(b));
    return out;
  }

  function mergeState(records) {
    const items = Array.isArray(records) ? records : [];
    const modelOverrides = [];
    const deletedModelIds = new Set();
    const seatOverrides = new Map();
    const logs = [];

    for (const rec of items) {
      if (!rec || typeof rec.id !== "string") continue;
      if (rec.id.startsWith("model:")) {
        const recId = rec.id.slice(6);
        if (rec.removed === true || rec.removed === "true" || rec.deleted === true || rec.deleted === "true") {
          if (recId) deletedModelIds.add(recId);
          continue;
        }
        const name = String(rec.name || "").trim();
        if (!name) continue;
        const mind = Object.prototype.hasOwnProperty.call(MIND_META, rec.mind) ? rec.mind : inferMind(name);
        const lv = rec.level === null || rec.level === "" || rec.level === undefined ? null : Number(rec.level);
        const sc = rec.score === null || rec.score === "" || rec.score === undefined ? null : Number(rec.score);
        if (typeof rec.replacesId === "string" && rec.replacesId.trim()) {
          deletedModelIds.add(rec.replacesId.trim());
        }
        modelOverrides.push({
          id: recId || slugify(name),
          name,
          shortName: String(rec.shortName || name).trim() || name,
          mind,
          where: String(rec.where || "Custom").trim() || "Custom",
          level: Number.isFinite(lv) && lv >= 1 && lv <= 5 ? Math.round(lv) : null,
          score: Number.isFinite(sc) && sc >= 0 && sc <= 100 ? Math.round(sc) : null,
          note: String(rec.note || "Added manually.").trim(),
          custom: true
        });
      } else if (rec.id.startsWith("seat:")) {
        seatOverrides.set(rec.id.slice(5), rec);
      } else if (rec.id.startsWith("log:")) {
        logs.push({
          id: rec.id,
          seatId: String(rec.seatId || ""),
          seatName: String(rec.seatName || rec.seatId || ""),
          fromModel: String(rec.fromModel || ""),
          toModel: String(rec.toModel || ""),
          note: String(rec.note || ""),
          at: Number.isFinite(Number(rec.at)) ? Number(rec.at) : 0
        });
      }
    }

    const models = clone(MODEL_CATALOG).filter(m => !deletedModelIds.has(m.id));
    for (const cm of modelOverrides) {
      if (deletedModelIds.has(cm.id)) continue;
      const idx = models.findIndex(m => m.id === cm.id || m.name.toLowerCase() === cm.name.toLowerCase());
      if (idx >= 0) models[idx] = cm;
      else models.push(cm);
    }

    let lastChangedAt = 0;
    const seats = DEFAULT_SEATS.map(base => {
      const seat = clone(base);
      const ov = seatOverrides.get(seat.id);
      if (ov) {
        if (!seat.fixed && typeof ov.activeModel === "string" && ov.activeModel.trim() && ov.baseline === MODEL_BASELINE) {
          seat.activeModel = canonicalModelName(ov.activeModel, models);
        }
        if (typeof ov.onDash === "boolean") seat.onDash = ov.onDash;
        else if (ov.onDash === "true" || ov.onDash === "false") seat.onDash = ov.onDash === "true";

        if (!seat.fixed && (ov.level === null || Number.isFinite(Number(ov.level)))) {
          const lv = ov.level === null || ov.level === "" ? null : Number(ov.level);
          if (lv === null) seat.level = null;
          else if (lv >= 1 && lv <= 5) seat.level = Math.round(lv);
        }
        if (!seat.fixed && ov.minds != null) {
          let parsed = ov.minds;
          if (typeof parsed === "string") {
            try { parsed = JSON.parse(parsed); } catch { parsed = parsed.split(",").map(x => x.trim()).filter(Boolean); }
          }
          const norm = normalizeMinds(parsed);
          if (norm && norm.length) seat.minds = norm;
        }
        if (!seat.fixed && (ov.status === "Active" || ov.status === "Benched")) {
          seat.status = ov.status;
        }
        if (typeof ov.note === "string") seat.customNote = ov.note;
        if (Number.isFinite(Number(ov.changedAt)) && Number(ov.changedAt) > 0) {
          seat.changedAt = Number(ov.changedAt);
          if (seat.changedAt > lastChangedAt) lastChangedAt = seat.changedAt;
        }
      }
      return seat;
    });

    logs.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
    if (logs.length && logs[0].at > lastChangedAt) lastChangedAt = logs[0].at;

    return { seats, models, logs, lastChangedAt };
  }

  function selectOnDash(seats) {
    const list = Array.isArray(seats) ? seats : [];
    const sorted = list.slice().sort((a, b) => (a.num || 0) - (b.num || 0));
    const onDeck = sorted.filter(s => !!s.onDash);
    const totalActive = sorted.filter(s => s.status === "Active").length;
    const totalBenched = sorted.filter(s => s.status === "Benched").length;
    return {
      seats: onDeck,
      totalOnDash: onDeck.length,
      totalActive,
      totalBenched,
      hiddenCount: sorted.length - onDeck.length
    };
  }

  function buildOnDeckExport(state, now) {
    const s = state || mergeState([]);
    const ts = now instanceof Date ? now.toISOString() : new Date(now || Date.now()).toISOString();
    const mapSeat = seat => {
      const m = modelByName(seat.activeModel, s.models);
      return {
        id: seat.id,
        num: seat.num,
        name: seat.name,
        aka: seat.aka,
        room: seat.room,
        role: seat.role,
        status: seat.status,
        level: seat.level,
        minds: seat.minds,
        activeModel: seat.activeModel,
        activeModelMind: m && !seat.fixed ? m.mind : null,
        activeModelLevel: m && !seat.fixed ? m.level : null,
        onDash: !!seat.onDash,
        trial: !!seat.trial,
        helper: !!seat.helper,
        hermesId: seat.hermesId,
        changedAt: seat.changedAt ? new Date(seat.changedAt).toISOString() : null
      };
    };
    const onDeck = selectOnDash(s.seats).seats.map(mapSeat);
    const allSeats = s.seats.slice().sort((a, b) => (a.num || 0) - (b.num || 0)).map(mapSeat);
    return {
      format: "s2g-roster-on-deck-v1",
      exportedAt: ts,
      baselineDate: BASELINE_DATE,
      lastChangedAt: s.lastChangedAt ? new Date(s.lastChangedAt).toISOString() : null,
      onDeck,
      allSeats,
      models: s.models.map(m => ({
        id: m.id, name: m.name, shortName: m.shortName, mind: m.mind,
        where: m.where, level: m.level, score: m.score, note: m.note,
        ...(m.custom ? { custom: true } : {})
      })),
      recentChanges: (s.logs || []).slice(0, 50).map(l => ({
        id: l.id,
        seatId: l.seatId,
        seatName: l.seatName,
        fromModel: l.fromModel,
        toModel: l.toModel,
        note: l.note || "",
        at: l.at ? new Date(l.at).toISOString() : null
      }))
    };
  }

  function formatOnDeckMarkdown(state, now) {
    const data = buildOnDeckExport(state, now);
    const datePart = data.exportedAt.slice(0, 10);
    const lines = [
      `# Lower Education — On Deck (${datePart})`,
      "",
      "| Seat | Room | Lvl | Mind | Active Model |",
      "|---|---|---:|---|---|"
    ];
    for (const s of data.onDeck) {
      const lv = s.level != null ? `L${s.level}` : "—";
      const minds = s.minds && s.minds.length ? s.minds.join(" ") : "—";
      const tag = s.status === "Benched" ? " (Benched)" : s.trial ? " (Trial)" : "";
      lines.push(`| ${s.name}${tag} | ${s.room} | ${lv} | ${minds} | ${s.activeModel} |`);
    }
    const others = data.allSeats.filter(s => !s.onDash && !s.fixed);
    if (others.length) {
      const summary = others.map(s => `${s.name} (${s.status === "Benched" ? "Benched, " : s.helper ? "Helper, " : ""}${s.activeModel})`).join(", ");
      lines.push("", `Off dash / benched: ${summary}.`);
    }
    lines.push("", `_Baseline: ${data.baselineDate}. Active model choices from S2G Roster (live Hermes configs update separately)._`);
    return lines.join("\n");
  }

  return {
    BASELINE_DATE,
    BASELINE_NOTE,
    MODEL_BASELINE,
    MIND_ORDER,
    MIND_META,
    ROOMS,
    MODEL_LEVEL_SUMMARY,
    MODEL_CATALOG,
    DEFAULT_SEATS,
    BASELINE_HISTORY,
    OPEN_ITEMS,
    slugify,
    canonicalModelName,
    modelByName,
    eligibleModels,
    modelFitsMinds,
    normalizeMinds,
    mergeState,
    selectOnDash,
    buildOnDeckExport,
    formatOnDeckMarkdown
  };
});
