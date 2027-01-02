
'use strict';
const $=id=>document.getElementById(id), all=(q,p=document)=>Array.from(p.querySelectorAll(q)), esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
if (!window.s2gOwner?.ok()||window.top!==window.self||new URLSearchParams(location.search).has('layout'))throw Error('Open the private desk directly');
const songs=window.SONGS;
if(!songs?.length || typeof window.clipURL!=='function'){
 $('desk').textContent='Catalog unavailable. Check the song list and audio source.';
 throw Error('Missing catalog or audio source');
}
const paths={songs:'M4 5h16M4 12h16M4 19h16M8 3v4m8 3v4m-5 3v4',bench:'M3 12v2m4-8v12m5-15v18m5-14v10m4-7v4',map:'M4 4h5v5H4zM15 15h5v5h-5zM6 9v8h9M15 4h5v5h-5zM9 6h6',words:'M4 5h16M4 10h12M4 15h16M4 20h8',duel:'M3 6h7v12H3zM14 6h7v12h-7z',up:'M6 11l6-6 6 6m-6-6v14',down:'M6 13l6 6 6-6m-6 6V5',density:'M4 5h16M4 10h16M4 15h16M4 20h16',expand:'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6',shrink:'M10 4v6H4m16 0h-6V4M4 14h6v6m4 0v-6h6',play:'M7 4v16l13-8z',pause:'M6 5h4v14H6zM15 5h4v14h-4z',back:'M5 5v14M19 5 9 12l10 7z',forward:'M19 5v14M5 5l10 7-10 7z',loop:'M17 2l4 4-4 4M3 12V9a3 3 0 013-3h15M7 22l-4-4 4-4m14-2v3a3 3 0 01-3 3H3',return:'M9 5l-6 6 6 6m-6-6h12a6 6 0 016 6v2'};
const ico=name=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}" ${['play','pause','back','forward'].includes(name)?'style="fill:currentColor"':''}/></svg>`;
let timer;function say(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,2400)}
const names={songs:'Songs',bench:'Workbench',map:'Take map',words:'Lyrics',duel:'A/B'}, defaults=Object.keys(names), slots=all('.slot'), density=['standard','dense','roomy'];
let order=defaults.slice(),active='songs',zoom=false,rail='middle';
const songShell=`<div id="filters"><div class="row spread"><span class="tag" id="overview"></span><span id="scaleHint" class="dim" title="Each take is a bar. Height is the exact overall score, color is its band. Hollow grey is unrated.">Bar height = overall · color = band</span></div><div id="stripe"></div><div id="bands"></div><div hidden id="scaleBox"></div>
<div class="libraryModes" id="modes" role="group" aria-label="Take library"><button data-mode="vocals" aria-pressed="false">Vocals</button><button data-mode="inst" aria-pressed="false">Instrumentals</button><button data-mode="all" aria-pressed="true">Both</button><button id="lyricsOnly">Lyrics only</button><button id="newAlbum">+ Album</button><button id="renameAlbum">Rename</button><button id="deleteAlbum" class="danger">Delete album</button></div>
<div class="row filterline"><input type="search" id="search" placeholder="Search" aria-label="Search songs or writers"><select id="sort" aria-label="Sort"><option value="order">Original</option><option value="new">Suno newest</option><option value="old">Suno oldest</option><option value="best">Best first</option><option value="blank">Most blanks</option><option value="title">Title A to Z</option></select><select id="session" data-test="session" aria-label="Listening session" title="Listening session: show one Suno playlist's takes in its play order"></select><button id="unrated">Unrated</button><button id="elite">90+</button><button id="reset" title="Reset search, sort and filters">All</button></div>
<div class="row sessionline" id="sessionBar" hidden><span class="tag" id="sessionProgress" data-test="session-progress"></span><a id="sessionOpen" data-test="session-open" target="_blank" rel="noopener" title="Open this playlist in Suno, turn shuffle off and press Play once">Open playlist ↗</a></div>
<div class="row albumline"><label><span class="tag">Album</span><select id="album" data-test="album" aria-label="Target album"></select></label><button id="picksOnly">Picks only</button><span id="detail" class="cut"></span><span id="hover" class="cut"></span><input id="compactKeys" type="checkbox" aria-label="Select all results"><button id="bulk" class="danger" disabled>Clear checked</button></div></div>
<div id="scroll"><div class="headings songgrid"><input id="checkAll" type="checkbox" aria-label="Select all results"><span class="titlecol">Song / take</span><span>Overall</span><span class="vocalCol">Writing</span><span class="vocalCol">Delivery</span><span class="vocalCol">Hook</span><span>Production</span><span class="pickcol">Album</span><span class="clearcol">Board</span></div><div id="rows"></div></div>`;
for(const [i,id] of defaults.entries()){
 const panel=document.createElement('section');panel.id=id;panel.setAttribute('aria-label',names[id]);
 panel.innerHTML=`<div class="cap">${ico(id)}<h2>${names[id]}</h2><span class="pill" id="${id}Count"></span>${id==='songs'?'<button id="openLibrary" title="All catalog records, Classic scores and saved decisions">Library</button><button id="nextBlank" title="Target the next unrated take in results">Unrated ↗</button><button id="scale" title="Adjust rating weights">Scale</button>':''}<div class="tools"></div></div><div id="${id}Body" class="body ${id==='songs'?'':'stack'}">${id==='songs'?songShell:''}</div>`;
 slots[i].append(panel);
}
// Slot zero spans the desk. Other slots share two independent vertical splits.
const layoutKey='s2g.studio.layout.v1.'+s2gOwner.scope;
const initialSizes=()=>({wide:[.49,.25,.26],compact:[.59,.41],middle:[.49,.51],right:[.56,.44],four:[.25,.25,.25,.25],triple:[.44,.29,.27],lyrics:[.37,.28,.35]});
let sizes=initialSizes(),beforeColumn=null,fullLyrics=false,hiddenCards=new Set();
const validOrder=a=>Array.isArray(a)&&a.length===defaults.length&&defaults.every(id=>a.includes(id));
try{
 const savedLayout=JSON.parse(localStorage.getItem(layoutKey));
 if(validOrder(savedLayout?.order)){
  order=savedLayout.order;
  fullLyrics=savedLayout.fullLyrics??(order[0]==='words'&&validOrder(savedLayout.beforeColumn));
  if(fullLyrics)order=['songs','bench','map','duel','words'];
  if(Array.isArray(savedLayout.hidden))hiddenCards=new Set(defaults.filter(id=>savedLayout.hidden.includes(id)));
  if(hiddenCards.size===defaults.length)hiddenCards.clear();
  if(validOrder(savedLayout.beforeColumn))beforeColumn=savedLayout.beforeColumn;
  for(const key of Object.keys(sizes)){
   const parts=savedLayout.sizes?.[key];
   if(Array.isArray(parts)&&parts.length===sizes[key].length&&parts.every(x=>Number.isFinite(x)&&x>0&&x<1)&&Math.abs(parts.reduce((a,b)=>a+b)-1)<.001)sizes[key]=parts;
  }
 }
}catch{/* Layout storage must not block opening scores. */}
function keepLayout(){try{localStorage.setItem(layoutKey,JSON.stringify({order,sizes,beforeColumn,fullLyrics,hidden:[...hiddenCards]}))}catch{say('Layout is temporary in this browser')}}
const phone=()=>innerWidth<=810;
const layoutStamp=()=>phone()?'phone':innerWidth<960?'compact':'desktop';
let stamp='',columnKey='wide';
function drawSizes(){
 for(const [key,parts] of Object.entries(sizes)){
  const min=['wide','compact','lyrics'].includes(key)?'300px':key==='four'?'min(95px,20%)':key==='triple'?'min(120px,25%)':'min(145px,35%)';
  $('desk').style.setProperty('--split-'+key,parts.map(n=>`minmax(${min},${n*100}fr)`).join(' 10px '));
 }
 for(const handle of all('.split')){
  const key=handle.dataset.axis||columnKey;
  handle.setAttribute('aria-valuenow',Math.round(100*sizes[key][+handle.dataset.index]));
 }
}
function divider(parent,before,axis,index,label){
 const el=document.createElement('div');el.className='split '+(axis?'horizontal':'vertical');el.tabIndex=0;
 el.dataset.axis=axis;el.dataset.index=index;el.setAttribute('role','separator');el.setAttribute('aria-label',label);
 el.setAttribute('aria-orientation',axis?'horizontal':'vertical');el.title=label+' · Drag or use arrows · Double-click to reset';
 parent.insertBefore(el,before);
 const key=()=>axis||columnKey;
 function geometry(){
  const boxes=[...parent.children].filter(x=>!x.classList.contains('split')&&x.getClientRects().length);
  return boxes.map(x=>axis?x.offsetHeight:x.offsetWidth);
 }
 function resize(widths,delta){
  const total=widths.reduce((a,b)=>a+b,0),min=axis==='four'?Math.min(95,total*.20):axis==='triple'?Math.min(120,total*.25):axis?Math.min(145,total*.35):300;
  if(!total||index+1>=widths.length)return;
  const step=Math.max(min-widths[index],Math.min(delta,widths[index+1]-min));
  sizes[key()]=widths.map((w,i)=>(w+(i===index?step:i===index+1?-step:0))/total);drawSizes();
 }
 const pos=e=>axis?e.clientY:e.clientX;
 let drag;
 el.onpointerdown=e=>{if(e.button!==0)return;el.setPointerCapture(e.pointerId);drag={at:pos(e),widths:geometry()};el.focus();e.preventDefault()};
 el.onpointermove=e=>{if(drag&&el.hasPointerCapture(e.pointerId))resize(drag.widths,pos(e)-drag.at)};
 el.onlostpointercapture=()=>{drag=null;keepLayout()};
 el.ondblclick=()=>{sizes[key()]=initialSizes()[key()];drawSizes();keepLayout()};
 el.onkeydown=e=>{const dir=(axis?['ArrowUp','ArrowDown']:['ArrowLeft','ArrowRight']).indexOf(e.key);if(dir<0)return;e.preventDefault();resize(geometry(),dir?16:-16);keepLayout()};
}
// Reflow existing sections without rebuilding rating or lyric controls.
function placeCards(){
 const desk=$('desk'),mobile=phone(),ids=order.filter(id=>mobile||!hiddenCards.has(id));
 if(!ids.includes(active))active=ids[0];
 const groups=mobile?[ids]:fullLyrics?
  [['songs'],order.filter(id=>id!=='songs'&&id!=='words'),['words']]:
  [[order[0]],order.slice(1,3),order.slice(3)];
 let cols=groups.map(group=>group.filter(id=>ids.includes(id))).filter(group=>group.length);
 if(!mobile&&innerWidth<960&&cols.length===3)cols=[cols[0].concat(cols[1]),cols[2]];
 const next=JSON.stringify([layoutStamp(),cols,fullLyrics]);if(stamp===next)return;stamp=next;
 const positions=new Map(order.map((id,i)=>[id,slots[i]]));
 const rails=[$('left'),$('middle'),$('right')];
 for(const handle of all('.split',desk))handle.remove();
 for(const [i,r] of rails.entries()){
  const group=cols[i]||[];
  r.classList.toggle('empty',!group.length);r.classList.add('visible');
  const axis=group.length===4?'four':group.length===3?'triple':i===2?'right':'middle';
  r.style.gridTemplateRows=group.length<=1?'minmax(0,1fr)':`var(--split-${axis})`;
  if(i&&group.length&&!mobile)divider(desk,r,'',i-1,'Resize columns '+i+' and '+(i+1));
  group.forEach((id,j)=>{const slot=positions.get(id);r.append(slot);if(j&&!mobile)divider(r,slot,axis,j-1,'Resize '+names[group[j-1]]+' and '+names[id])});
 }
 for(const id of order)if(!ids.includes(id))$('parked').append(positions.get(id));
 columnKey=cols.length===2?'compact':fullLyrics?'lyrics':'wide';
 desk.style.gridTemplateColumns=cols.length===1?'minmax(0,1fr)':`var(--split-${columnKey})`;
 drawSizes();
}
let priorStamp=layoutStamp();window.addEventListener('resize',()=>{if(priorStamp!==layoutStamp()){priorStamp=layoutStamp();arrange()}});
function arrange(){
 placeCards();
 order.forEach((id,i)=>{const p=$(id);if(p.parentNode!==slots[i]) slots[i].append(p);p.classList.toggle('big',zoom&&active===id);p.classList.toggle('focused',active===id);
 const den=+p.dataset.density||0;p.classList.toggle('dense',den===1);p.classList.toggle('roomy',den===2);
 p.querySelector('.tools').innerHTML=[['up','Move earlier'],['down','Move later'],['density','Density: '+density[den]+'. Switch to '+density[(den+1)%3]],['expand',zoom?'Restore size':'Expand panel']].map(([action,title])=>`<button class="${(action==='density'&&den)||(action==='expand'&&zoom)?'changed':''}" title="${title}" aria-label="${names[id]}: ${title}" data-tool="${action}">${ico(action==='expand'&&zoom?'shrink':action)}</button>`).join('');});
 $('words').querySelector('.tools').insertAdjacentHTML('afterbegin',`<button data-tool="column" title="Toggle full-height lyrics beside other cards" aria-pressed="${fullLyrics}">${fullLyrics?'Restore':'Full column'}</button>`);
 $('desk').classList.toggle('zoom',zoom);
 $('tabs').innerHTML=order.map(id=>{const on=phone()?id===active:!hiddenCards.has(id);
  return `<button class="${on?'on':''}" aria-pressed="${on}" title="${phone()?'Show':on?'Hide':'Show'} ${names[id]}" data-tab="${id}">${names[id]}</button>`}).join('');
 describeSongsTab();
}
function describeSongsTab(){
 if(!phone()||active!=='songs')return;
 const tab=$('tabs').querySelector('[data-tab=songs]'),open=!$('filters').classList.contains('folded');
 tab.setAttribute('aria-expanded',String(open));
 tab.setAttribute('aria-controls','filters');
 tab.title=open?'Hide song filters and score chart':'Show song filters and score chart';
 tab.setAttribute('aria-label','Songs: '+tab.title);
 tab.innerHTML=`Songs <span aria-hidden="true">${open?'▴':'▾'}</span>`;
}
function view(id){active=id;if(!phone()&&hiddenCards.delete(id))keepLayout();if(zoom&&!$(id).classList.contains('big'))zoom=false;arrange()}
$('tabs').onclick=e=>{
 const tab=e.target.closest('[data-tab]');if(!tab)return;
 const id=tab.dataset.tab;
 if(phone()&&id==='songs'&&active===id){
  $('filters').classList.toggle('folded');
  describeSongsTab();
  return;
 }
 if(phone())return view(id);
 zoom=false;
 if(hiddenCards.delete(id))active=id;
 else if(hiddenCards.size<defaults.length-1)hiddenCards.add(id);
 else return say('Show another card before hiding the last one');
 arrange();keepLayout();
};
$('desk').addEventListener('click',e=>{const b=e.target.closest('[data-tool]');if(!b)return;const p=b.closest('section'),i=order.indexOf(p.id),a=b.dataset.tool;active=p.id;
 if(a==='column'){
  zoom=false;rail='middle';
  if(fullLyrics){order=beforeColumn||defaults.slice();beforeColumn=null;fullLyrics=false}
  else{beforeColumn=order.slice();fullLyrics=true;order=['songs','bench','map','duel','words']}
 }else if(a==='density'){p.dataset.density=((+p.dataset.density||0)+1)%3;say(names[p.id]+' · '+density[p.dataset.density])}else if(a==='expand')zoom=!zoom;else{beforeColumn=null;fullLyrics=false;const j=(i+(a==='up'?-1:1)+order.length)%order.length;[order[i],order[j]]=[order[j],order[i]];say(names[p.id]+' moved to slot '+(j+1))}arrange();keepLayout()});
$('layout').onclick=()=>{sizes=initialSizes();drawSizes();beforeColumn=null;hiddenCards.clear();fullLyrics=false;zoom=false;order=defaults.slice();for(const id of defaults)$(id).dataset.density=0;rail='middle';view('songs');keepLayout();say('Layout restored')};
const metrics=['Overall','Writing','Delivery','Hook','Production'], keys=['score','writing','delivery','hook','production'],
 defaultsW=[30,30,20,20], prior=new Map(), originalNotes=new Map(),
 albums=['Classic picks · local copy','Shortlist','Alternates'],membership=albums.map((a,i)=>new Set(i?[]:songs.filter(s=>s.album).map(s=>s.id)));
const bySong=new Map(),byTake=new Map(),byVer=new Map(),owner=new Map(),target=new Map(),checked=new Set(),retired=new Map(),changes=[],trail=[],marks=new Map(),inkEdited=new Set();
for(const s of songs){bySong.set(s.id,s);target.set(s.id,s.takes[0].id);for(const t of s.takes){byTake.set(t.id,t);prior.set(t.id,t.score);originalNotes.set(t.id,t.note??"");owner.set(t.id,s);for(const k of keys.slice(1))t[k]=null}for(const v of s.versions){byVer.set(v.id,v);owner.set(v.id,s)}}
let mode='all';
// Listening sessions (sessions.js): numbered Suno playlists frozen in board order. While one is
// selected, the list, take arrows and counts follow that playlist's play order only.
const sessionKey='s2g.studio.session.v1.'+s2gOwner.scope;
const sessionList=(Array.isArray(window.LISTENING_SESSIONS)?window.LISTENING_SESSIONS:[]).filter(x=>x&&typeof x.id==='string'&&Array.isArray(x.takes)&&x.takes.length).map(x=>({...x,order:new Map(x.takes.map((c,i)=>['t'+c,i]))}));
let session=null;try{session=sessionList.find(x=>x.id===localStorage.getItem(sessionKey))||null}catch{}
const inMode=t=>session?session.order.has(t.id):mode==='all'||(t.type==='Instrumental')===(mode==='inst');
const isInst=t=>!!t&&t.type==='Instrumental';
const instView=()=>session?session.mode==='inst':mode==='inst';
const naMetric=(t,i)=>isInst(t)&&i>=1&&i<=3;
const editableMetric=(t,i)=>!!t&&i>=1&&i<=4&&!naMetric(t,i);
const metricIndexes=t=>isInst(t)?[0,4]:[0,1,2,3,4];
const dated=()=>['new','old'].includes($('sort').value);
const bySession=(a,b)=>session.order.get(a.id)-session.order.get(b.id);
function byDate(a,b){
 const x=Date.parse(a?.createdAt),y=Date.parse(b?.createdAt);
 if(!Number.isFinite(x)||!Number.isFinite(y))return Number.isFinite(y)-Number.isFinite(x);
 return $('sort').value==='new'?y-x:x-y;
}
function ordered(list){return session?list.sort(bySession):dated()?list.sort(byDate):list}
const alive=x=>!!x&&!x.unavailable&&!retired.has(x.id),takes=s=>s?ordered(s.takes.filter(t=>alive(t)&&inMode(t))):[],versions=s=>s?s.versions.filter(v=>alive(v)&&takes(s).some(t=>t.vid===v.id)):[],score=x=>x??'·',rate=t=>t.score===null?'unrated':t.score,ver=t=>byVer.get(t?.vid),getTarget=s=>byTake.get(target.get(s?.id)),best=s=>Math.max(-1,...takes(s).map(t=>t.score??-1)),blank=s=>takes(s).filter(t=>t.score===null).length;
let current=songs[0],lyric=current.versions.find(v=>v.id===current.takes[0].vid)||current.versions[0],compare=null,results=[],album=0,band=-1,onlyPicks=false,pair=[current.takes[0],current.takes[1]||songs.flatMap(s=>s.takes)[1]||current.takes[0]],lastEdit=null;
const focusTake=()=>getTarget(current),picked=s=>membership[album].has(s.id),slotName=t=>t?`${owner.get(t.id).title} · ${t.label} / ${ver(t).label}`:'Empty',available=t=>alive(t)&&alive(owner.get(t.id));
const colors=['#7c8a98','#ff5c66','#ff9948','#60afff','#c598ff','#3fdc8a'],bandNames=['Unrated','Low','Develop','Promising','Contender','Elite'];let low=74,mid=89;
const bucket=x=>x===null?0:x<=50?1:x<=low?2:x<=mid?3:x<=95?4:5,tone=x=>colors[bucket(x)],ranges=()=>['Unrated','0-50','51-'+low,(low+1)+'-'+mid,(mid+1)+'-95','96-100'];
// Writer credit with its original version, e.g. "Cold Read v2". IDs and V/T labels are untouched.
const who=x=>x.writer+(x.writerVersion?' '+x.writerVersion:''),why=x=>x.provenance?' title="'+esc(x.provenance)+'"':'';
function runtimeSec(s){if(typeof s==='boolean'||s==null||s==='')return null;const n=Number(s);return Number.isFinite(n)&&n>0?n:null}
function runtime(s){const n=runtimeSec(s);if(n===null)return '--:--';const total=Math.round(n);return total>0?Math.floor(total/60)+':'+String(total%60).padStart(2,'0'):'--:--'}
const runtimeLabel=t=>runtimeSec(t?.duration)!==null?runtime(t.duration):'Unknown runtime';
const match=t=>band===7?t.score>=90:band<0||bucket(t.score)===band;
function overview(){const activeSongs=songs.filter(s=>alive(s)&&takes(s).length>0),ts=activeSongs.flatMap(takes),counts=colors.map(()=>0);for(const t of ts)counts[bucket(t.score)]++;
 $('overview').textContent=`${ts.length} takes · ${ts.length-counts[0]} rated`;$('songsCount').textContent=`${results.length}/${activeSongs.length}`;
 $('stripe').innerHTML=counts.map((n,i)=>n?`<i style="flex:${n};background:${colors[i]}"></i>`:'').join('');
 $('bands').innerHTML=ranges().map((r,i)=>`<button data-band="${i}" class="${band===i?'on':''}" style="--c:${colors[i]}" title="${bandNames[i]} · ${r} · ${counts[i]} takes · click to filter"><b>${counts[i]}</b><em>${bandNames[i]}</em><span>${r}</span></button>`).join('');
 $('unrated').classList.toggle('on',band===0);$('elite').classList.toggle('on',band===7);$('picksOnly').classList.toggle('on',onlyPicks);$('reset').classList.toggle('on',band<0&&!onlyPicks&&!$('search').value);$('nextBlank').disabled=!results.some(s=>blank(s));sessionUI();
}
let weights=defaultsW.slice();
const values=t=>keys.slice(1).map(k=>t[k]), total=w=>w.reduce((sum,n)=>sum+n,0);
function calculate(t){
 if(isInst(t)){t.score=t.production!==null?t.production:prior.get(t.id);return}
 const a=values(t);
 t.score=a.includes(null)?prior.get(t.id):Math.round(total(a.map((n,i)=>n*weights[i]))/total(weights));
}
function source(t){
 const p=prior.get(t.id);
 if(isInst(t))return [t.production!==null?'Production':'',p!==null?'Prior '+p:t.production===null?'Unrated':''].filter(Boolean).join(' · ');
 const n=values(t).filter(x=>x!==null).length;
 return [n===4?'Weighted':n?'Partial '+n+'/4':'',p!==null?'Prior '+p:!n?'Unrated':''].filter(Boolean).join(' · ');
}
function applyWeights(w){
 weights=w;byTake.forEach(calculate);scaleBox();refresh()
}
function scaleBox(){
 $('scaleBox').innerHTML='<strong>Score weights</strong> · Enter four positive numbers. <small>We divide by their sum and round once. Until all four ratings are filled, Overall keeps the prior score or stays blank. Instrumentals use Production directly as Overall.</small><div class="row wrap">'+weights.map((w,i)=>'<label>'+metrics[i+1]+' <input type="number" step="any" value="'+w+'"></label>').join('')+'<button id="applyWeights">Apply</button><button id="factory">Reset</button></div>';
 function use(w){
  if(!validWeights(w))return say('Enter four positive weights.');
  const old=weights;
  pushChange('Score weights',()=>applyWeights(old),[],()=>applyWeights(w));applyWeights(w)
 }
 $('applyWeights').onclick=()=>use(all('input',$('scaleBox')).map(x=>x.valueAsNumber));
 $('factory').onclick=()=>use(defaultsW.slice())
}
const validWeights=w=>Array.isArray(w)&&w.length===4&&w.every(n=>Number.isFinite(n)&&n>0)&&Number.isFinite(total(w)*100);
$('scale').onclick=()=>{scaleBox();$('scaleBox').hidden=!$('scaleBox').hidden;$('scale').classList.toggle('on',!$('scaleBox').hidden)};
function albumOptions(){ $('album').innerHTML=albums.map((a,i)=>`<option value="${i}">${esc(a==='Classic picks · local copy'?'Classic picks':a)} (${songs.filter(s=>alive(s)&&membership[i].has(s.id)).length})</option>`).join('');$('album').value=album;$('album').title=albums[album];$('deleteAlbum').disabled=albums.length===1 }
function filtered(){const q=$('search').value.trim().toLowerCase();const out=songs.filter(s=>alive(s)&&takes(s).length>0&&(!onlyPicks||picked(s))&&(band<0||takes(s).some(match))&&[s.title,...versions(s).flatMap(v=>[v.writer,who(v)]),...takes(s).flatMap(t=>[t.writer,who(t)])].some(v=>v.toLowerCase().includes(q)));
 if(session)return out.sort((a,b)=>bySession(takes(a).find(match),takes(b).find(match)));
 if(dated())return out.sort((a,b)=>byDate(takes(a).find(match),takes(b).find(match)));
 const sort={title:(a,b)=>a.title.localeCompare(b.title),best:(a,b)=>best(b)-best(a),blank:(a,b)=>blank(b)-blank(a)}[$('sort').value];return sort?out.sort(sort):out}
function ensure(s,align=false){const list=takes(s),old=getTarget(s);if(!list.includes(old)||(align&&(dated()||session))||(align&&band>=0&&!match(old)))target.set(s.id,(list.find(match)||list[0])?.id)}
function number(t,i,s,inline){const vocalCol=i>=1&&i<=3,na=naMetric(t,i),cls=['num',vocalCol?'vocalCol':'',na?'na':''].filter(Boolean).join(' ');return `<input ${i?'':'readonly tabindex="-1" aria-readonly="true"'} ${na?'disabled tabindex="-1" aria-disabled="true" title="Not applicable for instrumentals"':t?'':'disabled'} type="number" inputmode="numeric" min="0" max="100" step="1" autocomplete="off" class="${cls}" data-index="${i}" data-song="${s.id}" data-test="${inline?'inline':i?'metric':'score'}" aria-label="${esc(s.title)} ${esc(t?.label||'')} ${metrics[i]}${na?' (not applicable)':''}" value="${na?'':(t?.[keys[i]]??'')}" placeholder="${na?'—':'·'}" style="--c:${tone(t?.score??null)}">`}
function dotTitle(t){return `${t.createdAt?.slice(0,10)||"Undated"} · ${t.label} / ${ver(t).label} · ${runtimeLabel(t)} · ${t.score===null?'unrated':t.score+' '+bandNames[bucket(t.score)]} · ${source(t)}`}
function rowHTML(s){const ts=takes(s),t=getTarget(s),sid=s.id;
 return `<div id="row-${sid}" class="songgrid song ${s===current?'current':''}" data-row="${sid}"><input type="checkbox" class="check" aria-label="Select ${esc(s.title)}" ${checked.has(sid)?'checked':''}><button class="play" data-test="play" data-song="${sid}" title="Open ${esc(s.title)} in Suno ↗" ${t?'':'disabled'}>${ico('play')}</button><button class="titleBtn" title="Inspect ${esc(s.title)}"><span class="cut">${esc(s.title)}</span><span class="target">${esc(t?.label||'No takes')}</span></button>${keys.map((k,i)=>number(t,i,s,true)).join('')}<button data-test="pick" data-song="${sid}" class="pick ${picked(s)?'in':''}" aria-pressed="${picked(s)}" title="${picked(s)?'Remove from':'Add to'} ${esc(albums[album])}">${picked(s)?'✓ In':'+ Pick'}</button><button class="clear danger" data-test="clear" data-song="${sid}" title="Clear song from active board">Clear</button><div class="footrow"><small class="linkV">${esc(t?ver(t).label:'No takes')}</small><small class="runtime" data-test="row-runtime" title="${esc(runtimeLabel(t))}">${esc(runtime(t?.duration))}</small><div class="dots">${ts.map(x=>`<button class="dot ${t===x?'selected':''} ${x.score===null?'nil':''}" data-test="dot" data-take="${x.id}" style="--c:${tone(x.score)};--h:${x.score??0}" title="${esc(dotTitle(x))}" aria-label="${esc(dotTitle(x))}" aria-pressed="${x===t}">${score(x.score)}</button>`).join('')}</div><small class="provenance">${t?source(t):""}</small><small class="summary">${ts.length-blank(s)}/${ts.length} rated</small><small class="meta">${versions(s).length}V · best ${best(s)<0?'·':best(s)}</small></div></div>`}
function rowOf(s){return s?$('row-'+s.id):null}
function syncRow(s,skip){const r=rowOf(s),t=getTarget(s);if(!r||!t)return;r.querySelector('.target').textContent=t.label;r.querySelector('.linkV').textContent=ver(t).label+(alive(ver(t))?'':' retired');const rt=r.querySelector('.runtime');if(rt){rt.textContent=runtime(t.duration);rt.title=runtimeLabel(t)}
 for(const el of all('.num',r)){const i=+el.dataset.index,na=naMetric(t,i);el.classList.toggle('na',na);el.disabled=na;if(i){if(na){el.tabIndex=-1;el.setAttribute('aria-disabled','true');el.title='Not applicable for instrumentals'}else{el.removeAttribute('tabindex');el.removeAttribute('aria-disabled');el.removeAttribute('title')}}el.placeholder=na?'—':'·';if(el!==skip)el.value=na?'':(t[keys[i]]??'');el.setAttribute('aria-label',s.title+' '+t.label+' '+metrics[i]+(na?' (not applicable)':''));el.style.setProperty('--c',tone(t.score))}
 for(const d of all('.dot',r)){const x=byTake.get(d.dataset.take);d.style.setProperty('--c',tone(x.score));d.style.setProperty('--h',x.score??0);d.classList.toggle('nil',x.score===null);d.classList.toggle('selected',x===t);d.setAttribute('aria-pressed',x===t);d.textContent=score(x.score);d.title=dotTitle(x);d.setAttribute('aria-label',d.title)}
 r.querySelector('.provenance').textContent=source(t);r.querySelector('.summary').textContent=`${takes(s).length-blank(s)}/${takes(s).length} rated`;r.querySelector('.meta').textContent=`${versions(s).length}V · best ${best(s)<0?'·':best(s)}`;
}
function bulkState(){const n=results.filter(s=>checked.has(s.id)).length;for(const el of [$('checkAll'),$('compactKeys')]){el.checked=!!n&&n===results.length;el.indeterminate=!!n&&n<results.length;el.disabled=!results.length}$('bulk').disabled=!n;$('bulk').textContent=n?'Clear '+n+' checked':'Clear checked';$('detail').textContent=n?`${n} selected`:'Tab across · select a bar to rate'}
function songsScroller(){return phone()?$('songsBody'):$('scroll')}
function renderRows(reset=false,align=false){$('scroll').classList.toggle('inst-only',instView());const sc=songsScroller(),top=sc.scrollTop;results=filtered();for(const s of results)ensure(s,align);$('rows').innerHTML=results.map(rowHTML).join('')||'<div class="blank">No active matches. Try All or restore from History.</div>';sc.scrollTop=reset?0:top;bulkState();albumOptions();overview();playerUI()}
function book(t){if(!t)return;const i=trail.indexOf(t);if(i>=0)trail.splice(i,1);trail.unshift(t);trail.length=Math.min(12,trail.length)}
function select(s,t=getTarget(s),skip){const old=current,was=focusTake();current=s;if(t)target.set(s.id,t.id);if(old!==s||was!==t){lyric=t?ver(t):versions(s)[0];compare=null;pending=[];book(t);rowOf(old)?.classList.remove('current');rowOf(s)?.classList.add('current');syncRow(s,skip);work();playerUI();if(session)sessionUI()}}
function reveal(s){const r=rowOf(s),sc=songsScroller();if(r&&sc){const a=r.getBoundingClientRect(),b=sc.getBoundingClientRect();if(a.top<b.top+28||a.bottom>b.bottom)sc.scrollTop+=a.top-b.top-32}}
function resetFilters(){band=-1;onlyPicks=false;$('sort').value='order';$('search').value=''}
function filterChange(){const was=focusTake(),old=current;renderRows(true,true);if(results.length&&!results.includes(current)){current=results[0]}if(old!==current||focusTake()!==was||!current){lyric=ver(focusTake())||versions(current)[0];compare=null;pending=[]}for(const r of all('.song.current'))r.classList.remove('current');rowOf(current)?.classList.add('current');work();playerUI()}
function setBand(n){band=n===band?-1:n;filterChange()}
$('bands').onclick=e=>{const b=e.target.closest('[data-band]');if(b)setBand(+b.dataset.band)};$('elite').onclick=()=>setBand(7);$('unrated').onclick=()=>setBand(0);$('reset').onclick=()=>{resetFilters();filterChange()};$('sort').onchange=filterChange;$('search').oninput=filterChange;
function sessionTakes(x){return x.takes.map(c=>byTake.get('t'+c)).filter(available)}
function sessionUI(){
 const label=x=>{const ts=sessionTakes(x),n=ts.filter(t=>t.score!==null).length;return `${x.id==='mine-az'?'My Voice A-Z':x.name.replace('Studio ','').replace('Instrumentals','Inst')} · ${n}/${ts.length}${n===ts.length&&ts.length?' ✓':''}`};
 const groups=[['vocals','Vocals'],['inst','Instrumentals'],['radio','Studio Radio']].map(([m,g])=>{const xs=sessionList.filter(x=>x.mode===m);return xs.length?`<optgroup label="${g}">${xs.map(x=>`<option value="${esc(x.id)}">${esc(label(x))}</option>`).join('')}</optgroup>`:''}).join('');
 $('session').innerHTML=`<option value="">All takes</option>`+groups;$('session').value=session?.id||'';$('session').disabled=!sessionList.length;
 $('session').classList.toggle('on',!!session);$('sort').disabled=!!session;$('sort').title=session?'Sorted by the listening session':'';
 $('sessionBar').hidden=!session;if(!session)return;
 const ts=sessionTakes(session),n=ts.filter(t=>t.score!==null).length,t=focusTake(),at=ts.indexOf(t);
 $('sessionProgress').textContent=`${n}/${ts.length} rated · ${at<0?'':'take '+(at+1)+' of '+ts.length+' · '}${session.name} · ${Math.round(session.minutes)} min`;
 $('sessionOpen').hidden=!session.playlist;if(session.playlist)$('sessionOpen').href=session.playlist;
}
function setSession(id){
 session=sessionList.find(x=>x.id===id)||null;try{session?localStorage.setItem(sessionKey,session.id):localStorage.removeItem(sessionKey)}catch{}
 checked.clear();if(session){band=-1;onlyPicks=false;$('search').value=''}
 filterChange();
 if(session){const ts=sessionTakes(session),t=ts.find(x=>x.score===null)||ts[0];if(t){const s=owner.get(t.id);select(s,t);reveal(s)}say(session.name+' · press Play once in Suno')}
}
$('session').onchange=e=>setSession(e.target.value);
function setLibrary(value){
 if(session)setSession('');
 mode=value;checked.clear();
 for(const el of all('#modes [data-mode]'))el.setAttribute('aria-pressed',String(el.dataset.mode===mode));
 filterChange();
 if(!results.length&&mode!=='all'){band=-1;onlyPicks=false;$('search').value='';filterChange()}
}
$('modes').onclick=e=>{if(e.target.dataset.mode)setLibrary(e.target.dataset.mode)};
$('newAlbum').onclick=()=>{
 const name=prompt('New local album name (up to 60 characters)')?.trim();if(!name)return;
 if(name.length>60||albums.some(a=>a.toLowerCase()===name.toLowerCase()))return say('Use a unique album name up to 60 characters');
 album=albums.push(name)-1;membership.push(new Set());onlyPicks=false;filterChange();
};
$('renameAlbum').onclick=()=>{
 const name=prompt('Rename local album',albums[album])?.trim();if(!name||name===albums[album])return;
 if(name.length>60||albums.some((a,i)=>i!==album&&a.toLowerCase()===name.toLowerCase()))return say('Use a unique album name up to 60 characters');
 albums[album]=name;renderRows();historyPanel();
};
$('deleteAlbum').onclick=()=>{
 if(albums.length===1)return;
 const name=albums[album];
 if(!confirm(`Delete local album “${name}” (${membership[album].size} picks)? Only this list is removed. Songs, ratings, notes, other albums and Suno stay unchanged.`))return;
 membership.splice(album,1);albums.splice(album,1);album=Math.min(album,albums.length-1);onlyPicks=false;filterChange();historyPanel();say('Removed album: '+name);
};
$('album').onchange=()=>{album=+$('album').value;if(onlyPicks)filterChange();else renderRows()};$('picksOnly').onclick=()=>{onlyPicks=!onlyPicks;filterChange()};
for(const el of [$('compactKeys'),$('checkAll')])el.onchange=()=>{for(const s of results)el.checked?checked.add(s.id):checked.delete(s.id);for(const box of all('.check'))box.checked=el.checked;bulkState()};
$('rows').onchange=e=>{if(e.target.matches('.check')){const id=e.target.closest('.song').dataset.row;e.target.checked?checked.add(id):checked.delete(id);bulkState()}};
$('bulk').onclick=()=>archive('song',results.filter(s=>checked.has(s.id)));
$('rows').onclick=e=>{const el=e.target,r=el.closest('.song');if(!r||el.matches('input'))return;const s=bySong.get(r.dataset.row),b=el.closest('button');if(b?.matches('.clear'))return archive('song',[s]);if(b?.matches('.pick')){const set=membership[album],was=picked(s);
 const update=inAlbum=>{if(inAlbum)set.add(s.id);else set.delete(s.id);refresh()};
 pushChange('Album pick · '+s.title,()=>update(was),[],()=>update(!was));
 if(picked(s))set.delete(s.id);else set.add(s.id);if(onlyPicks)renderRows();else{b.classList.toggle('in',picked(s));b.textContent=picked(s)?'✓ In':'+ Pick';b.title=(picked(s)?'Remove from ':'Add to ')+albums[album];b.setAttribute('aria-pressed',picked(s));albumOptions()}return}
 const t=b?.matches('.dot')?byTake.get(b.dataset.take):getTarget(s);select(s,t);if(b?.matches('.play'))openSuno(t);if(b?.matches('.titleBtn'))view('bench')};
$('rows').onmouseover=e=>{const b=e.target.closest('.dot');if(b){$('hover').textContent=b.title;$('detail').hidden=true}};
$('rows').onmouseout=e=>{if(e.target.closest('.dot')){$('hover').textContent='';$('detail').hidden=false}};
function locate(t,where='songs'){if(t?.unavailable)return say('No active Suno audio · see Lyrics only');if(t&&!inMode(t))setLibrary('all');if(!available(t))return say('Restore this item in History first');const s=owner.get(t.id);if(!results.includes(s)){resetFilters();renderRows()}select(s,t);view(where);reveal(s);$('history').hidden=true}
function queue(){return ordered(results.flatMap(takes)).filter(match)}
function step(list,start,delta){if(!list.length)return;let i=list.indexOf(start);return list[i<0?(delta>0?0:list.length-1):(i+delta+list.length)%list.length]}
$('nextBlank').onclick=()=>{const list=ordered(results.flatMap(takes)),start=list.indexOf(focusTake());for(let i=1;i<=list.length;i++){const t=list[(start+i)%list.length];if(t.score===null){locate(t);return}}};
function saveEdit(t){lastEdit=t;book(t);$('resume').disabled=false;$('resume').title='Return to '+slotName(t);$('resume').innerHTML=ico('return')+`<span class="cut resText">${esc(owner.get(t.id).title)} · ${esc(t.label)}</span>`}
$('resume').onclick=()=>locate(lastEdit);
$('rows').addEventListener('focusin',e=>{const el=e.target;if(el.matches('.num')){const s=bySong.get(el.dataset.song);select(s,getTarget(s),el);el.select()}});
$('desk').addEventListener('mouseup',e=>{if(e.target.matches('.num')){e.preventDefault();e.target.select()}});
$('rows').onkeydown=e=>{const el=e.target;if(!el.matches('.num')||e.key!=='Tab')return;const fields=all('.num:enabled:not([readonly])',$('rows')),next=fields[fields.indexOf(el)+(e.shiftKey?-1:1)];if(next){e.preventDefault();next.focus();next.select();reveal(bySong.get(next.dataset.song))}};
function edit(el){const s=bySong.get(el.dataset.song),t=getTarget(s),i=+el.dataset.index;if(!editableMetric(t,i))return;if(el.validity.badInput)el.value='';const raw=el.value,n=raw===''?null:Math.max(0,Math.min(100,Math.round(+raw)));if(n!==null&&+raw!==n)el.value=n;const before=t[keys[i]];
 if(before===n)return;
 const change=value=>{
  t[keys[i]]=value;calculate(t);
  if(rowOf(s)&&getTarget(s)===t){
   syncRow(s);if(current===s){syncBench();mapPanel()}duelPanel();rankRows(s)
  }else refresh()
 };
 pushChange(metrics[i]+' · '+slotName(t),()=>change(before),[],()=>change(n));
 t[keys[i]]=n;calculate(t);syncRow(s,el);saveEdit(t);if(s===current){syncBench(el);mapPanel()}duelPanel();rankRows(s)}
function rankRows(s){
 if(!rowOf(s)){renderRows();return}
 const list=filtered();
 if(!list.includes(s)){
  if(document.activeElement?.dataset.song!==s.id)return renderRows();
  list.splice(results.indexOf(s),0,s)
 }
 if(list.length!==results.length){
  const keep=new Set(list);
  for(const old of results)if(!keep.has(old))rowOf(old)?.remove()
 }
 const i=list.indexOf(s);
 if(results.indexOf(s)!==i){
  let next=rowOf(s);
  for(const item of list.slice(0,i).reverse()){const r=rowOf(item);if(next.previousElementSibling!==r)next.before(r);next=r}
  next=rowOf(s);
  for(const item of list.slice(i+1)){const r=rowOf(item);if(next.nextElementSibling!==r)next.after(r);next=r}
  reveal(s)
 }
 results=list;bulkState();overview();playerUI()
}
$('desk').addEventListener('focusout',e=>{
 if(!e.target.matches('.num,.meter')||band<0)return;
 const song=bySong.get(e.target.dataset.song);
 setTimeout(()=>{
  if(band<0||!rowOf(song)||song.id===document.activeElement?.dataset.song||takes(song).some(match))return;
  results=results.filter(s=>s!==song);rowOf(song).remove();
  if(!results.length)renderRows();else{bulkState();overview();playerUI()}
 },0)
});
$('desk').addEventListener('input',e=>{if(e.target.matches('.num,.meter'))edit(e.target)});
function benchPanel(){const t=focusTake(),ts=takes(current);$('benchCount').textContent=t?`${t.label} / ${ver(t).label}`:'No take';const body=$('benchBody');
 if(!current){body.innerHTML='<div class="blank">Restore songs from History.</div>';return}
 body.innerHTML=`<div class="row spread"><div id="identity" class="cut">${esc(current.title)}</div><div class="row"><button id="prevSong" title="Previous filtered song">↑</button><button id="nextSong" title="Next filtered song">↓</button></div></div>`+(t?`<div class="row spread wrap subtitle"><span id="rated"></span><span${why(t.provenance?t:ver(t))}>${esc(t.provenance?who(t):who(ver(t)))} · ${esc(alive(ver(t))?ver(t).label:'text retired')}</span></div><div class="row transport"><button id="prevTake" title="Previous matching take">‹ Take</button><button id="audition" class="hot"></button><button id="nextTake" title="Next matching take">Take ›</button></div><div id="meters">${metricIndexes(t).map(i=>`<div class="scaleRow" data-index="${i}"><label for="range${i}">${metrics[i]}${i?' '+(isInst(t)?'100':+(weights[i-1]/total(weights)*100).toFixed(1))+'%':''}</label><input class="meter" ${i?'':'disabled'} id="range${i}" type="range" data-index="${i}" data-song="${current.id}" min="0" max="100" step="1">${number(t,i,current,false)}</div>`).join('')}</div><div class="benchfoot row rule"><button id="setA">Set A</button><button id="setB">Set B</button><button id="readText">Lyrics ↗</button><button id="directSuno" title="Open this exact take on Suno if the player fails">Song ↗</button><span class="grow"></span><button class="danger" id="retireTake" title="Remove from rating only. Restore from History.">Retire ${esc(t.label)}</button></div><label>Take notes<textarea id="takeNote" rows="2" placeholder="Add a note for this take"></textarea></label><small id="songNote"></small>`:'<div class="blank">No active takes. Recover in History.</div>');
 for(const [id,d] of [['prevSong',-1],['nextSong',1]]){$(id).disabled=!results.length;$(id).onclick=()=>{const s=step(results,current,d);if(!s)return;select(s);reveal(s)}}if(!t)return;
 for(const [id,d] of [['prevTake',-1],['nextTake',1]]){$(id).disabled=!queue().length;$(id).onclick=()=>{const x=step(queue(),t,d);if(!x)return;const s=owner.get(x.id);select(s,x);reveal(s)}}
 $('takeNote').value=t.note??'';$('takeNote').oninput=e=>{t.note=e.target.value;saveEdit(t)};
 $('songNote').textContent=current.note||'';
 $('directSuno').onclick=$('audition').onclick=()=>openSuno(t);$('retireTake').onclick=()=>archive('take',[t]);$('readText').onclick=()=>{showVersion(ver(t));view('words')};for(const [i,k] of ['A','B'].entries())$('set'+k).onclick=()=>{pair[i]=t;duelPanel();say(k+' set to '+slotName(t))};syncBench();playerUI()}
function syncBench(skip){const t=focusTake();if(!t||!$('meters'))return;$('rated').textContent=`${t.label} · ${runtime(t.duration)} · ${rate(t)} · ${source(t)} · ${t.createdAt?.slice(0,10)||"Undated"}`;
 all('.scaleRow',$('meters')).forEach(r=>{const i=+r.dataset.index,n=t[keys[i]],slider=r.querySelector('.meter'),num=r.querySelector('.num');r.classList.toggle('missing',n===null);if(num!==skip)num.value=n??'';if(slider!==skip)slider.value=n??0;slider.style.setProperty('--pct',(n??0)+'%');slider.style.setProperty('--rail',i?'var(--ice)':tone(n));num.style.setProperty('--c',tone(n));slider.setAttribute('aria-valuetext',n===null?'Blank':String(n))})}
$('benchBody').addEventListener('focusin',e=>{if(e.target.matches('.num'))e.target.select()});
$('benchBody').addEventListener('click',e=>{const el=e.target;if(el.matches('.meter')&&editableMetric(focusTake(),+el.dataset.index)&&focusTake()[keys[el.dataset.index]]===null)edit(el)});
function mapPanel(){const s=current,t=focusTake(),ts=takes(s);$('mapCount').textContent=`${versions(s).length}V · ${ts.length}T`;
 $('mapBody').innerHTML=s?`<div class="mapLegend row spread"><b class="cut">${esc(s.title)}</b><small>${ts.length-blank(s)} rated · ${ts.length} takes</small></div><div class="row spread dim"><span>Version → lyrics</span><span>Take · time · overall</span></div><div>${s.versions.filter(v=>ts.some(t=>t.vid===v.id)).map(v=>{const linked=ts.filter(x=>x.vid===v.id);return !alive(v)&&!linked.length?'':`<div class="mapline ${!alive(v)?'off':''} ${t?.vid===v.id?'attached':''}"><button class="version ${v===lyric?'ice':''}" data-ver="${v.id}" title="${alive(v)?'Read lyrics':'Retired text · view linked copy'}${v.provenance?' · '+esc(v.provenance):''}">${esc(v.label)} <small>${esc(alive(v)?who(v):'retired')}</small></button><div class="takes">${linked.map(x=>`<button class="take ${x===t?'active':''}" data-map="${x.id}" title="${esc(dotTitle(x))}" style="--c:${tone(x.score)}"><i class="bead"></i><span class="takeId">${esc(x.label)}</span><span class="takeDur" data-test="map-runtime">${esc(runtime(x.duration))}</span><b>${x.score??'··'}</b></button>`).join('')||'<small>No active takes</small>'}</div></div>`}).join('')}</div>`:'<div class="blank">No active song</div>'}
$('mapBody').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.map){select(current,byTake.get(b.dataset.map));view('bench')}else{showVersion(byVer.get(b.dataset.ver));view('words')}};
// Retain old mark IDs. Index 4 is now orange; only new ink uses purple index 5.
const defaultLabels=['🔥 Dope','Revisit','Rewrite','False','🎧 Sounds 🔥','👑 All-Timer'];
const defaultOrder=[0,5,4,1,2,3];
const labels=defaultLabels.slice(),inks=['#70dc93','#f4d360','#ff8383','#79b8ff','#ffab60'];let pen=0,pending=[],editingLabels=false,penMode='word',stroke=null;
const wc=l=>String(lyric?.lines[l]??'').split(/\s+/).filter(Boolean).length;
function lineHTML(text){let k=0;return String(text).split(/(\s+)/).filter(Boolean).map(x=>/^\s+$/.test(x)?`<span class="sp" data-after="${k-1}">${esc(x)}</span>`:`<span class="w" data-w="${k++}">${esc(x)}</span>`).join('')}
function showVersion(v){lyric=v;pending=[];compare=null;wordsPanel();mapPanel()}
function baseInk(){for(const [id,m] of DeskCatalog.marks)if(byVer.has(id))marks.set(id,new Map([...m].map(([i,a])=>[i,a.slice()])))}
baseInk();
function lineMarks(v){if(!marks.has(v.id))marks.set(v.id,new Map());return marks.get(v.id)}
// Ink indexes are persistent annotation IDs. Only the display order moves.
const inkNames=['Green','Yellow','Red','Blue','Orange','Purple','Teal','Magenta','Cyan'];
const baseInks=inks.slice(),extraInks=['#cb9aff','#55dbbc','#f68cce','#68deff'];
let inkOrder=defaultOrder.slice(),extraIds=[0],penKeys='gyrbo';
syncInks();
function syncInks(){
 inks.splice(0,inks.length,...baseInks,...extraIds.map(i=>extraInks[i]));
 penKeys='gyrbo'+extraIds.map(i=>inkNames[i+5][0].toLowerCase()).join('');
}
const inkIdForColor=c=>c<5?c:(extraIds.includes(c-5)?5+extraIds.indexOf(c-5):-1);
function inkEditor(){
 const rows=inkOrder.map((id,pos)=>`<div class="inkRow" data-ink="${id}"><span style="color:${inks[id]}" title="${inkNames[id<5?id:5+extraIds[id-5]]}">■ ${pos+1}</span><input aria-label="Highlight label ${pos+1}" maxlength="34" data-label="${id}" value="${esc(labels[id])}"><button data-shift="-1" aria-label="Move ${esc(labels[id])} up" ${pos?'':'disabled'}>↑</button><button data-shift="1" aria-label="Move ${esc(labels[id])} down" ${pos===inkOrder.length-1?'disabled':''}>↓</button><button class="danger" data-del="" aria-label="Delete ${esc(labels[id])}" title="Delete ${esc(labels[id])}" ${inkOrder.length<=1?'disabled':''}>×</button></div>`).join('');
 const options=inkNames.map((name,c)=>{const existing=inkIdForColor(c);return existing>=0&&inkOrder.includes(existing)?'':`<option value="${c}">${name}</option>`}).join('');
 return rows+(options?`<div class="row"><select id="nextInk" aria-label="New highlight color">${options}</select><button id="addInk">+ Color</button></div>`:'');
}
const keyPref='s2g.studio.penKeys.'+s2gOwner.scope;
let shortcuts='colors';
try{const saved=localStorage.getItem(keyPref);if(['colors','numbers','off'].includes(saved))shortcuts=saved}catch{}
const numPref='s2g.studio.lineNums.'+s2gOwner.scope;
let showNums=false;
try{showNums=localStorage.getItem(numPref)==='1'}catch{}
function showKeys(){
 const colors=shortcuts==='colors',off=shortcuts==='off';
 $('inkKeys').value=shortcuts;
 for(const btn of all('#palette [data-pen]')){
  const i=+btn.dataset.pen,num=inkOrder.indexOf(i)+1,letter=i<0?'E':penKeys[i].toUpperCase();
  const keys=colors||i<0?letter+' '+num:String(num);
  btn.querySelector('kbd').textContent=off?'':colors?letter:num;
  btn.querySelector('kbd').hidden=off;
  btn.title=(i<0?'Eraser':labels[i])+(off?'':' ('+keys.replace(' ',' / ')+')');
  if(off)btn.removeAttribute('aria-keyshortcuts');else btn.setAttribute('aria-keyshortcuts',keys);
 }
 for(const btn of all('#penbar [data-mode]')){
  const precise=btn.dataset.mode==='word',key=(colors?'Shift+':'')+(precise?'P':'B');
  btn.title=(precise?'Precise: exact words':'Bars: whole lines')+(off?'':' ('+key+')');
  if(off)btn.removeAttribute('aria-keyshortcuts');else btn.setAttribute('aria-keyshortcuts',key);
 }
}
function wordsPanel(){const body=$('wordsBody'),v=lyric;const list=versions(current);$('wordsCount').textContent=v?v.label+' · '+who(v):'No text';$('wordsCount').title=v?.provenance||'';if(!v){body.innerHTML='<div class="blank">No active lyric version.</div>';return}
 if(!alive(compare)||compare===v||owner.get(compare.id)!==current)compare=null;
 const opts=x=>`<option value="${x.id}">${esc(x.label)} · ${esc(who(x))}${alive(x)?'':' (retired)'}</option>`;
 body.innerHTML=`<div class="row spread"><b class="cut">${esc(current.title)}</b><small>${esc(takes(current).filter(t=>t.vid===v.id).map(t=>t.label).join(' + ')||'No takes')}</small></div><div class="row"><select id="version" class="grow" aria-label="Lyric version">${(alive(v)?list:[v,...list]).map(opts).join('')}</select><select class="grow" id="compareText" aria-label="Compare text with another version"><option value="">Compare…</option>${list.filter(x=>x!==v).map(opts).join('')}</select><button id="retireVer" class="danger">${esc(alive(v)?'Retire '+v.label:'Restore')}</button></div>
 <div id="penbar"><div class="penhead"><span id="penNow" role="status" title="Active pen. It stays armed until you pick another ink."><i></i><span class="cut"></span></span><span class="seg" role="group" aria-label="Stroke mode"><button data-mode="word" data-test="precise" title="Precise: click a word, or drag across exact words (P)">Precise<small>exact words</small></button><button data-mode="bars" data-test="bars" title="Bars: drag up or down to ink whole lines in one stroke (B)">Bars<small>whole lines</small></button></span></div>
 <div id="palette" class="row wrap">${inkOrder.map(i=>`<button data-pen="${i}" ${i===0?'data-test="mark"':''} style="--tone:${inks[i]}" title="${esc(labels[i])}"><i></i><span class="cut">${esc(labels[i])}</span><kbd></kbd></button>`).join('')}<button data-pen="-1" style="--tone:#e0e8ec" title="Eraser (0)"><i></i><span>Eraser</span><kbd>0</kbd></button></div></div>
 <div class="row spread wordbar"><span id="wordStatus"></span><label class="row"><input type="checkbox" id="lineNums"${showNums?' checked':''}>Line #</label><label>Shortcuts <select id="inkKeys"><option value="colors">Colors + numbers</option><option value="numbers">Numbers</option><option value="off">Off</option></select></label><button class="quiet" id="editLabels">${editingLabels?'Done':'Edit labels'}</button></div>
 <div id="labels" ${editingLabels?'':'hidden'}>${inkEditor()}</div>
 <div id="lines"${showNums?' class="nums"':''}>${v.lines.map((text,i)=>`<div class="lyric" data-test="line" tabindex="0" data-i="${i}" data-n="${String(i+1).padStart(2,'0')}"><span class="txt">${lineHTML(text)}</span></div>${compare&&compare.lines[i]!==text?`<div class="other">${esc(compare.label)} · ${esc(compare.lines[i]??'')}</div>`:''}`).join('')}</div>${compare?`<small class="warm">${esc(compare.label)} differences shown below each change.</small>`:''}`;
 $('version').value=v.id;$('version').onchange=e=>showVersion(byVer.get(e.target.value));$('compareText').value=compare?.id||'';$('compareText').onchange=e=>{compare=byVer.get(e.target.value);pending=[];wordsPanel()};$('retireVer').onclick=()=>alive(v)?archive('version',[v]):restore([v.id]);
 showKeys();$('inkKeys').onchange=e=>{shortcuts=e.target.value;showKeys();e.target.blur();try{localStorage.setItem(keyPref,shortcuts)}catch{say('Shortcut choice is temporary')}};
 $('lineNums').onchange=e=>{showNums=e.target.checked;$('lines')?.classList.toggle('nums',showNums);e.target.blur();try{localStorage.setItem(numPref,showNums?'1':'0')}catch{say('Line number choice is temporary')}};
 $('editLabels').onclick=()=>{editingLabels=!editingLabels;$('labels').hidden=!editingLabels;$('editLabels').textContent=editingLabels?'Done':'Edit labels'};
 $('labels').onclick=e=>{
  const button=e.target.closest('button');if(!button)return;
  const y=body.scrollTop;let id;
  if(button.id==='addInk'){
   const c=Number($('nextInk').value);if(!Number.isInteger(c)||c<0||c>=inkNames.length)return;
   const existing=inkIdForColor(c);
   if(existing>=0){
    if(inkOrder.includes(existing))return;
    id=existing;labels[id]=inkNames[c];inkOrder.push(id);
   }else{
    id=labels.length;extraIds.push(c-5);labels.push(inkNames[c]);inkOrder.push(id);syncInks();
   }
  }else if(button.dataset.del!==undefined){
   id=+button.closest('[data-ink]').dataset.ink;
   const pos=inkOrder.indexOf(id);
   if(pos<0||inkOrder.length<=1)return;
   let wordCount=0,verCount=0;
   for(const map of marks.values()){
    let found=false;
    for(const arr of map.values()){
     if(!Array.isArray(arr))continue;
     for(const cell of arr)if(cell===id){wordCount++;found=true}
    }
    if(found)verCount++;
   }
   if(wordCount>0&&!confirm(`Delete ${labels[id]}? Its marks on ${wordCount} words across ${verCount} versions will be erased.`))return;
   for(const [vid,map] of marks){
    let touched=false;
    for(const [lineIdx,arr] of [...map]){
     if(!Array.isArray(arr))continue;
     let changed=false;
     for(let k=0;k<arr.length;k++)if(arr[k]===id){arr[k]=null;changed=true}
     if(changed){touched=true;if(!arr.some(x=>x!=null))map.delete(lineIdx)}
    }
    if(touched)inkEdited.add(vid);
   }
   inkOrder.splice(pos,1);
   if(pen===id)pen=inkOrder[0];
   changes.length=0;redos.length=0;undoUI();historyPanel();
   persist();
   wordsPanel();body.scrollTop=y;
   say('Deleted '+labels[id]);
   return;
  }else{
   id=+button.closest('[data-ink]').dataset.ink;
   const pos=inkOrder.indexOf(id),next=pos+Number(button.dataset.shift);
   if(next<0||next>=inkOrder.length)return;
   [inkOrder[pos],inkOrder[next]]=[inkOrder[next],inkOrder[pos]];
  }
  wordsPanel();body.scrollTop=y;
  const input=$('labels').querySelector(`[data-label="${id}"]`);
  if(input){input.scrollIntoView({block:'nearest'});if(button.id==='addInk')input.select()}
 };
 $('labels').oninput=e=>{if(!e.target.matches('[data-label]'))return;const i=+e.target.dataset.label;labels[i]=e.target.value.trim()||'Color '+(i+1);$('palette').querySelector(`[data-pen="${i}"] span`).textContent=labels[i];const row=e.target.closest('.inkRow');if(row){row.querySelector('[data-del]')?.setAttribute('aria-label','Delete '+labels[i]);row.querySelector('[data-shift="-1"]')?.setAttribute('aria-label','Move '+labels[i]+' up');row.querySelector('[data-shift="1"]')?.setAttribute('aria-label','Move '+labels[i]+' down')}showKeys();paintLines()};paintLines();
}
function paintLines(){if(!$('lines')||!lyric)return;const map=lineMarks(lyric),dead=!alive(lyric),ln=$('lines');let words=0;
 ln.classList.toggle('bars',penMode==='bars');ln.classList.toggle('erasing',pen<0);ln.classList.toggle('nums',showNums);ln.style.setProperty('--pen',pen<0?'#e0e8ec':inks[pen]);
 all('.lyric',ln).forEach((el,i)=>{const arr=map.get(i)||[];let first;
  for(const w of all('.w',el)){const n=arr[+w.dataset.w];w.classList.toggle('ink',n!=null);if(n!=null){w.style.setProperty('--tone',inks[n]);w.title=labels[n];words++;first??=n}else{w.style.removeProperty('--tone');w.removeAttribute('title')}}
  for(const g of all('.sp',el)){const k=+g.dataset.after,a=arr[k],on=a!=null&&a===arr[k+1];g.classList.toggle('ink',on);on?g.style.setProperty('--tone',inks[a]):g.style.removeProperty('--tone')}
  el.querySelector('.badges')?.remove();
  if(first!==undefined){
   const box=document.createElement('span');box.className='badges';
   for(const n of new Set(arr))if(n!=null){
    const badge=document.createElement('span');badge.textContent=labels[n];badge.style.color=inks[n];box.append(badge)
   }
   el.append(box)
  }
  el.classList.toggle('marked',first!==undefined);el.style.setProperty('--tone',first!==undefined?inks[first]:'transparent');el.title=dead?'Retired · read only':''});
 for(const b of all('[data-pen]',$('wordsBody'))){b.classList.toggle('chosen',+b.dataset.pen===pen);b.setAttribute('aria-pressed',+b.dataset.pen===pen)}
 for(const b of all('[data-mode]',$('wordsBody')))b.setAttribute('aria-pressed',b.dataset.mode===penMode);
 const now=$('penNow');if(now){now.style.setProperty('--tone',pen<0?'#e0e8ec':inks[pen]);now.classList.toggle('erase',pen<0);now.querySelector('.cut').innerHTML=`${pen<0?'Eraser':esc(labels[pen])} <small>· ${penMode==='bars'?'drag whole lines':'click or drag words'}</small>`}
 $('wordStatus').textContent=dead?'Retired · read only':`${words} words inked on ${[...map.values()].filter(a=>a.some(x=>x!=null)).length} lines · Ctrl/Cmd+Z undoes a stroke`}
function setPen(n){pen=n;paintLines()}
function setMode(m){penMode=m;paintLines()}
function wordAt(e){const el=document.elementFromPoint(e.clientX,e.clientY),line=el?.closest?.('#lines .lyric');if(!line)return null;const l=+line.dataset.i,ws=all('.w',line);if(!ws.length)return {l,w:-1};const hit=el.closest('.w');if(hit)return {l,w:+hit.dataset.w};let best=0,d=1e9;ws.forEach((w,k)=>{for(const r of w.getClientRects()){const q=4*Math.max(r.top-e.clientY,0,e.clientY-r.bottom)+Math.max(r.left-e.clientX,0,e.clientX-r.right);if(q<d){d=q;best=k}}});return {l,w:best}}
function strokeCells(a,b){const [s,f]=(a.l<b.l||(a.l===b.l&&a.w<=b.w))?[a,b]:[b,a],out=[];for(let l=s.l;l<=f.l;l++){const n=wc(l);let from=0,to=n-1;if(penMode==='word'){if(l===s.l)from=Math.max(0,s.w);if(l===f.l)to=Math.min(n-1,f.w)}for(let k=from;k<=to;k++)out.push([l,k])}return out}
function ghost(cells){const ln=$('lines');if(!ln)return;for(const x of all('.ghost',ln))x.classList.remove('ghost');const set=new Set(cells.map(([l,k])=>l+':'+k));for(const el of all('.lyric',ln)){const l=el.dataset.i;for(const w of all('.w',el))if(set.has(l+':'+w.dataset.w))w.classList.add('ghost');for(const g of all('.sp',el)){const k=+g.dataset.after;if(set.has(l+':'+k)&&set.has(l+':'+(k+1)))g.classList.add('ghost')}}}
function putLines(v,snap){inkEdited.add(v.id);const map=lineMarks(v);for(const [l,a] of snap)a?map.set(l,a.slice()):map.delete(l);if(lyric===v)paintLines()}
function inkCells(cells,n,toggle){if(!alive(lyric))return say('Restore this version to edit it');if(!cells.length)return;const v=lyric;inkEdited.add(v.id);const map=lineMarks(v),lines=[...new Set(cells.map(c=>c[0]))],snap=()=>new Map(lines.map(l=>[l,map.has(l)?map.get(l).slice():undefined])),before=snap();
 const clear=n<0||(toggle&&cells.every(([l,k])=>map.get(l)?.[k]===n));
 for(const [l,k] of cells){if(!map.has(l))map.set(l,[]);const arr=map.get(l);if(clear)delete arr[k];else arr[k]=n}
 for(const l of lines)if(!map.get(l).some(x=>x!=null))map.delete(l);
 const after=snap();paintLines();
 if(lines.some(l=>String(before.get(l))!==String(after.get(l))))pushChange(`${clear?'Erase':labels[n]} · ${v.label} line ${lines[0]+1}${lines.length>1?' to '+(lines.at(-1)+1):''}`,()=>putLines(v,before),[],()=>putLines(v,after))}
$('wordsBody').addEventListener('pointerdown',e=>{if(e.button!==0||!e.target.closest('#lines .lyric'))return;if(!alive(lyric))return say('Restore this version to edit it');const at=wordAt(e);if(!at)return;if(e.pointerType==='mouse')e.preventDefault();e.target.closest('.lyric').focus({preventScroll:true});stroke={a:at,b:at,id:e.pointerId,moved:false};ghost(strokeCells(at,at))});
$('wordsBody').addEventListener('pointermove',e=>{if(!stroke||e.pointerId!==stroke.id)return;const at=wordAt(e);if(at&&(at.l!==stroke.b.l||at.w!==stroke.b.w)){stroke.b=at;stroke.moved=true;ghost(strokeCells(stroke.a,at))}});
document.addEventListener('pointerup',e=>{if(!stroke||e.pointerId!==stroke.id)return;const s=stroke;stroke=null;ghost([]);if(lyric)inkCells(strokeCells(s.a,s.b),pen,!s.moved)});
document.addEventListener('pointercancel',e=>{if(stroke&&e.pointerId===stroke.id){stroke=null;ghost([])}});
$('wordsBody').addEventListener('click',e=>{const b=e.target.closest('[data-pen]'),m=e.target.closest('[data-mode]');if(b)setPen(+b.dataset.pen);else if(m)setMode(m.dataset.mode)});
$('wordsBody').onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('.lyric')){const l=+e.target.dataset.i;inkCells(Array.from({length:wc(l)},(_,k)=>[l,k]),pen,true)}};
function duelPanel(){const [a,b]=pair;const valid=pair.every(available),bothInst=isInst(a)&&isInst(b),rows=bothInst?[0,4]:[0,1,2,3,4];$('duelCount').textContent=valid?(bothInst?(owner.get(a.id)===owner.get(b.id)?'Same instrumental':'Instrumentals'):a.vid===b.vid?'Same text':'Different text'):'On hold';const diff=valid&&a.score!==null&&b.score!==null?a.score-b.score:null;
 $('duelBody').innerHTML=`<div class="row spread"><small class="cut">${diff===null?'Set A or B in Workbench':diff===0?'Level overall':(diff>0?'A':'B')+' leads by '+Math.abs(diff)}</small><button id="twin" title="Pair the inspected take with its strongest other take of the same lyrics">Pair twins</button></div><div class="row">${pair.map((t,i)=>`<div class="abslot" style="--ab:var(${i?'--warm':'--ice'})"><button class="selectAB" data-inspect="${i}" title="Inspect ${esc(slotName(t))} · ${runtimeLabel(t)} · ${source(t)}" ${available(t)?'':'disabled'}><span class="cut"><b>${'AB'[i]} · ${esc(t.label)}</b> / ${esc(ver(t).label)} · ${esc(runtime(t.duration))}</span><small class="cut" title="${source(t)}">${available(t)?esc(owner.get(t.id).title):'Retired'}</small></button><button class="playAB" data-switch="${i}" aria-label="Play ${'AB'[i]}" ${available(t)?'':'disabled'}></button></div>`).join('')}</div><div>${rows.map(i=>{const naA=naMetric(a,i),naB=naMetric(b,i),x=naA?null:a[keys[i]],y=naB?null:b[keys[i]],both=x!==null&&y!==null;return `<div class="duelrow"><span class="${both&&x>y?'ice':''}">${naA?'—':score(x)}</span><i style="--ab:var(--ice);--w:${x??0}%"></i><label>${metrics[i]}</label><i style="--ab:var(--warm);--w:${y??0}%"></i><span class="${both&&y>x?'warm':''}">${naB?'—':score(y)}</span></div>`}).join('')}</div><div class="row spread rule"><small>Open A or B in Suno</small><button id="swap">⇄ Swap</button></div>`;
 $('swap').onclick=()=>{pair.reverse();duelPanel()};$('twin').onclick=()=>{const t=focusTake();if(!t)return say('Select an active take first');const other=takes(current).filter(x=>x!==t&&x.vid===t.vid).sort((a,b)=>(b.score??-1)-(a.score??-1))[0];if(!other)return say('No other active take uses '+ver(t).label);pair=[t,other];duelPanel();say((isInst(t)?'Same instrumental · ':'Same lyrics · ')+t.label+' vs '+other.label)};playerUI()}
$('duelBody').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.inspect!==undefined)locate(pair[+b.dataset.inspect],'bench');if(b.dataset.switch!==undefined)openSuno(pair[+b.dataset.switch])});
function work(){benchPanel();mapPanel();wordsPanel();duelPanel()}
function refresh(){for(const s of songs)ensure(s);if(!alive(current)||!takes(current).length)current=filtered()[0]||songs.find(s=>alive(s)&&takes(s).length);if(!lyric||owner.get(lyric.id)!==current||!takes(current).some(t=>t.vid===lyric.id)||(!alive(lyric)&&lyric!==ver(focusTake()))){lyric=versions(current).find(v=>v===ver(focusTake()))||versions(current)[0];compare=null;pending=[]}renderRows();work();historyPanel();playerUI()}
const redos=[];
function pushChange(label,undo,ids=[],redo){changes.push({label,undo,ids,redo,all:ids.slice(),archive:ids.length>0});redos.length=0;undoUI();historyPanel()}
function undoUI(){const c=changes.at(-1),d=redos.at(-1);$('undo').disabled=!c;$('undo').title=c?'Undo '+c.label+' (Ctrl/Cmd+Z)':'Nothing to undo';$('redo').disabled=!d;$('redo').title=d?'Redo '+d.label+' (Ctrl/Cmd+Shift+Z)':'Nothing to redo'}
function archive(kind,items){if(!items.length)return;const ids=items.map(x=>x.id),old=current,oldLyric=lyric,oldTake=focusTake(),at=results.indexOf(current);for(const item of items){retired.set(item.id,{kind,item});checked.delete(item.id)}
 if(!alive(current)){const left=filtered();current=left[Math.min(Math.max(0,at),left.length-1)]||songs.find(alive);lyric=ver(focusTake())||versions(current)[0];compare=null;pending=[]}else if(kind==='take'){ensure(current);lyric=ver(focusTake())||versions(current)[0];pending=[]}
 const label=kind==='song'?(items.length===1?items[0].title:items.length+' songs'):items[0].label+' · '+old.title;
 pushChange(label,()=>{for(const id of ids)retired.delete(id);if(alive(old)){current=old;if(alive(oldTake))target.set(old.id,oldTake.id);lyric=oldLyric}refresh()},ids,()=>{for(const item of items){retired.set(item.id,{kind,item});checked.delete(item.id)}refresh()});refresh();say((kind==='song'?'Cleared ':'Retired ')+label+' · Undo available')}
function restore(ids){const recs=ids.filter(id=>retired.has(id)).map(id=>[id,retired.get(id)]);for(const id of ids)retired.delete(id);
 if(recs.length)pushChange('Restore '+recs.map(([id,r])=>r.kind==='song'?r.item.title:r.item.label).join(', '),()=>{for(const [id,r] of recs)retired.set(id,r);refresh()},[],()=>{for(const [id] of recs)retired.delete(id);refresh()});refresh();say('Restored · filters still apply')}
function prune(){undoUI()}
function undoStep(){const c=changes.pop();if(!c)return say('Nothing to undo');c.undo();if(c.redo)redos.push(c);prune();historyPanel();say('Undid '+c.label+' · Redo: Ctrl/Cmd+Shift+Z')}
function redoStep(){const c=redos.pop();if(!c)return say('Nothing to redo');c.ids=c.all.slice();c.redo();changes.push(c);undoUI();historyPanel();say('Redid '+c.label)}
$('undo').onclick=undoStep;$('redo').onclick=redoStep;
function historyPanel(){$('past').textContent='History '+retired.size;if($('history').hidden)return;
 $('history').innerHTML=`<div class="row spread"><h2>History</h2><button id="closeHistory">Close</button></div><p class="tag">Cleared & retired · ${retired.size}</p>${[...retired].reverse().map(([id,{kind,item}])=>`<div class="record row"><div class="grow"><b>${esc(kind==='song'?item.title:owner.get(id).title+' · '+item.label)}</b><div class="dim">${kind==='song'?'Song · '+(albums.filter((a,i)=>membership[i].has(id)).map(esc).join(', ')||'No album'):kind+(alive(owner.get(id))?'':' · song also cleared')}</div></div><button data-restore="${id}">Restore</button></div>`).join('')||'<small>Nothing off the board.</small>'}<p class="tag">Recent takes</p><div class="row wrap">${trail.filter(available).map(t=>`<button data-jump="${t.id}">${esc(slotName(t))}</button>`).join('')||'<small>Inspect or score a take to start a trail.</small>'}</div><p class="dim">Undo and recent takes last until reload.</p><p class="tag">Undo history</p><ol>${changes.slice(-20).reverse().map(c=>'<li>'+esc(c.label)+'</li>').join('')}</ol>`}
$('past').onclick=()=>{$('history').hidden=!$('history').hidden;historyPanel()};$('history').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.id==='closeHistory')$('history').hidden=true;if(b.dataset.restore)restore([b.dataset.restore]);if(b.dataset.jump)locate(byTake.get(b.dataset.jump))};
// Only Suno knows whether playback started. Never mark a take heard on launch.
// Hand off during the tap. Keep Desk open in its own tab on desktop.
function openSuno(t){
 if(!available(t))return;
 const ua=navigator.userAgent,android=/Android/i.test(ua);
 const mobile=android||/iPhone|iPad|iPod/i.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const id=encodeURIComponent(t.stem),song=`https://suno.com/song/${id}`;
 const link=document.createElement('a');
 link.href=android&&ua.includes('Chrome/')&&!ua.includes('; wv)')
  ? `intent://suno.com/song/${id}#Intent;scheme=https;package=com.suno.android;S.browser_fallback_url=${encodeURIComponent(song)};end`
  : song;
 if(!mobile)link.target='_blank';
 link.rel='noopener noreferrer';
 document.body.appendChild(link);link.click();link.remove();
}
function playerUI(){
 if($('audition')&&focusTake()){const t=focusTake();$('audition').innerHTML=ico('play')+`<span class="cut">Suno ${esc(t.label)}</span><span class="takeTime" data-test="bench-runtime" title="${esc(runtimeLabel(t))}">${esc(runtime(t.duration))}</span><span aria-hidden="true">↗</span>`}
 for(const btn of all('[data-switch]'))btn.innerHTML=ico('play');
}
window.addEventListener('keydown',e=>{if(document.querySelector('dialog[open]'))return;const k=(e.key||'').toLowerCase(),t=e.target,typing=!!t.matches?.('input:not([type=range]):not([type=checkbox]):not([type=color]),textarea,[contenteditable]');
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&(k==='z'||(k==='y'&&e.ctrlKey&&!e.metaKey))){if(typing&&!t.matches('.num'))return;e.preventDefault();if(e.shiftKey||k==='y')redoStep();else undoStep();return}
 if(shortcuts!=='off'&&!e.defaultPrevented&&!e.isComposing&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!typing&&!t.matches?.('select,input')&&$('lines')&&$('words').getClientRects().length){
  const rawColor=shortcuts==='colors'&&!e.shiftKey&&k.length===1?penKeys.indexOf(k):-1;
  const color=inkOrder.includes(rawColor)?rawColor:-1;
  if(color>=0||(/^[1-9]$/.test(e.key)&&+e.key<=inkOrder.length)){setPen(color>=0?color:inkOrder[+e.key-1]);say('Pen · '+labels[pen]);return}
  if(e.key==='0'||k==='e'){setPen(-1);say('Pen · Eraser');return}
  if(k==='p'||k==='b'){setMode(k==='p'?'word':'bars');say(k==='p'?'Precise · exact words':'Bars · whole lines');return}
 }
 if(e.key==='Escape'){$('history').hidden=true;if(zoom){zoom=false;arrange()}pending=[];stroke=null;ghost([]);paintLines()}});
let anchor=null,hold=0;const tops=new Map();
function noteScroll(el){if(!el.clientHeight||performance.now()<hold)return;if(el===songsScroller()){const b=el.getBoundingClientRect(),r=all('.song',el).find(x=>x.getBoundingClientRect().bottom>b.top+30);anchor=r&&el.scrollTop>0?{id:r.dataset.row,off:r.getBoundingClientRect().top-b.top}:null}else if(el.id)tops.set(el.id,el.scrollTop)}
document.addEventListener('scroll',e=>{const el=e.target;if(el.id==='scroll'||el.classList?.contains('body'))noteScroll(el)},true);
function keepScroll(){const sc=songsScroller();if(sc?.clientHeight){const r=anchor&&$('row-'+anchor.id);if(r)sc.scrollTop+=r.getBoundingClientRect().top-sc.getBoundingClientRect().top-anchor.off}for(const [id,top] of tops){if(id==='songsBody'&&phone())continue;const el=$(id);if(el?.clientHeight&&Math.abs(el.scrollTop-top)>1)el.scrollTop=top}}
let settle;window.addEventListener('resize',()=>{hold=performance.now()+400;cancelAnimationFrame(settle);settle=requestAnimationFrame(keepScroll)});
const arrangeBase=arrange;arrange=function(){arrangeBase();keepScroll()};
const storageKey='s2g.studio.desk.v1.'+s2gOwner.scope;
const record=id=>bySong.has(id)?{kind:'song',item:bySong.get(id)}:
 byTake.has(id)?{kind:'take',item:byTake.get(id)}:byVer.has(id)?{kind:'version',item:byVer.get(id)}:null;
/* Highlights and retired lyric versions of songs this song list does not have. Carried along untouched, never shown. */
let away={marks:new Map(),retired:new Set()},found=null;
function snapshot(){
 const ratings=[],notes=[];
 for(const [id,t] of byTake){
  const a=values(t);
  if(a.some(x=>x!==null))ratings.push([id,a]);
  if((t.note??'')!==originalNotes.get(id))notes.push([id,t.note])
 }
 return JSON.stringify({version:1,weights,ratings,notes,labels,inkOrder,extraIds,pen,penMode,
  marks:[...inkEdited].map(id=>[id,[...(marks.get(id)||[])]]).concat([...away.marks].filter(([id])=>!byVer.has(id))),
  retired:[...retired.keys(),...[...away.retired].filter(id=>!record(id))],albumNames:albums,mode,sort:$('sort').value,albums:membership.map(set=>[...set]),album,
  targets:[...target].filter(([,id])=>id!=null),song:current?.id??null,
  lyric:lyric?.id??null,last:lastEdit?.id??null,pair:pair.map(t=>t.id)})
}
/* A board sync can remove takes. Their IDs may still be in this browser's saved desk or in a backup file:
   skip them so the rest still opens. The account keeps their scores (see startDeskSync). Counts what it skipped. */
let skipped=0;
function skipGone(d){
 const keep=(a,ok)=>Array.isArray(a)?a.filter(x=>{const y=ok(x);if(!y)skipped++;return y}):a,row=ok=>x=>!Array.isArray(x)||ok(...x);
 skipped=0;found=null;if(!d||typeof d!=='object')return d;
 const list=a=>Array.isArray(a)?a:[];
 found={marks:list(d.marks).filter(x=>Array.isArray(x)&&/^v[0-9a-f]+$/.test(x[0])&&Array.isArray(x[1])&&!byVer.has(x[0])),retired:list(d.retired).filter(id=>/^v[0-9a-f]+$/.test(id)&&!record(id))};
 d.retired=keep(d.retired,record);d.ratings=keep(d.ratings,row(id=>byTake.has(id)));d.notes=keep(d.notes,row(id=>byTake.has(id)));
 d.marks=keep(d.marks,row(id=>byVer.has(id)));d.targets=keep(d.targets,row((sid,tid)=>bySong.has(sid)&&owner.get(tid)?.id===sid));
 if(Array.isArray(d.albums))d.albums=d.albums.map(a=>keep(a,id=>bySong.has(id)));
 if(Array.isArray(d.pair)&&d.pair.length===2)d.pair=d.pair.map((id,i)=>byTake.has(id)?id:(skipped++,pair[i].id));
 if(d.last&&!byTake.has(d.last)){d.last=null;skipped++}
 if(d.song&&!bySong.has(d.song)){d.song=null;skipped++}
 if(d.lyric&&(!byVer.has(d.lyric)||owner.get(d.lyric).id!==d.song)){d.lyric=null;skipped++}
 skipped-=found.marks.length+found.retired.length; // kept, so not a reason for another safety copy every day
 return d
}
function validate(raw){
 const d=skipGone(JSON.parse(raw)),check=ok=>{if(!ok)throw Error('Invalid backup')};
 const list=(a,n)=>Array.isArray(a)&&(n===undefined||a.length===n);
 const int=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
 function entries(a,valid,inspect){
  check(list(a));const seen=new Set();
  for(const row of a){
   check(list(row,2));const [id,v]=row;
   check(!seen.has(id)&&valid(id));seen.add(id);inspect(id,v)
  }
 }
 const ids=(a,valid)=>list(a)&&new Set(a).size===a.length&&a.every(valid);
 if(d?.version===1&&!Object.hasOwn(d,'albumNames')&&list(d.albums,3))Object.assign(d,{albumNames:['Classic picks · local copy','Shortlist','Alternates'],mode:'all',sort:'order'});
 if(d?.version===1&&!Object.hasOwn(d,'inkOrder')&&!Object.hasOwn(d,'extraIds')&&list(d.labels,5)){
  // Previous public release: never promote old purple ink to All-Timer.
  check(d.labels.every(x=>typeof x==='string'&&x.trim()&&x.length<=34)&&int(d.pen,-1,4));
  const old=d.labels;
  if(['🔥','Keep / favourite','Dope'].includes(old[0]))old[0]=defaultLabels[0];
  if(old[3]==='Alternate / idea'&&!d.marks?.length&&!DeskCatalog.marks.size)old[3]=defaultLabels[3];
  if(/^(?:🎧\s*)?sounds?\s*🔥$/iu.test(old[4])||(old[4]==='Emotionally heavy'&&!d.marks?.length&&!DeskCatalog.marks.size))old[4]=defaultLabels[4];
  old.push(defaultLabels[5]);d.inkOrder=defaultOrder.slice();d.extraIds=[0];
 }
 check(ids(d?.extraIds,i=>int(i,0,extraInks.length-1))&&d.extraIds[0]===0);
 const count=5+d.extraIds.length;
 check(list(d.inkOrder)&&d.inkOrder.length>=1&&ids(d.inkOrder,i=>int(i,0,count-1)));
 const fields=Object.keys(JSON.parse(snapshot()));
 check(d?.version===1&&Object.keys(d).length===fields.length&&fields.every(k=>Object.hasOwn(d,k))&&validWeights(d.weights));
 check(list(d.labels,count)&&d.labels.every(x=>typeof x==='string'&&x.trim()&&x.length<=34));
 check(int(d.pen,-1,count-1)&&['word','bars'].includes(d.penMode));
 check(ids(d.retired,record)&&['all','vocals','inst'].includes(d.mode)&&[...$('sort').options].some(o=>o.value===d.sort)&&list(d.albumNames)&&d.albumNames.length>=1&&d.albumNames.every(a=>typeof a==='string'&&a.trim()&&a.length<=60)&&int(d.album,0,d.albumNames.length-1)&&list(d.albums,d.albumNames.length)&&d.albums.every(a=>ids(a,id=>bySong.has(id))));
 check(list(d.pair,2)&&d.pair.every(id=>byTake.has(id))&&(d.last===null||byTake.has(d.last)));
 check((d.song===null||bySong.has(d.song))&&(d.lyric===null||byVer.has(d.lyric)&&owner.get(d.lyric).id===d.song));
 entries(d.targets,id=>bySong.has(id),(id,v)=>check(byTake.has(v)&&owner.get(v).id===id));
 entries(d.ratings,id=>byTake.has(id),(_,a)=>check(list(a,4)&&a.every(x=>x===null||int(x,0,100))));
 entries(d.notes,id=>byTake.has(id),(_,x)=>check(typeof x==='string'));
 entries(d.marks,id=>byVer.has(id),(id,lines)=>{
  const text=byVer.get(id).lines;
  entries(lines,i=>int(i,0,text.length-1),(i,a)=>{
   check(list(a)&&a.length<=String(text[i]).split(/\s+/).filter(Boolean).length&&a.every(x=>x===null||int(x,0,count-1))&&a.some(x=>x!==null))
  })
 });
 return d
}
function install(d){
 if(found){for(const [id,m] of found.marks)away.marks.set(id,m);for(const id of found.retired)away.retired.add(id);found=null}
 weights=d.weights;labels.splice(0,labels.length,...d.labels);inkOrder=d.inkOrder.slice();extraIds=d.extraIds.slice();syncInks();pen=d.pen===-1||inkOrder.includes(d.pen)?d.pen:inkOrder[0];penMode=d.penMode;
 const notes=new Map(d.notes),ratings=new Map(d.ratings);
 for(const [id,t] of byTake){
  t.note=notes.get(id)??originalNotes.get(id);
  keys.slice(1).forEach((k,i)=>t[k]=ratings.get(id)?.[i]??null);calculate(t)
 }
 marks.clear();inkEdited.clear();baseInk();for(const [id,m] of d.marks){inkEdited.add(id);marks.set(id,new Map(m))}
 retired.clear();for(const id of d.retired)retired.set(id,record(id));
 albums.splice(0,albums.length,...d.albumNames);membership.splice(0,membership.length,...d.albums.map(a=>new Set(a)));album=d.album;
 target.clear();for(const [id,t] of d.targets)target.set(id,t);
 songs.forEach(s=>ensure(s));current=bySong.get(d.song);lyric=byVer.get(d.lyric);
 pair=d.pair.map(id=>byTake.get(id));lastEdit=byTake.get(d.last);
 changes.length=redos.length=trail.length=0;checked.clear();compare=null;stroke=null;
 $('resume').disabled=true;$('resume').textContent='↶';$('resume').title='Last edit';
 if(lastEdit)saveEdit(lastEdit);
 resetFilters();$('sort').value=d.sort;mode=d.mode;for(const el of all('#modes [data-mode]'))el.setAttribute('aria-pressed',String(el.dataset.mode===mode));undoUI();scaleBox();refresh();reveal(current)
}
let previous='',blocked=false,baseRaw;
// Desk Sync v1 state (see the end of this file). base = the synced parts as last shown or committed here.
const dsync={store:null,base:null,timer:0,waiting:false,offline:false};
const syncBaseKey='s2g.studio.desk.sync-base.v1.'+s2gOwner.scope,syncSeededKey='s2g.studio.desk.sync-seeded.v1.'+s2gOwner.scope;
const syncCheckKey='s2g.studio.desk.sync-seed-check.v1.'+s2gOwner.scope,syncConflictKey='s2g.studio.desk.sync-seed-conflicts.v1.'+s2gOwner.scope;
function statusText(title,message,error=false){
 $('saveState').textContent=title;$('saveState').setAttribute('aria-label',title+' · JSON backup and restore');$('saveState').title=message;
 $('saveState').classList.toggle('failed',error);$('storageInfo').textContent=message
}
function persist(force=false){
 if(!s2gOwner.ok()||(blocked&&!force))return;
 const raw=snapshot();if(!force&&raw===previous)return;
 try{
  if(!force&&localStorage.getItem(storageKey)!==baseRaw){blocked=true;statusText('Not saved','Another tab changed the desk. Back up your edits and reload.',true);return}
  // Desk Sync: the change is written to its durable pending key first, then the board copy.
  deskSyncCommit(JSON.parse(raw));
  localStorage.setItem(storageKey,raw);baseRaw=raw;previous=raw;blocked=false;
  if(dsync.store)syncStatus();else statusText('Saved locally','Saved in this browser. Download a backup before clearing site data.')
 }catch{
  previous='';statusText('Save failed','Changes are in memory only. Download a backup or retry saving.',true)
 }
}
$('recover').onclick=()=>{if(typeof baseRaw!=='string')return;const a=document.createElement('a');a.download='desk-prior-'+Date.now()+'.json';a.href=URL.createObjectURL(new Blob([baseRaw],{type:'application/json'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)};
$('saveState').onclick=()=>{$('recover').hidden=!blocked||typeof baseRaw!=='string';$('report').textContent='';$('files').showModal()};
$('closeFiles').onclick=()=>$('files').close();
$('retry').onclick=()=>{if(!blocked||confirm('Overwrite stored data, including any changes in another tab?'))persist(true)};
$('backup').onclick=()=>{
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([snapshot()],{type:'application/json'}));
 a.download='s2g-studio-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
};
$('importFile').onclick=()=>$('upload').click();
$('upload').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;e.target.value='';
 let d;try{d=validate(await file.text())}catch{
  $('report').textContent='Invalid backup or unknown catalog IDs. Nothing changed.';return
 }
 if(dsync.store){
  // Synced: a backup adds and updates scores, notes, albums and picks but never clears another device's.
  if(!confirm('Merge this backup into your synced desk? Its scores replace current ones; nothing is cleared. Undo history is reset.'))return;
  d.retired=[...retired.keys()].filter(id=>!byVer.has(id)).concat(d.retired.filter(id=>byVer.has(id)));const before=dsync.base;install(d);dsync.base=before;deskSyncCommit(JSON.parse(snapshot()),true);deskApplyRemote(true);persist(true);
  $('report').textContent='Merged backup into the synced desk.';return
 }
 if(!confirm('Replace current edits and undo history with this backup?'))return;
 install(d);persist(true);$('report').textContent='Restored board.'
};
arrange();
let saved;
try{const raw=baseRaw=localStorage.getItem(storageKey);if(raw!==null){saved=validate(raw);
 // Keep the desk exactly as it was before the first save without the removed IDs (one copy per day).
 const copy=storageKey+'.before-sync.'+new Date().toISOString().slice(0,10);if(skipped&&localStorage.getItem(copy)===null)localStorage.setItem(copy,raw)}}
catch{blocked=true;statusText('Not saved','Local data is unavailable or invalid. Use Save now to retry or restore a backup.',true)}
if(saved)install(saved);else refresh();
// Full library includes entries without playable media. No fake empty takes.
const catalogInfo=window.DeskCatalog;
function listLibrary(){
 const query=$('findRecord').value.trim().toLowerCase(),kind=$('libKind').value,results=$('recordList');
 const orphan=v=>!v.placeholder&&v.lines.some(x=>x.trim())&&!owner.get(v.id)?.takes.some(t=>alive(t)&&t.vid===v.id);
 const rows=catalogInfo.all.filter(s=>(kind==='all'||(kind==='lyrics'?s.versions.some(orphan):(s.takes.length?'with':s.linked?'lyrics':'other')===kind))&&(!query||[s.title,...s.takes.flatMap(t=>[t.sourceTitle,t.writer,who(t)]),...s.versions.flatMap(v=>[v.writer,who(v)])].some(x=>String(x||'').toLowerCase().includes(query))));
 $('found').textContent=rows.length+' matches';results.replaceChildren();
 function add(parent,name,txt){const el=document.createElement(name);el.textContent=txt;parent.append(el);return el}
 const legacy=(catalogInfo.legacy||[]).filter(v=>(kind==='legacy'||kind==='all')&&(!query||[v.title,v.lyric,v.stem,v.record.note].some(x=>String(x||'').toLowerCase().includes(query))));
 $('found').textContent=(rows.length+legacy.length)+' matches';
 if(legacy.length){
  const section=add(results,'details','');section.open=kind==='legacy'||!rows.length;
  add(section,'summary','Unlinked Classic audio · '+legacy.length+' · read only');
  add(section,'small','These IDs have no active take. The original ratings are intact. A lyric match is shown for reference only.');
  for(const v of legacy){
   const r=v.record,art=add(section,'article',''),cell=add(art,'div','');
   add(cell,'b',v.lyric||v.title);if(v.lyric||v.title!==v.stem)add(cell,'small',v.stem);
   add(cell,'small',[v.lyric?'Lyric ID match':'No linked take',r.score!=null?'Score: '+r.score:'No score',r.readiness,r.note].filter(Boolean).join(' · '));
   const detail=add(cell,'details','');add(detail,'summary','Original fields');add(detail,'pre',JSON.stringify(r,null,2));
  }
 }
 for(const s of rows){const art=add(results,'article',''),cell=add(art,'div','');add(cell,'b',s.title);if(kind==='lyrics')add(cell,'small',s.versions.filter(orphan).length+' lyric versions without active audio');else add(cell,'small',[s.takes.length+' takes',s.linked+' lyric versions',s.decision.status,s.decision.next,s.note].filter(Boolean).join(' · '));
 if(s.linked){const box=add(cell,'details','');add(box,'summary','Lyric versions');box.ontoggle=()=>{if(!box.open||box.childElementCount>1)return;for(const v of s.versions.filter(v=>!v.placeholder&&(kind!=='lyrics'||orphan(v)))){const det=add(box,'details','');add(det,'summary',[v.label,who(v),v.description].filter(Boolean).join(' · '));if(v.provenance)add(det,'small',v.provenance);add(det,'pre',v.lines.join('\n'));if(v.classicScore!=null)add(det,'small','Classic lyric score: '+v.classicScore);if(v.note)add(det,'small',v.note)}}}
 if(kind!=='lyrics'&&s.takes.length){const takeBox=add(cell,'details','');add(takeBox,'summary','Takes and Classic ratings');takeBox.ontoggle=()=>{if(!takeBox.open||takeBox.childElementCount>1)return;for(const t of s.takes){const d=add(takeBox,'div',''),r=t.priorData;
 const btn=add(d,'button',t.label+' · '+(t.unavailable?'No audio':prior.get(t.id)??'Unrated'));btn.disabled=!available(t);btn.onclick=()=>{$('library').close();locate(t,'bench')};add(d,'small',[t.sourceTitle,runtime(t.duration),t.type,who(t),t.provenance,t.voice===false?'Not personal voice':'',t.picks.join(' / '),t.classicDecision.outcome,t.classicDecision.notes,t.stem===s.decision.chosen?'Chosen take':'',...['score','mark:rate-lyrics','mark:rate-chorus','mark:rate-sound','mark:rate-true','mark:rate-best','mark:rate-missed','readiness','note'].filter(k=>['string','number'].includes(typeof r[k])).map(k=>k.replace('mark:rate-','')+': '+r[k])].filter(Boolean).join(' · '))}};
 const t=getTarget(s);if(available(t)){const btn=add(art,'button','Desk');btn.onclick=()=>{$('library').close();locate(t)}}}
 add(art,'a','Classic').href=s.classic;
 }
 results.scrollTop=0;
}
$('lyricsOnly').onclick=()=>{$('openLibrary').click();$('libKind').value='lyrics';$('findRecord').value='';listLibrary()};
$('openLibrary').onclick=()=>{$('libKind').value='all';const d=catalogInfo;$('tally').textContent=`${d.all.length} catalog entries · ${d.byId.size} takes · ${d.versionCount} lyric versions · ${d.prior} prior scores · ${d.anchors} valid marks · ${d.albums.length} Classic albums · ${d.sessionCount} saved collections. `+(d.removed.size?`${d.removed.size} previously removed. `:'')+(d.missing.size?`${d.missing.size} unlinked Classic audio records below. `:'')+(d.unmatched?`${d.unmatched} out-of-date marks remain in Classic. `:'')+(d.errors.length?'Could not read: '+d.errors.join(', '):'');listLibrary();$('library').showModal()};
$('closeLibrary').onclick=()=>$('library').close();$('findRecord').oninput=listLibrary;$('libKind').onchange=listLibrary;
if(catalogInfo.errors.length)say('Some Classic data is unavailable. Check Library.');
if(catalogInfo.asked&&!catalogInfo.wanted){const s=songs.find(s=>s.source===catalogInfo.asked);if(s&&available(getTarget(s)))locate(getTarget(s))}
if(catalogInfo.wanted){const requested=byTake.get('t'+catalogInfo.wanted);if(available(requested))locate(requested)}

if(!blocked)previous=snapshot();
let queued=false;
function scheduleSave(){
 if(queued||blocked)return;queued=true;
 queueMicrotask(()=>{queued=false;persist()})
}
for(const event of ['click','input','change','focusin','pointerup','keydown'])
 window.addEventListener(event,scheduleSave);
window.addEventListener('pagehide',()=>persist());

/* ---------- Desk Sync v1 ----------
   Scores, notes, weights, highlight labels, albums and selected takes follow the signed-in account on
   every device. Same engine as the Tracker, Tasks and Vault (sync/list-sync.js, sync/list-store.js):
   one revision per field, so edits made on different devices merge and nothing is lost offline. The
   mapping is studio/desk/desk-sync.js. Cloud: planners/the-grind-scattabrain-2026/deskSync/accounts/<uid>.
   Lyric marks, retired lyric versions, view, sort and layout stay in this browser. Classic data is never written. */
const syncInt=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const syncCtx={isTake:id=>byTake.has(id),isSong:id=>bySong.has(id),takeOfSong:(sid,tid)=>byTake.has(tid)&&owner.get(tid)?.id===sid&&!retired.has(tid),
 // Synced colors are taken only when they are well formed and every mark in this browser still has its color.
 inkValid(l,o,e){
  if(!Array.isArray(e)||!e.length||e[0]!==0||new Set(e).size!==e.length||!e.every(i=>syncInt(i,0,extraInks.length-1)))return false;
  const count=5+e.length;
  if(!Array.isArray(l)||l.length!==count||!l.every(x=>typeof x==='string'&&x.trim()&&x.length<=34))return false;
  if(!Array.isArray(o)||!o.length||new Set(o).size!==o.length||!o.every(i=>syncInt(i,0,count-1)))return false;
  for(const m of marks.values())for(const a of m.values())if(a.some(x=>x!==null&&x>=count))return false;
  return true}};
// Lyric versions remain device-only. Sync only known song and take IDs.
const archiveSnapshot=d=>({...d,retired:d.retired.filter(id=>bySong.has(id)||byTake.has(id))});
const deskItems=d=>DeskSync.itemsOf(archiveSnapshot(d));
function keepBase(items){dsync.base=items;try{localStorage.setItem(syncBaseKey,JSON.stringify(items))}catch{}}
/* What changed here since the last synced copy -> pending changes (durable before this returns).
   additive: only added or updated values (a restored backup never clears anything). */
function deskSyncCommit(d,additive=false){
 if(!dsync.store||!dsync.base)return;
 const cur=deskItems(d);let ch=DeskSync.changes(dsync.base,cur);if(additive)ch=DeskSync.additive(ch);
 keepBase(cur);
 if(Object.keys(ch).length)dsync.store.commitList(DeskSync.overlay(dsync.store.items(),ch));
}
const byKey=a=>a.slice().sort((x,y)=>x[0]<y[0]?-1:x[0]>y[0]?1:0);
const synced=d=>JSON.stringify([d.weights,d.labels,d.inkOrder,d.extraIds,byKey(d.ratings),byKey(d.notes),d.albumNames,d.albums.map(a=>a.slice().sort()),d.album,byKey(d.targets),d.retired.slice().sort()]);
function adoptRemote(d){
 const nextHidden=new Set(d.retired);
 for(const id of retired.keys())if(!nextHidden.has(id))retired.delete(id);
 for(const id of nextHidden)if(!retired.has(id)&&record(id)){retired.set(id,record(id));checked.delete(id)}
 weights=d.weights.slice();
 if(JSON.stringify([labels,inkOrder,extraIds])!==JSON.stringify([d.labels,d.inkOrder,d.extraIds])){
  labels.splice(0,labels.length,...d.labels);inkOrder=d.inkOrder.slice();extraIds=d.extraIds.slice();syncInks();
  if(pen!==-1&&!inkOrder.includes(pen))pen=inkOrder[0]
 }
 const notes=new Map(d.notes),ratings=new Map(d.ratings);
 for(const [id,t] of byTake){t.note=notes.get(id)??originalNotes.get(id);keys.slice(1).forEach((k,i)=>t[k]=ratings.get(id)?.[i]??null);calculate(t)}
 albums.splice(0,albums.length,...d.albumNames);membership.splice(0,membership.length,...d.albums.map(a=>new Set(a)));album=d.album;
 for(const [id,t] of d.targets)target.set(id,t);
 scaleBox();refresh()
}
/* The account's copy changed (another device, another tab, or the first cloud read): commit anything
   edited here first, then show the merged result. Waits while a score, note or label is being typed. */
function deskApplyRemote(force=false){
 dsync.timer=0;
 if(!dsync.store||blocked)return;
 const ae=document.activeElement;
 if(!force&&ae&&ae.matches?.('input.num,textarea,input[data-label],[contenteditable="true"]')){dsync.waiting=true;return}
 dsync.waiting=false;
 const now=JSON.parse(snapshot());
 deskSyncCommit(now);
 const next=DeskSync.apply(dsync.store.items(),now,syncCtx);
 if(synced(next)!==synced(now)){
  // The new base first, so saving the board copy does not send the arrived values back as local edits.
  adoptRemote(next);keepBase(deskItems(JSON.parse(snapshot())));persist()
 }else keepBase(deskItems(now));
 deskSeedCheck();
 syncStatus()
}
/* First-visit seed conflicts: values this browser seeded that another browser's seed outranked (higher
   score, see DeskSync.seedRank). Each is logged once (console + a kept list in this browser) and the Desk
   shows "N seed conflicts resolved" once, naming them, so Scatta can re-check those scores. */
const syncFieldName={writing:'Writing',delivery:'Delivery',hook:'Hook',production:'Production',note:'Note',weights:'Weights',labels:'Highlight labels',take:'Selected take',name:'Album',in:'Album pick',gone:'Album deleted'};
function seedConflictText(c){
 const [kind,rest]=[c.id.slice(0,c.id.indexOf(':')),c.id.slice(c.id.indexOf(':')+1)];
 const t=kind==='take'?byTake.get(rest):null,s=t?owner.get(t.id):kind==='target'?bySong.get(rest):null;
 const where=t?(s?.title??'Take')+' · '+(t.label??t.title??t.id):s?s.title:c.id;
 const show=v=>typeof v==='string'?(v.length>40?JSON.stringify(v.slice(0,40)+'…'):JSON.stringify(v)):JSON.stringify(v);
 return where+' · '+(syncFieldName[c.field]??c.field)+': kept '+show(c.kept)+', this device had '+show(c.mine)
}
function deskSeedCheck(){
 let check=null;try{check=JSON.parse(localStorage.getItem(syncCheckKey)||'null')}catch{}
 if(!check||typeof check!=='object'||!dsync.store)return;
 const {conflicts,left}=DeskSync.seedConflicts(check,id=>dsync.store.record(id));
 try{Object.keys(left).length?localStorage.setItem(syncCheckKey,JSON.stringify(left)):localStorage.removeItem(syncCheckKey)}catch{}
 if(!conflicts.length)return;
 let log=[];try{log=JSON.parse(localStorage.getItem(syncConflictKey)||'[]');if(!Array.isArray(log))log=[]}catch{}
 const lines=conflicts.map(seedConflictText);
 try{localStorage.setItem(syncConflictKey,JSON.stringify(log.concat(conflicts.map((c,i)=>({...c,text:lines[i],at:Date.now()}))).slice(-200)))}catch{}
 console.info('Desk Sync: seed conflicts resolved (higher score kept):\n'+lines.join('\n'));
 // Scores and notes are named; other choices (selected take, labels, albums) are counted, all are in the console log.
 const named=lines.filter((_,i)=>DeskSync.SCORES.includes(conflicts[i].field)||conflicts[i].field==='note'),other=lines.length-named.length;
 $('report').textContent=conflicts.length+' seed conflict'+(conflicts.length===1?'':'s')+' resolved (the higher score was kept).'+(named.length?' Re-check: '+named.join('; ')+'.':'')+(other?' Also '+other+' other choice'+(other===1?'':'s')+' (selected take, labels or albums) came from another device.':'')
}
function syncStatus(){
 if(!dsync.store||blocked)return;
 const s=dsync.store.status(),wait=s.pending?' · '+s.pending+' waiting':'';
 const [title,msg]=dsync.offline||s.cloud==='offline'?['Offline'+wait,'Saved in this browser. Changes sync when you are back online.']:s.cloud==='synced'?['Synced','Saved in this browser and synced to your account.']:
  s.cloud==='offline'?['Offline'+wait,'Saved in this browser. Changes sync when you are back online.']:
  s.cloud==='error'?['Sync error'+wait,'Saved in this browser. Sync failed: '+s.error]:['Syncing'+wait,'Saved in this browser. Sending changes to your account.'];
 statusText(title,msg,s.cloud==='error')
}
function startDeskSync(){
 const fb=window.firebase;
 if(blocked||!window.DeskSync||!window.ListStore||!window.ListSync||!fb||typeof fb.database!=='function')return;
 let db;try{db=fb.database()}catch{return}
 dsync.store=ListStore.create({list:DeskSync.LIST,label:'Desk',groups:DeskSync.GROUPS});
 const now=JSON.parse(snapshot());
 let base=null;try{base=JSON.parse(localStorage.getItem(syncBaseKey)||'null')}catch{}
 let seeded=null;try{seeded=localStorage.getItem(syncSeededKey)}catch{}
 if(seeded!=='1'){
  // First signed-in visit in this browser: its desk joins the account. Filled-in values only, at the
  // lowest revision, so any real edit made anywhere wins and nothing here can blank another device.
  const seed=DeskSync.seedItems(archiveSnapshot(now),{defaultTarget:sid=>bySong.get(sid)?.takes[0]?.id,defaultInk:{labels:defaultLabels,inkOrder:defaultOrder,extraIds:[0]}});
  // Two browsers' seeds that disagree settle by DeskSync.seedRank (higher score wins); this browser
  // remembers what it sent so it can tell Scatta which of its values lost (deskSeedCheck).
  if(seed.length){
   dsync.store.importLegacy(seed,{file:true,rank:DeskSync.seedRank});
   const check={};for(const {id,...f} of seed)if(!id.startsWith('archive:'))check[id]=f;
   try{localStorage.setItem(syncCheckKey,JSON.stringify(check))}catch{}
  }
  try{localStorage.setItem(syncSeededKey,'1')}catch{}
  base=deskItems(now)
 }
 // Edits saved while sync was unavailable are still in the board copy: the diff against base sends them.
 dsync.base=base&&typeof base==='object'?base:deskItems(now);
 // Records of takes or songs that left the board are not local edits: never clear them in the account.
 for(const id of Object.keys(dsync.base)){
  const [kind,rest]=[id.slice(0,id.indexOf(':')),id.slice(id.indexOf(':')+1)];
  if(kind==='take'&&!byTake.has(rest)||kind==='archive'&&!record(rest)||kind==='target'&&!bySong.has(rest)||kind==='pick'&&!bySong.has(rest.slice(rest.lastIndexOf('|')+1)))delete dsync.base[id]
 }
 // Already-seeded browsers also have pre-sync clears. Import only positive IDs at
 // revision zero; a stale browser must never overrule a newer explicit Restore.
 const oldHidden=archiveSnapshot(now).retired;
 let migrated=false;
 try{migrated=localStorage.getItem(syncBaseKey+'.archive-v1')==='1'}catch{}
 if(oldHidden.length&&!migrated){
  // Preserve the device's original ID list before any account updates arrive.
  try{const k=syncBaseKey+'.pre-archive';if(!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify(oldHidden))}catch{}
  dsync.store.importLegacy(oldHidden.map(id=>({id:'archive:'+id,hidden:true})),{file:true,rank:DeskSync.seedRank});
  for(const id of oldHidden)dsync.base['archive:'+id]={hidden:true};
 }
 try{localStorage.setItem(syncBaseKey+'.archive-v1','1')}catch{}
 deskApplyRemote(true);
 dsync.store.subscribe(()=>{syncStatus();if(!dsync.timer)dsync.timer=setTimeout(deskApplyRemote,30)});
 dsync.store.attach(db.ref(ListSync.pathFor(DeskSync.LIST)+s2gOwner.uid));
 try{db.ref('.info/connected').on('value',s=>{dsync.offline=s.val()!==true;if(dsync.store){dsync.store.setOffline(dsync.offline);syncStatus()}})}catch{}
 document.addEventListener('focusout',()=>{if(dsync.waiting)setTimeout(()=>{if(dsync.waiting)deskApplyRemote()},0)});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&dsync.store)dsync.store.sync()});
 addEventListener('online',()=>{if(dsync.store)dsync.store.sync()});
}
startDeskSync();
window.s2gBoardReady=true;