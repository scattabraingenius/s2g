/* Unit tests for roster/roster-model.js and dash/roster-card.js.
   Run: node --test tests/roster-model.test.cjs */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../roster/roster-model.js");
const RC = require("../dash/roster-card.js");

test("Baseline has 20 seats with three pinned writers", () => {
  assert.equal(M.DEFAULT_SEATS.length, 20);
  assert.equal(M.MODEL_CATALOG.length, 14);
  const cue = M.DEFAULT_SEATS.find(s => s.id === "cue");
  const mischief = M.DEFAULT_SEATS.find(s => s.id === "mischief");
  assert.deepEqual(cue.minds, ["A"]);
  assert.equal(cue.activeModel, "Opus 5.6");
  assert.equal(cue.writerGuard, true);
  assert.deepEqual(mischief.minds, ["O"]);
  assert.equal(mischief.activeModel, "GPT Astra 6.3");
  assert.equal(mischief.writerGuard, true);
  const writer = M.DEFAULT_SEATS.find(s => s.id === "cold-read-writer");
  assert.deepEqual([writer.minds, writer.activeModel, writer.writerGuard, writer.credit], [["G"], "Gemini Neon", true, "r"]);
  assert.ok(!M.DEFAULT_SEATS.find(s => s.id === "cold-read").writerGuard, "challenger seat stays separate from the sealed writer");
  assert.deepEqual(M.DEFAULT_SEATS.map(s => s.num), Array.from({ length: 20 }, (_, i) => i + 1));
  const by = st => M.DEFAULT_SEATS.filter(s => s.status === st).map(s => s.id);
  assert.deepEqual(by("Core"), ["switchboard", "talkback", "cue", "mischief", "tripwire", "ledger", "jig", "cold-read", "cold-read-writer"]);
  assert.deepEqual(by("On call"), ["receipts", "fader", "sightline", "patchbay", "vault"]);
  assert.deepEqual(by("Hold"), ["needle"]);
  assert.deepEqual(by("Benched"), ["customs", "radar", "unc"]);
  assert.deepEqual(M.DEFAULT_SEATS.filter(s => s.roleCard).map(s => s.id), ["fader", "sightline", "patchbay", "vault"]);
  const rooms = new Set(M.ROOMS.map(r => r.name).concat("All"));
  assert.ok(M.DEFAULT_SEATS.every(s => rooms.has(s.room)), "every seat has a room");
  for (const s of M.DEFAULT_SEATS.filter(s => !s.fixed)) assert.ok(M.modelFitsMinds(s.activeModel, s.minds, M.MODEL_CATALOG), s.id);
  const scatta = M.DEFAULT_SEATS.find(s => s.id === "scatta");
  assert.equal(scatta.status, "Owner");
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
  assert.deepEqual(miscElig.primary.map(m => m.name), ["GPT Astra 6.3"]);
  assert.deepEqual(miscElig.stepDown.map(m => m.name), ["GPT Sol 6.2", "GPT Terra 6.1", "GPT Luna 6"]);

  const cold = M.DEFAULT_SEATS.find(s => s.id === "cold-read");
  const coldElig = M.eligibleModels(cold, M.MODEL_CATALOG);
  assert.deepEqual(coldElig.primary.map(m => m.name), ["GPT Astra 6.3", "Gemini Neon", "Opus 5.6"]);
  const cw = M.eligibleModels(M.DEFAULT_SEATS.find(s => s.id === "cold-read-writer"), M.MODEL_CATALOG);
  assert.ok(cw.all.length && cw.all.every(m => m.mind === "G"));
  assert.deepEqual(cw.primary.map(m => m.name), ["Gemini Neon"]);

  const sb = M.DEFAULT_SEATS.find(s => s.id === "switchboard");
  const sbElig = M.eligibleModels(sb, M.MODEL_CATALOG);
  assert.ok(sbElig.all.every(m => ["A", "O", "G"].includes(m.mind)));
  assert.deepEqual(sbElig.primary.map(m => m.name), ["GPT Astra 6.3", "Gemini Neon", "Opus 5.6"]);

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

test("Live-config baseline: Dec 23 active models, and pre-baseline model snapshots are ignored", () => {
  const live = { switchboard: "Opus 5.6", talkback: "Opus 5.6", cue: "Opus 5.6", mischief: "GPT Astra 6.3", receipts: "Opus 5.6",
    tripwire: "GPT Astra 6.3", ledger: "Opus 5.6", jig: "Opus 5.6", needle: "GPT Astra 6.3", "cold-read": "Gemini Neon",
    customs: "DeepSeek V4.1 Flash", radar: "OpenRouter Auto", unc: "DeepSeek V4.1 Flash Uncensored", roadies: "Haiku 5.5" };
  for (const [id, model] of Object.entries(live)) assert.equal(M.DEFAULT_SEATS.find(s => s.id === id).activeModel, model, id);
  assert.equal(M.MODEL_BASELINE, "live-2026-12-23-dreamteam");
  const state = M.mergeState([
    { id: "seat:talkback", activeModel: "GPT Astra 6.3", onDash: false, changedAt: 1766160000000 },          // pre-tag toggle snapshot
    { id: "seat:tripwire", activeModel: "Opus 5.5", changedAt: 1766160000000, baseline: "live-2026-12-19b" }, // older refresh
    { id: "seat:jig", activeModel: "GPT Sol 6.2", changedAt: 1766160000000, baseline: M.MODEL_BASELINE }      // real change on this baseline
  ]);
  assert.equal(state.seats.find(s => s.id === "tripwire").activeModel, "GPT Astra 6.3");
  const tb = state.seats.find(s => s.id === "talkback");
  assert.equal(tb.activeModel, "Opus 5.6", "stale snapshot must not override the refreshed baseline");
  assert.equal(tb.onDash, false, "the rest of the old record still applies");
  assert.equal(state.seats.find(s => s.id === "jig").activeModel, "GPT Sol 6.2");
  const cold = M.DEFAULT_SEATS.find(s => s.id === "cold-read");
  assert.equal(cold.role, "Independent challenger");
});

test("Stale records cannot undo guards, bench or hold; writer Minds stay pinned on any record", () => {
  const at = 1766160000000, old = "live-2026-12-21";
  const get = (recs, id) => M.mergeState(recs).seats.find(s => s.id === id);
  for (const id of ["customs", "radar", "unc", "needle", "receipts", "vault"]) {
    const base = M.DEFAULT_SEATS.find(s => s.id === id);
    const s = get([{ id: `seat:${id}`, status: "Active", onDash: true, level: 1, minds: '["A"]', activeModel: "Haiku 5.5", baseline: old, changedAt: at }], id);
    assert.deepEqual([s.status, s.onDash, s.level, s.minds, s.activeModel], [base.status, false, base.level, base.minds, base.activeModel], id);
  }
  assert.equal(get([{ id: "seat:jig", onDash: false, baseline: old }], "jig").onDash, false, "a stale hide is still honored");
  for (const [id, mind, wrong] of [["cue", "A", "GPT Astra 6.3"], ["mischief", "O", "Opus 5.6"], ["cold-read-writer", "G", "Opus 5.6"]]) {
    const def = M.DEFAULT_SEATS.find(s => s.id === id).activeModel;
    for (const baseline of [old, M.MODEL_BASELINE]) {
      const s = get([{ id: `seat:${id}`, minds: '["A","O","G"]', activeModel: wrong, baseline }], id);
      assert.deepEqual([s.minds, s.activeModel, s.writerGuard], [[mind], def, true], `${id} ${baseline}`);
    }
  }
  const relabel = { id: "model:gpt-astra-6-3", name: "GPT Astra 6.3", mind: "A", level: 5 };
  const st = M.mergeState([relabel, { id: "seat:cue", activeModel: "GPT Astra 6.3", baseline: M.MODEL_BASELINE }]);
  const cue = st.seats.find(s => s.id === "cue");
  assert.equal(cue.activeModel, "Opus 5.6", "relabelled catalog entry must not reach Cue");
  assert.ok(!M.eligibleModels(cue, st.models).all.some(m => m.name === "GPT Astra 6.3"));
  const bench = get([{ id: "seat:customs", status: "On call", onDash: true, baseline: M.MODEL_BASELINE }], "customs");
  assert.deepEqual([bench.status, bench.onDash], ["On call", true], "a current owner edit still works");
});

test("selectOnDash defaults show exactly the nine Core seats", () => {
  const sel = M.selectOnDash(M.DEFAULT_SEATS);
  const ids = sel.seats.map(s => s.id);
  assert.equal(sel.totalOnDash, 9);
  assert.deepEqual([sel.totalCore, sel.totalOnCall, sel.totalHold, sel.totalBenched], [9, 5, 1, 3]);
  assert.equal(sel.hiddenCount, 11);
  for (const off of ["scatta", "radar", "unc", "roadies", "customs", "needle", "vault", "receipts"]) assert.ok(!ids.includes(off));
  for (const on of ["switchboard", "talkback", "cue", "mischief", "cold-read", "cold-read-writer"]) assert.ok(ids.includes(on));
});

test("buildOnDeckExport and formatOnDeckMarkdown produce clean portable output", () => {
  const state = M.mergeState([{ id: "seat:jig", activeModel: "Opus 5.6", changedAt: 1734600000000 }]);
  const exp = M.buildOnDeckExport(state, "2026-12-21T15:00:00Z");
  assert.equal(exp.format, "s2g-roster-on-deck-v1");
  assert.equal(exp.exportedAt, "2026-12-21T15:00:00.000Z");
  assert.equal(exp.onDeck.length, 9);
  assert.equal(exp.modelBaseline, M.MODEL_BASELINE);
  assert.equal(exp.onDeck.find(s => s.id === "jig").activeModel, "Opus 5.6");
  const md = M.formatOnDeckMarkdown(state, "2026-12-21T15:00:00Z");
  assert.match(md, /# Lower Education — On Deck \(2026-12-21\)/);
  assert.match(md, /\| Jig \| Lab \| L4 \| A O G \| Opus 5\.6 \|/);
  assert.match(md, /Radar \(Benched, OpenRouter Auto\)/);
  assert.match(md, /Needle \(Hold, /);
  assert.match(md, /Vault \(On call, /);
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

test("Writers accept only built-in models; ordinary seats may use custom ones", () => {
  for (const [id, mind] of [["cue", "A"], ["mischief", "O"], ["cold-read-writer", "G"]]) {
    const def = M.DEFAULT_SEATS.find(s => s.id === id).activeModel;
    for (const model of [
      { id: "model:deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash", mind },
      { id: "model:new-one", name: "Brand New 9", mind },
      { id: "model:sneaky", name: "Brand New 9", shortName: def, mind },
      { id: "model:gemini-neon", name: "Brand New 9", mind }
    ]) {
      for (const recId of [`seat:${id}`, M.seatRecordId(id)]) {
        const st = M.mergeState([model, { id: recId, activeModel: model.name, baseline: M.MODEL_BASELINE }]);
        const seat = st.seats.find(s => s.id === id);
        assert.equal(seat.activeModel, def, `${id} ${model.id}`);
        assert.equal(M.seatAllowsModel(seat, model.name, st.models), false);
        assert.ok(M.eligibleModels(seat, st.models).all.every(m => M.builtInModel(m.id) && m.mind === mind));
      }
    }
  }
  const st = M.mergeState([{ id: "model:new-one", name: "Brand New 9", mind: "A" }, { id: M.seatRecordId("jig"), activeModel: "Brand New 9", baseline: M.MODEL_BASELINE }]);
  assert.equal(st.seats.find(s => s.id === "jig").activeModel, "Brand New 9");
});

test("Saved models never replace or relabel a built-in, by id, name, case or spacing", () => {
  const variants = ["Gemini Neon", "gemini neon", " GEMINI   NEON ", "Gemini-Neon", "GeminiNeon", "Gemini\u00a0Neon", "Gemini\u200b Neon", "Ｇemini Neon"];
  for (const name of variants) for (const id of ["gemini-neon", "other"]) {
    const st = M.mergeState([{ id: `model:${id}`, name, mind: "O", level: 1, replacesId: "gemini-neon" }]);
    assert.deepEqual(st.models, M.mergeState([]).models, `${id} ${JSON.stringify(name)}`);
    assert.deepEqual(st.ignoredModels, ["Gemini Neon"]);
    const w = M.buildOnDeckExport(st, 0).allSeats.find(s => s.id === "cold-read-writer");
    assert.deepEqual([w.activeModel, w.activeModelMind], ["Gemini Neon", "G"]);
  }
  const st = M.mergeState([{ id: "model:gemini-neon", name: "Other Model", mind: "O" }, { id: "model:x", name: "Y", mind: "O", replacesId: "gemini-neon" }]);
  assert.equal(st.models.find(m => m.id === "gemini-neon").name, "Gemini Neon", "taking a built-in's id leaves the built-in in place");
  assert.ok(st.models.some(m => m.name === "Other Model"), "the other model is still listed");
});

test("Earlier edits are copied once per distinct value and never replaced", () => {
  const old = { id: "seat:jig", activeModel: "GPT Sol 6.2", level: 2, minds: '["O"]', status: "Benched", onDash: false, baseline: "live-2026-12-21", changedAt: 5 };
  const first = M.keepStale([old]);
  assert.equal(first.length, 1);
  assert.deepEqual(M.keepStale([old, ...first], first.map(k => k.id)), [], "idempotent");
  const { id, ...rest } = old;
  assert.equal(M.keepStale([{ ...rest, id }])[0].id, first[0].id, "same id whatever the property order");
  const second = M.keepStale([{ ...old, level: 3 }], first.map(k => k.id));
  assert.equal(second.length, 1);
  assert.notEqual(second[0].id, first[0].id);
  assert.deepEqual(M.keepStale([{ ...old, id: M.seatRecordId("jig"), baseline: M.MODEL_BASELINE }]), [], "current records are not set aside");
  assert.equal(M.listKept(first)[0].values.activeModel, "GPT Sol 6.2");
  assert.deepEqual(M.mergeState(first).seats, M.mergeState([]).seats, "copies never affect the roster");
});

test("reapplyPlan respects writer pins, bench, Hold and On call", () => {
  const { seats, models } = M.mergeState([]);
  const plan = (id, v) => M.reapplyPlan(seats.find(s => s.id === id), v, models).patch;
  assert.deepEqual(plan("jig", { activeModel: "GPT Sol 6.2", level: 2, minds: '["O"]', status: "Benched", onDash: true }),
    { activeModel: "GPT Sol 6.2", level: 2, minds: '["O"]', status: "Benched", onDash: false });
  for (const id of ["customs", "radar", "unc", "needle"]) {
    assert.deepEqual(plan(id, { activeModel: "Haiku 5.5", level: 1, minds: '["A"]', status: "Active", onDash: true }), {}, id);
  }
  assert.deepEqual(plan("receipts", { status: "Active", onDash: true }), {}, "On call stays off deck");
  assert.deepEqual(plan("cue", { activeModel: "GPT Astra 6.3", minds: '["A","O"]' }), {}, "writer pin");
  assert.deepEqual(plan("cue", { activeModel: "Sonnet 5.6" }), { activeModel: "Sonnet 5.6" });
  assert.deepEqual(plan("jig", { activeModel: "Opus 5.5" }), {}, "a model no longer in the catalog stays out");
});

test("Edits marked deleted by an older version still count; only this version's undo and reset remove them", () => {
  const id = `${M.seatRecordId("jig")}:a`;
  const edit = { id, activeModel: "Sonnet 5.6", baseline: M.MODEL_BASELINE, changedAt: 5, seq: 5, updated: 5 };
  const jig = (live, deleted) => M.mergeState(M.boardRecords(live, deleted)).seats.find(s => s.id === "jig").activeModel;
  assert.equal(jig([], [edit]), "Sonnet 5.6");
  assert.equal(jig([], [{ id: "seat:jig", onDash: false }, edit]), "Sonnet 5.6");
  assert.equal(jig([{ id: `undo:${id}`, seq: 6 }], [edit]), "Opus 5.6");
  assert.equal(jig([], [edit, { id: `undo:${id}`, seq: 6 }]), "Opus 5.6");
  const [covers] = M.resetCovers([edit]);
  const reset = { id: "reset:r", seq: 6, covers };
  assert.equal(jig([edit, reset], []), "Opus 5.6");
  assert.equal(jig([edit, { ...reset, covers: "[]", seq: 9e15 }], []), "Sonnet 5.6", "a reset clears only what it lists, whatever its time");
  assert.equal(jig([edit, reset, { id: "undo:reset:r", seq: 7 }], []), "Sonnet 5.6");
  assert.equal(jig([edit, reset, { ...edit, id: `${M.seatRecordId("jig")}:b`, seq: 8 }], []), "Sonnet 5.6");
  assert.ok(M.nextSeq([{ ...edit, seq: 900, updated: 950 }], 10) > 950, "a slow clock still orders after what it saw");
});

const seatEdit = (token, fields, seen, now, seatId = "jig") =>
  M.stampRecords([{ id: `${M.seatRecordId(seatId)}:${token}`, baseline: M.MODEL_BASELINE, changedAt: now, ...fields }], seen, now)[0];
const resetOf = (token, seen, now) => M.stampRecords(M.resetCovers(seen).map((covers, i) => ({ id: `reset:${token}${i}`, covers })), seen, now);

test("A reset covers what its device had seen, whatever the clocks say", () => {
  const model = (records, id) => M.mergeState(records).seats.find(s => s.id === id).activeModel;
  for (const clock of [1, 1000, 9e12]) {
    const x = seatEdit("x", { activeModel: "Sonnet 5.6" }, [], 1000, "ledger");
    const r1 = resetOf("a", [x], clock);
    const unseen = seatEdit("y", { activeModel: "Sonnet 5.6" }, [x], 1001);
    const all = [x, ...r1, unseen];
    assert.deepEqual([model(all, "ledger"), model(all, "jig")], ["Opus 5.6", "Sonnet 5.6"]);
    const r2 = resetOf("b", all, clock);
    assert.deepEqual([model([...all, ...r2], "ledger"), model([...all, ...r2], "jig")], ["Opus 5.6", "Opus 5.6"]);
    const undo1 = { id: "undo:reset:a0", seq: 1 }, undo2 = { id: "undo:reset:b0", seq: 1 };
    assert.equal(model([...all, ...r2, undo1], "ledger"), "Opus 5.6", "the second reset covers the first");
    assert.equal(M.stillReset([...all, ...r2, undo1], ["reset:a0"]), true);
    assert.deepEqual([model([...all, ...r2, undo2], "ledger"), model([...all, ...r2, undo2], "jig")], ["Opus 5.6", "Sonnet 5.6"]);
    assert.equal(M.stillReset([...all, undo1], ["reset:a0"]), false);
  }
});

test("A large reset is split to stay under the saved value limit", () => {
  const edits = Array.from({ length: 3000 }, (_, i) => ({ id: `${M.seatRecordId("jig")}:${i}`, baseline: M.MODEL_BASELINE, seq: i + 1, activeModel: "Sonnet 5.6" }));
  const resets = resetOf("big", edits, 1);
  assert.ok(resets.length > 1 && resets.every(r => r.covers.length <= 100000));
  assert.equal(M.mergeState([...edits, ...resets]).hasEdits, false);
});

test("Concurrent edits: same winner in any order, the other stays listed until an edit that saw it", () => {
  const base = seatEdit("0", { activeModel: "Sonnet 5.6" }, [], 100);
  const a = seatEdit("a", { activeModel: "Gemini Neon" }, [base], 900), b = seatEdit("b", { activeModel: "GPT Astra 6.3" }, [base], 200);
  const jig = list => { const s = M.mergeState(list); return [s.seats.find(x => x.id === "jig").activeModel, s.conflicts.map(c => c.values.activeModel)]; };
  for (const list of [[base, a, b], [b, a, base], [a, base, b]]) assert.deepEqual(jig(list), ["Gemini Neon", ["GPT Astra 6.3"]]);
  assert.deepEqual(jig([base, a, b, { id: `undo:${a.id}`, seq: 1 }]), ["GPT Astra 6.3", []]);
  const after = seatEdit("c", { activeModel: "GPT Astra 6.3" }, [base, a, b], 1);
  assert.deepEqual(jig([base, a, b, after]), ["GPT Astra 6.3", []], "a slow clock still wins over what it saw");
  assert.deepEqual(jig([base, a, seatEdit("d", { onDash: false }, [base], 200)]), ["Gemini Neon", []], "different fields don't conflict");
  const same = seatEdit("e", { activeModel: "GPT Astra 6.3" }, [base], 900);
  assert.deepEqual(jig([base, a, same]), jig([same, a, base]), "equal times are settled by id");
  assert.equal(M.buildOnDeckExport(M.mergeState([base, a, b])).earlierEdits.length, 1, "backups carry the other edit");
});

test("Edits to different fields combine, in seq order", () => {
  const e = (t, seq, f) => ({ id: `${M.seatRecordId("jig")}:${t}`, baseline: M.MODEL_BASELINE, changedAt: seq, seq, ...f });
  const s = M.mergeState([e("c", 3, { level: 2 }), e("a", 1, { level: 5, activeModel: "Sonnet 5.6" }), e("b", 2, { onDash: false })]).seats.find(x => x.id === "jig");
  assert.deepEqual([s.activeModel, s.level, s.onDash], ["Sonnet 5.6", 2, false]);
});

test("An incomplete copy is repaired; a complete one is left alone", () => {
  const old = { id: "seat:jig", activeModel: "GPT Sol 6.2", baseline: "live-2026-12-21", changedAt: 5 };
  const [full] = M.keepStale([old]);
  assert.deepEqual(M.keepStale([old, { id: full.id, seatId: "jig" }]), [full]);
  assert.deepEqual(M.keepStale([{ id: full.id, seatId: "jig" }], [], [old]), [full], "from a deleted source");
  assert.deepEqual(M.keepStale([], [], [old]), [], "a deleted source never starts a copy");
  assert.deepEqual(M.keepStale([old, { ...full, savedAt: 1 }]), []);
});
