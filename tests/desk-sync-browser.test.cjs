/* Desk Sync v1: the signed-in Studio Desk shares scores, albums and settings across devices.
   Real Desk page and catalog, fake Firebase (tests/helpers/fake-firebase.cjs) shared by several browser
   contexts ("devices"), a test copy of the owner gate that accepts only the fake owner. No real account or network.

   Needs the `playwright` package (NODE_PATH or a local install) and a Chromium browser: Edge by default,
   or BROWSER_EXECUTABLE.   node tests/desk-sync-browser.test.cjs
   Optional, with two real Desk backups kept OUTSIDE the repo: DESK_EXPORTS="first.json:second.json" */
"use strict";
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path");
const { createBackend, serveRepo, browserPath, waitFor } = require("./helpers/fake-firebase.cjs");

const OWNER = { uid: "test-owner", email: "owner@example.test", emailVerified: true, providerData: [{ providerId: "google.com" }] };
const SCOPE = crypto.createHash("sha256").update("s2g-owner/v1:" + OWNER.uid).digest("hex");
const KEY = "s2g.studio.desk.v1." + SCOPE;
const ROOT = "planners/the-grind-scattabrain-2026";
const PATH = ROOT + "/deskSync/accounts/" + OWNER.uid;
const CLASSIC = JSON.stringify({ ratings: { "not-a-take": { score: 42, note: "classic fixture" } } });
const gate = fs.readFileSync(path.join(__dirname, "../sync/owner-board.js"), "utf8")
  .replace(/const allow = '[a-f0-9]{64}'/, `const allow = '${SCOPE}'`);

async function device(browser, fb, base, { local = null } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
  await fb.install(ctx, { user: OWNER });
  await ctx.addInitScript(({ owner, key, local, classic }) => {
    window.__initialUser = { ...owner, reload: async () => {} };
    if (localStorage.getItem("__test-offline") === "1") window.__startOffline = true;   // stays offline across a reload
    if (!localStorage.getItem("__test-prepared")) {
      if (local) localStorage.setItem(key, local);
      localStorage.setItem("grind.audio.v1", classic);
      localStorage.setItem("__test-prepared", "1");
    }
  }, { owner: OWNER, key: KEY, local, classic: CLASSIC });
  await ctx.route("**/sync/owner-board.js", r => r.fulfill({ contentType: "application/javascript", body: gate }));
  const page = await ctx.newPage();
  page.__errors = [];
  page.on("pageerror", e => page.__errors.push(String(e)));
  page.on("dialog", d => d.accept());
  fb.track(page);
  await open(page, base);
  return { ctx, page };
}
async function open(page, base) {
  if (base) await page.goto(base + "studio/desk/"); else await page.reload();
  await page.waitForSelector("html.owner-open", { state: "attached" });
  await page.waitForFunction(() => window.s2gBoardReady === true);
}
const snap = page => page.evaluate(() => JSON.parse(snapshot()));
const scoresOf = async (page, id) => (new Map((await snap(page)).ratings)).get(id) ?? null;
const cloudRecords = fb => (fb.read(PATH) || {}).records || {};
const same = (fn, want, what) => waitFor(async () => JSON.stringify(await fn()) === JSON.stringify(want), 8000, what);
/* Types into the four score boxes of `take`'s row (the input event applies each), then leaves the field.
   No Tab after the last box: Tab moves on to the next song's row. */
async function rate(page, take, values) {
  await page.evaluate(id => locate(byTake.get(id)), take);
  const inputs = page.locator(".song.current .num");
  for (let i = 0; i < 4; i++) {
    if (values[i] === undefined) continue;
    await inputs.nth(i + 1).fill(values[i] === null ? "" : String(values[i]));
  }
  await page.locator("#overview").click();
  assert.equal(await page.evaluate(() => focusTake().id), take, "rated the intended take");
}

(async () => {
  const server = await serveRepo();
  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  let pass = 0;
  const ok = msg => { pass++; console.log("ok -", msg); };
  const pages = [];
  try {
    let fb = createBackend();
    const A = await device(browser, fb, server.url); pages.push(A.page);
    const mobile = await device(browser, createBackend(), server.url);
    const p = mobile.page;
    for(const width of [390,1440]){
      await p.setViewportSize({width,height:900});
      for (const [id,label] of [['vocals-028','Vocals 028 | Back to back'],['vocals-029','Vocals 029 | Spread out']]) {
        const option = p.locator(`#session option[value="${id}"]`);
        assert.equal(await option.textContent(), `${label} · 0/20`);
        await p.locator('#session').selectOption(id);
        assert.ok(await p.evaluate(id => session.id===id && sessionTakes(session).every((t,i)=>t.stem===session.takes[i]) && sessionTakes(session).length===20 && focusTake().stem===session.takes[0], id));
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      await p.locator('#session').selectOption('');
    }
    ok('Vocals 028 and 029: Desk dropdown and all 20 rateable takes in session order at both widths');
    await p.evaluate(() => {
      window.launches=[];
      document.addEventListener('click',e=>{const a=e.target.closest('a');if(a){e.preventDefault();launches.push([a.href,a.target,a.rel])}},true);
      pair=[focusTake(),Array.from(byTake.values()).find(t=>available(t)&&t!==focusTake())];duelPanel();
    });
    for (const ua of ['Android Chrome/130','iPhone Safari','Android Firefox/130','Windows desktop']) {
      await p.evaluate(ua=>Object.defineProperty(navigator,'userAgent',{value:ua,configurable:true}),ua);
      for (const sel of ['.song.current .play','#audition','#directSuno','[data-switch="0"]','[data-switch="1"]']) {
        const id = await p.evaluate(sel=>(sel.includes('switch')?pair[+document.querySelector(sel).dataset.switch]:focusTake()).stem,sel);
        await p.locator(sel).click({timeout:3500});
        const song='https://suno.com/song/'+id;
        const expected=ua.includes('Chrome')?`intent://suno.com/song/${id}#Intent;scheme=https;package=com.suno.android;S.browser_fallback_url=${encodeURIComponent(song)};end`:song;
        assert.deepEqual(await p.evaluate(()=>launches.splice(0)),[[expected,ua.startsWith('Windows')?'_blank':'','noopener noreferrer']],sel);
        assert.equal(mobile.ctx.pages().length,1);
      }
    }
    for(const width of [390,1440]){
      await p.setViewportSize({width,height:900});await p.evaluate(()=>view('bench'));
      await p.locator('#audition').waitFor({state:'visible'});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(process.env.SUNO_SHOT)await p.locator('#audition').screenshot({path:process.env.SUNO_SHOT+width+'.png'});
    }
    assert.deepEqual(p.__errors,[]);await mobile.ctx.close();
    ok('Suno exact links: desktop new tab, mobile handoff and Android fallback');
    const take = await A.page.evaluate(() => focusTake().id);
    await rate(A.page, take, [91, 92, 93, 94]);
    await same(() => scoresOf(A.page, take), [91, 92, 93, 94], "A rated");
    await waitFor(() => Object.values(cloudRecords(fb)).some(r => r.id === "take:" + take), 8000, "take in cloud");
    await waitFor(async () => (await A.page.textContent("#saveState")) === "Synced", 8000, "Synced label");
    ok("rating four scores on one device saves them to the account, save label says Synced");

    const B = await device(browser, fb, server.url); pages.push(B.page);
    await same(() => scoresOf(B.page, take), [91, 92, 93, 94], "B receives");
    assert.equal(await B.page.evaluate(id => byTake.get(id).score, take), 92, "Overall recomputed from synced scores");
    ok("a second device with an empty Desk receives the scores, and its empty state does not blank them");

    // A take that left the board stays in this browser's saved desk; the desk must still open and save.
    const ghost = "t00000000-0000-4000-8000-000000000000";
    await B.page.evaluate(({ key, ghost }) => {
      const d = JSON.parse(localStorage.getItem(key)), b = JSON.parse(localStorage.getItem(syncBaseKey));
      d.ratings.push([ghost, [50, null, null, null]]); d.notes.push([ghost, "old"]); d.retired.push(ghost); d.pair[0] = ghost; d.last = ghost;
      b["take:" + ghost] = { writing: 50 }; b["archive:" + ghost] = { hidden: true };
      localStorage.setItem(key, JSON.stringify(d)); localStorage.setItem(syncBaseKey, JSON.stringify(b));
    }, { key: KEY, ghost });
    await open(B.page);
    assert.equal(await B.page.evaluate(() => blocked), false, "desk opens with a removed take in its saved copy");
    assert.deepEqual(await scoresOf(B.page, take), [91, 92, 93, 94]);
    assert.ok(await B.page.evaluate(ghost => Object.keys(localStorage).some(k => k.includes(".before-sync.") && localStorage.getItem(k).includes(ghost)), ghost), "prior copy kept");
    ok("a take removed from the board does not lock the saved desk, and the prior copy is kept");

    await rate(B.page, take, [undefined, undefined, null, undefined]);
    await same(() => scoresOf(A.page, take), [91, 92, null, 94], "clear reaches A");
    assert.equal(JSON.parse(Object.values(cloudRecords(fb)).find(r => r.id === "take:" + take).fields.hook.v), null);
    ok("clearing Hook on one device clears it on the other as null, not 0");

    await A.page.evaluate(() => window.__fake.setOnline(false));
    await rate(A.page, take, [60]);
    await waitFor(async () => /Offline/.test(await A.page.textContent("#saveState")), 8000, "Offline label");
    await rate(B.page, take, [undefined, 70]);
    await same(() => scoresOf(B.page, take), [91, 70, null, 94], "B edit");
    await A.page.evaluate(() => localStorage.setItem("__test-offline", "1"));
    await open(A.page);                                  // closed and reopened before the change was sent
    assert.deepEqual(await scoresOf(A.page, take), [60, 92, null, 94], "offline edit kept across reload");
    await A.page.evaluate(() => localStorage.removeItem("__test-offline"));
    await A.page.evaluate(() => window.__fake.setOnline(true));
    await same(() => scoresOf(A.page, take), [60, 70, null, 94], "A merged");
    await same(() => scoresOf(B.page, take), [60, 70, null, 94], "B merged");
    ok("an offline edit survives a reload unsent and merges with another device's edit to a different score");

    const albumsA = await A.page.evaluate(() => { const n = albums.length; albums.push("Sync test"); membership.push(new Set([songs[0].id])); persist(); return n; });
    await same(async () => (await snap(B.page)).albumNames.includes("Sync test"), true, "album reaches B");
    assert.deepEqual((await snap(B.page)).albums[albumsA], [await B.page.evaluate(() => songs[0].id)]);
    ok("a new album and its pick reach the other device");

    for (const p of [A.page, B.page]) assert.equal(await p.evaluate(() => localStorage.getItem("grind.audio.v1")), CLASSIC);
    assert.deepEqual(Object.keys(fb.read(ROOT) || {}), ["deskSync"]);
    ok("Classic grind.audio.v1 is untouched and the only cloud path written is deskSync");

    const C = await device(browser, fb, server.url); pages.push(C.page);
    await same(() => scoresOf(C.page, take), [60, 70, null, 94], "C gets all");
    ok("a brand-new third device gets the merged desk");
    const [sid,other,third]=await A.page.evaluate(()=>[current.id,...results.filter(x=>x!==current).slice(0,2).map(x=>x.id)]);
    const history=(page,ids)=>same(async()=>(await snap(page)).retired.sort(),ids.slice().sort(),'archive on peer');
    await A.page.locator('.song.current .clear').click();
    await history(B.page,[sid]);
    assert.equal(await B.page.evaluate(id=>results.some(x=>x.id===id),sid),false);
    await B.page.setViewportSize({width:390,height:860});
    await B.page.locator('#past').click({timeout:3000});
    await B.page.locator(`[data-restore="${sid}"]`).click();
    await history(A.page,[]);
    await B.page.locator('#closeHistory').click();
    await B.page.setViewportSize({width:1440,height:900});
    await open(A.page);await history(A.page,[]);
    assert.deepEqual(await scoresOf(A.page,take),[60,70,null,94]);
    ok('Clear and History Restore across devices and reload keep ratings');
    await A.page.evaluate(()=>window.__fake.setOnline(false));
    for(const id of [other,third])await A.page.locator(`[data-row="${id}"] .check`).check();
    await A.page.locator('#bulk').click();await history(A.page,[other,third]);
    await A.page.evaluate(()=>window.__fake.setOnline(true));await history(B.page,[other,third]);
    await A.page.locator('#undo').click();await history(B.page,[]);
    await A.page.locator('#redo').click();await history(B.page,[other,third]);
    const tid=await B.page.evaluate(()=>focusTake().id);
    await B.page.locator('#retireTake').click();await history(A.page,[other,third,tid]);
    await A.page.evaluate(ids=>{restore(ids);persist()},[other,third,tid]);await history(B.page,[]);
    ok('offline bulk Clear, Undo, Redo, Retire and Restore');
    // Simulate two browsers already using v1 sync before archive support.
    const oldDevice=async(ids)=>{
      const x=await device(browser,fb,server.url);pages.push(x.page);
      await same(()=>scoresOf(x.page,take),[60,70,null,94],'old browser ready');
      await x.page.evaluate(ids=>{
        const d=JSON.parse(snapshot());d.retired=ids;
        localStorage.setItem(storageKey,JSON.stringify(d));
        localStorage.removeItem(syncBaseKey+'.archive-v1');
      },ids);
      await open(x.page);return x.page;
    };
    const fresh=await A.page.evaluate(ids=>results.filter(s=>!ids.includes(s.id)).slice(0,2).map(s=>s.id),[sid,other,third]);
    const first=await oldDevice([fresh[0],sid]);await history(A.page,[fresh[0]]);
    const second=await oldDevice([fresh[1],fresh[0]]);await history(A.page,fresh);
    await history(first,fresh);await history(second,fresh);
    await first.evaluate(ids=>{restore(ids);persist()},fresh);await history(A.page,[]);
    await history(second,[]);assert.deepEqual(await scoresOf(second,take),[60,70,null,94]);
    ok('pre-upgrade local history merges without resurrecting restored songs or changing scores');

    /* The database refuses (live rules not as the repo record says, or another account): Desk keeps working on this device. */
    {
      const denied = createBackend({ owner: "someone-else" });
      const N = await device(browser, denied, server.url); pages.push(N.page);
      const t = await N.page.evaluate(() => focusTake().id);
      await rate(N.page, t, [77, 66, 55, 44]);
      await waitFor(async () => /Sync error/.test(await N.page.textContent("#saveState")), 8000, "Sync error label");
      assert.deepEqual(await scoresOf(N.page, t), [77, 66, 55, 44]);
      await open(N.page);
      assert.deepEqual(await scoresOf(N.page, t), [77, 66, 55, 44], "kept locally across reload");
      assert.equal(denied.read(ROOT), null, "nothing written");
      ok("if the database refuses the write, Desk says Sync error and keeps ratings on the device");
    }

    /* Real backups from two browsers (iPad and another device): both desks merge, nothing lost. */
    const given = (process.env.DESK_EXPORTS || "").split(":").filter(Boolean);
    if (given.length === 2) {
      fb = createBackend();
      const raw = given.map(p => fs.readFileSync(p, "utf8"));
      const src = raw.map(r => JSON.parse(r));
      const D = await device(browser, fb, server.url, { local: raw[0] }); pages.push(D.page);
      assert.ok(!(await D.page.evaluate(() => blocked)), "first export loads in the Desk");
      const E = await device(browser, fb, server.url, { local: raw[1] }); pages.push(E.page);
      assert.ok(!(await E.page.evaluate(() => blocked)), "second export loads in the Desk");
      const want = new Set(src.flatMap(s => s.ratings.map(r => r[0])));
      for (const d of [D, E]) await waitFor(async () => (await snap(d.page)).ratings.length === want.size, 8000, "union of rated takes");
      const sorted = x => JSON.stringify(x.slice().sort());
      /* Archive stays per browser: a song whose synced take is archived on one device keeps its own take there. */
      const archived = new Set(src.flatMap(s => s.retired.map(r => Array.isArray(r) ? r[0] : r)));
      const shared = t => t.filter(([sid]) => !src.some(s => archived.has((new Map(s.targets)).get(sid))));
      const view = p => snap(p).then(x => sorted([x.ratings, x.notes, x.albumNames, x.albums, shared(x.targets)].map(a => sorted(a))));
      await waitFor(async () => (await view(D.page)) === (await view(E.page)), 8000, "devices converge").catch(async e => {
        const [x, y] = [await snap(D.page), await snap(E.page)], tx = new Map(x.targets), ty = new Map(y.targets);
        console.log("# target diffs", JSON.stringify([...tx].filter(([k, v]) => ty.get(k) !== v).map(([k, v]) => [k, v, ty.get(k)])));
        throw e; });
      const [d, e] = [await snap(D.page), await snap(E.page)];
      assert.equal(sorted(d.ratings), sorted(e.ratings), "both devices identical");
      const merged = new Map(d.ratings);
      for (const s of src) for (const [id, vals] of s.ratings) vals.forEach((v, i) => {
        const all = src.map(x => (new Map(x.ratings)).get(id)?.[i] ?? null).filter(x => x !== null);
        if (all.length) assert.ok(all.includes(merged.get(id)[i]), id + " field " + i + " is a device's value, not blank");
        else assert.equal(merged.get(id)[i], null, "null stays null");
      });
      for (const s of src) for (const [id, note] of s.notes) assert.equal(new Map(d.notes).get(id), note);
      for (const s of src) s.albumNames.forEach((n, i) => { const j = d.albumNames.indexOf(n); assert.ok(j >= 0, "album kept"); for (const sid of s.albums[i]) assert.ok(d.albums[j].includes(sid), "pick kept"); });
      assert.equal(JSON.stringify(d.albumNames), JSON.stringify(e.albumNames));
      assert.equal(sorted(shared(d.targets)), sorted(shared(e.targets)));
      console.log("# songs whose synced take is archived on one device (kept per device): " + (d.targets.length - shared(d.targets).length));
      const conflicts = [];
      for (const [id] of src[0].ratings) { const o = (new Map(src[1].ratings)).get(id); if (o) src[0].ratings.find(r => r[0] === id)[1].forEach((v, i) => { if (v !== null && o[i] !== null && v !== o[i]) conflicts.push(`${id.slice(0, 9)} field ${i}: ${v} vs ${o[i]} -> ${merged.get(id)[i]}`); }); }
      console.log(`# exports: ${d.ratings.length} rated takes, ${d.notes.length} notes, ${d.albumNames.length} albums, ${d.targets.length} targets; same-field conflicts: ${conflicts.join("; ") || "none"}`);
      ok("both real exports merge on two devices: every score kept, nulls stay null, albums and picks unioned, devices identical");

      /* Seed conflicts: the higher score is kept on both devices; the device whose value lost says so once. */
      let scoreConflicts = 0;
      for (const [id, a] of src[0].ratings) { const b = (new Map(src[1].ratings)).get(id); if (b) a.forEach((v, i) => { if (v !== null && b[i] !== null && v !== b[i]) { scoreConflicts++; assert.equal(merged.get(id)[i], Math.max(v, b[i]), id + " field " + i + ": higher score kept"); } }); }
      const reports = await Promise.all([D, E].map(x => x.page.textContent("#report")));
      const logs = await Promise.all([D, E].map(x => x.page.evaluate(k => JSON.parse(localStorage.getItem(k) || "[]"), "s2g.studio.desk.sync-seed-conflicts.v1." + SCOPE)));
      const logged = logs.flat();
      if (scoreConflicts) {
        assert.ok(reports.some(r => /\d+ seed conflicts? resolved \(the higher score was kept\)\. Re-check: /.test(r)), "one device shows the seed-conflict note");
        assert.equal(logged.filter(c => ["writing", "delivery", "hook", "production"].includes(c.field)).length, scoreConflicts, "each score conflict logged once");
      }
      for (const x of [D, E]) await open(x.page);
      const again = await Promise.all([D, E].map(x => x.page.textContent("#report")));
      assert.ok(again.every(r => !/seed conflict/.test(r)), "the note is shown once, not after a reload");
      console.log("# seed-conflict note: " + (reports.find(r => /seed conflict/.test(r)) || "none"));
      ok("seed conflicts keep the higher score on both devices, are logged once and noted once");
    } else console.log("# skip - both-exports merge (set DESK_EXPORTS=first.json:second.json)");

    for (const p of pages) assert.deepEqual(p.__errors, []);
    ok("no page errors");
    console.log(`\n${pass} passed`);
  } finally {
    await browser.close();
    await server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
