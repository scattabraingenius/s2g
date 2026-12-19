const {test}=require('node:test');const assert=require('node:assert/strict');const w=require('../dash/usage-widgets.js');
const now=Date.parse('2026-11-06T16:00:00Z');
const antigravitySample={observedAt:new Date(now).toISOString(),windows:{
 weekly:{remainingPercent:84.5,resetsAt:'2026-11-11T10:40:42Z'},
 fiveHour:{remainingPercent:62,resetsAt:'2026-11-06T18:00:00Z'}
}};
test('Antigravity shares the weekly pace, session, chart and filter',()=>{
 const m=w.usageModel({antigravity:antigravitySample},now), tile=w.tile(m,'antigravity');
 for(const label of ['84.5%','used 15.5%','tick = even pace','Budget','Last 24h','Week avg','Session','38% used','Shared Gemini pool','At the week average'])assert.ok(tile.includes(label),label);
 assert.equal(m.P.antigravity.weekly.r24,null);
 assert.match(w.runway(m,360).svg,/Antigravity/);
 assert.match(w.runwayLegend(m),/Antigravity resets/);
 assert.match(w.runwayTip(m,now),/Antigravity: <b>84.5%/);
 assert.doesNotMatch(w.runway(m,360,'claude').svg,/Antigravity/);
});
test('A measured 0% left is shown as 100% used, even when reset time is unavailable',()=>{
 const zero={...antigravitySample,windows:{weekly:{remainingPercent:0},fiveHour:{remainingPercent:0}}};
 const tile=w.antigravityTile(zero,now);
 assert.match(tile,/class="big">0%<small> left/);
 assert.match(tile,/class="reset">Reset unavailable/);
 assert.equal((tile.match(/aria-label="100% used"/g)||[]).length,2);
});
test('Antigravity hides percentages and bars for absent, stale, expired and failed readings',()=>{
 const expired={...antigravitySample,windows:{
  weekly:{...antigravitySample.windows.weekly,resetsAt:antigravitySample.observedAt},
  fiveHour:{...antigravitySample.windows.fiveHour,resetsAt:antigravitySample.observedAt}
 }};
 for(const [tile,reason] of [
  [w.antigravityTile(null,now),/no reading/],
  [w.antigravityTile({observedAt:antigravitySample.observedAt,windows:{}},now),/no reading/],
  [w.antigravityTile(antigravitySample,now+1800001),/stale reading/],
  [w.antigravityTile(antigravitySample,now-60001),/stale reading/],
  [w.antigravityTile(expired,now),/reset due/],
  [w.antigravityTile(antigravitySample,now,true),/feed unavailable/]
 ]){
  assert.match(tile,reason);
  assert.match(tile,/Weekly quota unavailable/);
  assert.match(tile,/Five-hour<\/b> quota unavailable/);
  assert.doesNotMatch(tile,/%|class="pbar/);
 }
 const partial=w.antigravityTile({...expired,windows:{...expired.windows,fiveHour:antigravitySample.windows.fiveHour}},now);
 assert.match(partial,/Weekly quota unavailable · reset due/);
 assert.match(partial,/class="pbar thin"/);
});
const win={key:'secondary',label:'Weekly',usedPercent:32,windowMinutes:10080,resetsAt:'2026-11-11T10:40:42Z',pace:{deltaPercent:1}};
const p={id:'codex',name:'Codex',updatedAt:'2026-11-06T15:55:00Z',windows:[win]};
test('quota uses remaining, not pace delta',()=>{assert.equal(w.quota(win,now).left,68);assert.match(w.card(p,'burn',{},now),/68%/);assert.match(w.card(p,'history',{},now),/68%/)});
test('unknown is distinct from zero',()=>{assert.equal(w.left({usedPercent:null}),null);assert.equal(w.left({usedPercent:100}),0);assert.equal(w.left({usedPercent:0}),100);assert.equal(w.left({usedPercent:-1}),null);assert.doesNotMatch(w.card(p,'burn',{},now),/quota-label">Session|No data|Reset unavailable/)});
test('history ends at measurement, does not extend to current time',()=>{const points=w.points(p,win,[],now);assert.equal(points.at(-1).t,Date.parse(p.updatedAt));assert.notEqual(points.at(-1).t,now)});
test('provider freshness cannot be hidden by feed heartbeat',()=>assert.equal(w.status({...p,updatedAt:'2026-11-06T14:00:00Z'},{checkedAt:new Date(now).toISOString()},now).stale,true));
test('expired and missing windows do not produce bogus charts',()=>{assert.deepEqual(w.points(p,{...win,resetsAt:'2026-11-05T16:00:00Z'},[],now),[]);assert.doesNotMatch(w.graph(p,{},[],now),/NaN|Infinity/)});
test('reset identifiers exclude another reset window',()=>{const h=[{t:'2026-11-06T15:00:00Z',u:{codex:{secondary:20}},r:{codex:{secondary:'2026-11-12T10:40:42Z'}}}];assert.equal(w.points(p,win,h,now).length,1)});
test('cost history escapes content and distinguishes missing from zero',()=>{assert.equal(w.money(null),'—');assert.equal(w.money(0),'$0.00');assert.match(w.costChart({daily:[]}),/unavailable/);assert.doesNotMatch(w.costChart({daily:[{date:'<script>',costUSD:3}]}),/<script>/)});

/* ---------- Runway forecast model ---------- */
const fx=require('./fixtures/usage-2026-11-08.json');
const H=3600000;
const fxNow=Math.max(...fx.providers.map(p=>Date.parse(p.updatedAt)))+60000;
const clone=o=>JSON.parse(JSON.stringify(o));
const model=(feed=fx,at=fxNow,failed=false)=>w.usageModel(feed,at,failed);
const close=(a,b,tol=.05)=>assert.ok(Math.abs(a-b)<=tol,`${a} not within ${tol} of ${b}`);

test('frozen snapshot: Codex runs out early, Claude on pace with a session',()=>{
 const m=model(),c=m.P.codex.weekly,a=m.P.claude.weekly;
 assert.equal(c.L,54);close(c.safe*24,11.15);close(c.avg*24,21.31);close(c.r24.r*24,13.97);
 assert.equal(c.status,'bad');assert.ok(c.recent.out<c.end&&c.week.out<c.recent.out);
 assert.equal(m.P.codex.session,null,'Codex has no session window and none is invented');
 assert.equal(a.status,'pace','+1.5 pts is inside the ±3 near-even band');assert.equal(a.recent.out,null);
 assert.equal(m.P.claude.session.state,'ok');
 const v=w.verdict(m);assert.match(v,/Codex.*runs out.*11\.2% a day/);assert.match(v,/Claude.*is on pace/);assert.doesNotMatch(v,/has room/);
});
test('runway chart, tiles and history render without NaN',()=>{
 const m=model(),r=w.runway(m,360);assert.match(r.svg,/^<svg/);assert.doesNotMatch(r.svg+w.tile(m,'codex')+w.tile(m,'claude')+w.dailyChart(m,360)+w.tokenChart(m,360)+w.runwayLegend(m)+w.runwayTip(m,fxNow+5*H),/NaN|undefined|Infinity/);
 assert.doesNotMatch(w.tile(m,'codex'),/Session/);assert.match(w.tile(m,'claude'),/Session/);assert.match(w.tile(m,'codex'),/2 free full resets/);
 assert.doesNotMatch(w.runway(m,360,'codex').svg,/Claude \d+%/);
});
test('Claude reset jitter of one second keeps the samples',()=>{
 const m=model(),a=m.P.claude.weekly,end=a.end;
 const jittered=fx.history.filter(h=>h.r?.claude?.secondary&&Date.parse(h.r.claude.secondary)!==end&&Math.abs(Date.parse(h.r.claude.secondary)-end)<=2000);
 assert.ok(jittered.length>0,'fixture contains jittered reset strings');
 for(const h of jittered)assert.ok(a.series.some(s=>s[0]===Date.parse(h.t)));
 assert.equal(w.sameReset('2026-11-13T14:00:00Z','2026-11-13T13:59:59Z'),true);assert.equal(w.sameReset('2026-11-13T14:00:05Z','2026-11-13T13:59:59Z'),false);
});
test('stale reading or failed feed pauses forecasts',()=>{
 for(const m of [model(fx,fxNow+31*60000),model(fx,fxNow,true)]){const c=m.P.codex.weekly;assert.equal(c.forecastOk,false);assert.equal(c.status,'stale');assert.match(w.verdict(m),/old, so forecasts are paused/);assert.equal(w.insights(m).length,0);}
});
test('provider error, passed reset and missing reset are explained, not charted',()=>{
 const f=clone(fx);f.providers[0]={id:'codex',name:'Codex',error:'Fetch failed'};
 assert.equal(model(f).P.codex.weekly.state,'error');assert.match(w.tile(model(f),'codex'),/Provider unavailable/);
 const late=model(fx,Date.parse('2026-11-14T00:00:00Z'));assert.equal(late.P.codex.weekly.state,'expired');assert.match(w.runway(late).svg,/No weekly quota/);
 const g=clone(fx);delete g.providers[0].windows[0].resetsAt;assert.equal(model(g).P.codex.weekly.state,'noreset');
});
test('early window has no forecast; zero left is used up, not unknown',()=>{
 const f=clone(fx),cw=f.providers[0].windows[0];cw.resetsAt=new Date(Date.parse(f.providers[0].updatedAt)+(10080-360)*60000).toISOString();cw.usedPercent=3;
 const e=model(f).P.codex.weekly;assert.equal(e.early,true);assert.equal(e.forecastOk,false);assert.equal(e.avg,null);
 const z=clone(fx);z.providers[0].windows[0].usedPercent=100;const zm=model(z);assert.equal(zm.P.codex.weekly.status,'empty');assert.match(w.verdict(zm),/Codex.*used up/);
});
test('a collection gap at the 24h mark withholds the 24h rate',()=>{
 const f=clone(fx),M=Date.parse(f.providers[0].updatedAt),target=M-24*H;
 f.history=f.history.filter(h=>{const t=Date.parse(h.t);return t<target-3*H||t>target+H;});
 const c=model(f).P.codex.weekly;assert.equal(c.r24,null);assert.equal(c.recentKind,'week');assert.ok(c.forecastOk);
});
test('a refill inside history restarts the series',()=>{
 const p={id:'codex',updatedAt:'2026-11-06T16:00:00Z'},win={key:'secondary',usedPercent:5,windowMinutes:10080,resetsAt:'2026-11-13T00:00:00Z'};
 const h=[{t:'2026-11-06T02:00:00Z',u:{codex:{secondary:80}}},{t:'2026-11-06T06:00:00Z',u:{codex:{secondary:2}}},{t:'2026-11-06T10:00:00Z',u:{codex:{secondary:4}}}];
 const s=w.observed(p,win,h,Date.parse(win.resetsAt)-10080*60000,Date.parse(p.updatedAt));assert.deepEqual(s.map(x=>x[1]),[2,4,5]);
});
test('daily points: refill counts new use, quiet sampled day is zero, unsampled day is absent',()=>{
 const h=[{t:'2026-11-03T15:00:00',u:{codex:{secondary:90}}},{t:'2026-11-03T20:00:00',u:{codex:{secondary:95}}},{t:'2026-11-04T12:00:00',u:{codex:{secondary:3}}},{t:'2026-11-04T13:00:00',u:{codex:{secondary:3}}},{t:'2026-11-05T12:00:00',u:{codex:{secondary:3}}},{t:'2026-11-07T12:00:00',u:{codex:{secondary:9}}}];
 assert.deepEqual(w.dailyPoints(h,'codex','secondary').map(d=>[d.date,d.pts]),[['2026-11-03',5],['2026-11-04',3],['2026-11-05',0],['2026-11-07',6]]);
});
test('manual reset notice distinguishes confirmed zero, unknown, expired and stale',()=>{
 const notice=(resetCredits,age=0)=>w.resetNotice(model({providers:[{id:'codex',updatedAt:new Date(now-age).toISOString(),resetCredits}]},now));
 const offer={available:2,nextExpiresAt:new Date(now+H).toISOString()};
 assert.match(notice(offer),/2 free full resets/);
 assert.match(notice({available:0}),/no free resets/);
 for(const s of [notice(),notice(offer,H),notice({...offer,nextExpiresAt:new Date(now).toISOString()})])assert.match(s,/unable to verify/);
});
test('Gemini history excludes other resets and supplies the 24h rate',()=>{
 const reset=antigravitySample.windows.weekly.resetsAt;
 const sample=(hours,r)=>({t:new Date(now-hours*H).toISOString(),u:{antigravity:{weekly:5.5}},r:{antigravity:{weekly:r}}});
 const m=model({antigravity:antigravitySample,history:[sample(25,'2026-11-04T10:40:42Z'),sample(24,reset)]},now);
 const ag=m.P.antigravity.weekly;
 assert.equal(ag.series.length,2);close(ag.r24.r*24,10);
 assert.match(w.runway(m,360,'antigravity').svg,/polygon/);
 assert.doesNotMatch(w.runway(model({antigravity:antigravitySample},now,true)).svg,/circle/);
});
test('floats in insights, daily points, and charts are rounded to 1 decimal place',()=>{
 // Reproduce binary float drift: 46.36 - 0 = 46.36, 45.94 - 39.27 = 6.669999999999995
 const reset=antigravitySample.windows.weekly.resetsAt;
 const agNow={observedAt:new Date(now).toISOString(),windows:{
  weekly:{remainingPercent:54.06,resetsAt:reset},
  fiveHour:{remainingPercent:100,resetsAt:'2026-11-06T18:00:00Z'}
 }};
 const hist=[
  {t:new Date(now-24*H).toISOString(),u:{antigravity:{weekly:34.64}},r:{antigravity:{weekly:reset}}},
  {t:new Date(now-6*H).toISOString(),u:{antigravity:{weekly:39.27}},r:{antigravity:{weekly:reset}}},
  {t:new Date(now-3*H).toISOString(),u:{antigravity:{weekly:42.61}},r:{antigravity:{weekly:reset}}}
 ];
 const m=model({antigravity:agNow,history:hist},now);
 const ins=w.insights(m).map(i=>i.text).join(' ');
 assert.match(ins,/6\.7 points in the last 6h/);
 assert.doesNotMatch(ins,/\d+\.\d{2,}/);
 const daily=w.dailyChart(m,480);
 assert.doesNotMatch(daily,/\d+\.\d{2,}\s*(?:points|<\/text>)/);
 const tileHtml=w.tile(m,'antigravity');
 assert.match(tileHtml,/used 45\.9%/);
 // Legend groups series and resets into separate rows
 const leg=w.runwayLegend(m);
 assert.equal((leg.match(/class="legend-row"/g)||[]).length,2);
});
