/* Unit tests for roster/roster-model.js and dash/roster-card.js.
   Run: node --test tests/roster-model.test.cjs */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../roster/roster-model.js");
const RC = require("../dash/roster-card.js");

test("Baseline has 15 seats with Cue=A and MisChief=O Mind fix", () => {
  assert.equal(M.DEFAULT_SEATS.length, 15);
  assert.equal(M.MODEL_CATALOG.length, 14);
  const cue = M.DEFAULT_SEATS.find(s => s.id === "cue");
  const mischief = M.DEFAULT_SEATS.find(s => s.id === "mischief");
  assert.deepEqual(cue.minds, ["A"]);
  assert.equal(cue.activeModel, "Opus 5.6");
  assert.equal(cue.writerGuard, true);
  assert.deepEqual(mischief.minds, ["O"]);
  assert.equal(mischief.activeModel, "GPT Astra 6.3");
  assert.equal(mischief.writerGuard, true);
  const scatta = M.DEFAULT_SEATS.find(s => s.id === "scatta");
  assert.equal(scatta.fixed, true);
  assert.equal(scatta.onDash, false);
  // 8 uploaded logos mapped
  for (const id of ["scatta", "switchboard", "talkback", "cue", "receipts", "tripwire", "jig", "roadies"]) {
    assert.equal(M.DEFAULT_SEATS.find(s => s.id === id).logo, `logos/${id}.png`);
  }
});

test("modelFitsMinds vets imported models against allowed Minds", () => {
  assert.equal(M.modelFitsMinds("Opus 5.6", ["A"], M.MODEL_CATALOG), true);
  assert.equal(M.modelFitsMinds("GPT Astra 6.3", ["A"], M.MODEL_CATALOG), false);
  assert.equal(M.modelFitsMinds("Gemini Neon", ["A", "O", "G"], M.MODEL_CATALOG), true);
  assert.equal(M.modelFitsMinds("Mystery Model", ["A"], M.MODEL_CATALOG), false);
  assert.equal(M.modelFitsMinds("Mystery Model", ["Custom"], M.MODEL_CATALOG), true);
  assert.equal(M.modelFitsMinds("", ["A"], M.MODEL_CATALOG), false);
});

test("eligibleModels enforces allowed Mind strictly and groups primary vs step-down", () => {
  const cue = M.DEFAULT_SEATS.find(s => s.id === "cue");
  const cueElig = M.eligibleModels(cue, M.MODEL_CATALOG);
  assert.ok(cueElig.all.every(m => m.mind === "A"));
  assert.deepEqual(cueElig.primary.map(m => m.name), ["Opus 5.6"]);
  assert.deepEqual(cueElig.stepDown.map(m => m.name), ["Sonnet 5.6", "Haiku 5.5"]);

  const mischief = M.DEFAULT_SEATS.find(s => s.id === "mischief");
  const miscElig = M.eligibleModels(mischief, M.MODEL_CATALOG);
  assert.ok(miscElig.all.every(m => m.mind === "O"));
  assert.deepEqual(miscElig.primary.map(m => m.name), ["GPT Astra 6.3", "GPT Sol 6.2"]);
  assert.deepEqual(miscElig.stepDown.map(m => m.name), ["GPT Terra 6.1", "GPT Luna 6"]);

  const cold = M.DEFAULT_SEATS.find(s => s.id === "cold-read");
  const coldElig = M.eligibleModels(cold, M.MODEL_CATALOG);
  assert.ok(coldElig.all.every(m => m.mind === "G"));
  assert.deepEqual(coldElig.primary.map(m => m.name), ["Gemini Neon", "Gemini Carbon", "Gemini Helium"]);
  assert.deepEqual(coldElig.stepDown.map(m => m.name), ["Gemini Hydrogen"]);

  const sb = M.DEFAULT_SEATS.find(s => s.id === "switchboard");
  const sbElig = M.eligibleModels(sb, M.MODEL_CATALOG);
  assert.ok(sbElig.all.every(m => ["A", "O", "G"].includes(m.mind)));
  assert.deepEqual(sbElig.primary.map(m => m.name), ["GPT Astra 6.3", "Gemini Neon", "Opus 5.6", "GPT Sol 6.2"]);

  const roadies = M.DEFAULT_SEATS.find(s => s.id === "roadies");
  const roadElig = M.eligibleModels(roadies, M.MODEL_CATALOG);
  assert.deepEqual(roadElig.primary.map(m => m.name), ["Haiku 5.5", "GPT Luna 6"]);
  assert.ok(roadElig.stepDown.some(m => m.name === "Sonnet 5.6"));

  const scatta = M.DEFAULT_SEATS.find(s => s.id === "scatta");
  assert.deepEqual(M.eligibleModels(scatta, M.MODEL_CATALOG).all, []);
});

test("canonicalModelName resolves spreadsheet short aliases", () => {
  assert.equal(M.canonicalModelName("Astra 6.3", M.MODEL_CATALOG), "GPT Astra 6.3");
  assert.equal(M.canonicalModelName("Sol 6.2", M.MODEL_CATALOG), "GPT Sol 6.2");
  assert.equal(M.canonicalModelName("Opus 5.6", M.MODEL_CATALOG), "Opus 5.6");
});

test("mergeState applies seat overrides, custom models, edits, deletions, and log sorting", () => {
  const B = 1766160000000, tag = M.MODEL_BASELINE;
  const state = M.mergeState([
    { id: "seat:switchboard", activeModel: "GPT Sol 6.2", onDash: false, changedAt: B + 2000, baseline: tag },
    { id: "seat:radar", onDash: true, status: "Active", changedAt: B + 3000, baseline: tag },
    { id: "model:gemini-nova", name: "Gemini Nova", mind: "G", level: 5, score: 62, where: "Antigravity" },
    { id: "model:opus-5-6", name: "Opus 5.6", shortName: "Opus 5.6", mind: "A", level: 5, score: 60, where: "Claude", note: "Scored!" },
    { id: "model:gpt-luna-6", name: "GPT Luna 6", deleted: true },
    { id: "log:1", seatId: "switchboard", seatName: "Switchboard", fromModel: "GPT Astra 6.3", toModel: "GPT Sol 6.2", at: B + 2000 },
    { id: "log:2", seatId: "radar", seatName: "Radar", fromModel: "OpenRouter Auto", toModel: "DeepSeek V4.1 Flash", at: B + 3500 }
  ]);
  const sb = state.seats.find(s => s.id === "switchboard");
  assert.equal(sb.activeModel, "GPT Sol 6.2");
  assert.equal(sb.onDash, false);
  const radar = state.seats.find(s => s.id === "radar");
  assert.equal(radar.onDash, true);
  assert.equal(radar.status, "Active");
  assert.ok(state.models.some(m => m.name === "Gemini Nova" && m.custom === true));
  const opus = state.models.find(m => m.id === "opus-5-6");
  assert.equal(opus.score, 60);
  assert.equal(opus.note, "Scored!");
  assert.ok(!state.models.some(m => m.id === "gpt-luna-6"), "deleted baseline model must be excluded");
  assert.equal(state.logs[0].id, "log:2");
  assert.equal(state.lastChangedAt, B + 3500);
});

test("Live-config baseline: Dec 21 active models (Opus 5.6), and pre-baseline model snapshots are ignored", () => {
  const live = { switchboard: "GPT Astra 6.3", talkback: "Opus 5.6", cue: "Opus 5.6", mischief: "GPT Astra 6.3", receipts: "Opus 5.6",
    tripwire: "Opus 5.6", ledger: "Opus 5.6", jig: "Opus 5.6", needle: "GPT Astra 6.3", "cold-read": "Gemini Neon",
    customs: "DeepSeek V4.1 Flash", radar: "OpenRouter Auto", unc: "DeepSeek V4.1 Flash Uncensored", roadies: "Haiku 5.5" };
  for (const [id, model] of Object.entries(live)) assert.equal(M.DEFAULT_SEATS.find(s => s.id === id).activeModel, model, id);
  assert.equal(M.MODEL_BASELINE, "live-2026-12-21");
  const state = M.mergeState([
    { id: "seat:talkback", activeModel: "GPT Astra 6.3", onDash: false, changedAt: 1766160000000 },          // pre-tag toggle snapshot
    { id: "seat:tripwire", activeModel: "Opus 5.5", changedAt: 1766160000000, baseline: "live-2026-12-19b" }, // older refresh
    { id: "seat:jig", activeModel: "GPT Sol 6.2", changedAt: 1766160000000, baseline: M.MODEL_BASELINE }      // real change on this baseline
  ]);
  assert.equal(state.seats.find(s => s.id === "tripwire").activeModel, "Opus 5.6");
  const tb = state.seats.find(s => s.id === "talkback");
  assert.equal(tb.activeModel, "Opus 5.6", "stale snapshot must not override the refreshed baseline");
  assert.equal(tb.onDash, false, "the rest of the old record still applies");
  assert.equal(state.seats.find(s => s.id === "jig").activeModel, "GPT Sol 6.2");
  const cold = M.DEFAULT_SEATS.find(s => s.id === "cold-read");
  assert.equal(cold.role, "Default runner · Outside reader");
});

test("selectOnDash defaults exclude Scatta, Radar, Unc, and Roadies", () => {
  const sel = M.selectOnDash(M.DEFAULT_SEATS);
  const ids = sel.seats.map(s => s.id);
  assert.equal(sel.totalOnDash, 11);
  assert.equal(sel.totalBenched, 2);
  assert.equal(sel.hiddenCount, 4);
  for (const off of ["scatta", "radar", "unc", "roadies"]) assert.ok(!ids.includes(off));
  for (const on of ["switchboard", "talkback", "cue", "mischief", "cold-read", "customs"]) assert.ok(ids.includes(on));
});

test("buildOnDeckExport and formatOnDeckMarkdown produce clean portable output", () => {
  const state = M.mergeState([{ id: "seat:jig", activeModel: "Opus 5.6", changedAt: 1734600000000 }]);
  const exp = M.buildOnDeckExport(state, "2026-12-21T15:00:00Z");
  assert.equal(exp.format, "s2g-roster-on-deck-v1");
  assert.equal(exp.exportedAt, "2026-12-21T15:00:00.000Z");
  assert.equal(exp.onDeck.length, 11);
  assert.equal(exp.onDeck.find(s => s.id === "jig").activeModel, "Opus 5.6");
  const md = M.formatOnDeckMarkdown(state, "2026-12-21T15:00:00Z");
  assert.match(md, /# Lower Education — On Deck \(2026-12-21\)/);
  assert.match(md, /\| Jig \| The Lab \| L4 \| A O G \| Opus 5\.6 \|/);
  assert.match(md, /Radar \(Benched, OpenRouter Auto\)/);
});

test("GrindRosterCard renders states and escapes HTML cleanly", () => {
  assert.match(RC.renderHtml({ signedIn: false, modelApi: M }), /Sign in with your S2G account/);
  assert.match(RC.renderHtml({ signedIn: true, seats: [], modelApi: M }), /No seats selected/);
  const xssHtml = RC.renderHtml({
    signedIn: true,
    seats: [{ id: "bad", name: "<img src=x>", room: "The Lab", activeModel: "Opus <5>", level: 5, fixed: false }],
    hiddenCount: 2,
    modelApi: M
  });
  assert.ok(!xssHtml.includes("<img"));
  assert.ok(xssHtml.includes("&lt;img src=x&gt;"));
  assert.ok(xssHtml.includes("1 on deck · 2 hidden/benched"));
});
