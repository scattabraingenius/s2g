/* Pure data and logic for the Lower Education Roster.
   UMD module: exposes window.S2GRosterModel in browsers and module.exports in Node.
   Zero external dependencies. Contains no private local paths or secrets. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.S2GRosterModel = api;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";

  const BASELINE_DATE = "2026-12-23";
  const BASELINE_NOTE = "Dream Team v02 baseline (Dec 23, 2026). Changes here don't change Hermes.";
  /* Each saved seat record is stamped with the baseline it was written against. Records from an older baseline
     (including On Dash toggles, which snapshot the model) don't override activeModel, so a live-config refresh
     wins; they are set aside for the owner to review (see keepStale). Change this tag with each refresh. */
  const MODEL_BASELINE = "live-2026-12-23-dreamteam";
  const STATUSES = ["Core", "On call", "Hold", "Benched", "Active"];
  const MIND_ORDER = ["A", "O", "G", "Custom"];

  const MIND_META = {
    A: { code: "A", label: "Anthropic", color: "#D4724A", cls: "mind-a" },
    O: { code: "O", label: "OpenAI", color: "#4C98E8", cls: "mind-o" },
    G: { code: "G", label: "Google", color: "#9EECC9", cls: "mind-g" },
    Custom: { code: "Custom", label: "Custom", color: "#F2C14E", cls: "mind-c" }
  };

  const ROOMS = [
    {
      id: "control",
      name: "Control",
      lead: "Switchboard",
      color: "#ec4899",
      cls: "room-control",
      summary: "Switchboard turns your ask into one job with one owner. Cold Read challenges assumptions and delivers bounded first passes across rooms."
    },
    {
      id: "booth",
      name: "Booth",
      lead: "Talkback",
      color: "#a855f7",
      cls: "room-booth",
      summary: "Talkback sets one brief and opens all three drafts at reunion. Three writers work sealed from the same brief (Cue, MisChief, Cold Read · writer). Fader plans beats and mixes. Needle is on hold until blind qualification passes. Scatta makes the artistic call."
    },
    {
      id: "lab",
      name: "Lab",
      lead: "Jig",
      color: "#3b82f6",
      cls: "room-lab",
      summary: "Jig builds reversible changes. Tripwire tries to disprove the result and never patches. Sightline designs working screens. Patchbay reconciles IDs across Suno, catalog and Desk."
    },
    {
      id: "records",
      name: "Records",
      lead: "Ledger",
      color: "#22c55e",
      cls: "room-records",
      summary: "Ledger finds the controlling copy and verifies filing. Receipts checks claims against dated primary sources. Vault keeps restricted work in a separate, scoped workspace."
    },
    {
      id: "guest",
      name: "Guest",
      lead: "Switchboard",
      color: "#f59e0b",
      cls: "room-guest",
      summary: "Benched public-only profiles (Customs, Radar, Unc). Profiles kept with no assignments or council work."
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

  /* Text fields of a seat, all listed here. The first set identifies a seat: scripts/sync-roster.py matches each of
     them against the pinned writers, and stops if a writer has a text field that is in neither set. */
  const IDENTITY_FIELDS = ["id", "name", "aka", "initials", "hermesId", "formerly", "credit"];
  const DESCRIPTIVE_FIELDS = ["logo", "activeModel", "room", "role", "job", "status", "notes", "runBy"];

  const DEFAULT_SEATS = [
    {
      id: "scatta", num: 1, name: "ScattaBrain Genius", aka: "Scatta",
      logo: "logos/scatta.png",
      activeModel: "Brain", level: null, minds: [], modelOptions: [],
      room: "All", role: "Commander in Chief",
      job: "Plants every seed. Makes the final call on releases, spending and approvals.",
      status: "Owner", hermesId: "(human)", formerly: "—",
      notes: "Nobody substitutes for his ear, his spending approval or his signature. Full name: ScattaBrain Genius.",
      onDash: false, fixed: true
    },
    {
      id: "switchboard", num: 2, name: "Switchboard", aka: "sb",
      logo: "logos/switchboard.png",
      activeModel: "Opus 5.6", level: 5, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "Opus 5.6", "Gemini Neon"],
      room: "Control", role: "Executive producer",
      job: "Turn your ask into one job with one owner. Decide routine calls and bring back proof, not a pile of replies.",
      status: "Core", hermesId: "default", formerly: "Orch",
      notes: "Protect the original ask. Only a verified host may run tools. Keep a recoverable work log.",
      onDash: true
    },
    {
      id: "talkback", num: 3, name: "Talkback", aka: "talk",
      logo: "logos/talkback.png",
      activeModel: "Opus 5.6", level: 5, minds: ["A", "O", "G"],
      modelOptions: ["Opus 5.6", "GPT Astra 6.3", "Gemini Neon"],
      room: "Booth", role: "Song producer",
      job: "Translate the seed into one saved brief, open all three drafts, route the miss and deliver the performance bundle.",
      status: "Core", hermesId: "talkback", formerly: "Studio / Studio Pro / prod-cue",
      notes: "Do not write the take you direct. No paper winner or automatic regeneration.",
      onDash: true
    },
    {
      id: "cue", num: 4, name: "Cue", aka: "cue",
      logo: "logos/cue.png",
      activeModel: "Opus 5.6", level: 5, minds: ["A"],
      modelOptions: ["Opus 5.6"],
      room: "Booth", role: "Blind writer · A",
      job: "Write a complete independent take from the sealed brief. Revise one named version when assigned.",
      status: "Core", hermesId: "cue", formerly: "—",
      notes: "No sibling, ratings or key. Claude stays for this round, even at quota.",
      onDash: true, writerGuard: true, credit: "c"
    },
    {
      id: "mischief", num: 5, name: "MisChief", aka: "misc",
      activeModel: "GPT Astra 6.3", level: 5, minds: ["O"],
      modelOptions: ["GPT Astra 6.3"],
      room: "Booth", role: "Blind writer · O",
      job: "Write a second complete take from the identical brief. Preserve the parent and credit every revision.",
      status: "Core", hermesId: "mischief", formerly: "Misc",
      notes: "No sibling draft or scores. GPT stays for this round. All three drafts survive reunion.",
      onDash: true, writerGuard: true, credit: "m"
    },
    {
      id: "receipts", num: 6, name: "Receipts", aka: "rec",
      logo: "logos/receipts.png",
      activeModel: "Opus 5.6", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["Gemini Neon", "Opus 5.6", "GPT Astra 6.3", "GPT Sol 6.2", "Sonnet 5.6", "Gemini Helium"],
      room: "Records", role: "Evidence editor",
      job: "Check claims against dated primary sources. Take over public pre-change checks from Customs.",
      status: "On call", hermesId: "receipts", formerly: "Footnote / Rese / researcher-misc",
      notes: "Public evidence only, web only. No internal archive, live change or self-approval.",
      onDash: false
    },
    {
      id: "tripwire", num: 7, name: "Tripwire", aka: "tw",
      logo: "logos/tripwire.png",
      activeModel: "GPT Astra 6.3", level: 5, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "Opus 5.6", "Gemini Neon"],
      room: "Lab", role: "Independent QA",
      job: "Try to disprove the result. Reproduce against baseline and exact candidate. Verify recovery, not just success.",
      status: "Core", hermesId: "tripwire", formerly: "Check / Reviewer",
      notes: "Never patch. Use a fresh reviewer outside the build; prefer another Mind. Return failures to Jig.",
      onDash: true
    },
    {
      id: "ledger", num: 8, name: "Ledger", aka: "led",
      activeModel: "Opus 5.6", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["Opus 5.6", "GPT Astra 6.3", "Gemini Neon", "GPT Sol 6.2", "Sonnet 5.6", "Gemini Helium"],
      room: "Records", role: "Records custodian",
      job: "Find the controlling copy. Preserve raw words, seed IDs, credits, versions and two-way links. Verify the filing.",
      status: "Core", hermesId: "1st-press", formerly: "1st Press / Lib / Librarian",
      notes: "Only file authorized material. Reject unclear provenance. Keep filed_by: librarian (the write-gate value).",
      onDash: true
    },
    {
      id: "jig", num: 9, name: "Jig", aka: "jig",
      logo: "logos/jig.png",
      activeModel: "Opus 5.6", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["Gemini Neon", "GPT Astra 6.3", "Opus 5.6", "GPT Sol 6.2", "Sonnet 5.6", "Gemini Helium"],
      room: "Lab", role: "Builder",
      job: "Ship the smallest reversible change with fixtures, tests, migration path and undo. Cold Read builds first on G.",
      status: "Core", hermesId: "jig", formerly: "Rivet / Breaksmith / Coder / Builder",
      notes: "Never sign your own work or deploy on a test result. Keep owner edits intact.",
      onDash: true
    },
    {
      id: "needle", num: 10, name: "Needle", aka: "need",
      activeModel: "GPT Astra 6.3", level: 4, minds: ["O"],
      modelOptions: ["GPT Astra 6.3"],
      room: "Booth", role: "Listening adviser",
      job: "Only after permission and qualification: point to a change at a real timestamp in blind audio.",
      status: "Hold", hermesId: "needle", formerly: "The Ear",
      notes: "On hold. No transcript substitute. No audio test now. A new route must qualify separately.",
      onDash: false, audioGuard: true
    },
    {
      id: "cold-read", num: 11, name: "Cold Read", aka: "cold",
      activeModel: "Gemini Neon", level: 5, minds: ["A", "O", "G"],
      modelOptions: ["Gemini Neon", "GPT Astra 6.3", "Opus 5.6"],
      room: "Control", role: "Independent challenger",
      job: "Find the strongest alternate route, test a premise or deliver a bounded first pass across rooms.",
      status: "Core", hermesId: "agy", formerly: "Bad News",
      notes: "One hat per job. If Cold Read built it, somebody else tests it. Never reviews a round it is writing in. Runs through Antigravity (agy, Google AI Pro) with no fallback.",
      onDash: true
    },
    {
      id: "cold-read-writer", num: 12, name: "Cold Read · writer", aka: "cold · r",
      initials: "CW",
      activeModel: "Gemini Neon", level: 5, minds: ["G"],
      modelOptions: ["Gemini Neon"],
      room: "Booth", role: "Blind writer · G",
      job: "Write a third complete take, lyrics and beat blueprint, from the identical brief. Credit every version as r.",
      status: "Core", hermesId: "agy (sealed)", formerly: "—",
      notes: "Fresh sealed run with the brief only: no Cold Read memory, sibling, ratings or key. Gemini stays for this round.",
      onDash: true, writerGuard: true, credit: "r"
    },
    {
      id: "fader", num: 13, name: "Fader", aka: "fad",
      activeModel: "Gemini Neon", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["Gemini Neon", "Opus 5.6", "GPT Astra 6.3", "GPT Sol 6.2", "Sonnet 5.6", "Gemini Helium"],
      room: "Booth", role: "Beat & mix planner",
      job: "Turn a beat choice into a rehearsal map, then turn time-coded mix notes into the smallest fix list.",
      status: "On call", hermesId: "(role card)", formerly: "—",
      notes: "Not an ear or DAW operator. You or the mixer perform, listen and reopen the export.",
      onDash: false, roleCard: true, runBy: "Talkback's worker"
    },
    {
      id: "sightline", num: 14, name: "Sightline", aka: "sight",
      activeModel: "Gemini Neon", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["Gemini Neon", "GPT Astra 6.3", "Opus 5.6", "GPT Sol 6.2", "Sonnet 5.6", "Gemini Helium"],
      room: "Lab", role: "Product & visual design",
      job: "Turn a repeated frustration into a working screen and a measurable interaction test, before code spreads.",
      status: "On call", hermesId: "(role card)", formerly: "—",
      notes: "Keep the pattern and exact value visible. No hidden details or extra Save step.",
      onDash: false, roleCard: true, runBy: "Design role card"
    },
    {
      id: "patchbay", num: 15, name: "Patchbay", aka: "patch",
      activeModel: "Gemini Helium", level: 4, minds: ["A", "O", "G"],
      modelOptions: ["Gemini Neon", "GPT Astra 6.3", "Opus 5.6", "GPT Sol 6.2", "Sonnet 5.6", "Gemini Helium"],
      room: "Lab", role: "Catalog & sync operator",
      job: "Join exact clip, version and take IDs across Suno, catalog and Desk. Reconcile retries, devices and backups.",
      status: "On call", hermesId: "(role card)", formerly: "—",
      notes: "Stop on ambiguity. No title-only joins, duplicate spends, deletes or unapproved writes.",
      onDash: false, roleCard: true, runBy: "Jig's worker"
    },
    {
      id: "vault", num: 16, name: "Vault", aka: "vlt",
      activeModel: "GPT Astra 6.3", level: 5, minds: ["A", "O", "G"],
      modelOptions: ["GPT Astra 6.3", "Opus 5.6", "Gemini Neon"],
      room: "Records", role: "Private case steward",
      job: "Keep restricted work in a separate, scoped workspace. Supply synthetic fixtures to the Lab.",
      status: "On call", hermesId: "(role card)", formerly: "—",
      notes: "Policy pointer only: follows the existing sensitive-model policy. No routing, shared memory or automatic handoff.",
      onDash: false, roleCard: true, runBy: "Policy pointer only"
    },
    {
      id: "customs", num: 17, name: "Customs", aka: "cus",
      activeModel: "DeepSeek V4.1 Flash", level: 3, minds: ["Custom"],
      modelOptions: ["DeepSeek V4.1 Flash"],
      room: "Guest", role: "Pre-change checker",
      job: "Checks a planned change against public docs and code; returns a verdict per claim.",
      status: "Benched", hermesId: "overseas", formerly: "Overseas",
      notes: "Profile kept. No assignments or council work.",
      onDash: false
    },
    {
      id: "radar", num: 18, name: "Radar", aka: "rad",
      activeModel: "OpenRouter Auto", level: 2, minds: ["Custom"],
      modelOptions: ["OpenRouter Auto"],
      room: "Guest", role: "Model scout",
      job: "Lets OpenRouter pick the model per request, to catch new models worth a look.",
      status: "Benched", hermesId: "openr", formerly: "Substitute",
      notes: "Profile kept. No assignments or council work.",
      onDash: false
    },
    {
      id: "unc", num: 19, name: "Unc", aka: "unc",
      activeModel: "DeepSeek V4.1 Flash Uncensored", level: 2, minds: ["Custom"],
      modelOptions: ["DeepSeek V4.1 Flash Uncensored"],
      room: "Guest", role: "Uncensored second reader",
      job: "Gives uncensored second reads on public research.",
      status: "Benched", hermesId: "unc-deepseek", formerly: "—",
      notes: "Profile kept. No assignments or council work.",
      onDash: false
    },
    {
      id: "roadies", num: 20, name: "Roadies", aka: "road",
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
    { date: "2026-12-23", seat: "All", change: "Seats updated per Dream Team v02 (20 seats across Control, Booth, Lab, Records and Guest). Live models re-read: Switchboard GPT Astra 6.3 → Opus 5.6, Tripwire Opus 5.6 → GPT Astra 6.3." },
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
    { item: "Verify Talkback's Claude sign-in", status: "To do", next: "Live config runs Talkback on Opus 5.6 (Claude subscription). Run one test call before closing.", added: "Nov 23" },
    { item: "Roster workbook Active Model column", status: "To do", next: "Workbook lists first choices; S2G Roster lists live models. Keep the two clearly labeled when syncing.", added: "Dec 19" },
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
  const customModelId = name => `custom-${slugify(name) || "model"}`;

  /* Letters and digits only, so case, spacing, punctuation and full-width variants of a name compare equal. */
  const nameKey = v => {
    const raw = String(v == null ? "" : v).normalize("NFKC").toLowerCase();
    return raw.replace(/[^\p{L}\p{N}]+/gu, "") || raw.trim();
  };

  /* Built-in identity. A built-in model's id, name and Mind come from MODEL_CATALOG in this file and nowhere
     else. Saved or imported catalog records can add models, but never replace, rename or relabel these. */
  const BUILT_IN = new Map();
  for (const m of MODEL_CATALOG) for (const k of [m.id, m.name, m.shortName]) BUILT_IN.set(nameKey(k), m);
  for (const [alias, name] of Object.entries(SHORT_ALIASES)) BUILT_IN.set(nameKey(alias), BUILT_IN.get(nameKey(name)));
  const builtInModel = nameOrId => BUILT_IN.get(nameKey(nameOrId)) || null;

  function canonicalModelName(name, catalog) {
    const raw = String(name || "").trim();
    if (!raw) return "";
    const own = builtInModel(raw);
    if (own) return own.name;
    const list = Array.isArray(catalog) && catalog.length ? catalog : MODEL_CATALOG;
    const low = raw.toLowerCase();
    const exact = list.find(m => m.name.toLowerCase() === low || (m.shortName && m.shortName.toLowerCase() === low));
    return exact ? exact.name : raw;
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
    const own = builtInModel(canon);
    if (own) return list.find(m => m.id === own.id && m.name === own.name && m.mind === own.mind) || clone(own);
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

    const matching = seat.writerGuard
      ? MODEL_CATALOG.filter(b => list.some(m => m.id === b.id) && seatAllowsModel(seat, b.name)).map(b => modelByName(b.name, list))
      : list.filter(m => allowedMinds.has(m.mind));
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

  /* Writer seats fail closed: only a built-in model, whose Mind is fixed in this file, can satisfy the pin.
     A custom, new or unknown model is refused whatever Mind it is labelled with, until it is added to
     MODEL_CATALOG. Other seats may use custom models that fit their Minds. */
  function seatAllowsModel(seat, modelName, catalog) {
    if (!seat) return false;
    if (!seat.writerGuard) return modelFitsMinds(modelName, seat.minds, catalog);
    const own = builtInModel(modelName);
    return !!own && Array.isArray(seat.minds) && seat.minds.includes(own.mind);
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

  function parseMinds(value) {
    let v = value;
    if (typeof v === "string") {
      try { v = JSON.parse(v); } catch { v = v.split(",").map(x => x.trim()).filter(Boolean); }
    }
    const norm = normalizeMinds(v);
    return norm && norm.length ? norm : null;
  }

  function parseBool(v) {
    if (typeof v === "boolean") return v;
    return v === "true" ? true : v === "false" ? false : null;
  }

  /* undefined = nothing usable saved, null = unranked. */
  function parseLevel(v) {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    const n = Number(v);
    return n >= 1 && n <= 5 ? Math.round(n) : undefined;
  }

  /* ---------- saved records ----------
     This version only ever ADDS records. Each edit has its own id, holds just what it changed, and is never
     rewritten; undo and reset are records too:
       edit:<baseline>:<seat>:<token>   seat fields changed by one edit
       model-edit:<token>               catalog fields changed by one edit (or removed / cleared), by modelId
       change:<token>                   one Change Log line
       undo:<record id>                 that one record no longer counts
       reset:<token>                    the records it lists in `covers` no longer count
     Reason: a page still running an older version shares this list. Its Reset marks every record deleted and its
     Undo writes back the values it last saw. A delete mark on the records above is therefore ignored (see
     boardRecords), and as their values never change there is nothing stale to write back.
     No clock decides whether a record counts. A reset lists exactly what its device had seen: ids, content hashes
     for older-format records, and earlier resets (meaning all they cover). Anything else survives it.
     `seq` orders edits: the time, but always past every record the writer had seen, so a wrong clock can't put an
     edit behind one its author knew about. `after` lists the latest edits of that seat or model the writer had
     seen. Two edits where neither had seen the other are concurrent: each field settles on its own, the higher seq
     (then id) wins on every device, and the other value is listed under conflicts (see settle).
     A model edit also carries `base` (the model as its writer saw it) and `older` (an older version's record of it,
     if any), and a seat edit the `model` it picks when that isn't built in. None of these count as changes. They
     say what the writer knew, and keep a model's details when a reset elsewhere clears the record that added it.
     Older versions use seat:<seat>, model:<id> and log:<id>. They are read here, never written. */
  const APPEND_ONLY = /^(?:edit:[^:]+:[^:]+:.|model-edit:.|change:.|undo:.|reset:.)/;
  const isAppendOnly = id => APPEND_ONLY.test(id);
  const seatRecordId = seatId => `edit:${MODEL_BASELINE}:${seatId}`;
  function seatIdOf(recordId) {
    if (recordId.startsWith("seat:")) return recordId.slice(5);
    if (recordId.startsWith("edit:")) return recordId.split(":")[2] || "";
    return "";
  }
  /* Everything the board reads: live records, plus the kinds a delete mark can't remove. */
  function boardRecords(live, deleted) {
    return (live || []).concat((deleted || []).filter(r => isAppendOnly(r.id) || r.id.startsWith("kept:")));
  }
  const seqOf = rec => Number(isAppendOnly(rec.id) ? rec.seq : rec.id.startsWith("edit:") ? rec.changedAt : rec.updated) || 0;
  function nextSeq(records, now) {
    return (records || []).reduce((m, r) => Math.max(m, seqOf(r) + 1, (Number(r.updated) || 0) + 1), Number(now) || 0);
  }
  const bySeq = (a, b) => seqOf(a) - seqOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  /* Records still in force after undo and reset, oldest first. */
  function inForce(records) {
    const list = (Array.isArray(records) ? records : []).filter(r => r && typeof r.id === "string");
    const undone = undoneIds(list);
    const covered = coveredBy(list, activeResets(list, undone));
    return list.filter(r => !/^(?:undo|reset|kept):/.test(r.id) && !undone.has(r.id)
      && !(covered.size && covered.has(coverKey(r)))).sort(bySeq);
  }
  const undoneIds = list => new Set(list.filter(r => r.id.startsWith("undo:")).map(r => r.id.slice(5)));
  const activeResets = (list, undone) => list.filter(r => r.id.startsWith("reset:") && !undone.has(r.id)).map(r => r.id);
  /* Older-format records are covered by content. An older version's Reset and Undo re-dates those without changing
     them, which must not bring them back here. */
  const contentHash = rec => hash64(JSON.stringify(Object.keys(rec).filter(k => k !== "updated").sort().map(k => [k, rec[k]])));
  const coverKey = rec => (isAppendOnly(rec.id) ? rec.id : contentHash(rec));
  function idList(text) {
    try { const v = JSON.parse(text); return Array.isArray(v) ? v : null; } catch { return null; }
  }
  /* Everything these resets cover, following the earlier resets they list. */
  function coveredBy(list, resetIds) {
    const resets = new Map(list.filter(r => r.id.startsWith("reset:")).map(r => [r.id, r]));
    const out = new Set(), todo = [...resetIds], done = new Set();
    while (todo.length) {
      const id = todo.pop(), rec = resets.get(id);
      if (!rec || done.has(id)) continue;
      done.add(id);
      for (const key of idList(rec.covers) || []) {
        if (resets.has(key)) todo.push(key);
        else out.add(key);
      }
    }
    return out;
  }
  /* The `covers` values for a reset of what is in `records`: one per reset record, because a saved value has a size
     limit and one over it is dropped. */
  function resetCovers(records) {
    const lists = [[]];
    let size = 0;
    for (const key of activeResets(records, undoneIds(records)).concat(inForce(records).map(coverKey))) {
      if (size + key.length + 6 > 50000) { lists.push([]); size = 0; }
      lists[lists.length - 1].push(key);
      size += key.length + 6;
    }
    return lists.map(l => JSON.stringify(l));
  }
  /* True when something these undone resets cleared is still cleared by another reset. */
  function stillReset(records, resetIds) {
    const others = coveredBy(records, activeResets(records, undoneIds(records)));
    return [...coveredBy(records, resetIds)].some(key => others.has(key));
  }

  /* Edits per seat (or model), oldest first, with the edits their writer had seen. One without a usable `after` is
     taken to follow the edit before it. */
  function causalGroups(records, prefix, keyOf) {
    const groups = new Map();
    for (const rec of (records || []).filter(r => r.id.startsWith(prefix) && isAppendOnly(r.id)).sort(bySeq)) {
      const key = keyOf(rec);
      if (!groups.has(key)) groups.set(key, []);
      const list = groups.get(key), prev = list[list.length - 1];
      list.push({ rec, after: idList(rec.after) || (prev ? [prev.rec.id] : []) });
    }
    return groups;
  }
  const editGroup = id => id.split(":").slice(0, 3).join(":");
  const editTree = records => causalGroups(records, "edit:", r => editGroup(r.id));
  const modelTree = records => causalGroups(records, "model-edit:", r => modelKey(String(r.modelId || ""), r));
  function latestEdits(tree, key) {
    const list = tree.get(key) || [], seen = new Set(list.flatMap(e => e.after));
    return list.filter(e => !seen.has(e.rec.id)).map(e => e.rec.id);
  }
  /* New records as saved: numbered past everything in `records`, each edit naming the edits it follows, and with the
     model details described under "saved records". */
  function stampRecords(recs, records, now) {
    const seq = nextSeq(records, now), latest = new Map();
    const isModel = r => r.id.startsWith("model-edit:");
    const picksCustom = r => r.id.startsWith("edit:") && r.activeModel && !builtInModel(r.activeModel);
    const seatTree = recs.some(r => r.id.startsWith("edit:")) ? editTree(records) : null;
    const catalogTree = recs.some(isModel) ? modelTree(records) : null;
    const state = catalogTree || recs.some(picksCustom) ? mergeState(records) : null;
    const older = catalogTree ? olderModels(inForce(records)) : null;
    const details = new Map((state ? state.models : []).map(m => [nameKey(m.name), { id: m.id, ...wholeModel(m) }]));
    for (const r of recs.filter(isModel)) {
      const was = state.models.find(m => m.id === r.modelId);
      const next = { ...wholeModel(was || {}), ...Object.fromEntries(MODEL_FIELDS.filter(f => r[f] !== undefined).map(f => [f, modelValue(f, r[f])])) };
      if (next.name) details.set(nameKey(next.name), { id: r.modelId, ...next });
    }
    return recs.map((r, i) => {
      const out = { ...r, seq: seq + i };
      if (!isModel(r) && !r.id.startsWith("edit:")) return out;
      const key = isModel(r) ? `model:${r.modelId}` : editGroup(r.id);
      out.after = JSON.stringify(latest.get(key) || latestEdits(isModel(r) ? catalogTree : seatTree, isModel(r) ? r.modelId : key));
      latest.set(key, [r.id]);
      if (isModel(r)) {
        const was = state.models.find(m => m.id === r.modelId), old = older.get(r.modelId);
        if (was) out.base = JSON.stringify(wholeModel(was));
        if (old) out.older = JSON.stringify(isRemoved(old) ? { removed: true } : wholeModel(old));
      } else if (picksCustom(r) && details.has(nameKey(r.activeModel))) {
        out.model = JSON.stringify(details.get(nameKey(r.activeModel)));
      }
      return out;
    });
  }
  /* Settles one seat's or model's edits field by field. valuesOf gives what an edit sets, or nothing when it is no
     longer in force. The newest value wins. Another value counts as lost when it differs and no edit whose writer
     had seen it set that field again. The same on every device, as it depends only on the records. */
  function settle(list, valuesOf, same) {
    const winner = {}, from = {}, replaced = new Map(), lost = [];
    for (const { rec, after } of list.slice().reverse()) {
      const values = valuesOf(rec), gone = replaced.get(rec.id) || new Set(), left = {};
      for (const [f, v] of Object.entries(values)) {
        if (!(f in winner)) { winner[f] = v; from[f] = rec; }
        else if (!gone.has(f) && !same(f, v, winner[f])) left[f] = v;
      }
      if (Object.keys(left).length) lost.push({ rec, values: left });
      for (const id of after) {
        if (!replaced.has(id)) replaced.set(id, new Set());
        for (const f of [...gone, ...Object.keys(values)]) replaced.get(id).add(f);
      }
    }
    return { winner, from, lost };
  }
  /* Seat values that lost to a concurrent edit, and models that seats were moved to but the catalog no longer has. */
  const EDIT_FIELDS = ["activeModel", "level", "minds", "status", "onDash"];
  function concurrentEdits(records, items, catalog) {
    const active = new Set(items.map(r => r.id)), out = [], missing = new Map();
    const same = (f, a, b) => (f === "activeModel" ? nameKey(catalog.nameOf(a)) === nameKey(catalog.nameOf(b)) : String(a) === String(b));
    const checkModel = rec => {
      const model = parseObject(rec.model), seatId = seatIdOf(rec.id);
      if (!model || !model.id || !model.name || catalog.has(catalog.nameOf(rec.activeModel)) || (catalog.deletedInUse.get(model.id) || []).includes(seatId)) return;
      const have = missing.get(model.id);
      if (!have || bySeq(have.rec, rec) < 0) missing.set(model.id, { rec, model });
    };
    for (const [key, list] of editTree(records)) {
      if (!key.startsWith(`edit:${MODEL_BASELINE}:`)) continue;
      const { from, lost } = settle(list, rec => (active.has(rec.id)
        ? Object.fromEntries(EDIT_FIELDS.filter(f => rec[f] !== undefined).map(f => [f, rec[f]])) : {}), same);
      for (const { rec, values } of lost) {
        if (values.activeModel) { values.activeModel = catalog.nameOf(values.activeModel); checkModel(rec); }
        out.push({ id: rec.id, seatId: seatIdOf(rec.id), savedAt: Number(rec.changedAt) || 0, values: { baseline: MODEL_BASELINE, ...values } });
      }
      if (from.activeModel) checkModel(from.activeModel);
    }
    for (const [id, { rec, model }] of missing) {
      out.push({ id: `${rec.id}:model`, source: rec.id, seatId: `model:${id}`, savedAt: Number(rec.changedAt) || 0,
        values: { baseline: MODEL_BASELINE, ...wholeModel(model) } });
    }
    return out;
  }

  /* ---------- the model catalog ----------
     Saved models settle field by field like seats. For a built-in only level, score, access and note can change. */
  const MODEL_FIELDS = ["name", "shortName", "mind", "level", "score", "where", "note"];
  const MODEL_DETAILS = ["level", "score", "where", "note"];
  /* One field as compared and saved. "" means none: saved lists can't hold null. */
  function modelValue(field, value) {
    const text = value == null ? "" : String(value).trim();
    if (field === "level" || field === "score") {
      const n = Number(text), ok = text !== "" && (field === "level" ? n >= 1 && n <= 5 : n >= 0 && n <= 100);
      return ok ? Math.round(n) : "";
    }
    if (field === "mind") return Object.prototype.hasOwnProperty.call(MIND_META, text) ? text : "";
    return text || (field === "where" ? "Custom" : field === "note" ? "Added manually." : "");
  }
  const wholeModel = (rec, fields = MODEL_FIELDS) => Object.fromEntries(fields.map(f => [f, modelValue(f, rec[f])]));
  function parseObject(text) {
    try { const v = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; }
  }
  const olderModels = items => new Map(items.filter(r => r.id.startsWith("model:")).map(r => [modelKey(r.id.slice(6), r), r]));

  function resolveCatalog(records, items) {
    const active = new Set(items.map(r => r.id)), tree = modelTree(records), older = olderModels(items);
    const customs = [], conflicts = [], annotations = new Map(), removed = new Set(), ignored = new Set(), renamed = new Map(), deletedInUse = new Map();

    for (const key of new Set([...older.keys(), ...tree.keys()])) {
      const own = MODEL_CATALOG.find(m => m.id === key) || null;
      const fields = own ? MODEL_DETAILS : MODEL_FIELDS;
      const list = tree.get(key) || [], saved = older.get(key) || null;
      /* Anything under a built-in's name that isn't an exact match is an attempt to replace it, and is ignored, so
         polluted saves heal on load. */
      const refused = rec => {
        const named = rec.name == null ? null : builtInModel(rec.name);
        if (!named || (named === own && String(rec.name).trim() === own.name && (rec.mind == null || rec.mind === own.mind))) return false;
        ignored.add(named.name);
        return true;
      };
      const values = new Map(list.map(({ rec }) => {
        if (!active.has(rec.id) || isRemoved(rec)) return [rec.id, {}];
        if (rec.cleared) return [rec.id, own ? wholeModel(own, fields) : {}];
        if (refused(rec)) return [rec.id, {}];
        const whole = !rec.after && rec.name != null;
        return [rec.id, Object.fromEntries(fields.filter(f => whole || rec[f] !== undefined).map(f => [f, modelValue(f, rec[f])]))];
      }));
      const edits = list.filter(e => Object.keys(values.get(e.rec.id)).length);
      const old = saved && !isRemoved(saved) && !refused(saved) ? wholeModel(saved, fields) : null;
      const savedId = saved && `older:${key}:${contentHash(saved)}`;
      /* Whether this edit's writer had seen that value in the older version's record. */
      const knew = (rec, f, v) => !rec.after || [rec.older, rec.base].some(text => (parseObject(text) || {})[f] === v);
      const byId = new Map(list.map(e => [e.rec.id, e]));
      const seenBy = e => {
        const seen = new Set(), todo = [...e.after];
        while (todo.length) {
          const id = todo.pop();
          if (seen.has(id)) continue;
          seen.add(id);
          if (byId.has(id)) todo.push(...byId.get(id).after);
        }
        return seen;
      };

      /* Only a delete whose writer had seen every edit still in force deletes the model. Otherwise the model stays,
         and the delete is listed. */
      const deletes = list.filter(e => active.has(e.rec.id) && isRemoved(e.rec)).map(e => {
        const seen = seenBy(e);
        return { rec: e.rec, unseen: edits.filter(x => !seen.has(x.rec.id)), knewOld: !old || fields.every(f => knew(e.rec, f, old[f])) };
      });
      const final = deletes.filter(d => !d.unseen.length && d.knewOld);
      if (final.length || (saved && isRemoved(saved) && !edits.length)) {
        removed.add(key);
        deletedInUse.set(key, final.flatMap(d => idList(d.rec.usedBy) || []));
        continue;
      }

      const { winner, from, lost } = settle(list, rec => values.get(rec.id), (f, a, b) => a === b);
      if (old) {
        const left = {};
        for (const f of fields) {
          if (!(f in winner)) { winner[f] = old[f]; from[f] = saved; }
          else if (winner[f] !== old[f] && !(own && old[f] === modelValue(f, own[f]))
            && !edits.some(e => f in values.get(e.rec.id) && knew(e.rec, f, old[f]))) left[f] = old[f];
        }
        if (Object.keys(left).length) lost.push({ rec: saved, id: savedId, values: left });
      }
      const inUse = list.filter(e => active.has(e.rec.id) && !isRemoved(e.rec));
      if (!own && !old) {
        const base = inUse.map(e => parseObject(e.rec.base)).filter(b => b && b.name && !builtInModel(b.name)).pop();
        if (base) for (const f of fields) if (!(f in winner)) winner[f] = modelValue(f, base[f]);
      }
      if (!Object.keys(winner).length || (!own && !winner.name)) continue;

      const overruled = deletes.filter(d => !d.unseen.some(e => seenBy(e).has(d.rec.id))).pop();
      if (overruled) lost.push({ rec: overruled.rec, values: { removed: true } });
      else if (saved && isRemoved(saved) && !edits.some(e => knew(e.rec, "removed", true))) lost.push({ rec: saved, id: savedId, values: { removed: true } });
      const name = own ? own.name : winner.name;
      for (const l of lost) {
        conflicts.push({ id: l.id || l.rec.id, seatId: `model:${key}`, savedAt: Number(l.rec.at || l.rec.updated) || 0,
          values: { baseline: MODEL_BASELINE, modelName: name, ...l.values } });
      }

      const orNull = f => (winner[f] === "" ? null : winner[f]);
      if (own) {
        const set = Object.fromEntries(Object.keys(winner).map(f => [f, orNull(f)]));
        annotations.set(key, Object.values(from).every(r => r.cleared) ? set : { ...set, custom: true });
        continue;
      }
      customs.push({ named: from.name || (inUse.length ? inUse[inUse.length - 1].rec : saved), model: {
        id: key,
        ...(old && !inUse.length ? { savedByOlder: true } : {}),
        name,
        shortName: !winner.shortName || builtInModel(winner.shortName) ? name : winner.shortName,
        mind: winner.mind || inferMind(name),
        where: winner.where,
        level: orNull("level"),
        score: orNull("score"),
        note: winner.note,
        custom: true
      } });
      for (const rec of list.map(e => e.rec).concat(saved || [])) {
        for (const n of [rec.name, (parseObject(rec.base) || {}).name]) if (n && !builtInModel(n) && !renamed.has(nameKey(n))) renamed.set(nameKey(n), name);
      }
      for (const rec of inUse.map(e => e.rec).concat(old ? saved : [])) {
        const replaces = typeof rec.replacesId === "string" ? rec.replacesId.trim() : "";
        if (replaces && !builtInModel(replaces) && !(rec === saved && (tree.get(replaces) || []).some(e => active.has(e.rec.id)))) removed.add(replaces);
      }
    }

    /* Two models given the same name: seats refer to models by name, so one is used and the other's details listed. */
    const byName = new Map();
    for (const c of customs.filter(x => !removed.has(x.model.id)).sort((a, b) => bySeq(b.named, a.named) || (a.model.id < b.model.id ? -1 : 1))) {
      const used = byName.get(nameKey(c.model.name));
      if (!used) { byName.set(nameKey(c.model.name), c.model); continue; }
      const a = wholeModel(c.model), b = wholeModel(used);
      const values = Object.fromEntries(MODEL_FIELDS.filter(f => f !== "name" && a[f] !== b[f]).map(f => [f, a[f]]));
      if (Object.keys(values).length) {
        conflicts.push({ id: `${c.named.id}:name`, source: c.named.id, seatId: `model:${used.id}`, savedAt: Number(c.named.at || c.named.updated) || 0,
          values: { baseline: MODEL_BASELINE, modelName: used.name, ...values } });
      }
    }
    const used = new Set(byName.values());
    const models = clone(MODEL_CATALOG).filter(m => !removed.has(m.id)).map(m => Object.assign(m, annotations.get(m.id)))
      .concat(customs.map(c => c.model).filter(m => used.has(m)));

    const names = new Set(models.map(m => nameKey(m.name)));
    const has = n => !!builtInModel(n) || names.has(nameKey(canonicalModelName(n, models)));
    /* A seat still set to a model's earlier name follows the rename. */
    const nameOf = n => (has(n) ? canonicalModelName(n, models) : renamed.get(nameKey(n)) || canonicalModelName(n, models));
    return { models, conflicts, ignored: [...ignored], has, nameOf, deletedInUse };
  }

  /* One record per baseline and seat: that seat's edits laid over each other in order. */
  function foldSeats(records) {
    const out = [], folded = new Map();
    for (const rec of records) {
      if (!seatIdOf(rec.id)) continue;
      if (!isAppendOnly(rec.id)) { out.push(rec); continue; }
      const id = editGroup(rec.id);
      const fields = { ...rec };
      delete fields.seq;
      delete fields.after;
      delete fields.updated;
      folded.set(id, { ...folded.get(id), ...fields, id });
    }
    for (const rec of folded.values()) {
      if (parseBool(rec.onDash) !== null) delete rec.hiddenBefore;
      else if (rec.hiddenBefore) rec.onDash = false;
      out.push(rec);
    }
    return out;
  }

  /* ---------- earlier edits, set aside ----------
     Every distinct older-baseline seat record is also copied to kept:<seat>:<hash of its values>. The id comes
     from the content, so repeating this, or doing it on two devices, gives the same record, and a later change
     to the old record makes a new copy instead of replacing one. It also shows whether a copy is complete. */
  function hash64(text) {
    let a = 2166136261, b = 5381;
    for (const ch of text) {
      const c = ch.codePointAt(0);
      a = Math.imul(a ^ c, 16777619) >>> 0;
      b = (Math.imul(b, 33) + c) >>> 0;
    }
    return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
  }
  function keptRecord(seatId, raw, savedAt) {
    const values = {};
    for (const k of Object.keys(raw).sort()) if (!["id", "updated", "changedAt"].includes(k)) values[k] = raw[k];
    const record = JSON.stringify(values);
    return { id: `kept:${seatId}:${hash64(record)}`, seatId, savedAt: Number(savedAt) || 0, record };
  }
  const keptSeatId = id => id.slice(5, id.lastIndexOf(":"));
  const hasSavedAt = rec => rec.savedAt != null && Number.isFinite(Number(rec.savedAt));
  const keptComplete = rec => typeof rec.record === "string" && rec.id === `kept:${keptSeatId(rec.id)}:${hash64(rec.record)}`
    && rec.seatId === keptSeatId(rec.id) && hasSavedAt(rec);

  /* Collects copies to save: new ones, and incomplete ones filled in. A complete copy is never touched. */
  function keptCollector(records, knownIds) {
    const known = new Set(knownIds || []), broken = new Map(), out = [];
    for (const rec of Array.isArray(records) ? records : []) {
      if (!rec || typeof rec.id !== "string" || !rec.id.startsWith("kept:")) continue;
      if (keptComplete(rec)) known.add(rec.id);
      else broken.set(rec.id, rec);
    }
    return {
      out,
      add(entry, repairOnly) {
        const partial = broken.get(entry.id);
        if (partial) out.push(hasSavedAt(partial) ? { ...entry, savedAt: Number(partial.savedAt) } : entry);
        else if (!repairOnly && !known.has(entry.id)) out.push(entry);
        else return;
        broken.delete(entry.id);
        known.add(entry.id);
      }
    };
  }
  /* deletedRecords: seat records marked deleted. They can complete a copy, but never start one. */
  function keepStale(records, knownIds, deletedRecords) {
    const kept = keptCollector(records, knownIds);
    const collect = (list, repairOnly) => {
      for (const rec of foldSeats(list)) {
        if (rec.baseline !== MODEL_BASELINE) kept.add(keptRecord(seatIdOf(rec.id), rec, rec.changedAt), repairOnly);
      }
    };
    const all = (Array.isArray(records) ? records : []).filter(r => r && typeof r.id === "string");
    collect(all.filter(r => !isAppendOnly(r.id)).concat(inForce(all).filter(r => isAppendOnly(r.id))), false);
    collect((deletedRecords || []).filter(r => !isAppendOnly(r.id)), true);
    return kept.out;
  }
  function listKept(records) {
    const out = [];
    for (const rec of Array.isArray(records) ? records : []) {
      if (!rec || typeof rec.id !== "string" || !rec.id.startsWith("kept:")) continue;
      let values = null;
      try { values = JSON.parse(rec.record); } catch {}
      if (!values || typeof values !== "object" || Array.isArray(values)) continue;
      out.push({ id: rec.id, seatId: keptSeatId(rec.id), savedAt: Number(rec.savedAt) || 0, values });
    }
    return out.sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id));
  }

  /* Earlier edits in a backup file, as records to add: the ones it lists and, when it comes from another
     baseline, the seats that were edited in it. They are only set aside; reapplyPlan decides what may return. */
  function keptFromBackup(data, records) {
    const kept = keptCollector(records);
    const time = v => (v ? Date.parse(v) || 0 : 0);
    const listed = new Set(mergeState(records).conflicts.map(c => c.id));
    for (const e of Array.isArray(data.earlierEdits) ? data.earlierEdits : []) {
      if (!e || listed.has(e.id) || !/^(?:[a-z0-9-]{1,60}|model:.{1,200})$/i.test(e.seatId) || !e.values || typeof e.values !== "object" || Array.isArray(e.values)) continue;
      const values = Object.fromEntries(Object.entries(e.values).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)));
      const entry = keptRecord(e.seatId, values, time(e.savedAt));
      if (Object.keys(values).length && entry.record.length <= 5000) kept.add(entry);
    }
    if (data.modelBaseline === MODEL_BASELINE) return kept.out;

    const baseline = typeof data.modelBaseline === "string" && data.modelBaseline ? data.modelBaseline
      : /^\d{4}-\d\d-\d\d$/.test(data.baselineDate) ? `live-${data.baselineDate}` : "unknown-backup";
    const shape = (seatId, v) => JSON.stringify([seatId, nameKey(v.activeModel), v.level ?? null, parseMinds(v.minds), v.status ?? null, parseBool(v.onDash)]);
    const have = new Set(listKept(records).concat(listKept(kept.out)).map(k => shape(k.seatId, k.values)));
    const state = mergeState(records);
    for (const s of Array.isArray(data.allSeats) ? data.allSeats : []) {
      const seat = s && state.seats.find(x => x.id === s.id);
      if (!seat || seat.fixed) continue;
      const values = { baseline };
      if (typeof s.activeModel === "string" && s.activeModel.trim()) values.activeModel = s.activeModel.trim();
      if (Number.isFinite(s.level)) values.level = s.level;
      if (Array.isArray(s.minds)) values.minds = JSON.stringify(s.minds);
      if (typeof s.status === "string") values.status = s.status;
      if (typeof s.onDash === "boolean") values.onDash = s.onDash;
      /* The board writes changedAt: null on a seat nobody edited. In a file without that field, a seat counts as
         edited when it differs from the current one. */
      const edited = s.changedAt || (s.changedAt === undefined && reapplyPlan(seat, values, state.models).changes.length);
      if (!edited || have.has(shape(s.id, values))) continue;
      have.add(shape(s.id, values));
      kept.add(keptRecord(s.id, values, time(s.changedAt)));
    }
    return kept.out;
  }

  /* What an earlier edit would change on the seat now, and which parts may come back. Hold and Benched seats
     take nothing but "hide from dash"; no earlier edit can promote a seat or put an On call seat on deck. */
  function reapplyPlan(seat, values, models) {
    const v = values || {}, changes = [], patch = {};
    if (!seat) return { changes, patch };
    const base = DEFAULT_SEATS.find(s => s.id === seat.id) || seat;
    const parked = [seat.status, base.status].find(s => s === "Hold" || s === "Benched");
    const lock = parked ? (parked === "Hold" ? "seat is on Hold" : "seat is Benched") : "";
    const add = (field, label, from, to, reason, value) => {
      changes.push({ field, label, from, to, allowed: !reason, reason: reason || "" });
      if (!reason) patch[field] = value;
    };

    if (!seat.fixed) {
      const model = typeof v.activeModel === "string" ? canonicalModelName(v.activeModel, models) : "";
      const minds = parseMinds(v.minds);
      const modelDiffers = !!model && nameKey(model) !== nameKey(seat.activeModel);
      const mindsDiffer = !!minds && minds.join() !== (seat.minds || []).join();
      const inCatalog = (models || MODEL_CATALOG).some(m => m.name === model);
      const modelBlock = allowed => lock || (!inCatalog ? "not in the model catalog"
        : !seatAllowsModel({ minds: allowed, writerGuard: seat.writerGuard }, model, models) ? "Mind not allowed on this seat" : "");
      let mindsBlock = "";
      if (mindsDiffer) {
        mindsBlock = seat.writerGuard ? "writer Mind is pinned" : lock;
        const next = modelDiffers && !modelBlock(minds) ? model : seat.activeModel;
        if (!mindsBlock && !modelFitsMinds(next, minds, models)) mindsBlock = "would rule out the current model";
      }
      if (modelDiffers) add("activeModel", "Model", seat.activeModel, model, modelBlock(mindsDiffer && !mindsBlock ? minds : seat.minds), model);
      const level = parseLevel(v.level);
      const lv = n => (n == null ? "unranked" : `L${n}`);
      if (level !== undefined && level !== (seat.level ?? null)) add("level", "Level", lv(seat.level), lv(level), lock, level);
      if (mindsDiffer) add("minds", "Minds", (seat.minds || []).join(" "), minds.join(" "), mindsBlock, JSON.stringify(minds));
      /* "Active" is what older versions called every seat that wasn't benched. */
      const status = typeof v.status === "string" ? v.status : "";
      if (status && status !== seat.status && !(status === "Active" && !parked)) {
        add("status", "Status", seat.status, status, lock || (status === "Benched" || status === "Hold" ? "" : "set this by hand in Edit rules"), status);
      }
    }
    const dash = patch.status ? false : parseBool(v.onDash);
    if (dash !== null && dash !== !!seat.onDash) {
      const inService = ["Core", "Active", "Owner"].includes(seat.status) && !parked;
      add("onDash", "On Dash", seat.onDash ? "on" : "off", dash ? "on" : "off", !dash || inService ? "" : lock || "On call seats stay off deck", dash);
    }
    return { changes, patch };
  }

  /* The same for an earlier edit to a catalog model. target is the model it applies to, if the catalog has it. */
  function modelPlan(modelId, values, models) {
    const v = values || {}, changes = [], patch = {}, list = models || MODEL_CATALOG;
    const target = list.find(m => m.id === modelId) || (v.name && list.find(m => nameKey(m.name) === nameKey(v.name))) || null;
    const own = MODEL_CATALOG.some(m => m.id === (target ? target.id : modelId));
    const labels = { name: "Name", shortName: "Short label", mind: "Mind", level: "Level", score: "Score", where: "Access", note: "Note" };
    const text = (f, x) => (x === "" ? "none" : f === "level" ? `L${x}` : String(x));
    const add = (field, label, from, to, reason, value) => {
      changes.push({ field, label, from, to, allowed: !reason, reason: reason || "" });
      if (!reason) patch[field] = value;
    };
    if (isRemoved(v)) {
      if (target) add("removed", "Catalog", "listed", "deleted", "", true);
      return { changes, patch, target };
    }
    const adds = !target && !own && !!v.name && !builtInModel(v.name);
    if (adds) add("name", "Catalog", "not listed", String(v.name), "", modelValue("name", v.name));
    for (const f of MODEL_FIELDS) {
      if (v[f] === undefined || (f === "name" && adds)) continue;
      const to = modelValue(f, v[f]), from = target ? modelValue(f, target[f]) : "";
      if ((to === "" && ["name", "shortName", "mind"].includes(f)) || (target && from === to)) continue;
      let reason = "";
      if (!target) reason = adds ? "" : "model is no longer in the catalog";
      else if (own && !MODEL_DETAILS.includes(f)) reason = "built-in name and Mind are fixed";
      else if (f === "name" && builtInModel(to)) reason = "that is a built-in model's name";
      else if (f === "name" && list.some(m => m !== target && nameKey(m.name) === nameKey(to))) reason = "another model uses that name";
      add(f, labels[f], target ? text(f, from) : "not listed", text(f, to), reason, to);
    }
    return { changes, patch, target };
  }

  const isRemoved = rec => [rec.removed, rec.deleted].some(v => v === true || v === "true");
  /* The id a saved model is listed under. A different model an older version saved under a built-in's id gets an
     id of its own, next to the built-in. */
  function modelKey(savedId, rec) {
    const name = isRemoved(rec) || rec.cleared ? "" : String(rec.name || "").trim();
    return name && !builtInModel(name) && (!savedId || builtInModel(savedId)) ? customModelId(name) : savedId;
  }

  function mergeState(records) {
    const items = inForce(records);
    const all = (Array.isArray(records) ? records : []).filter(r => r && typeof r.id === "string");
    const catalog = resolveCatalog(all, items);
    const models = catalog.models;
    const current = new Map();
    const stale = new Map();
    const logById = new Map();

    for (const rec of foldSeats(items)) {
      const seatId = seatIdOf(rec.id);
      if (rec.baseline === MODEL_BASELINE) current.set(seatId, { ...current.get(seatId), ...rec });
      else if (!stale.has(seatId) || (Number(rec.changedAt) || 0) > (Number(stale.get(seatId).changedAt) || 0)) stale.set(seatId, rec);
    }

    for (const rec of items) {
      if (!rec.id.startsWith("log:") && !rec.id.startsWith("change:")) continue;
      const id = rec.id.startsWith("change:") && rec.logId ? String(rec.logId) : rec.id;
      logById.set(id, {
        id,
        seatId: String(rec.seatId || ""),
        seatName: String(rec.seatName || rec.seatId || ""),
        fromModel: String(rec.fromModel || ""),
        toModel: String(rec.toModel || ""),
        note: String(rec.note || ""),
        at: Number.isFinite(Number(rec.at)) ? Number(rec.at) : 0
      });
    }
    const logs = [...logById.values()];

    let lastChangedAt = 0;
    const seats = DEFAULT_SEATS.map(base => {
      const seat = clone(base);
      const isCurrent = current.has(seat.id);
      const ov = current.get(seat.id) || stale.get(seat.id);
      if (ov) {
        /* From an older baseline only "hide from dash" counts, and only until the seat is edited in this one.
           hiddenBefore carries it into that edit (see seatEdit in roster.js). */
        const onDashVal = parseBool(ov.onDash);
        if (onDashVal === false || (isCurrent && onDashVal !== null)) seat.onDash = onDashVal;
        if (onDashVal === false && (!isCurrent || ov.hiddenBefore)) seat.hiddenBefore = true;

        if (isCurrent) {
          const level = parseLevel(ov.level);
          if (!seat.fixed && level !== undefined) seat.level = level;
          const minds = parseMinds(ov.minds);
          if (!seat.fixed && !seat.writerGuard && minds) seat.minds = minds;
          if (!seat.fixed && typeof ov.activeModel === "string" && ov.activeModel.trim()) {
            const cand = catalog.nameOf(ov.activeModel);
            if (!seat.writerGuard || seatAllowsModel(seat, cand, models)) {
              seat.activeModel = cand;
            }
          }
          if (!seat.fixed && typeof ov.status === "string" && STATUSES.includes(ov.status)) {
            seat.status = ov.status;
          }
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

    const conflicts = catalog.conflicts.concat(concurrentEdits(all, items, catalog))
      .sort((a, b) => b.savedAt - a.savedAt || (a.id < b.id ? -1 : 1));
    return { seats, models, logs, lastChangedAt, ignoredModels: catalog.ignored, kept: listKept(records), conflicts, hasEdits: items.length > 0 };
  }

  function selectOnDash(seats) {
    const list = Array.isArray(seats) ? seats : [];
    const sorted = list.slice().sort((a, b) => (a.num || 0) - (b.num || 0));
    const onDeck = sorted.filter(s => !!s.onDash);
    const totalActive = sorted.filter(s => s.status !== "Benched" && s.status !== "Hold").length;
    const totalCore = sorted.filter(s => s.status === "Core").length;
    const totalOnCall = sorted.filter(s => s.status === "On call").length;
    const totalHold = sorted.filter(s => s.status === "Hold").length;
    const totalBenched = sorted.filter(s => s.status === "Benched").length;
    return {
      seats: onDeck,
      totalOnDash: onDeck.length,
      totalActive,
      totalCore,
      totalOnCall,
      totalHold,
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
        writerGuard: !!seat.writerGuard,
        roleCard: !!seat.roleCard,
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
      modelBaseline: MODEL_BASELINE,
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
      })),
      /* Set aside, not in use: Import puts these back under Earlier edits. */
      earlierEdits: exportKept((s.kept || []).concat(s.conflicts || []))
    };
  }
  const exportKept = kept => (kept || []).map(k => ({
    id: k.id, seatId: k.seatId, savedAt: k.savedAt ? new Date(k.savedAt).toISOString() : null, values: k.values
  }));

  function formatOnDeckMarkdown(state, now) {
    const data = buildOnDeckExport(state, now);
    const datePart = data.exportedAt.slice(0, 10);
    const taggedStatuses = new Set(["Benched", "Hold", "On call"]);
    const lines = [
      `# Lower Education — On Deck (${datePart})`,
      "",
      "| Seat | Room | Lvl | Mind | Active Model |",
      "|---|---|---:|---|---|"
    ];
    for (const s of data.onDeck) {
      const lv = s.level != null ? `L${s.level}` : "—";
      const minds = s.minds && s.minds.length ? s.minds.join(" ") : "—";
      const tag = taggedStatuses.has(s.status) ? ` (${s.status})` : s.trial ? " (Trial)" : "";
      lines.push(`| ${s.name}${tag} | ${s.room} | ${lv} | ${minds} | ${s.activeModel} |`);
    }
    const others = data.allSeats.filter(s => !s.onDash && !s.fixed);
    if (others.length) {
      const summary = others.map(s => {
        const prefix = taggedStatuses.has(s.status) ? `${s.status}, ` : s.helper ? "Helper, " : "";
        return `${s.name} (${prefix}${s.activeModel})`;
      }).join(", ");
      lines.push("", `Off dash / benched: ${summary}.`);
    }
    lines.push("", `_Baseline: ${data.baselineDate}. Active model choices from S2G Roster (live Hermes configs update separately)._`);
    return lines.join("\n");
  }

  return {
    BASELINE_DATE,
    BASELINE_NOTE,
    MODEL_BASELINE,
    STATUSES,
    MIND_ORDER,
    MIND_META,
    ROOMS,
    MODEL_LEVEL_SUMMARY,
    MODEL_CATALOG,
    IDENTITY_FIELDS,
    DESCRIPTIVE_FIELDS,
    DEFAULT_SEATS,
    BASELINE_HISTORY,
    OPEN_ITEMS,
    slugify,
    nameKey,
    builtInModel,
    customModelId,
    seatRecordId,
    boardRecords,
    nextSeq,
    stampRecords,
    resetCovers,
    stillReset,
    keepStale,
    keptFromBackup,
    listKept,
    exportKept,
    reapplyPlan,
    modelPlan,
    modelValue,
    MODEL_FIELDS,
    canonicalModelName,
    modelByName,
    eligibleModels,
    modelFitsMinds,
    seatAllowsModel,
    normalizeMinds,
    mergeState,
    selectOnDash,
    buildOnDeckExport,
    formatOnDeckMarkdown
  };
});
