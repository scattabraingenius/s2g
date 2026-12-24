/* Randomized test of the roster page on two or three devices sharing one simulated account, sometimes with the
   deployed version open as well. Each run is a random sequence of adds, renames, edits, assignments, rule changes,
   deletes, undos, resets, exports, imports, reapplied edits, reloads, and going offline and back, through the page's own
   controls. Names come from a small set, so equal and nearly equal ones are common, and half
   of the adds use a name that a rename or delete has just freed.
   After every step the devices online must agree, and every value ever saved must be in use, listed under Earlier
   edits, or replaced, deleted, reset or undone by someone who had seen it. Models are told apart by id throughout.
   At the end a fresh device must agree, and the export must restore into an empty account.
   Run: node tests/roster-fuzz-browser.test.cjs     FUZZ_SEED, FUZZ_RUNS and FUZZ_STEPS change the size.
   A failure prints its seed and steps. */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createBackend, serveRepo, browserPath } = require("./helpers/fake-firebase.cjs");
const Sync = require("../sync/list-sync.js");
const M = require("../roster/roster-model.js");

const SEED = Number(process.env.FUZZ_SEED || 1223), RUNS = Number(process.env.FUZZ_RUNS || 12), STEPS = Number(process.env.FUZZ_STEPS || 45);
const ROOT = path.join(__dirname, "..");
const OLD_COMMIT = "24ede27e721cc847444a2496115c628518c7dc36"; // the deployed version
const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const gate = fs.readFileSync(path.join(ROOT, "sync/owner-board.js"), "utf8").replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);
const oldFile = name => execFileSync("git", ["show", `${OLD_COMMIT}:roster/${name}`], { cwd: ROOT, encoding: "utf8" });
const OLD = { "": ["text/html", "index.html"], "roster.css": ["text/css", "roster.css"], "roster-model.js": ["application/javascript", "roster-model.js"], "roster.js": ["application/javascript", "roster.js"] };
for (const k of Object.keys(OLD)) OLD[k] = [OLD[k][0], oldFile(OLD[k][1])];
const NAMES = ["QA Test", "QA Next", "qa-test", "QA  Test!", "QA 2.1", "QA 2-1", "QA 21", "Zed", "Zed (2)", "Gemini Neon", "neon"];
const SEATS = ["jig", "ledger", "talkback"], FIELDS = ["name", "shortName", "mind", "level", "score", "where", "note"];
const MINDS = { A: "A", O: "O", G: "G", Custom: "Custom" };

/* Runs in the page: each call is one user action, with the export before and after it. */
function hooks() {
  URL.createObjectURL = b => { window.__blob = b; return "blob:x"; };
  URL.revokeObjectURL = () => {};
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (!this.download) click.call(this); };
  const later = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...a) => (ms === 9000 || ms === 4500 ? 0 : later(fn, ms, ...a));   // toasts stay up
  const $ = s => document.querySelector(s), toast = () => ($("#toast").hidden ? "" : $("#toast").textContent.replace(/Undo$/, ""));
  /* Export without its own toast, which would replace the one with Undo. */
  const out = async () => { const t = $("#toast"); t.id = ""; $("#export-json-btn").click(); t.id = "toast"; const x = JSON.parse(await window.__blob.text()); delete x.exportedAt; return x; };
  const set = (el, v) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
  const rules = () => { if (!$("[data-rule-level]")) $("#edit-rules-btn").click(); };
  const acts = {
    add(v) {
      for (const [f, id] of [["name", "nm-name"], ["mind", "nm-mind"], ["level", "nm-level"], ["score", "nm-score"], ["note", "nm-note"]]) if (v[f] !== undefined) $("#" + id).value = v[f];
      $("#add-model-form button[type=submit]").click();
      const kept = $("#nm-name").value === v.name;
      if (kept) $("#add-model-form").reset();
      return { kept };
    },
    edit({ id, fields }) {
      $(`[data-act="edit-model"][data-model-id="${id}"]`).click();
      for (const [f, v] of Object.entries(fields)) set($(`[data-me="${f}"]`), v);
      $('[data-act="save-model"]').click();
      const open = $('[data-me="name"]'), kept = !!open && Object.entries(fields).every(([f, v]) => $(`[data-me="${f}"]`).value === v);
      if (open) $('[data-act="cancel-model-edit"]').click();
      return { kept };
    },
    remove({ id }) { $(`[data-act="delete-model"][data-model-id="${id}"]`).click(); },
    assign({ seat, id }) {
      const sel = $(`select.model-select[data-seat="${seat}"]`), opt = [...sel.options].find(o => o.dataset.modelId === id);
      if (!opt || opt.selected) return { skipped: true };
      opt.selected = true;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      $(`#seat-${seat} button[data-act="change-model"]`).click();
    },
    level({ seat, level }) { rules(); set($(`[data-rule-level="${seat}"]`), level); },
    status({ seat, status }) { rules(); set($(`[data-rule-status="${seat}"]`), status); },
    dash({ seat }) { $(`#seat-${seat} button[data-act="toggle-dash"]`).click(); },
    mind({ seat, mind }) { rules(); $(`[data-seat="${seat}"][data-rule-mind="${mind}"]`).click(); },
    reset() { $("#reset-btn").click(); },
    undo() { $("#toast-undo-btn").click(); },
    reapply({ id }) { if (!$(".kept-item")) $('[data-kept-act="view"]').click(); const b = [...document.querySelectorAll('[data-kept-act="reapply"]')].find(x => x.dataset.keptId === id); if (!b) return { skipped: true }; b.click(); }
  };
  window.__fuzz = {
    out,
    look: async () => ({ out: await out(), sync: $("#sync-text").textContent.trim(), notice: $("#kept-notice").hidden ? "" : $("#kept-notice").textContent,
      reapply: [...document.querySelectorAll("[data-kept-act=reapply]")].map(b => b.dataset.keptId) }),
    act: async (name, arg) => {
      const before = await out();
      const res = acts[name](arg) || {};
      return { before, after: await out(), toast: toast(), canUndo: !$("#toast").hidden && !!$("#toast-undo-btn"), ...res };
    },
    toast, canUndo: () => !$("#toast").hidden && !!$("#toast-undo-btn")
  };
}

(async () => {
  const server = await serveRepo(), browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const counts = {};
  let checks = 0;
  async function device(fb, { old = false, skew = 0 } = {}) {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    await fb.install(ctx, { user: OWNER });
    await ctx.addInitScript(o => { window.__initialUser = { ...o, reload: async () => {} }; }, OWNER);
    await ctx.addInitScript(n => { const now = Date.now.bind(Date); Date.now = () => now() + n; }, skew);
    if (!old) await ctx.addInitScript(hooks);
    await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
    if (old) await ctx.route(/\/roster\/(?:roster\.css|roster-model\.js|roster\.js)?(?:\?.*)?$/, r => {
      const [contentType, body] = OLD[new URL(r.request().url()).pathname.split("/").pop()];
      return r.fulfill({ contentType, body });
    });
    const page = await ctx.newPage(), errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", e => errors.push(String(e)));
    fb.track(page);
    const open = async () => { await page.goto(server.url + "roster/"); await page.waitForSelector("#seat-jig"); };
    await open();
    return { page, open, old, online: true, known: new Set(), last: null, look: () => page.evaluate(() => window.__fuzz.look()),
      close: async () => { assert.deepEqual(errors, [], "page errors"); await ctx.close(); } };
  }
  const raw = (m, f) => (f === "name" ? m.savedName || m.name : f === "shortName" ? m.savedShort || m.shortName : m[f] ?? "");
  const custom = x => x.models.filter(m => m.custom && !M.builtInModel(m.id));
  const refOf = s => s.activeModelId || M.builtInModel(s.activeModel)?.id || s.activeModel;
  /* What an import or a reapplied edit really changed. */
  function changed(a, b) {
    const list = [];
    for (const m of b.models) {
      const was = a.models.find(x => x.id === m.id);
      for (const f of FIELDS) if (!was || raw(was, f) !== raw(m, f)) list.push({ kind: "field", key: m.id, f, v: raw(m, f) });
    }
    for (const m of a.models) if (!b.models.some(x => x.id === m.id)) list.push({ kind: "delete", key: m.id });
    for (const s of b.allSeats) {
      const was = a.allSeats.find(x => x.id === s.id);
      if (refOf(was) !== refOf(s)) list.push({ kind: "seat", key: s.id, f: "activeModel", v: refOf(s) });
      for (const f of ["level", "status", "onDash"]) if (was[f] !== s[f]) list.push({ kind: "seat", key: s.id, f, v: s[f] });
      if (was.minds.join() !== s.minds.join()) list.push({ kind: "seat", key: s.id, f: "minds", v: s.minds.join() });
    }
    return list;
  }

  async function run(seed) {
    let n = seed >>> 0;
    const rnd = k => { n = (n + 0x6d2b79f5) >>> 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) % k; };
    const pick = list => list[rnd(list.length)], steps = [], fb = createBackend(), devs = [], actions = [], files = [], freed = [], account = new Set();
    let old = null, serial = 0;
    try {
      for (let i = 0, c = 2 + rnd(2); i < c; i++) devs.push(await device(fb, { skew: pick([0, 300000, -300000]) }));
      if (rnd(3) === 0) old = await device(fb, { old: true });

      /* Everything this device knows about must still be there. */
      function check(d, look) {
        const x = look.out, K = [...d.known].map(i => actions[i]), dead = new Set(K.filter(a => a.kind === "undo").map(a => a.of));
        const live = K.filter(a => a.kind !== "undo" && !dead.has(a.group)), byId = new Map(x.models.map(m => [m.id, m])), off = new Map(x.deletedModels.map(m => [m.id, m]));
        const over = s => live.some(t => t !== s && t.group !== s.group && t.seen.has(s.i) && (t.kind === "reset"
          || (s.kind === "seat" ? t.kind === "seat" && t.key === s.key && t.f === s.f
            : s.kind === "delete" ? t.kind === "field" && t.key === s.key
              : t.key === s.key && (t.kind === "delete" || (t.kind === "field" && t.f === s.f)))));
        const listed = (id, f, v) => x.earlierEdits.some(e => e.seatId === id && (f === "activeModel" ? [e.values.modelId, M.builtInModel(e.values.activeModel || "")?.id].includes(v)
          : f === "minds" ? e.values.minds !== undefined && JSON.parse(e.values.minds).join() === v : e.values[f] === v));
        for (const s of live) {
          if (s.kind === "reset" || over(s)) continue;
          checks++;
          const what = `saved value lost: ${JSON.stringify({ ...s, seen: undefined })}`;
          if (s.kind === "seat") {
            const seat = x.allSeats.find(q => q.id === s.key), now = s.f === "activeModel" ? refOf(seat) : s.f === "minds" ? seat.minds.join() : seat[s.f];
            assert.ok(now === s.v || listed(s.key, s.f, s.v), `${what}; the seat has ${now}`);
          } else if (s.kind === "delete") {
            assert.ok(!byId.has(s.key) || listed(`model:${s.key}`, "removed", true), `${what}: delete neither applied nor listed`);
          } else {
            const m = byId.get(s.key) || off.get(s.key);
            assert.ok((m && raw(m, s.f) === s.v) || listed(`model:${s.key}`, s.f, s.v), `${what}; the model has ${m && raw(m, s.f)}`);
          }
        }
        const names = x.models.concat(x.deletedModels).map(m => M.nameKey(m.name));
        assert.equal(new Set(names).size, names.length, `two models are shown under one name: ${names}`);
        for (const s of x.allSeats) {
          if (s.activeModelId) assert.equal((byId.get(s.activeModelId) || off.get(s.activeModelId) || {}).name, s.activeModel, `${s.id} names the model it is on`);
          if (s.writerGuard) assert.ok(!s.activeModelId && !s.needsChoice && s.minds.includes(M.builtInModel(s.activeModel).mind), `writer ${s.id}`);
          else if (!M.DEFAULT_SEATS.find(q => q.id === s.id).fixed && !s.minds.includes(s.activeModelMind)) assert.ok(s.needsChoice && look.notice.includes(`${s.name} is set to ${s.activeModel}`), `${s.id} is outside its Minds without a notice`);
        }
        for (const m of x.models) if (m.savedName) assert.ok(look.notice.includes(m.name), `${m.name} has no notice`);
      }
      /* The export of whatever the account holds now. */
      const board = () => {
        const recs = Sync.recordsOf(fb.read(Sync.pathFor("roster") + OWNER.uid), "Roster");
        const x = JSON.parse(JSON.stringify(M.buildOnDeckExport(M.mergeState(M.boardRecords(Sync.items(recs), Sync.deletedItems(recs))), 0)));
        delete x.exportedAt;
        return x;
      };
      async function settle() {
        const on = devs.filter(d => d.online), end = Date.now() + 8000;
        for (;;) {
          const looks = await Promise.all(on.map(d => d.look()));
          if (looks.every(l => l.sync === "Synced") && looks.every(l => JSON.stringify(l.out) === JSON.stringify(board()))) {
            for (const d of on) for (const i of d.known) account.add(i);
            on.forEach((d, i) => { d.known = new Set(account); check(d, looks[i]); });
            break;
          }
          if (Date.now() > end) { assert.deepEqual(looks.map(l => l.sync), looks.map(() => "Synced")); assert.deepEqual(looks.map(l => l.out), looks.map(board), "a device disagrees with the account"); }
          await new Promise(r => setTimeout(r, 30));
        }
        for (const d of devs) if (!d.online) check(d, await d.look());
      }
      function record(d, list) {
        const group = ++serial, seen = new Set(d.known);
        for (const a of list) { a.i = actions.length; a.group = group; a.seen = seen; actions.push(a); }
        for (const a of list) d.known.add(a.i);
        return group;
      }

      for (let step = 0; step < STEPS; step++) {
        const d = pick(devs), x = (await d.look()).out, mine = custom(x);
        const op = pick(["add", "add", "edit", "edit", "rename", "rename", "assign", "assign", "remove", "undo", "undo", "undo", "reset", "level", "status", "dash", "mind", "mind", "net", "net", "net", "reload", "file", "import", "reapply", ...(old ? ["old", "old"] : [])]);
        const act = async (name, arg) => { steps.push(`${devs.indexOf(d)}${d.online ? "" : " offline"} ${name} ${JSON.stringify(arg || {})}`); const r = await d.page.evaluate(([a, b]) => window.__fuzz.act(a, b), [name, arg || {}]); steps[steps.length - 1] += ` -> ${r.toast}`; counts[name] = (counts[name] || 0) + 1; return r; };
        const saved = (r, list) => { const g = record(d, list); d.last = r.canUndo ? { group: g, toast: r.toast } : null; };
        if (op === "add") {
          const v = { name: freed.length && rnd(2) ? pick(freed) : pick(NAMES), mind: pick(Object.keys(MINDS)), level: String(1 + rnd(5)), score: String(rnd(101)), note: `note ${++serial}` };
          const r = await act("add", v), m = r.after.models.find(q => q.note === v.note);
          if (/^Added/.test(r.toast)) {
            assert.ok(m && !r.before.models.some(q => q.id === m.id) && !r.before.deletedModels.some(q => q.id === m.id), "a new model has an id of its own");
            assert.deepEqual(r.after.models.filter(q => q.id !== m.id), r.before.models, "adding a model changes no other");
            assert.deepEqual(r.after.allSeats.map(refOf), r.before.allSeats.map(refOf), "adding a model moves no seat");
            saved(r, FIELDS.map(f => ({ kind: "field", key: m.id, f, v: raw(m, f) })));
          } else if (/^Restored/.test(r.toast)) saved(r, changed(r.before, r.after));
          else { assert.ok(r.kept, `refused, and the form keeps the name: ${r.toast}`); assert.deepEqual(r.after, r.before, "a refused add saves nothing"); d.last = null; }
        } else if (op === "edit" || op === "rename") {
          const m = op === "rename" || rnd(3) ? pick(mine) : pick(x.models);
          if (!m) continue;
          const fields = op === "rename" ? { name: pick(NAMES) } : pick([{ note: `note ${++serial}` }, { score: String(rnd(101)) }, { note: `note ${++serial}`, level: String(1 + rnd(5)) }, ...(mine.includes(m) ? [{ mind: pick(Object.keys(MINDS)) }, { shortName: pick(NAMES) }, { shortName: pick(NAMES) }] : [])]);
          const r = await act("edit", { id: m.id, fields }), list = changed(r.before, r.after).filter(c => c.kind === "field" && c.key === m.id);
          assert.deepEqual(r.after.allSeats.map(refOf), r.before.allSeats.map(refOf), "editing a model moves no seat");
          if (/^Saved/.test(r.toast)) {
            if (fields.name && fields.name !== raw(m, "name")) freed.push(raw(m, "name"));
            for (const [f, v] of Object.entries(fields)) assert.equal(String(raw(r.after.models.find(q => q.id === m.id), f)), v, `${f} saved`);
            saved(r, list);
          } else { assert.deepEqual(r.after, r.before, "a refused edit saves nothing"); assert.ok(r.kept || /^No changes/.test(r.toast), `refused, and the row keeps what was typed: ${r.toast}`); d.last = null; }
        } else if (op === "remove") {
          const m = rnd(4) ? pick(mine) : pick(x.models);
          if (!m) continue;
          const r = await act("remove", { id: m.id });
          assert.deepEqual(r.after.allSeats.map(refOf), r.before.allSeats.map(refOf), "deleting a model moves no seat");
          if (mine.includes(m)) freed.push(raw(m, "name"));
          saved(r, [{ kind: "delete", key: m.id }]);
        } else if (op === "assign") {
          const m = rnd(4) ? pick(mine) : pick(x.models), seat = pick(SEATS);
          if (!m) continue;
          const r = await act("assign", { seat, id: m.id });
          if (r.skipped) continue;
          assert.equal(refOf(r.after.allSeats.find(s => s.id === seat)), m.id, "the seat is on the chosen model");
          saved(r, [{ kind: "seat", key: seat, f: "activeModel", v: m.id }]);
        } else if (["level", "mind", "status", "dash"].includes(op)) {
          const seat = pick(SEATS);
          const r = await act(op, { seat, level: String(1 + rnd(5)), mind: pick(["A", "O", "G", "Custom"]), status: pick(["Core", "On call"]) }), list = changed(r.before, r.after);
          /* Choosing the level or status it already has is still a choice, and settles a conflict over it. */
          if ((op === "level" || op === "status") && !list.some(c => c.f === op)) list.push({ kind: "seat", key: seat, f: op, v: r.after.allSeats.find(s => s.id === seat)[op] });
          if (list.length) saved(r, list); else d.last = null;
        } else if (op === "reset") {
          if (rnd(2)) continue;
          saved(await act("reset"), [{ kind: "reset" }]);
        } else if (op === "undo") {
          if (!d.last || (await d.page.evaluate(() => (window.__fuzz.canUndo() ? window.__fuzz.toast() : ""))) !== d.last.toast) { d.last = null; continue; }
          await act("undo");
          record(d, [{ kind: "undo", of: d.last.group }]);
          d.last = null;
        } else if (op === "reapply") {
          const e = pick(x.earlierEdits);
          if (!e) continue;
          const r = await act("reapply", { id: e.id });
          if (!r.skipped) saved(r, changed(r.before, r.after));
        } else if (op === "net") {
          d.online = !d.online;
          steps.push(`${devs.indexOf(d)} ${d.online ? "online" : "offline"}`);
          await d.page.evaluate(v => window.__fake.setOnline(v), d.online);
        } else if (op === "reload") {
          steps.push(`${devs.indexOf(d)} reload`);
          await d.open();
          d.online = true; d.last = null;
        } else if (op === "file") {
          files.push(x);
          steps.push(`${devs.indexOf(d)} export #${files.length - 1}`);
        } else if (op === "import") {
          if (!files.length) continue;
          const i = rnd(files.length), file = files[i];
          await d.page.evaluate(() => { document.querySelector("#toast").textContent = ""; });
          const before = (await d.look()).out;
          await d.page.setInputFiles("#import-file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
          await d.page.waitForFunction(() => /Imported/.test(document.querySelector("#toast").textContent));
          const after = (await d.look()).out, toast = await d.page.evaluate(() => window.__fuzz.toast()), canUndo = await d.page.evaluate(() => window.__fuzz.canUndo());
          steps.push(`${devs.indexOf(d)}${d.online ? "" : " offline"} import #${i} -> ${toast}`);
          counts.import = (counts.import || 0) + 1;
          for (const m of custom(file)) {
            const now = after.models.find(q => q.id === m.id);
            for (const f of FIELDS) assert.ok((now && [raw(now, f), now[f] ?? ""].some(v => [raw(m, f), m[f] ?? ""].includes(v))) || after.earlierEdits.some(e => e.seatId === `model:${m.id}` && e.values[f] === (m[f] ?? "")), `imported ${m.name} ${f} is in use or listed`);
          }
          for (const s of file.allSeats) if (refOf(after.allSeats.find(q => q.id === s.id)) !== refOf(s)) assert.match(toast, new RegExp(`kept current model for [^·]*${s.name}`), `${s.id} is on the file's model, or the message says why not`);
          saved({ canUndo, toast }, changed(before, after));
        } else if (op === "old") {
          const p = old.page, kind = pick(["add", "edit", "reset", "undo"]);
          steps.push(`old ${kind}`);
          counts[`older version: ${kind}`] = (counts[`older version: ${kind}`] || 0) + 1;
          await p.evaluate(([k, name, note]) => {
            const $ = s => document.querySelector(s);
            if (k === "add") { $("#nm-name").value = name; $("#nm-note").value = note; $("#add-model-form button[type=submit]").click(); }
            if (k === "edit") { const b = [...document.querySelectorAll('[data-act="edit-model"]')].find(q => /^(qa|zed)/.test(q.dataset.modelId)); if (b) { b.click(); $('[data-me="note"]').value = note; $('[data-act="save-model"]').click(); } }
            if (k === "reset") $("#reset-btn").click();
            if (k === "undo" && $("#toast-undo-btn") && !$("#toast").hidden) $("#toast-undo-btn").click();
          }, [kind, pick(NAMES), `old note ${++serial}`]);
          await p.waitForFunction(() => document.querySelector("#sync-text").textContent.trim() === "Synced");
        }
        await settle();
      }

      for (const d of devs) if (!d.online) { d.online = true; steps.push(`${devs.indexOf(d)} online`); await d.page.evaluate(() => window.__fake.setOnline(true)); }
      const fresh = await device(fb);
      devs.push(fresh);
      steps.push("fresh device");
      await settle();

      steps.push("restore into an empty account");
      const want = (await fresh.look()).out, empty = await device(createBackend());
      devs.push(empty);
      empty.online = false;
      await empty.page.setInputFiles("#import-file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(want)) });
      await empty.page.waitForFunction(() => /Imported/.test(document.querySelector("#toast").textContent));
      const got = (await empty.look()).out;
      /* Deleted models are compared by saved name: the export leaves out the ones no seat uses, so the "(deleted)"
         that told two of them apart may no longer be needed. */
      const models = q => custom(q).concat(q.deletedModels).map(m => [m.id, ...FIELDS.map(f => (m.deleted ? raw(m, f) : m[f] ?? ""))]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
      assert.deepEqual(models(got), models(want), "restored models");
      assert.deepEqual(got.models.filter(m => M.builtInModel(m.id)).map(m => [m.id, m.level, m.score, m.where, m.note]).filter(m => want.models.some(q => q.id === m[0])),
        want.models.filter(m => M.builtInModel(m.id)).map(m => [m.id, m.level, m.score, m.where, m.note]), "restored built-in details");
      const seats = q => q.allSeats.map(s => [s.id, raw(q.deletedModels.find(m => m.id === s.activeModelId) || { name: s.activeModel }, "name"), s.activeModelId, s.level, s.minds, s.status, s.onDash, s.needsChoice]);
      assert.deepEqual(seats(got), seats(want), "restored seats");
      const edits = q => q.earlierEdits.map(e => JSON.stringify([e.seatId, Object.entries(e.values).sort()]));
      for (const e of edits(want)) assert.ok(edits(got).includes(e), `Earlier edits restored: ${e}`);
      for (const d of devs.concat(old || [])) await d.close();
    } catch (e) {
      e.message = `run ${seed}: ${e.message}\nsteps:\n${steps.join("\n")}`;
      throw e;
    }
  }

  let failed = 0;
  try {
    for (let i = 0; i < RUNS; i++) {
      try { await run(SEED + i); } catch (e) { failed++; console.log("FAIL", String(e.message).slice(0, 6000)); if (!process.env.FUZZ_ALL) break; }
    }
  } finally { await browser.close(); server.close(); }
  console.log(`${failed ? "FAIL" : "PASS"}: ${RUNS} random runs from seed ${SEED}, ${STEPS} steps each, ${checks} saved values checked. Actions: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  process.exit(failed ? 1 : 0);
})();
