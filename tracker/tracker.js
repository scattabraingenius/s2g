
(function(){
'use strict';

/* ---------- constants ---------- */
if(!window.s2gOwner?.ok())return;
const STORAGE_KEY='s2g.tracker.v1.'+s2gOwner.scope;
const STORAGE_FORMAT='s2g-tracker-v1';
const OPEN_FORMAT='s2g-open-v1';
const VALID_STATES=['ready','active','later','waiting','blocked','done'];
const OPEN_LANES=['ready','active','later','waiting','blocked'];
const ACTIONABLE_LANES=['ready','active','later'];
const LANE_LABEL={ready:'Ready',active:'Active',later:'Later',waiting:'Waiting',blocked:'Blocked',done:'Done'};
const LANE_SUB={ready:'can start now',active:'in progress',later:'parked · no penalty',waiting:'waiting on others',blocked:'needs unblock',done:'completed'};
const BUCKETS=['q','s','l','none'];
const BUCKET_LABEL={q:'≤5 min',s:'10–15 min',l:'30+ min',none:'No estimate'};
const PROJ_PALETTE=['#c084fc','#22d3ee','#fb923c','#a3e635','#f472b6','#60a5fa','#fcd34d','#34d399','#e879f9','#f87171'];
const UNASSIGNED_COLOR='#d8b4fe';
const ZONE_FALLBACK={hero:['#hero-step'],explore:['#explore-h'],results:['#res-h'],drawer:['#dr-h','#res-h']};
const TRACKED_FIELDS=['title','next','why','owner','state','project','minutes','blocker','notes','comments','due','source','value','space','choices','answer'];
/* Home / Work spaces. An item is Work only when space==='work'; everything else is Home. The chosen
   space is per device (where you are), not synced; the item's space is synced like any field. */
const SPACE_KEY='s2g.tracker.space.v1.'+s2gOwner.scope;
const HIDE_WORK_KEY='s2g.tracker.hideWork.v1.'+s2gOwner.scope;
/* Profiles: each item belongs to one. An item with no explicit profile is filed by its project, so
   existing items sort themselves without rewriting any synced data. The view is Home (Life, Studio
   and ALL CAPS together) or one profile. */
const PROFILES=[['life','Life'],['studio','Studio'],['allcaps','ALL CAPS'],['work','Work']];
const PROFILE_IDS=PROFILES.map(p=>p[0]);
const VIEWS=['home',...PROFILE_IDS];
const viewLabel=v=>v==='home'?'Home':(PROFILES.find(p=>p[0]===v)||['',''])[1];
const normSpace=v=>PROFILE_IDS.includes(v)?v:'';
function inferProfile(project){
  const p=String(project||'').toLowerCase().trim();
  if(/^(studio|seeds?|music|lyrics|audio)\b/.test(p))return 'studio';
  if(/^(thce|work)\b/.test(p))return 'work';
  if(/^(hermes|s2g|runway|lab|4 ?elements|all caps|tracker)\b/.test(p))return 'allcaps';
  return 'life';
}
const profileOf=i=>normSpace(i.space)||inferProfile(i.project);

/* ---------- startup privacy gate ---------- */
function checkRestrictedStartup(){
  let framed=false;
  try{framed=(window.self!==window.top);}catch(e){framed=true;}
  let hasLayout=false;
  try{hasLayout=new URLSearchParams(window.location.search).has('layout');}catch(e){hasLayout=false;}
  return framed||hasLayout;
}
const RESTRICTED_STARTUP=checkRestrictedStartup();

/* ---------- helpers ---------- */
const $=s=>document.querySelector(s);
const ESC={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>ESC[c]);
function localTodayISO(d){
  const dt=d||new Date();
  return dt.getFullYear()+'-'+String(dt.getMonth()+1).padStart(2,'0')+'-'+String(dt.getDate()).padStart(2,'0');
}
function isValidISODate(s){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
  const p=s.split('-').map(Number);
  const dt=new Date(p[0],p[1]-1,p[2]);
  return dt.getFullYear()===p[0]&&dt.getMonth()===p[1]-1&&dt.getDate()===p[2];
}
function diffDays(isoA,isoB){
  if(!isValidISODate(isoA)||!isValidISODate(isoB))return null;
  const a=isoA.split('-').map(Number),b=isoB.split('-').map(Number);
  return Math.round((new Date(a[0],a[1]-1,a[2])-new Date(b[0],b[1]-1,b[2]))/86400000);
}
function projLabel(p){return p&&String(p).trim()?String(p).trim():'Unassigned';}
function projColor(p){
  const k=p&&String(p).trim()?String(p).trim():'';
  if(!k)return UNASSIGNED_COLOR;
  let h=0;for(let i=0;i<k.length;i++)h=((h<<5)-h+k.charCodeAt(i))|0;
  return PROJ_PALETTE[Math.abs(h)%PROJ_PALETTE.length];
}
function safeKey(prefix,id){return prefix+':'+String(id);}
function findByDataKey(key){
  if(!key)return null;
  const els=document.querySelectorAll('[data-k]');
  for(let i=0;i<els.length;i++)if(els[i].dataset.k===key)return els[i];
  return null;
}
function autoGrow(el){if(!el||!el.scrollHeight)return;el.style.height='auto';const extra=Math.max(0,el.offsetHeight-el.clientHeight);el.style.height=(el.scrollHeight+extra)+'px';}
/* A drawer drawn while the board is still hidden (deep link before the owner gate opens) measures 0;
   grow it once it gets a real size. Width changes (docked panel, resize) re-fit it too. */
const growObs=typeof ResizeObserver==='function'?new ResizeObserver(es=>{for(const e of es){const el=e.target,w=Math.round(e.contentRect.width);if(el.isConnected&&w&&el.__gw!==w){el.__gw=w;autoGrow(el);}}}):null;
function watchGrow(el){autoGrow(el);if(growObs)growObs.observe(el);}

/* ---------- state ---------- */
let S={space:'home',hideWork:false,
  items:[],
  f:{state:new Set(),time:new Set(),project:new Set(),budget:null,due:'',q:''},
  drawerId:null,drawerReturn:null,focus:null,pausing:false,undo:[],skipped:new Set(),pinned:null,
  justAdded:[],seq:0,flash:'',toast:null,help:false,finOpen:false,howOpen:false,
  calYear:new Date().getFullYear(),calMonth:new Date().getMonth(),
  clearArmed:false,exportSeq:0,
  storage:{ok:true,mode:RESTRICTED_STARTUP?'restricted':'empty',savedAt:null,error:''},
  _focusAfter:null
};

const byId=id=>S.items.find(i=>i.id===id);
const isDone=it=>it.state==='done';
const inView=(i,v)=>v==='home'?profileOf(i)!=='work':profileOf(i)===v;
const inSpace=i=>inView(i,S.space);
const spaceItems=()=>S.items.filter(inSpace);
const openItems=()=>spaceItems().filter(i=>!isDone(i));
const lane=it=>isDone(it)?'done':(OPEN_LANES.includes(it.state)?it.state:'ready');
const isActionable=it=>ACTIONABLE_LANES.includes(lane(it));
const est=m=>m==null?'no estimate':'~'+m+' min';
const sumMin=list=>list.reduce((a,i)=>a+(typeof i.minutes==='number'?i.minutes:0),0);
const fmt=ms=>{const s=Math.max(0,Math.floor(ms/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
const rel=t=>{if(t==null)return '';const s=(Date.now()-t)/1000;if(s<45)return 'just now';const m=Math.round(s/60);if(m<60)return m+'m ago';const h=Math.round(m/60);return h<48?h+'h ago':Math.round(h/24)+'d ago';};
const clockTime=()=>new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'});
const clockShort=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
function bucket(it){if(it.minutes==null)return 'none';if(it.minutes<=5)return 'q';if(it.minutes<=15)return 's';return 'l';}
function logEntry(it,m){if(!Array.isArray(it.log))it.log=[];it.log.push({t:Date.now(),m:String(m).slice(0,180)});if(it.log.length>30)it.log.splice(0,it.log.length-30);}
function announce(msg){const l=$('#live');if(!l)return;l.textContent='';setTimeout(()=>{l.textContent=msg;},40);}

function cloneItem(it){
  return {
    id:it.id,title:it.title,next:it.next,why:it.why,owner:it.owner,state:it.state,
    project:it.project,minutes:it.minutes,blocker:it.blocker,notes:it.notes,comments:it.comments||'',due:it.due,
    source:it.source,value:it.value,space:normSpace(it.space),choices:it.choices||'',answer:it.answer||'',createdAt:it.createdAt,updatedAt:it.updatedAt,
    doneAt:it.doneAt,doneOrder:it.doneOrder,prevState:it.prevState,isNew:!!it.isNew,
    editedLocally:!!it.editedLocally,
    localFields:Array.isArray(it.localFields)?it.localFields.slice():[],
    log:Array.isArray(it.log)?it.log.map(e=>({t:e.t,m:e.m})):[]
  };
}
function markLocalField(it,field){
  it.editedLocally=true;
  if(!Array.isArray(it.localFields))it.localFields=[];
  if(!it.localFields.includes(field))it.localFields.push(field);
  it.updatedAt=new Date().toISOString();
}

/* ---------- persistence (s2g.tracker.v1 ONLY) ---------- */
function buildStoragePayload(){
  return {
    format:STORAGE_FORMAT,
    version:1,
    updatedAt:new Date().toISOString(),
    seq:S.seq,
    items:S.items.map(it=>({
      id:it.id,title:it.title,next:it.next,why:it.why,owner:it.owner,state:it.state,
      project:it.project,minutes:it.minutes,blocker:it.blocker,notes:it.notes,comments:it.comments||'',due:it.due,
      source:it.source,value:it.value,space:normSpace(it.space),choices:it.choices||'',answer:it.answer||'',createdAt:it.createdAt,updatedAt:it.updatedAt,
      doneAt:it.doneAt,doneOrder:it.doneOrder,prevState:it.prevState,
      editedLocally:!!it.editedLocally,localFields:it.localFields||[],log:it.log||[]
    }))
  };
}
let locked=true,lastBytes;
const sync={store:null,notes:null,noteBase:new Map(),noteFallback:new Map(),applying:false,timer:0,waiting:false,note:''};
function saveLocal(){
  if(locked||!s2gOwner.ok())return false;
  if(RESTRICTED_STARTUP){
    S.storage={ok:true,mode:'restricted',savedAt:null,error:''};
    return false;
  }
  try{
    const json=JSON.stringify(buildStoragePayload());
    if(!sync.store&&window.localStorage.getItem(STORAGE_KEY)!==lastBytes){locked=true;S.storage={ok:false,mode:'error',savedAt:null,error:'Another tab changed the board. Back up these edits and reload. Nothing overwritten.'};return false}
    window.localStorage.setItem(STORAGE_KEY,json);lastBytes=json;
    S.storage={ok:true,mode:S.items.length?'saved':'empty',savedAt:Date.now(),error:''};
    syncCommit();
    return true;
  }catch(err){
    const msg=(err&&err.name==='QuotaExceededError')
      ?'Local storage is full (QuotaExceededError). Download a backup so changes are not lost.'
      :'Local storage unavailable ('+(err&&err.message?err.message:'write failed')+'). Changes stay in memory only until exported.';
    S.storage={ok:false,mode:'error',savedAt:S.storage.savedAt,error:msg};
    syncCommit();
    return false;
  }
}
function loadLocal(){
  if(RESTRICTED_STARTUP){
    S.items=[];
    S.storage={ok:true,mode:'restricted',savedAt:null,error:''};
    return;
  }
  let raw=null;
  try{
    lastBytes=raw=window.localStorage.getItem(STORAGE_KEY);
  }catch(err){
    S.items=[];
    S.storage={ok:false,mode:'error',savedAt:null,error:'Cannot read localStorage ('+(err&&err.message?err.message:'access blocked')+').'};
    return;
  }
  if(raw===null){
    locked=false;S.items=[];
    S.storage={ok:true,mode:'empty',savedAt:null,error:''};
    return;
  }
  try{
    const parsed=JSON.parse(raw);
    const v=validatePayload(parsed,{allowOpen:false,allowBackup:true});
    if(!v.ok){
      S.items=[];
      S.storage={ok:false,mode:'error',savedAt:null,error:'Stored data in s2g.tracker.v1 is invalid ('+v.error+'). Not overwritten.'};
      return;
    }
    locked=false;S.items=v.items;
    S.seq=typeof parsed.seq==='number'&&Number.isFinite(parsed.seq)?parsed.seq:S.items.length;
    S.storage={ok:true,mode:S.items.length?'saved':'empty',savedAt:parsed.updatedAt?Date.parse(parsed.updatedAt)||Date.now():Date.now(),error:''};
  }catch(err){
    S.items=[];
    S.storage={ok:false,mode:'error',savedAt:null,error:'Stored JSON in s2g.tracker.v1 could not be parsed. Not overwritten.'};
  }
}

/* ---------- validation & atomic merge ---------- */
function readOptStr(obj,key,maxLen,errors,idx){
  if(!(key in obj)||obj[key]===undefined||obj[key]===null)return {present:false,val:''};
  if(typeof obj[key]!=='string'){errors.push('Item #'+idx+' field "'+key+'" must be a string');return {present:false,val:''};}
  if(obj[key].length>maxLen)errors.push('Item #'+idx+' '+key+' exceeds '+maxLen+' characters');
  return {present:true,val:obj[key]};
}
function validatePayload(payload,opts){
  opts=opts||{allowOpen:true,allowBackup:true};
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return {ok:false,error:'Payload must be a JSON object.'};
  const fmt=payload.format;
  const isOpen=fmt===OPEN_FORMAT;
  const isBackup=fmt===STORAGE_FORMAT;
  if((isOpen&&!opts.allowOpen)||(isBackup&&!opts.allowBackup)||(!isOpen&&!isBackup)){
    return {ok:false,error:'Unsupported format. Expected "'+OPEN_FORMAT+'"'+(opts.allowBackup?' or "'+STORAGE_FORMAT+'"':'')+'.'};
  }
  if(!Array.isArray(payload.items))return {ok:false,error:'"items" must be an array.'};
  if('seq' in payload&&(!Number.isSafeInteger(payload.seq)||payload.seq<0||payload.seq>1e12))return {ok:false,error:'Invalid sequence'};
  const errors=[];
  const seenIds=new Set();
  const normalized=[];
  const presentMaps=[];
  const nowISO=new Date().toISOString();

  for(let i=0;i<payload.items.length;i++){
    const raw=payload.items[i];
    if(!raw||typeof raw!=='object'||Array.isArray(raw)){errors.push('Item #'+i+' must be an object');break;}
    if(typeof raw.id!=='string'||!raw.id.trim()){errors.push('Item #'+i+' missing required string "id"');break;}
    const id=raw.id;
    if(id.length>120||id!==id.trim()||/[\x00-\x1f\x7f]/.test(id)){errors.push('Invalid ID at item #'+i);break}
    try{encodeURIComponent(id)}catch{errors.push('Invalid Unicode at item #'+i);break}
    if(seenIds.has(id)){errors.push('Duplicate id in payload: '+id);break;}
    seenIds.add(id);
    if(typeof raw.title!=='string'||!raw.title.trim()){errors.push('Item #'+i+' ('+id+') missing required string "title"');break;}
    if(raw.title.length>200){errors.push('Title exceeds 200 characters at item #'+i);break}const title=raw.title;

    let state='ready',statePresent=false;
    if('state' in raw&&raw.state!==undefined&&raw.state!==null&&raw.state!==''){
      if(typeof raw.state!=='string'||!VALID_STATES.includes(raw.state.trim().toLowerCase())){
        errors.push('Item #'+i+' ('+id+') invalid state (must be one of: '+VALID_STATES.join(', ')+')');break;
      }
      state=raw.state.trim().toLowerCase();
      statePresent=true;
    }

    let minutes=null,minutesPresent=false;
    if('minutes' in raw&&raw.minutes!==undefined){
      minutesPresent=true;
      if(raw.minutes===null||raw.minutes===''){minutes=null;}
      else if(typeof raw.minutes==='number'&&Number.isFinite(raw.minutes)&&raw.minutes>=0&&raw.minutes<=10000){
        minutes=Math.round(raw.minutes);
      }else{errors.push('Item #'+i+' ('+id+') invalid "minutes" (must be non-negative number or null)');break;}
    }

    let value=null,valuePresent=false;
    if('value' in raw&&raw.value!==undefined){
      valuePresent=true;
      if(raw.value===null||raw.value===''){value=null;}
      else if(typeof raw.value==='number'&&Number.isFinite(raw.value)&&raw.value>=-10000&&raw.value<=10000){
        value=raw.value;
      }else{errors.push('Item #'+i+' ('+id+') invalid "value" (must be finite number or null)');break;}
    }

    let due='',duePresent=false;
    if('due' in raw&&raw.due!==undefined){
      duePresent=true;
      if(raw.due===null||raw.due===''){due='';}
      else if(typeof raw.due==='string'&&isValidISODate(raw.due.trim())){due=raw.due.trim();}
      else{errors.push('Item #'+i+' ('+id+') invalid "due" (expected YYYY-MM-DD)');break;}
    }

    const project=readOptStr(raw,'project',60,errors,i);
    const next=readOptStr(raw,'next',300,errors,i);
    const why=readOptStr(raw,'why',300,errors,i);
    const owner=readOptStr(raw,'owner',80,errors,i);
    const blocker=readOptStr(raw,'blocker',200,errors,i);
    const notes=readOptStr(raw,'notes',2000,errors,i);
    const comments=readOptStr(raw,'comments',4000,errors,i);
    const source=readOptStr(raw,'source',2048,errors,i);
    const space=readOptStr(raw,'space',10,errors,i);
    const choices=readOptStr(raw,'choices',800,errors,i);
    const answer=readOptStr(raw,'answer',400,errors,i);
    if(errors.length)break;

    const item={
      id,title,
      next:next.val,why:why.val,owner:owner.val,state,
      project:project.val,minutes,blocker:blocker.val,notes:notes.val,comments:comments.val,due,
      source:source.val,value,space:normSpace(space.val),choices:choices.val,answer:answer.val,
      createdAt:typeof raw.createdAt==='string'&&raw.createdAt?raw.createdAt:nowISO,
      updatedAt:typeof raw.updatedAt==='string'&&raw.updatedAt?raw.updatedAt:nowISO,
      doneAt:typeof raw.doneAt==='string'?raw.doneAt:(state==='done'?nowISO:null),
      doneOrder:typeof raw.doneOrder==='number'&&Number.isFinite(raw.doneOrder)?raw.doneOrder:0,
      prevState:typeof raw.prevState==='string'&&OPEN_LANES.includes(raw.prevState)?raw.prevState:'ready',
      isNew:false,
      editedLocally:isBackup?!!raw.editedLocally:false,
      localFields:isBackup&&Array.isArray(raw.localFields)?raw.localFields.filter(f=>TRACKED_FIELDS.includes(f)):[],
      log:isBackup&&Array.isArray(raw.log)?raw.log.filter(e=>e&&typeof e.m==='string').slice(-30).map(e=>({t:typeof e.t==='number'?e.t:null,m:e.m.slice(0,180)})):[]
    };
    const pmap={
      title:true,next:next.present,why:why.present,owner:owner.present,state:statePresent,
      project:project.present,minutes:minutesPresent,blocker:blocker.present,notes:notes.present,comments:comments.present,
      due:duePresent,source:source.present,value:valuePresent,space:space.present,
      choices:choices.present,answer:answer.present
    };
    normalized.push(item);
    presentMaps.push(pmap);
  }
  if(errors.length)return {ok:false,error:errors[0]};
  return {ok:true,format:fmt,items:normalized,presentMaps};
}

function importPayload(rawPayload,opts){
  opts=opts||{allowOpen:true,allowBackup:true,label:'import'};
  let parsed=rawPayload;
  if(typeof rawPayload==='string'){
    try{parsed=JSON.parse(rawPayload);}
    catch(e){return {ok:false,error:'Invalid JSON syntax.',imported:0,added:0,updated:0,skipped:0,conflicts:0};}
  }
  const v=validatePayload(parsed,opts);
  if(!v.ok)return {ok:false,error:v.error,imported:0,added:0,updated:0,skipped:0,conflicts:0};

  const prevSnapshot=S.items;
  const nextItems=S.items.map(cloneItem);
  const byIdMap=new Map();
  nextItems.forEach(it=>byIdMap.set(it.id,it));

  let added=0,updated=0,skipped=0,conflicts=0;
  for(let i=0;i<v.items.length;i++){
    const inc=v.items[i];
    const pmap=v.presentMaps[i];
    const existing=byIdMap.get(inc.id);
    if(!existing){
      logEntry(inc,'Imported ('+v.format+')');
      nextItems.push(inc);
      byIdMap.set(inc.id,inc);
      added++;
      continue;
    }
    let changed=false;
    let itemConflict=false;
    const localSet=new Set(existing.localFields||[]);
    for(let k=0;k<TRACKED_FIELDS.length;k++){
      const f=TRACKED_FIELDS[k];
      if(!pmap[f])continue;
      if(existing[f]===inc[f])continue;
      if(localSet.has(f)||existing.editedLocally&&localSet.size===0){
        itemConflict=true;
        continue;
      }
      if(f==='state'&&inc.state==='done'&&existing.state!=='done'){
        existing.prevState=OPEN_LANES.includes(existing.state)?existing.state:'ready';
        existing.doneAt=inc.doneAt||new Date().toISOString();
        existing.doneOrder=++S.seq;
      }
      existing[f]=inc[f];
      changed=true;
    }
    if(itemConflict)conflicts++;
    if(changed){
      existing.updatedAt=new Date().toISOString();
      logEntry(existing,'Merged update ('+v.format+')');
      updated++;
    }else{
      skipped++;
    }
  }

  if(added||updated)S.items=nextItems;
  if(typeof parsed.seq==='number'&&parsed.seq>S.seq)S.seq=parsed.seq;
  const saved=saveLocal();
  const imported=added+updated;
  if(imported>0){
    pushUndo('Import ('+imported+' item'+(imported===1?'':'s')+')',()=>{
      S.items=prevSnapshot;
      if(S.drawerId&&!byId(S.drawerId))S.drawerId=null;
      if(S.focus&&!byId(S.focus.id))S.focus=null;
      saveLocal();
    });
  }
  return {ok:true,format:v.format,imported,added,updated,skipped,conflicts,saved};
}

/* ---------- global adapter API: window.s2gImportOpen ---------- */
function s2gImportOpen(payload){
  if(RESTRICTED_STARTUP){
    const res={ok:false,error:'Tracker is in restricted framed/layout mode.',imported:0,added:0,updated:0,skipped:0,conflicts:0};
    s2gImportOpen.lastResult=res;
    return 0;
  }
  const res=importPayload(payload,{allowOpen:true,allowBackup:false,label:'s2gImportOpen'});
  s2gImportOpen.lastResult=res;
  if(!res.ok){
    S.toast={msg:'Import rejected: '+res.error,undo:false,err:true};
    announce('Import rejected. '+res.error);
    render();
    return 0;
  }
  const parts=[];
  if(res.added)parts.push(res.added+' added');
  if(res.updated)parts.push(res.updated+' updated');
  if(!parts.length)parts.push('no changes ('+res.skipped+' unchanged)');
  if(res.conflicts)parts.push('kept local edits on '+res.conflicts);
  S.toast={msg:'Imported: '+parts.join(', '),undo:res.imported>0,err:false};
  announce('Import complete. '+parts.join(', '));
  render();
  return res.imported;
}
s2gImportOpen.lastResult=null;
window.s2gImportOpen=s2gImportOpen;

/* ---------- backup download ---------- */
function downloadBackup(){
  const payload=buildStoragePayload();
  payload.exportedAt=new Date().toISOString();
  const dt=new Date();
  const stamp=localTodayISO(dt)+'-'+String(dt.getHours()).padStart(2,'0')+String(dt.getMinutes()).padStart(2,'0')+String(dt.getSeconds()).padStart(2,'0');
  S.exportSeq++;
  const suffix=S.exportSeq>1?'-v'+S.exportSeq:'';
  const filename='s2g-tracker-backup-'+stamp+suffix+'.json';
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=filename;
  document.body.appendChild(a);a.click();document.body.removeChild(a);
  setTimeout(()=>{try{URL.revokeObjectURL(url);}catch(e){}},1500);
  S.toast={msg:'Downloaded '+filename+' ('+S.items.length+' items)',undo:false,err:false};
  announce('Downloaded backup '+filename);
}

/* ---------- filters & search ---------- */
function anyFilter(){const f=S.f;return !!(f.state.size||f.time.size||f.project.size||f.budget||f.due||f.q);}
function hay(it){return (it.title+' '+it.next+' '+it.why+' '+it.project+' '+it.owner+' '+it.blocker+' '+it.notes+' '+(it.comments||'')+' '+it.source+' '+it.due).toLowerCase();}
function match(it,skip){
  const f=S.f;
  if(skip!=='state'&&f.state.size&&!f.state.has(lane(it)))return false;
  if(skip!=='time'&&f.time.size&&!f.time.has(bucket(it)))return false;
  if(skip!=='project'&&f.project.size&&!f.project.has(projLabel(it.project)))return false;
  if(skip!=='budget'&&f.budget&&!(it.minutes!=null&&it.minutes<=f.budget))return false;
  if(skip!=='due'&&f.due&&it.due!==f.due)return false;
  if(skip!=='q'&&f.q&&!hay(it).includes(f.q.toLowerCase()))return false;
  return true;
}
const results=()=>openItems().filter(i=>match(i,''));
const pinnedNew=()=>S.justAdded.map(byId).filter(i=>i&&!isDone(i)&&!match(i,''));

/* ---------- transparent ranking ---------- */
function reasons(it){
  const r=[],l=lane(it),today=localTodayISO();
  if(S.pinned===it.id)r.push(['Pinned by you',100]);
  if(l==='active')r.push(['In progress — lowest restart cost',3]);
  if(it.due){
    const d=diffDays(it.due,today);
    if(d===0)r.push(['Important date: today',3]);
    else if(d!==null&&d<0)r.push(['Date passed ('+it.due+') — check in',1]);
    else if(d!==null&&d<=3)r.push(['Coming up ('+it.due+')',1]);
  }
  if(it.value!=null){
    if(it.value>=80)r.push(['High value ('+it.value+')',2]);
    else if(it.value>=50)r.push(['Value ('+it.value+')',1]);
  }
  if(it.minutes!=null&&it.minutes<=10)r.push(['Quick: '+est(it.minutes),2]);
  else if(it.minutes!=null&&it.minutes<=15)r.push(['Short: '+est(it.minutes),1]);
  if(it.next)r.push(['Has first action',1]);
  if(l==='later')r.push(['Later — no penalty',0]);
  if(it.minutes==null)r.push(['No time estimate',0]);
  if(S.skipped.has(it.id))r.push(['Skipped for now',-50]);
  return r;
}
const score=it=>reasons(it).reduce((a,r)=>a+r[1],0);
const order=it=>S.items.indexOf(it);
function ranked(list){
  return list.filter(isActionable).sort((a,b)=>
    score(b)-score(a)||((a.minutes==null?9999:a.minutes)-(b.minutes==null?9999:b.minutes))||order(a)-order(b)
  );
}
const boardRec=()=>ranked(results());
function listIds(){
  const r=results();
  return [...pinnedNew().map(i=>i.id),...ranked(r).map(i=>i.id),...r.filter(i=>!isActionable(i)).map(i=>i.id)];
}
function navList(){
  const ids=listIds();
  if(S.drawerId&&!ids.includes(S.drawerId)){
    const it=byId(S.drawerId);
    if(it&&isDone(it))return spaceItems().filter(isDone).map(i=>i.id);
    return openItems().map(i=>i.id);
  }
  return ids;
}

/* ---------- actions ---------- */
function pushUndo(label,revert){S.undo.push({label,revert});if(S.undo.length>40)S.undo.shift();S.toast={msg:label,undo:true,err:false};}
function undo(){
  const u=S.undo.pop();if(!u)return;
  u.revert();saveLocal();
  S.toast={msg:'Undone — '+u.label,undo:false,err:false};
  announce('Undone. '+u.label);
}
function rollbackFields(it){const fields=it.localFields.slice(),edited=it.editedLocally,prevState=it.prevState,order=it.doneOrder;return ()=>{it.localFields=fields;it.editedLocally=edited;it.prevState=prevState;it.doneOrder=order}}
function done(id){
  const it=byId(id);if(!it||isDone(it))return;
  const rollback=rollbackFields(it);
  const prev={state:it.state,doneAt:it.doneAt,doneOrder:it.doneOrder,focus:S.focus,pinned:S.pinned,ja:S.justAdded.slice()};
  let nextDrawer=null;
  if(S.drawerId===id){const L=navList(),i=L.indexOf(id);nextDrawer=L[i+1]||L[i-1]||null;}
  it.prevState=OPEN_LANES.includes(it.state)?it.state:'ready';
  it.state='done';it.doneAt=new Date().toISOString();it.doneOrder=++S.seq;
  markLocalField(it,'state');logEntry(it,'Marked done');
  if(S.focus&&S.focus.id===id){S.focus=null;S.pausing=false;}
  if(S.pinned===id)S.pinned=null;
  S.justAdded=S.justAdded.filter(x=>x!==id);
  S.flash='✓ Completed “'+it.title+'”.';
  if(S.drawerId===id){S.drawerId=nextDrawer;setHash(nextDrawer?'item-'+encodeURIComponent(nextDrawer):'');}
  saveLocal();
  pushUndo('Done: '+it.title,()=>{rollback();
    it.state=prev.state;it.doneAt=prev.doneAt;it.doneOrder=prev.doneOrder;
    S.focus=prev.focus;S.pinned=prev.pinned;S.justAdded=prev.ja;S.flash='';
    logEntry(it,'Undo — reopened');
  });
  announce('Done: '+it.title+'. '+openItems().length+' open.');
}
/* ---------- answers (2026-12-13) ----------
   A question item carries choices (one per line). One tap on a choice saves it as the item's answer and
   marks the item done; both sync. Copy answers puts every answer given since the last copy on this
   device on the clipboard as one block to paste to Switchboard. */
const ANS_KEY='s2g.tracker.answers-copied.v1.'+s2gOwner.scope;
const choiceList=it=>String(it&&it.choices||'').split('\n').map(s=>s.trim()).filter(Boolean).slice(0,6);
const isQuestion=it=>choiceList(it).length>0;
function answerItem(id,text){
  const it=byId(id);if(!it||isDone(it))return;
  const prev=it.answer||'';
  it.answer=String(text).slice(0,400);markLocalField(it,'answer');logEntry(it,'Answered: '+it.answer);
  done(id);
  const u=S.undo[S.undo.length-1];
  if(u){const r=u.revert;u.label='Answered: '+it.title;u.revert=()=>{r();it.answer=prev;markLocalField(it,'answer');};}
  S.flash='✓ Answered “'+it.title+'” → '+it.answer;
  S.toast={msg:'Answered: '+it.answer,undo:true,err:false};
}
function answersHTML(it,k){
  if(!isQuestion(it)||isDone(it))return '';
  return '<div class="answers" role="group" aria-label="Answer: '+esc(it.title)+'"><span class="why-l">Answer</span>'+
    choiceList(it).map((c,n)=>'<button type="button" class="btn ans" data-act="answer" data-id="'+esc(it.id)+'" data-n="'+n+'" data-k="'+esc(safeKey(k+n,it.id))+'">'+esc(c)+'</button>').join('')+
    '<button type="button" class="btn ans ghost" data-act="answer" data-id="'+esc(it.id)+'" data-n="-1" data-k="'+esc(safeKey(k+'d',it.id))+'">You decide</button></div>';
}
function answersSince(){
  let since=0;try{since=+localStorage.getItem(ANS_KEY)||0}catch(e){}
  const out=[];
  for(const it of S.items){
    if(!it.answer)continue;
    const e=(it.log||[]).filter(x=>x&&typeof x.m==='string'&&x.m.indexOf('Answered')===0).pop();
    const t=e&&typeof e.t==='number'?e.t:0;
    if(t>since)out.push({it,t});
  }
  return out.sort((a,b)=>a.t-b.t);
}
function answersText(list){
  return 'TRACKER ANSWERS · '+new Date().toLocaleString()+'\n'+list.map(({it})=>'- '+it.id+' · '+it.title+' → '+it.answer).join('\n');
}
function copyAnswers(){
  const list=answersSince();if(!list.length)return;
  const text=answersText(list);
  window.__lastAnswersText=text;
  const mark=()=>{try{localStorage.setItem(ANS_KEY,String(Math.max(...list.map(x=>x.t))))}catch(e){}
    S.toast={msg:'Copied '+list.length+' answer'+(list.length===1?'':'s')+'. Paste them to Switchboard.',undo:false,err:false};announce(S.toast.msg);render();};
  const fallback=()=>{const ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();
    let ok=false;try{ok=document.execCommand('copy')}catch(e){}ta.remove();
    if(ok)mark();else{S.toast={msg:'Copy blocked by the browser. Try again.',undo:false,err:true};render();}};
  if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(mark,fallback);else fallback();
}

/* ---------- apply links (2026-12-13) ----------
   Switchboard sends a link: tracker/#apply=<base64url JSON {format:'s2g-apply-v1',from,note,close:[ids],
   items:[s2g-open-v1 items]}>. The hash never reaches the server. Nothing changes until Scatta taps Apply;
   one Undo reverts the whole batch. Close marks open items done; items add new ones or update fields
   through the normal import merge (local edits still win). */
const APPLY_FORMAT='s2g-apply-v1';
function decodeApply(s){
  try{
    let p;
    if(s.charAt(0)==='{')p=JSON.parse(s);/* readable form: the hash is plain URL-encoded JSON */
    else{const b=s.replace(/-/g,'+').replace(/_/g,'/');
      const bin=atob(b+'==='.slice((b.length+3)%4));
      p=JSON.parse(new TextDecoder().decode(Uint8Array.from(bin,c=>c.charCodeAt(0))));}
    if(!p||p.format!==APPLY_FORMAT)return {error:'This link is not a Tracker update.'};
    const close=Array.isArray(p.close)?p.close.filter(x=>typeof x==='string'&&x.length<=200).slice(0,200):[];
    const items=Array.isArray(p.items)?p.items.slice(0,200):[];
    if(items.length){const v=validatePayload({format:OPEN_FORMAT,items},{allowOpen:true,allowBackup:false});if(!v.ok)return {error:'Link rejected: '+v.error};}
    return {from:String(p.from||'Switchboard').slice(0,40),note:String(p.note||'').slice(0,300),close,items};
  }catch(e){return {error:'This update link is damaged. Ask for a new one.'};}
}
function applyHTML(){
  const p=S.pendingApply;if(!p)return '';
  if(p.error)return '<div class="apply err" role="alert"><p><b>'+esc(p.error)+'</b></p><div class="row-gap"><button type="button" class="btn sm" data-act="apply-no" data-k="apply-no">Dismiss</button></div></div>';
  const toClose=p.close.map(id=>byId(id)).filter(it=>it&&!isDone(it));
  const already=p.close.filter(id=>{const it=byId(id);return it&&isDone(it)}).length;
  const missing=p.close.filter(id=>!byId(id)).length;
  /* Google Tasks imports count real changes (re-importing an unchanged list offers nothing to apply);
     apply links keep their original count. */
  const pv=p.kind==='tasks'?previewImport(p.items):null;
  const adds=pv?pv.add.length:p.items.filter(i=>!byId(i.id)).length,upd=pv?pv.upd.length:p.items.length-adds;
  const parts=[];if(toClose.length)parts.push('close '+toClose.length);if(upd)parts.push('update '+upd);if(adds)parts.push('add '+adds);
  const few=(l,mark)=>l.slice(0,8).map(it=>'<li>'+mark+' '+esc(it.title)+'</li>').join('')+(l.length>8?'<li class="dim">… and '+(l.length-8)+' more</li>':'');
  return '<div class="apply" role="region" aria-label="Update from '+esc(p.from)+'"><p class="eyebrow">Update from '+esc(p.from)+'</p>'+
    (p.note?'<p>'+esc(p.note)+'</p>':'')+
    (toClose.length?'<ul class="apply-list">'+toClose.map(it=>'<li>✓ '+esc(it.title)+'</li>').join('')+'</ul>':'')+
    (pv&&(pv.add.length||pv.upd.length)?'<ul class="apply-list">'+few(pv.add,'+')+few(pv.upd,'↻')+'</ul>':'')+
    (pv&&(pv.same.length||pv.kept)?'<p class="dim small">'+[pv.same.length?pv.same.length+' already up to date':'',pv.kept?pv.kept+' keep your Tracker edits':''].filter(Boolean).join(' · ')+'</p>':'')+
    ((already||missing)?'<p class="dim small">'+(already?already+' already done':'')+(already&&missing?' · ':'')+(missing?missing+' not on this board':'')+'</p>':'')+
    '<div class="row-gap">'+(parts.length?'<button type="button" class="btn primary" data-act="apply-go" data-k="apply-go">Apply: '+esc(parts.join(', '))+'</button>':'<span class="dim small">Nothing left to change.</span>')+
    '<button type="button" class="btn ghost" data-act="apply-no" data-k="apply-no">Dismiss</button></div></div>';
}
function applyPending(){
  const p=S.pendingApply;S.pendingApply=null;if(!p||p.error)return;
  const snapshot=S.items.map(cloneItem),undoLen=S.undo.length;
  let changed=0;
  if(p.items.length){const r=importPayload({format:OPEN_FORMAT,items:p.items},{allowOpen:true,allowBackup:false,label:'apply'});if(r.ok)changed+=r.imported;}
  S.undo.length=undoLen;
  let closed=0;
  for(const id of p.close){
    const it=byId(id);if(!it||isDone(it))continue;
    it.prevState=OPEN_LANES.includes(it.state)?it.state:'ready';
    it.state='done';it.doneAt=new Date().toISOString();it.doneOrder=++S.seq;
    markLocalField(it,'state');logEntry(it,'Closed by '+p.from);
    if(S.focus&&S.focus.id===id){S.focus=null;S.pausing=false;}
    if(S.pinned===id)S.pinned=null;
    closed++;
  }
  saveLocal();
  const msg='Applied: '+[closed?closed+' closed':'',changed?changed+' added or updated':''].filter(Boolean).join(', ');
  pushUndo(msg,()=>{S.items=snapshot;if(S.drawerId&&!byId(S.drawerId))S.drawerId=null;});
  S.flash='✓ '+msg+'.';announce(msg);
}
/* What an import would do, without changing anything: the same per-field rule as importPayload
   (a field this board edited itself is kept). add = new ids, upd = would change, same = no change. */
function previewImport(items){
  const out={add:[],upd:[],same:[],kept:0};
  const v=validatePayload({format:OPEN_FORMAT,items},{allowOpen:true,allowBackup:false});
  if(!v.ok)return out;
  v.items.forEach((inc,i)=>{
    const ex=byId(inc.id),pm=v.presentMaps[i];
    if(!ex){out.add.push(inc);return}
    const ls=new Set(ex.localFields||[]);let ch=false,cf=false;
    for(const f of TRACKED_FIELDS){
      if(!pm[f]||ex[f]===inc[f])continue;
      if(ls.has(f)||ex.editedLocally&&ls.size===0){cf=true;continue}
      ch=true;
    }
    (ch?out.upd:out.same).push(ex);if(cf)out.kept++;
  });
  return out;
}

/* ---------- Import from Google Tasks (2026-12-15, QDeck q25-q28) ----------
   Manual button only. Reads the Google Tasks list titled exactly "S2G" with a read-only scope and shows
   the result in the same panel as an apply link: nothing changes until Apply, one Undo reverts it.
   Each task becomes the item "gtask-<Google Task id>", so importing twice gives one item (never matched
   by title). An edit in Google Tasks updates the item's title, notes, due date and done state, except a
   field edited here in the Tracker, which is kept. A task deleted in Google Tasks is simply absent from
   the list, so its Tracker item stays untouched. The access token lives in memory only (never stored or
   synced) and is used for GET requests to www.googleapis.com/tasks/v1, nothing else. */
const GTASKS_LIST='S2G';
const GTASKS_SCOPE='https://www.googleapis.com/auth/tasks.readonly';
const GTASKS_API='https://www.googleapis.com/tasks/v1';
const GTASK_PREFIX='gtask-';
let gtasksToken=null;
async function gtasksAccessToken(){
  if(gtasksToken&&gtasksToken.exp>Date.now())return gtasksToken.token;
  const fb=window.firebase,user=fb&&fb.auth&&fb.auth().currentUser;
  if(!user||!s2gOwner.ok()||user.uid!==s2gOwner.uid)throw Error('Sign in to the Tracker first.');
  const provider=new fb.auth.GoogleAuthProvider();
  provider.addScope(GTASKS_SCOPE);
  if(user.email)provider.setCustomParameters({login_hint:user.email});
  /* Same account as the board (Firebase refuses a different one), so the board stays open. */
  let res;
  try{res=await user.reauthenticateWithPopup(provider)}
  catch(e){
    const c=e&&e.code||'';
    if(c==='auth/popup-blocked')throw Error('The browser blocked the Google popup. Allow popups for this site and tap Import from Tasks again.');
    if(c==='auth/popup-closed-by-user'||c==='auth/cancelled-popup-request')throw Error('Google sign-in was closed before it finished. Nothing changed.');
    if(c==='auth/user-mismatch')throw Error('That was a different Google account. Use the account this Tracker is signed in with.');
    throw Error('Google sign-in for Tasks did not finish'+(c?' ('+c+')':'')+'. Nothing changed.');
  }
  const tok=res&&res.credential&&res.credential.accessToken;
  if(!tok)throw Error('Google did not grant read access to Tasks. Nothing changed.');
  gtasksToken={token:tok,exp:Date.now()+50*60000};
  return tok;
}
async function gtasksGet(url,token){
  let r;
  try{r=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',credentials:'omit'})}
  catch(e){throw Error('Could not reach Google Tasks. Check the connection and try again.')}
  if(r.status===401){gtasksToken=null;throw Error('Google access for Tasks expired. Tap Import from Tasks again.')}
  if(r.status===403){gtasksToken=null;throw Error('Google refused the request (403). The Tasks API may be turned off for this project, or read access to Tasks was not granted.')}
  if(!r.ok)throw Error('Google Tasks answered '+r.status+'. Nothing changed.');
  return r.json();
}
async function gtasksFetch(token){
  let list=null,page='',n=0;
  do{
    const j=await gtasksGet(GTASKS_API+'/users/@me/lists?maxResults=100'+(page?'&pageToken='+encodeURIComponent(page):''),token);
    list=(Array.isArray(j.items)?j.items:[]).find(l=>l&&String(l.title||'').trim()===GTASKS_LIST)||null;
    page=list?'':String(j.nextPageToken||'');
  }while(page&&++n<20);
  if(!list||typeof list.id!=='string')return {list:null,tasks:[]};
  const tasks=[];page='';n=0;
  do{
    const j=await gtasksGet(GTASKS_API+'/lists/'+encodeURIComponent(list.id)+'/tasks?maxResults=100&showCompleted=true&showHidden=true'+(page?'&pageToken='+encodeURIComponent(page):''),token);
    if(Array.isArray(j.items))tasks.push(...j.items);
    page=String(j.nextPageToken||'');
  }while(page&&++n<20);
  return {list,tasks};
}
/* One Google Task -> one s2g-open-v1 item, or null when it cannot be imported. */
function gtaskToItem(t){
  if(!t||typeof t!=='object'||t.deleted)return null;
  if(typeof t.id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(t.id))return null;
  const title=String(t.title||'').replace(/\s+/g,' ').trim().slice(0,200);
  if(!title)return null;
  const d=typeof t.due==='string'?t.due.slice(0,10):'';
  const it={id:GTASK_PREFIX+t.id,title,notes:String(t.notes||'').trim().slice(0,2000),due:isValidISODate(d)?d:'',source:'Google Tasks · '+GTASKS_LIST+' list'};
  if(t.status==='completed')it.state='done';
  return it;
}
function gtasksToPending(res){
  if(!res.list)return {error:'No Google Tasks list named "'+GTASKS_LIST+'" was found. Create a list with exactly that name in Google Tasks, then try again.'};
  const items=[],seen=new Set();let skipped=0;
  for(const t of res.tasks){const it=gtaskToItem(t);if(!it||seen.has(it.id)){if(!(t&&t.deleted))skipped++;continue}seen.add(it.id);items.push(it)}
  const note=res.tasks.length+' task'+(res.tasks.length===1?'':'s')+' in your "'+GTASKS_LIST+'" list'+(skipped?' · '+skipped+' without a title skipped':'')+'. Tasks deleted in Google stay here.';
  return {from:'Google Tasks',kind:'tasks',note,close:[],items};
}
async function importFromTasks(){
  if(RESTRICTED_STARTUP||S.tasksBusy)return;
  S.tasksBusy=true;S.pendingApply=null;S.toast={msg:'Reading your Google Tasks "'+GTASKS_LIST+'" list…',undo:false,err:false};render();
  try{
    const token=await gtasksAccessToken();
    S.pendingApply=gtasksToPending(await gtasksFetch(token));
  }catch(e){S.pendingApply={error:String(e&&e.message||'Import from Tasks failed. Nothing changed.')}}
  S.tasksBusy=false;S.toast=null;S._focusAfter=['#hero-dyn .apply button'];
  announce(S.pendingApply.error||'Google Tasks read. Review, then tap Apply.');
  render();
}
window.s2gTasksImport={toItem:gtaskToItem,toPending:gtasksToPending,list:GTASKS_LIST,scope:GTASKS_SCOPE};
function reopen(id){
  const it=byId(id);if(!it||!isDone(it))return;
  const rollback=rollbackFields(it);
  const prev={state:it.state,doneAt:it.doneAt,doneOrder:it.doneOrder};
  it.state=OPEN_LANES.includes(it.prevState)?it.prevState:'ready';
  it.doneAt=null;markLocalField(it,'state');logEntry(it,'Reopened to '+LANE_LABEL[it.state]);
  saveLocal();
  pushUndo('Reopened: '+it.title,()=>{rollback();it.state=prev.state;it.doneAt=prev.doneAt;it.doneOrder=prev.doneOrder;logEntry(it,'Undo — back to done');});
  announce('Reopened '+it.title+'.');
}
function capture(raw){
  const title=String(raw||'').replace(/\s+/g,' ').trim().slice(0,200);if(!title)return false;
  const nowISO=new Date().toISOString();
  const id='t-'+Date.now().toString(36)+'-'+(++S.seq)+'-'+crypto.randomUUID().slice(0,8);
  const it={
    id,title,next:'',why:'',owner:'',state:'ready',project:'',minutes:null,blocker:'',notes:'',comments:'',due:'',
    source:'',value:null,space:S.space==='home'?'':S.space,choices:'',answer:'',createdAt:nowISO,updatedAt:nowISO,doneAt:null,doneOrder:0,prevState:'ready',
    isNew:true,editedLocally:true,localFields:S.space!=='home'?['title','state','space']:['title','state'],log:[]
  };
  logEntry(it,'Added');
  S.items.push(it);S.justAdded.unshift(it.id);
  saveLocal();
  pushUndo('Added: '+title,()=>{
    S.items=S.items.filter(x=>x.id!==it.id);
    S.justAdded=S.justAdded.filter(x=>x!==it.id);
    if(S.drawerId===it.id)S.drawerId=null;
    if(S.focus&&S.focus.id===it.id)S.focus=null;
    if(S.pinned===it.id)S.pinned=null;
  });
  announce('Added '+title+'.');
  return true;
}
function startFocus(id){
  const it=byId(id);if(!it||!isActionable(it))return;
  if(S.focus&&S.focus.id!==id){const p=byId(S.focus.id);if(p)logEntry(p,'Switched focus');}
  it.state='active';markLocalField(it,'state');
  S.focus={id,start:Date.now()};S.pausing=false;
  logEntry(it,'Started focus');saveLocal();
  announce('In focus: '+it.title);
}
function pauseFocus(note){
  if(!S.focus)return;
  const it=byId(S.focus.id);S.focus=null;S.pausing=false;if(!it)return;
  const c=note==null?'':String(note).trim().slice(0,2000);
  if(c&&c!==it.notes){it.notes=c;markLocalField(it,'notes');}
  logEntry(it,c?'Paused with note':'Paused');saveLocal();
  S.flash='❙❙ Paused “'+it.title+'” — stays in Active to resume.';
  announce('Paused '+it.title+'.');
}
function markReady(id){
  const it=byId(id);if(!it||isDone(it)||it.state==='ready')return;
  const rollback=rollbackFields(it);
  const ps=it.state,pb=it.blocker;
  it.state='ready';it.blocker='';markLocalField(it,'state');markLocalField(it,'blocker');
  logEntry(it,'Marked ready'+(pb?' (cleared: '+pb+')':''));saveLocal();
  pushUndo('Ready: '+it.title,()=>{rollback();it.state=ps;it.blocker=pb;});
  announce(it.title+' is now ready.');
}
function setStateWithBlocker(id,newState,txt){
  const it=byId(id);if(!it||isDone(it))return;
  const rollback=rollbackFields(it);
  const ps=it.state,pb=it.blocker;
  it.state=newState;
  const b=String(txt||'').trim().slice(0,200);
  if(b)it.blocker=b;
  markLocalField(it,'state');if(b)markLocalField(it,'blocker');
  logEntry(it,'Set '+LANE_LABEL[newState]+(b?': '+b:''));
  if(S.focus&&S.focus.id===id)S.focus=null;
  if(S.pinned===id)S.pinned=null;
  saveLocal();
  pushUndo(LANE_LABEL[newState]+': '+it.title,()=>{rollback();it.state=ps;it.blocker=pb;});
  announce(it.title+' marked '+LANE_LABEL[newState]+'.');
}
function skip(id){S.skipped.add(id);if(S.pinned===id)S.pinned=null;const n=boardRec()[0];announce('Skipped for now.'+(n?' Next: '+n.title:''));}
function pick(id){if(S.pinned===id){S.pinned=null;return;}S.pinned=id;S.skipped.delete(id);const it=byId(id);announce((it?it.title:'Item')+' pinned as next.');}
function commitField(el){
  const it=byId(el.dataset.id);if(!it)return false;
  const rollback=rollbackFields(it);
  const f=el.dataset.field;let v=el.value;
  const names={title:'title',next:'first action',why:'why',owner:'owner',state:'readiness',project:'project',minutes:'minutes',blocker:'blocker',notes:'notes',comments:'Scatta comments',due:'important date',source:'source',value:'value',space:'profile'};
  if(f==='title'){v=v.replace(/\s+/g,' ').trim().slice(0,200);if(!v){el.value=it.title;return false;}}
  else if(f==='minutes'){
    const t=String(v).trim();
    if(t===''){v=null;}
    else{const n=Number(t);if(!Number.isFinite(n)||n<0||n>10000){el.value=it.minutes==null?'':String(it.minutes);return false;}v=Math.round(n);}
  }
  else if(f==='value'){
    const t=String(v).trim();
    if(t===''){v=null;}
    else{const n=Number(t);if(!Number.isFinite(n)||n<-10000||n>10000){el.value=it.value==null?'':String(it.value);return false;}v=n;}
  }
  else if(f==='due'){
    const t=String(v).trim();
    if(t===''){v='';}
    else if(!isValidISODate(t)){el.value=it.due||'';return false;}
    else{v=t;}
  }
  else if(f==='state'){if(!VALID_STATES.includes(v))return false;}
  else if(f==='next'||f==='why'){v=v.replace(/\s*\r?\n\s*/g,' ').trim().slice(0,300);}
  else if(f==='notes'){v=v.trim().slice(0,2000);}
  else if(f==='comments'){v=v.trim().slice(0,4000);}
  else if(f==='blocker'){v=v.replace(/\s*\r?\n\s*/g,' ').trim().slice(0,200);}
  else if(f==='owner'){v=v.trim().slice(0,80);}
  else if(f==='project'){v=v.trim().slice(0,60);}
  else if(f==='source'){v=v.trim().slice(0,2048);}
  else if(f==='space'){v=normSpace(v);}
  else return false;

  if(it[f]===v)return false;
  const old=it[f],oldNew=it.isNew,oldDoneAt=it.doneAt,oldPrev=it.prevState;
  if(f==='state'&&v==='done'&&it.state!=='done'){
    it.prevState=OPEN_LANES.includes(it.state)?it.state:'ready';
    it.doneAt=new Date().toISOString();it.doneOrder=++S.seq;
    if(S.focus&&S.focus.id===it.id)S.focus=null;
    if(S.pinned===it.id)S.pinned=null;
  }else if(f==='state'&&v!=='done'&&it.state==='done'){
    it.doneAt=null;
  }
  it[f]=v;it.isNew=false;markLocalField(it,f);
  logEntry(it,'Edited '+(names[f]||f));
  saveLocal();
  pushUndo('Edited '+(names[f]||f)+': '+it.title,()=>{rollback();it[f]=old;it.isNew=oldNew;it.doneAt=oldDoneAt;it.prevState=oldPrev;});
  return true;
}
function toggleFilter(d,v){const s=S.f[d];if(s.has(v))s.delete(v);else s.add(v);}
function removeFilter(d,v){
  if(d==='budget')S.f.budget=null;
  else if(d==='due')S.f.due='';
  else if(d==='q'){S.f.q='';const si=$('#search');if(si)si.value='';}
  else if(S.f[d])S.f[d].delete(v);
}
function clearFilters(){
  S.f.state.clear();S.f.time.clear();S.f.project.clear();S.f.budget=null;S.f.due='';S.f.q='';
  const si=$('#search');if(si)si.value='';
  S.justAdded=[];announce('Filters cleared. '+openItems().length+' open.');
}

/* ---------- navigation / deep links ---------- */
function setHash(h){try{history.replaceState(null,'',h?'#'+h:location.pathname+location.search);}catch(e){}}
function openDrawer(id,el){S.drawerId=id;S.drawerReturn=el&&el.dataset.k?el.dataset.k:null;setHash('item-'+encodeURIComponent(id));S._focusAfter=['#dr-h'];}
function closeDrawer(){const ae=document.activeElement;if(ae&&ae.closest&&ae.closest('#drawer')&&ae.dataset&&ae.dataset.field)commitField(ae);const r=S.drawerReturn;S.drawerId=null;S.drawerReturn=null;setHash('');S._focusAfter=r?[{dataKey:r},'#res-h']:['#res-h'];}
function stepDrawer(d){const L=navList(),i=L.indexOf(S.drawerId),j=i+d;if(i<0||j<0||j>=L.length)return;S.drawerId=L[j];setHash('item-'+encodeURIComponent(L[j]));}
function applyHash(){
  if(RESTRICTED_STARTUP){render();return;}
  let h='';try{h=decodeURIComponent((location.hash||'').slice(1));}catch(e){}
  if(h.indexOf('item-')===0){const id=h.slice(5);if(byId(id)){S.drawerId=id;S._focusAfter=['#dr-h'];}}
  else if(h.indexOf('apply=')===0){S.pendingApply=decodeApply(h.slice(6));setHash('');S._focusAfter=['#hero-dyn .apply button'];}
  render();
}

/* ---------- views: hero & calendar ---------- */
function pdot(p){return '<i class="pd" style="--c:'+projColor(p)+'" aria-hidden="true"></i>';}
function dueBadgeHTML(due){
  if(!due)return '';
  const d=diffDays(due,localTodayISO());
  if(d===0)return ' <span class="badge due">due today</span>';
  if(d!==null&&d<0)return ' <span class="badge soft">'+esc(due)+' · past</span>';
  return ' <span class="badge soft">'+esc(due)+'</span>';
}
function heroHTML(){
  let h=applyHTML();
  if(S.flash)h+='<p class="flash">'+esc(S.flash)+'</p>';
  if(S.focus&&byId(S.focus.id)){
    const it=byId(S.focus.id),ms=Date.now()-S.focus.start;
    const pct=it.minutes?Math.min(100,ms/(it.minutes*600)):0;
    const pl=projLabel(it.project);
    h+='<p class="eyebrow"><span class="glow-dot" aria-hidden="true"></span>In focus · '+pdot(it.project)+' '+esc(pl)+(it.owner?' · '+esc(it.owner):'')+'</p>'+
      '<h2 class="step" id="hero-step" tabindex="-1">'+esc(it.next||it.title)+'</h2>'+
      '<p class="task-title"><button type="button" class="linkish" data-act="open" data-id="'+esc(it.id)+'" data-k="hero-open">'+esc(it.title)+'</button><span>'+esc(est(it.minutes))+'</span>'+dueBadgeHTML(it.due)+'</p>'+
      (it.notes?'<p class="crumb"><span>Notes</span>'+esc(it.notes)+'</p>':'')+
      (it.comments?'<p class="crumb"><span>Scatta Comments</span>'+esc(it.comments||'')+'</p>':'')+
      '<div class="timer"><b data-elapsed>'+fmt(ms)+'</b><span>elapsed</span>'+
      (it.minutes?'<span class="tbar" aria-hidden="true"><span data-elapsed-bar style="width:'+pct.toFixed(1)+'%"></span></span><span class="dim small">~'+it.minutes+' min est.</span>':'<span class="dim small">no time estimate</span>')+
      '<span class="dim small" data-elapsed-note></span></div>';
    if(S.pausing){
      h+='<div class="pause"><label for="crumb-in">Update note before pausing <span class="dim">(optional)</span></label>'+
        '<input id="crumb-in" class="fi" data-k="crumb-in" maxlength="2000" placeholder="Where did you stop?" value="'+esc(it.notes)+'">'+
        '<div class="row-gap"><button type="button" class="btn primary sm" data-act="pause-save" data-k="p-save">Save note &amp; pause</button><button type="button" class="btn sm" data-act="pause-just" data-k="p-just">Pause</button><button type="button" class="btn sm ghost" data-act="pause-cancel" data-k="p-cancel">Keep going</button></div></div>';
    }else{
      h+=answersHTML(it,'hf')+'<div class="hero-actions"><button type="button" class="btn primary" data-act="done" data-id="'+esc(it.id)+'" data-k="hero-done">✓ Done</button><button type="button" class="btn" data-act="pause-open" data-k="hero-pause">❙❙ Pause…</button></div>';
    }
    return h;
  }
  const list=boardRec(),rec=list[0];
  if(!rec){
    const o=openItems(),na=o.filter(i=>!isActionable(i)).length;
    if(!o.length){
      h+='<p class="eyebrow">Next action</p><h2 class="empty-h" id="hero-step" tabindex="-1">Board is empty.</h2>'+
        '<p class="dim">Add your first item below or import a JSON file from the Data menu.</p>';
    }else if(anyFilter()){
      h+='<p class="eyebrow">No match in view</p><h2 class="empty-h" id="hero-step" tabindex="-1">No actionable items match these filters.</h2>'+
        '<div class="hero-actions"><button type="button" class="btn" data-act="reset-filters" data-k="hero-reset">Reset filters</button></div>';
    }else{
      h+='<p class="eyebrow">Nothing actionable</p><h2 class="empty-h" id="hero-step" tabindex="-1">All open items are waiting or blocked.</h2>'+
        '<p class="dim">'+na+' waiting/blocked. Open an item to update its state, or add a new task below.</p>';
    }
    return h;
  }
  const rs=reasons(rec),sc=score(rec),pinned=S.pinned===rec.id,l=lane(rec),pl=projLabel(rec.project);
  h+='<p class="eyebrow">'+(anyFilter()?'Next action for current filters':'Next action')+' <span class="hint">· ranked transparently</span></p>'+
    '<h2 class="step" id="hero-step" tabindex="-1">'+esc(rec.next||rec.title)+'</h2>'+
    '<p class="task-title"><button type="button" class="linkish" data-act="open" data-id="'+esc(rec.id)+'" data-k="hero-open">'+esc(rec.title)+'</button>'+
    '<span>'+pdot(rec.project)+' '+esc(pl)+(rec.owner?' · '+esc(rec.owner):'')+' · '+esc(est(rec.minutes))+' · <span class="lw '+l+'">'+esc(LANE_LABEL[l])+'</span></span>'+dueBadgeHTML(rec.due)+(rec.value!=null?' <span class="badge val">val '+esc(rec.value)+'</span>':'')+'</p>'+
    (rec.why?'<p class="crumb"><span>Why</span>'+esc(rec.why)+'</p>':'')+
    answersHTML(rec,'ha')+
    '<div class="hero-actions"><button type="button" class="btn primary" data-act="start" data-id="'+esc(rec.id)+'" data-k="hero-start">▸ '+(l==='active'?'Resume':'Start')+'</button>'+
    '<button type="button" class="btn" data-act="done" data-id="'+esc(rec.id)+'" data-k="hero-done">✓ Done</button>'+
    '<button type="button" class="btn ghost" data-act="skip" data-id="'+esc(rec.id)+'" data-k="hero-skip">Skip for now</button></div>'+
    '<div class="why"><span class="why-l">Ranking</span>'+rs.map(r=>'<span class="reason'+(r[1]===0?' zero':r[1]<0?' neg':'')+'">'+esc(r[0])+' <b>'+(r[1]>=100?'pinned':(r[1]>0?'+':'')+r[1])+'</b></span>').join('')+
    (pinned?'':'<span class="dim small">= '+sc+'</span>')+'</div>';
  const alts=list.slice(1,4);
  if(alts.length||S.skipped.size){
    h+='<div class="alts"><span class="why-l">Or pick</span>'+alts.map(a=>'<button type="button" class="btn xs" data-act="pick" data-id="'+esc(a.id)+'" data-k="'+esc(safeKey('alt',a.id))+'">'+pdot(a.project)+' '+esc(a.title)+(a.minutes!=null?' · ~'+a.minutes+'m':'')+'</button>').join('')+
      (S.skipped.size?'<button type="button" class="btn xs ghost" data-act="unskip" data-k="unskip">Restore skipped ('+S.skipped.size+')</button>':'')+'</div>';
  }
  h+='<details class="how" id="how"'+(S.howOpen?' open':'')+'><summary>How ranking works</summary><p>Deterministic local score: Active +3, due today +3 (past or within 3d +1), high value ≥80 +2 (≥50 +1), ≤10 min +2 (≤15 min +1), has first action +1. Waiting and blocked items are never suggested. Pinned item stays first.</p></details>';
  return h;
}

function calendarHTML(){
  const now=new Date(),today=localTodayISO(now);
  const y=S.calYear,m=S.calMonth;
  const first=new Date(y,m,1),firstDow=first.getDay();
  const daysInMonth=new Date(y,m+1,0).getDate();
  const monthLabel=first.toLocaleDateString([],{month:'long',year:'numeric'});
  const todayLabel=now.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric',year:'numeric'});
  const dueCounts={};
  openItems().forEach(i=>{if(i.due)dueCounts[i.due]=(dueCounts[i.due]||0)+1;});
  const dows=['Su','Mo','Tu','We','Th','Fr','Sa'];
  let cells=dows.map(d=>'<span class="cal-dow">'+d+'</span>').join('');
  for(let p=0;p<firstDow;p++)cells+='<span class="cal-pad" aria-hidden="true"></span>';
  for(let day=1;day<=daysInMonth;day++){
    const iso=y+'-'+String(m+1).padStart(2,'0')+'-'+String(day).padStart(2,'0');
    const isToday=iso===today,isSel=S.f.due===iso,cnt=dueCounts[iso]||0;
    cells+='<button type="button" class="cal-day'+(isToday?' today':'')+(isSel?' sel':'')+(cnt?' has-due':'')+'" data-act="cal-day" data-val="'+iso+'" data-k="cal-'+iso+'" aria-pressed="'+isSel+'" aria-label="'+iso+(cnt?', '+cnt+' due':'')+'" title="'+iso+(cnt?' ('+cnt+' due)':'')+'">'+day+'</button>';
  }
  return '<div class="clock-cal"><div class="clk-row"><span class="clk-time" data-clock>'+esc(clockTime())+'</span><span class="clk-date" data-today>'+esc(todayLabel)+'</span></div>'+
    '<div class="cal-head"><button type="button" class="btn xs ghost" data-act="cal-prev" data-k="cal-prev" aria-label="Previous month">‹</button><span>'+esc(monthLabel)+'</span><button type="button" class="btn xs ghost" data-act="cal-next" data-k="cal-next" aria-label="Next month">›</button></div>'+
    '<div class="cal-grid">'+cells+'</div></div>';
}

function sideHTML(){
  const o=openItems(),fin=spaceItems().filter(isDone),act=o.filter(isActionable),w=o.filter(i=>lane(i)==='waiting'),blk=o.filter(i=>lane(i)==='blocked'),b=S.f.budget;
  const lightsCap=36;
  const lights=[
    ...fin.slice(0,lightsCap).map(()=>'<span class="light lit"></span>'),
    ...act.slice(0,lightsCap).map(()=>'<span class="light"></span>'),
    ...w.slice(0,lightsCap).map(()=>'<span class="light wait"></span>'),
    ...blk.slice(0,lightsCap).map(()=>'<span class="light blk"></span>')
  ].slice(0,lightsCap).join('');
  return calendarHTML()+
    '<div><p class="side-l" id="budget-l">Time window</p><div class="seg" role="group" aria-labelledby="budget-l">'+
    [5,15,30,null].map(v=>'<button type="button" data-act="budget" data-val="'+(v==null?'any':v)+'" data-k="b-'+(v==null?'any':v)+'" aria-pressed="'+(b===v)+'">'+(v?v+' min':'Any')+'</button>').join('')+
    '</div><p class="side-note">'+(b?'Filtering to items estimated at '+b+' min or less.':'Filter board by available time.')+'</p></div>'+
    '<div><p class="side-l">Runway status</p><div class="trail" aria-hidden="true">'+(lights||'<span class="dim small">No items yet</span>')+'</div>'+
    '<p class="side-note">'+fin.length+' done · '+act.length+' actionable'+(sumMin(act)?' (~'+sumMin(act)+'m)':'')+' · '+(w.length+blk.length)+' waiting/blocked</p></div>';
}

/* ---------- views: explore charts ---------- */
function readinessHTML(){
  const base=openItems(),cf=base.filter(i=>match(i,'state'));
  const max=Math.max(1,...OPEN_LANES.map(l=>base.filter(i=>lane(i)===l).length));
  let h='<h3>Readiness <span class="hint">click to filter</span></h3>';
  OPEN_LANES.forEach(l=>{
    const tot=base.filter(i=>lane(i)===l),m=cf.filter(i=>lane(i)===l),on=S.f.state.has(l),mm=sumMin(m);
    if(l==='waiting')h+='<p class="sep">Not actionable now</p>';
    h+='<button type="button" class="hbar lane-'+l+(on?' on':'')+'" data-act="filter" data-dim="state" data-val="'+l+'" data-k="f-state-'+l+'" aria-pressed="'+on+'" aria-label="'+LANE_LABEL[l]+': '+m.length+' of '+tot.length+'">'+
      '<span class="hb-l">'+LANE_LABEL[l]+'<small>'+LANE_SUB[l]+'</small></span>'+
      '<span class="hb-track" aria-hidden="true"><span class="hb-ghost" style="width:'+(tot.length/max*100)+'%"></span><span class="hb-fill" style="width:'+(m.length/max*100)+'%"></span></span>'+
      '<span class="hb-n" aria-hidden="true">'+m.length+'<small>'+(mm?'~'+mm+'m':'—')+'</small></span></button>';
  });
  return h;
}
function timeHTML(){
  const base=openItems(),scale=1.3;
  const bs=BUCKETS.filter(b=>b!=='none'||base.some(i=>bucket(i)==='none')||!base.length);
  let h='<h3>Time <span class="hint">by optional estimate</span></h3><div class="tcols">';
  bs.forEach(b=>{
    const its=base.filter(i=>bucket(i)===b),m=its.filter(i=>match(i,'time')),on=S.f.time.has(b);
    const blocks=its.slice(0,24).map(i=>{
      const ok=match(i,'time');
      const ht=i.minutes==null?9:Math.min(44,Math.max(7,i.minutes*scale));
      return '<span class="blk'+(ok?'':' ghost')+(i.minutes==null?' noest':'')+'" style="height:'+ht+'px;--c:'+projColor(i.project)+'"></span>';
    }).join('');
    h+='<button type="button" class="tcol'+(on?' on':'')+'" data-act="filter" data-dim="time" data-val="'+b+'" data-k="f-time-'+b+'" aria-pressed="'+on+'" aria-label="'+BUCKET_LABEL[b]+': '+m.length+' items">'+
      '<span class="stack" aria-hidden="true">'+blocks+'</span><span class="tl" aria-hidden="true">'+BUCKET_LABEL[b]+'</span><span class="tn" aria-hidden="true">'+m.length+(b==='none'||!sumMin(m)?'':' · ~'+sumMin(m)+'m')+'</span></button>';
  });
  return h+'</div>';
}
function getProjectNames(){
  const set=new Set();
  spaceItems().forEach(i=>set.add(projLabel(i.project)));
  return Array.from(set).sort((a,b)=>{
    if(a==='Unassigned')return 1;if(b==='Unassigned')return -1;
    return a.localeCompare(b);
  });
}
function projectHTML(){
  const projs=getProjectNames();
  const C=2*Math.PI*25;
  let h='<h3>Projects <span class="hint">ring = done share</span></h3>';
  if(!projs.length)return h+'<p class="dim small" style="padding:18px 4px">No projects yet. Items you add or import will appear here.</p>';
  h+='<div class="rings">';
  projs.forEach(p=>{
    const all=spaceItems().filter(i=>projLabel(i.project)===p);
    const d=all.filter(isDone).length,o=all.filter(i=>!isDone(i)),m=o.filter(i=>match(i,'project')),on=S.f.project.has(p);
    const frac=all.length?d/all.length:0;
    const col=projColor(p==='Unassigned'?'':p);
    h+='<button type="button" class="ring'+(on?' on':'')+'" data-act="filter" data-dim="project" data-val="'+esc(p)+'" data-k="'+esc(safeKey('f-proj',p))+'" aria-pressed="'+on+'" aria-label="'+esc(p)+': '+m.length+' open match, '+d+' of '+all.length+' done">'+
      '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="25" fill="none" stroke="#2a2040" stroke-width="6"/>'+
      '<circle cx="32" cy="32" r="25" fill="none" stroke="'+col+'" stroke-width="6" stroke-linecap="round" stroke-dasharray="'+(frac*C).toFixed(2)+' '+C.toFixed(2)+'" transform="rotate(-90 32 32)"/>'+
      '<text class="rn" x="32" y="38" text-anchor="middle">'+m.length+'</text></svg>'+
      '<b aria-hidden="true" title="'+esc(p)+'">'+esc(p)+'</b><small aria-hidden="true">'+d+'/'+all.length+' done'+(sumMin(m)?'<br>~'+sumMin(m)+'m open':'')+'</small></button>';
  });
  return h+'</div>';
}
function mapHTML(){
  const base=openItems(),nextId=S.focus?S.focus.id:(boardRec()[0]||{}).id;
  let h='<h3>Effort map <span class="hint">minutes × readiness</span></h3>';
  const groups=[['≤5',i=>i.minutes!=null&&i.minutes<=5],['6–15',i=>i.minutes>5&&i.minutes<=15],['16–30',i=>i.minutes>15&&i.minutes<=30],['31+',i=>i.minutes>30],['No est.',i=>i.minutes==null]];
  const pinned=new Set(pinnedNew().map(i=>i.id));
  for(const l of OPEN_LANES){
   const inLane=base.filter(i=>lane(i)===l);if(!inLane.length)continue;
   h+='<div class="eff-lane"><b class="lw '+l+'">'+LANE_LABEL[l]+' · '+inLane.length+'</b>';
   for(const [label,fit] of groups){
    const items=inLane.filter(fit);if(!items.length)continue;
    h+='<div class="eff-line"><small>'+label+'</small><div>';
    for(const i of items){const ok=match(i,'')||pinned.has(i.id),nx=nextId===i.id;
     h+='<button type="button" class="dot lane-'+l+(ok?'':' out')+(nx?' next':'')+(S.drawerId===i.id?' sel':'')+'" style="--c:'+projColor(i.project)+'" data-act="open" data-id="'+esc(i.id)+'" data-k="'+esc(safeKey('dot',i.id))+'" title="'+esc(i.title)+'" aria-label="'+esc(i.title)+' · '+LANE_LABEL[l]+', '+est(i.minutes)+'"></button>';
    }
    h+='</div></div>';
   }
   h+='</div>';
  }
  return h+'<p class="legend">Color = project · halo = next · dimmed = filtered out</p>';
}
function exploreHTML(){
  const r=results(),o=openItems(),chips=[];
  S.f.state.forEach(v=>chips.push(['state',v,LANE_LABEL[v]||v]));
  S.f.time.forEach(v=>chips.push(['time',v,BUCKET_LABEL[v]||v]));
  S.f.project.forEach(v=>chips.push(['project',v,v]));
  if(S.f.budget)chips.push(['budget',String(S.f.budget),'≤ '+S.f.budget+' min']);
  if(S.f.due)chips.push(['due',S.f.due,'Date: '+S.f.due]);
  if(S.f.q)chips.push(['q','q','“'+S.f.q+'”']);
  return '<div class="ex-head"><h2 id="explore-h" tabindex="-1">Explore <span class="hint">drill down by readiness, time, project or date</span></h2>'+
    '<div class="ex-status"><p class="count"><b>'+r.length+'</b> of '+o.length+' open</p><div class="chips">'+
    chips.map(c=>'<button type="button" class="chip" data-act="chip" data-dim="'+esc(c[0])+'" data-val="'+esc(c[1])+'" data-k="'+esc(safeKey('chip',c[0]+'-'+c[1]))+'" aria-label="Remove filter: '+esc(c[2])+'">'+esc(c[2])+' <span aria-hidden="true">×</span></button>').join('')+
    (chips.length?'<button type="button" class="btn xs ghost" data-act="reset-filters" data-k="reset-f">Reset filters</button>':'<span class="dim small">No filters</span>')+'</div></div></div>'+
    '<div class="grid2"><div class="chart">'+readinessHTML()+'</div><div class="chart">'+timeHTML()+'</div><div class="chart">'+projectHTML()+'</div><div class="chart">'+mapHTML()+'</div></div>';
}

/* ---------- views: results / finished ---------- */
function rowHTML(i){
  const l=lane(i),sel=S.drawerId===i.id,nx=(S.focus?S.focus.id:(boardRec()[0]||{}).id)===i.id,pl=projLabel(i.project);
  const sub=(l==='waiting'||l==='blocked')
    ?(i.blocker?(l==='blocked'?'Blocked: ':'Waiting on: ')+esc(i.blocker):esc(i.next||'No blocker noted'))
    :(i.next?'→ '+esc(i.next):'<span class="dim">No first action yet</span>');
  return '<li class="row lane-'+l+(sel?' sel':'')+'">'+
    '<button type="button" class="tick" data-act="done" data-id="'+esc(i.id)+'" data-k="'+esc(safeKey('tick',i.id))+'" aria-label="Mark done: '+esc(i.title)+'"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 7"/></svg></button>'+
    '<button type="button" class="rmain" data-act="open" data-id="'+esc(i.id)+'" data-k="'+esc(safeKey('row',i.id))+'"'+(sel?' aria-current="true"':'')+'>'+
      '<span class="rt">'+esc(i.title)+(nx?' <span class="badge next">'+(S.focus?'in focus':'next')+'</span>':'')+(i.isNew?' <span class="badge new">new</span>':'')+dueBadgeHTML(i.due)+(i.value!=null?' <span class="badge val">val '+esc(i.value)+'</span>':'')+'</span>'+
      '<span class="rs">'+sub+'</span>'+
      '<span class="rm">'+pdot(i.project)+esc(pl)+(i.owner?' · '+esc(i.owner):'')+' · '+esc(est(i.minutes))+' · <span class="lw '+l+'">'+esc(LANE_LABEL[l])+'</span></span>'+
    '</button>'+
    ((l==='waiting'||l==='blocked')?'<button type="button" class="btn xs" data-act="ready" data-id="'+esc(i.id)+'" data-k="'+esc(safeKey('rdy',i.id))+'">→ Ready</button>':'')+
  '</li>';
}
function resultsHTML(){
  const r=results(),pn=pinnedNew(),can=ranked(r),na=r.filter(i=>!isActionable(i));
  let h='<div class="res-head"><h2 id="res-h" tabindex="-1">Items <span class="pill">'+r.length+'</span></h2><span class="hint"><kbd>j</kbd> <kbd>k</kbd> move · <kbd>Enter</kbd> details</span></div>';
  if(pn.length)h+='<p class="grp">Just added</p><ul class="list">'+pn.map(rowHTML).join('')+'</ul>';
  if(can.length)h+='<p class="grp">Actionable · ranked</p><ul class="list">'+can.map(rowHTML).join('')+'</ul>';
  if(na.length)h+='<p class="grp">Waiting &amp; blocked</p><ul class="list">'+na.map(rowHTML).join('')+'</ul>';
  if(!r.length&&!pn.length){
    h+='<div class="empty"><p>'+(spaceItems().length?'No open items match current filters.':S.items.length?'Nothing in '+viewLabel(S.space)+'. Press H for Home or Work, 1 to 4 for one profile.':'No items yet. Use Quick add above or Data → Import JSON.')+'</p>'+
      (anyFilter()?'<button type="button" class="btn sm" data-act="reset-filters" data-k="reset-f2">Reset filters</button>':'')+'</div>';
  }
  return h;
}
function finishedHTML(){
  const fin=spaceItems().filter(isDone).sort((a,b)=>(b.doneOrder||0)-(a.doneOrder||0));
  return '<details class="finished" id="fin"'+(S.finOpen?' open':'')+'><summary data-k="fin-sum">Completed <span class="pill">'+fin.length+'</span><span class="hint">re-open any item</span></summary><ul class="list" style="margin-top:6px">'+
    (fin.map(i=>'<li class="frow">'+pdot(i.project)+'<button type="button" class="fbtn" data-act="open" data-id="'+esc(i.id)+'" data-k="'+esc(safeKey('fin',i.id))+'">'+esc(i.title)+'</button>'+
      '<button type="button" class="btn xs" data-act="reopen" data-id="'+esc(i.id)+'" data-k="'+esc(safeKey('ro',i.id))+'" aria-label="Re-open '+esc(i.title)+'">Re-open</button></li>').join('')||'<li class="dim small">Nothing completed yet.</li>')+'</ul></details>';
}

/* ---------- views: editable drawer ---------- */
function drawerHTML(it){
  const L=navList(),idx=L.indexOf(it.id),l=lane(it),doneState=isDone(it),pl=projLabel(it.project);
  const posTxt=idx>=0?(idx+1)+' of '+L.length:(doneState?'Completed':'Item');
  const focusHere=S.focus&&S.focus.id===it.id;
  let heroActions='',belowHero='';
  if(doneState){
    heroActions='<div class="dr-actions"><button type="button" class="btn primary" data-act="reopen" data-id="'+esc(it.id)+'" data-k="dr-reopen">↺ Re-open item</button></div>';
  }else if(l==='waiting'||l==='blocked'){
    belowHero='<div class="waitbox'+(l==='blocked'?' blocked':'')+'"><p><b>'+(l==='blocked'?'Blocked:':'Waiting on:')+'</b> '+esc(it.blocker||'Not specified')+'</p>'+
      '<div class="row-gap"><button type="button" class="btn primary sm" data-act="ready" data-id="'+esc(it.id)+'" data-k="dr-ready">Mark Ready</button><button type="button" class="btn sm" data-act="done" data-id="'+esc(it.id)+'" data-k="dr-done">✓ Done</button></div></div>';
  }else{
    heroActions='<div class="dr-actions">'+(focusHere?'<button type="button" class="btn primary" data-act="pause-just" data-k="dr-pause">❙❙ Pause focus</button>':'<button type="button" class="btn primary" data-act="start" data-id="'+esc(it.id)+'" data-k="dr-start">▸ '+(l==='active'?'Resume':'Start')+' focus</button>')+
      '<button type="button" class="btn" data-act="done" data-id="'+esc(it.id)+'" data-k="dr-done">✓ Done</button>'+
      '<button type="button" class="btn" data-act="pick" data-id="'+esc(it.id)+'" data-k="dr-pick" aria-pressed="'+(S.pinned===it.id)+'">'+(S.pinned===it.id?'★ Pinned next':'☆ Pin next')+'</button></div>';
  }
  const extraTop=(it.answer?'<p class="crumb"><span>Answer</span>'+esc(it.answer)+'</p>':'')+answersHTML(it,'da')+belowHero;
  const logs=(it.log||[]).slice(-6).reverse();
  const encId=encodeURIComponent(it.id);
  return '<div class="dr-head">'+
      '<h2 class="dr-eye" id="dr-h" tabindex="-1">'+pdot(it.project)+esc(pl)+' · <span class="lw '+l+'">'+esc(LANE_LABEL[l])+'</span>'+dueBadgeHTML(it.due)+'<span class="sr"> — details</span></h2>'+
      '<div class="dr-nav">'+
        '<button type="button" class="btn icon" data-act="prev" data-k="dr-prev" aria-label="Previous item ( [ )"'+(idx<=0?' disabled':'')+'>‹</button>'+
        '<span class="dr-pos">'+esc(posTxt)+'</span>'+
        '<button type="button" class="btn icon" data-act="next" data-k="dr-next" aria-label="Next item ( ] )"'+(idx<0||idx>=L.length-1?' disabled':'')+'>›</button>'+
        '<span class="dr-sep" aria-hidden="true"></span>'+
        '<button type="button" class="btn icon" data-act="close" data-k="dr-close" aria-label="Close details (Escape)">✕</button>'+
      '</div></div>'+
    '<div class="dr-body">'+
      '<div class="dr-top">'+
        '<div class="dr-hero-row">'+
          '<div class="dr-summary">'+
            '<div class="dr-sum-title">'+esc(it.title)+'</div>'+
            '<div class="dr-sum-next'+(it.next?'':' empty-next')+'">'+(it.next?'→ '+esc(it.next):'No first action set')+'</div>'+
          '</div>'+
          heroActions+
        '</div>'+
        extraTop+
      '</div>'+
      '<div class="dr-grid">'+
        '<div class="dr-main">'+
          '<label class="fl">Title<input class="fi" data-field="title" data-id="'+esc(it.id)+'" data-k="fld-title" value="'+esc(it.title)+'" maxlength="200" autocomplete="off"></label>'+
          '<label class="fl">First action / Next step<textarea class="fi" data-field="next" data-id="'+esc(it.id)+'" data-k="fld-next" data-autogrow data-singleline rows="1" maxlength="300" placeholder="Smallest concrete next step">'+esc(it.next)+'</textarea></label>'+
          '<label class="fl">Why<textarea class="fi" data-field="why" data-id="'+esc(it.id)+'" data-k="fld-why" data-autogrow data-singleline rows="1" maxlength="300" placeholder="Why this matters (optional)">'+esc(it.why)+'</textarea></label>'+
          '<label class="fl">Notes<textarea class="fi" data-field="notes" data-id="'+esc(it.id)+'" data-k="fld-notes" data-autogrow rows="3" maxlength="2000" placeholder="Notes, links, or where you left off">'+esc(it.notes)+'</textarea></label>'+
          '<label class="fl scatta">Scatta Comments<textarea class="fi" data-field="comments" data-id="'+esc(it.id)+'" data-k="fld-comments" data-autogrow rows="3" maxlength="4000" placeholder="Scatta\'s comments for Hermes and agents">'+esc(it.comments||'')+'</textarea></label>'+
        '</div>'+
        '<div class="dr-side">'+
          '<div class="two">'+
            '<label class="fl">Readiness<select class="fi" data-field="state" data-id="'+esc(it.id)+'" data-k="fld-state">'+VALID_STATES.map(st=>'<option value="'+st+'"'+(it.state===st?' selected':'')+'>'+LANE_LABEL[st]+'</option>').join('')+'</select></label>'+
            '<label class="fl">Profile<select class="fi" data-field="space" data-id="'+esc(it.id)+'" data-k="fld-space">'+PROFILES.map(([v,l])=>'<option value="'+v+'"'+(profileOf(it)===v?' selected':'')+'>'+l+'</option>').join('')+'</select></label>'+
          '</div>'+
          '<div class="two">'+
            '<label class="fl">Project<input class="fi" list="project-list" data-field="project" data-id="'+esc(it.id)+'" data-k="fld-project" value="'+esc(it.project)+'" maxlength="60" placeholder="Optional project" autocomplete="off"></label>'+
            '<label class="fl">Owner<input class="fi" data-field="owner" data-id="'+esc(it.id)+'" data-k="fld-owner" value="'+esc(it.owner)+'" maxlength="80" placeholder="Optional owner" autocomplete="off"></label>'+
          '</div>'+
          '<div class="two">'+
            '<label class="fl">Minutes (estimate)<input class="fi" type="number" min="0" max="10000" step="1" data-field="minutes" data-id="'+esc(it.id)+'" data-k="fld-minutes" value="'+(it.minutes==null?'':esc(it.minutes))+'" placeholder="Blank = none"></label>'+
            '<label class="fl">Value (optional)<input class="fi" type="number" step="1" data-field="value" data-id="'+esc(it.id)+'" data-k="fld-value" value="'+(it.value==null?'':esc(it.value))+'" placeholder="Blank = none"></label>'+
          '</div>'+
          '<label class="fl">Important date<input class="fi" type="date" data-field="due" data-id="'+esc(it.id)+'" data-k="fld-due" value="'+esc(it.due)+'"></label>'+
          '<label class="fl">Blocker / Waiting on<textarea class="fi" data-field="blocker" data-id="'+esc(it.id)+'" data-k="fld-blocker" data-autogrow data-singleline rows="1" maxlength="200" placeholder="What is blocking or being waited on">'+esc(it.blocker)+'</textarea></label>'+
          '<div class="meta-box">'+
            '<div><b>Source:</b><span>'+esc(it.source||'Manual (local)')+'</span></div>'+
            '<div><b>ID:</b><code>'+esc(it.id)+'</code>'+(it.editedLocally?' · <span class="dim">locally edited</span>':'')+'</div>'+
          '</div>'+
          '<div class="activity"><h3>History</h3><ol>'+(logs.length?logs.map(e=>'<li>'+esc(e.m)+'<span>'+esc(rel(e.t))+'</span></li>').join(''):'<li>No activity logged yet.</li>')+'</ol></div>'+
          '<p class="deeplink">Deep link: <a href="#item-'+esc(encId)+'">#item-'+esc(encId)+'</a></p>'+
        '</div>'+
      '</div>'+
    '</div>';
}

/* ---------- render ---------- */
function updateStorageUI(){
  const pill=$('#save-pill'),txt=$('#save-text'),ban=$('#storage-banner'),bmsg=$('#storage-banner-msg');
  if(!pill||!txt)return;
  pill.className='save-pill';
  if(S.storage.mode==='restricted'){
    pill.classList.add('warn');
    txt.textContent='Hidden (framed/layout)';
    if(ban)ban.hidden=true;
  }else if(!S.storage.ok){
    pill.classList.add('err');
    txt.textContent='Save failed';
    if(ban&&bmsg){ban.hidden=false;bmsg.textContent=S.storage.error;}
  }else if(S.storage.mode==='saved'&&S.storage.savedAt){
    pill.classList.add('ok');
    txt.textContent='Saved · '+clockShort(S.storage.savedAt);
    if(ban)ban.hidden=true;
  }else{
    txt.textContent='Local · empty';
    if(ban)ban.hidden=true;
  }
}
function updateSyncUI(){
  const pill=$('#sync-pill'),txt=$('#sync-text');if(!pill||!txt)return;
  pill.className='save-pill';
  if(!sync.store){pill.classList.add('warn');txt.textContent=sync.note||'This browser only';pill.title='Cloud sync is not running. Changes stay in this browser.';return}
  const st=sync.store.status(),nt=sync.notes?sync.notes.status():null;
  const pending=st.pending+(nt?nt.pending:0),wait=pending?' · '+pending+' waiting':'';
  const cloud=(st.cloud==='error'||(nt&&nt.cloud==='error'))?'error':(st.cloud==='offline'||(nt&&nt.cloud==='offline'))?'offline':(st.cloud==='synced'&&(!nt||nt.cloud==='synced'))?'synced':'syncing';
  if(cloud==='synced'&&!pending){const last=(st.lastSynced&&nt&&nt.lastSynced)?Math.min(st.lastSynced,nt.lastSynced):(st.lastSynced||(nt&&nt.lastSynced)||Date.now());pill.classList.add('ok');txt.textContent='Synced · '+clockShort(last);pill.title='Saved to your account. Other signed-in devices update automatically.'}
  else if(cloud==='error'){const err=(st.cloud==='error'?st.error:'')||(nt&&nt.cloud==='error'?nt.error:'');pill.classList.add('err');txt.textContent='Sync error'+wait;pill.title=(err||'Cloud sync failed')+'. Changes are kept on this device and retried.'}
  else if(cloud==='offline'){pill.classList.add('warn');txt.textContent='Offline'+wait;pill.title='Saved on this device. Sends when the connection returns.'}
  else{txt.textContent='Syncing…'+wait;pill.title='Sending and merging changes.'}
}
function focusFirst(sels,scroll){
  for(const s of sels){
    let el=null;
    if(typeof s==='string'){try{el=document.querySelector(s);}catch(e){}}
    else if(s&&s.dataKey){el=findByDataKey(s.dataKey);}
    if(el&&el.getClientRects().length){el.focus({preventScroll:!scroll});return true;}
  }
  return false;
}
function updateProjectDatalist(){
  const dl=$('#project-list');if(!dl)return;
  const names=getProjectNames().filter(p=>p!=='Unassigned');
  dl.innerHTML=names.map(p=>'<option value="'+esc(p)+'"></option>').join('');
}
function render(opts){
  opts=opts||{};
  updateStorageUI();updateSyncUI();paintMode();
  if(RESTRICTED_STARTUP){
    $('#board').hidden=true;
    $('#restricted-view').hidden=false;
    const sr=$('.search'),dm=$('#data-menu');
    if(sr)sr.hidden=true;if(dm)dm.hidden=true;
    return;
  }
  $('#board').hidden=false;
  $('#restricted-view').hidden=true;
  const ae=document.activeElement;
  const key=ae&&ae.dataset?ae.dataset.k:null;
  const zoneEl=ae&&ae.closest?ae.closest('[data-zone]'):null;
  const zone=zoneEl?zoneEl.dataset.zone:null;

  updateProjectDatalist();
  $('#hero-dyn').innerHTML=heroHTML();
  $('#hero-side').innerHTML=sideHTML();
  $('#explore-dyn').innerHTML=exploreHTML();
  $('#results-dyn').innerHTML=resultsHTML();
  $('#finished-dyn').innerHTML=finishedHTML();

  if(!opts.skipDrawer){
    const d=$('#drawer'),it=S.drawerId&&byId(S.drawerId);
    if(it){d.innerHTML=drawerHTML(it);d.hidden=false;$('#scrim').hidden=false;document.body.classList.add('drawer-open');if(growObs)growObs.disconnect();d.querySelectorAll('textarea[data-autogrow]').forEach(watchGrow);}
    else{d.hidden=true;d.innerHTML='';$('#scrim').hidden=true;document.body.classList.remove('drawer-open');if(growObs)growObs.disconnect();}
  }

  const cb=$('#clear-btn'),ch=$('#clear-hint');
  if(cb&&ch){
    const every=!!sync.store;
    cb.textContent=S.clearArmed?(every?'Confirm: delete every item on all devices':'Confirm: clear all local items'):(every?'Delete all items':'Clear all local data');
    ch.textContent=S.clearArmed?(every?'Click again to delete every item on every synced device. Undo works until you reload. Download a backup first.':'Click again to permanently clear s2g.tracker.v1 (download a backup first if needed).'):(every?'Deletes all items on every synced device.':'Clear removes all local items from this browser.');
  }

  const t=$('#toast');
  if(S.toast){
    t.hidden=false;
    t.className='toast'+(S.toast.err?' err':'');
    t.innerHTML='<span>'+esc(S.toast.msg)+'</span>'+(S.toast.undo&&S.undo.length?'<button type="button" class="btn xs" data-act="undo" data-k="toast-undo">Undo</button>':'')+'<button type="button" class="btn xs ghost" data-act="toast-close" data-k="toast-x" aria-label="Dismiss message">✕</button>';
  }else{t.hidden=true;t.innerHTML='';}

  {const ab=$('#ans-btn');if(ab){const n=answersSince().length;ab.hidden=!n;ab.textContent='Copy '+n+' answer'+(n===1?'':'s');}}
  $('#help').hidden=!S.help;$('#help-btn').setAttribute('aria-expanded',String(S.help));

  /* focus management */
  const fa=S._focusAfter;S._focusAfter=null;
  if(fa&&focusFirst(fa,true))return;
  if(key){
    const el=findByDataKey(key);
    if(el&&el.getClientRects().length){if(el!==document.activeElement)el.focus({preventScroll:true});return;}
  }
  if(ae&&ae!==document.body&&!document.body.contains(ae)){
    if(!(zone&&ZONE_FALLBACK[zone]&&focusFirst(ZONE_FALLBACK[zone],false)))focusFirst(['#board-h'],false);
  }
}
let pointerDown=false,pendingSoft=false;
function softRender(){if(pointerDown)pendingSoft=true;else render({skipDrawer:true});}

/* ---------- events ---------- */
function act(a,el){
  const id=el.dataset.id;
  const inDrawer=!!el.closest('#drawer');
  const keepFlash=['toast-close','help','how'].includes(a);
  if(!keepFlash&&a!=='undo')S.flash='';
  if(a!=='clear-all')S.clearArmed=false;

  switch(a){
    case 'done':done(id);if(inDrawer)S._focusAfter=S.drawerId?['#dr-h']:['#res-h'];break;
    case 'reopen':reopen(id);break;
    case 'answer':{const it=byId(id),n=+el.dataset.n,c=n<0?'You decide':choiceList(it)[n];if(c)answerItem(id,c);if(inDrawer)S._focusAfter=S.drawerId?['#dr-h']:['#res-h'];break;}
    case 'copy-answers':copyAnswers();return;
    case 'apply-go':applyPending();break;
    case 'apply-no':S.pendingApply=null;break;
    case 'tasks-import':{const dm=$('#data-menu');if(dm)dm.open=false;importFromTasks();return;}
    case 'undo':undo();break;
    case 'start':
      startFocus(id);
      if(S.drawerId){S.drawerId=null;S.drawerReturn=null;setHash('');}
      S._focusAfter=['#hero-step'];
      break;
    case 'pause-open':S.pausing=true;S._focusAfter=['#crumb-in'];break;
    case 'pause-save':{const c=$('#crumb-in');pauseFocus(c?c.value:'');S._focusAfter=[{dataKey:'hero-start'},'#hero-step'];break;}
    case 'pause-just':pauseFocus(null);if(!inDrawer)S._focusAfter=[{dataKey:'hero-start'},'#hero-step'];break;
    case 'pause-cancel':S.pausing=false;S._focusAfter=[{dataKey:'hero-done'}];break;
    case 'skip':skip(id);break;
    case 'unskip':S.skipped.clear();announce('Skipped items restored.');break;
    case 'pick':pick(id);break;
    case 'open':openDrawer(id,el);break;
    case 'close':closeDrawer();break;
    case 'prev':stepDrawer(-1);break;
    case 'next':stepDrawer(1);break;
    case 'ready':markReady(id);break;
    case 'filter':toggleFilter(el.dataset.dim,el.dataset.val);announce(results().length+' of '+openItems().length+' open match.');break;
    case 'budget':{const v=el.dataset.val==='any'?null:Number(el.dataset.val);S.f.budget=(S.f.budget===v)?null:v;announce(results().length+' of '+openItems().length+' open match.');break;}
    case 'cal-day':{const d=el.dataset.val;S.f.due=(S.f.due===d)?'':d;announce(S.f.due?'Filtered to date '+S.f.due:'Date filter cleared.');break;}
    case 'cal-prev':{S.calMonth--;if(S.calMonth<0){S.calMonth=11;S.calYear--;}break;}
    case 'cal-next':{S.calMonth++;if(S.calMonth>11){S.calMonth=0;S.calYear++;}break;}
    case 'chip':removeFilter(el.dataset.dim,el.dataset.val);S._focusAfter=['.chip','#explore-h'];announce('Filter removed.');break;
    case 'reset-filters':clearFilters();S._focusAfter=['#explore-h'];break;
    case 'export-json':downloadBackup();{const dm=$('#data-menu');if(dm)dm.open=false;}break;
    case 'clear-all':{
      if(!S.clearArmed){S.clearArmed=true;break;}
      const prev=S.items;
      S.items=[];S.drawerId=null;S.focus=null;S.pinned=null;S.skipped.clear();S.justAdded=[];S.clearArmed=false;
      setHash('');saveLocal();
      const dm=$('#data-menu');if(dm)dm.open=false;
      pushUndo('Cleared all local items',()=>{S.items=prev;});
      announce('All local items cleared.');
      break;
    }
    case 'toast-close':S.toast=null;break;
    case 'help':S.help=!S.help;break;
    default:return;
  }
  render();
}

document.addEventListener('pointerdown',()=>{pointerDown=true;},true);
document.addEventListener('pointerup',()=>{pointerDown=false;if(pendingSoft){pendingSoft=false;setTimeout(()=>render({skipDrawer:true}),0);}},true);
document.addEventListener('pointercancel',()=>{pointerDown=false;},true);

document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]');
  if(!el||el.disabled)return;
  if(el.tagName==='A')return;
  e.preventDefault();
  act(el.dataset.act,el);
});
document.addEventListener('change',e=>{
  const t=e.target;
  if(t&&t.id==='import-file'){
    const file=t.files&&t.files[0];
    t.value='';
    if(!file)return;
    const reader=new FileReader();
    reader.onload=()=>{
      const res=importPayload(String(reader.result||''),{allowOpen:true,allowBackup:true,label:'file'});
      const dm=$('#data-menu');if(dm)dm.open=false;
      if(!res.ok){
        S.toast={msg:'Import failed: '+res.error,undo:false,err:true};
        announce('Import failed. '+res.error);
      }else{
        const parts=[];
        if(res.added)parts.push(res.added+' added');
        if(res.updated)parts.push(res.updated+' updated');
        if(!parts.length)parts.push('no changes ('+res.skipped+' unchanged)');
        if(res.conflicts)parts.push('kept local edits on '+res.conflicts);
        S.toast={msg:'Imported ('+res.format+'): '+parts.join(', '),undo:res.imported>0,err:false};
        announce('Import complete. '+parts.join(', '));
      }
      render();
    };
    reader.onerror=()=>{
      S.toast={msg:'Could not read selected file.',undo:false,err:true};
      render();
    };
    reader.readAsText(file);
    return;
  }
  if(!t||!t.dataset||!t.dataset.field)return;
  if(commitField(t)){
    if(t.tagName==='SELECT'||t.dataset.field==='title'||t.dataset.field==='next'||t.dataset.field==='due')render();
    else softRender();
  }
});
document.addEventListener('toggle',e=>{
  if(e.target.id==='fin')S.finOpen=e.target.open;
  if(e.target.id==='how')S.howOpen=e.target.open;
  if(e.target.id==='data-menu'&&!e.target.open)S.clearArmed=false;
},true);
$('#search').addEventListener('input',e=>{S.f.q=e.target.value.trim().slice(0,80);S.flash='';render();});
document.addEventListener('input',e=>{const t=e.target;if(t&&t.matches&&t.matches('textarea[data-autogrow]'))autoGrow(t);});

function moveRow(d){
  const rows=[...document.querySelectorAll('#results-dyn .rmain')];if(!rows.length)return;
  const i=rows.indexOf(document.activeElement);
  const n=i<0?(d>0?0:rows.length-1):Math.max(0,Math.min(rows.length-1,i+d));
  rows[n].focus();rows[n].scrollIntoView({block:'nearest'});
}
document.addEventListener('keydown',e=>{
  if(RESTRICTED_STARTUP)return;
  const t=e.target,typing=!!(t&&t.matches&&t.matches('input,textarea,select'));
  if(!typing&&(e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='z'){e.preventDefault();undo();render();return}
  if(e.key==='Escape'){
    if(S.drawerId){if(typing&&t.dataset.field)commitField(t);closeDrawer();render();e.preventDefault();return;}
    if(S.help){S.help=false;render();$('#help-btn').focus();return;}
    if(S.pausing){S.pausing=false;S._focusAfter=[{dataKey:'hero-done'}];render();return;}
    const dm=$('#data-menu');if(dm&&dm.open){dm.open=false;dm.querySelector('summary').focus();return;}
    if(typing&&t.dataset.capture!==undefined&&t.value){t.value='';return;}
    if(S.toast){S.toast=null;render();}
    return;
  }
  if(typing){
    if(e.key==='Enter'&&!e.isComposing){
      if(t.dataset.capture!==undefined){e.preventDefault();if(capture(t.value)){t.value='';S.flash='';render();}}
      else if(t.id==='crumb-in'){e.preventDefault();pauseFocus(t.value);S._focusAfter=[{dataKey:'hero-start'},'#hero-step'];render();}
      else if(t.dataset.field&&(t.tagName==='INPUT'||t.dataset.singleline!==undefined)){e.preventDefault();if(commitField(t))render();}
    }
    return;
  }
  if(e.metaKey||e.ctrlKey||e.altKey)return;
  switch(e.key){
    case 'h':e.preventDefault();toggleHomeWork();break;
    case '1':case '2':case '3':case '4':{e.preventDefault();const v=PROFILE_IDS[+e.key-1];if(v==='work'&&S.hideWork)break;setSpace(S.space===v?'home':v);break;}
    case 'n':{e.preventDefault();const c=$('#cap-board');if(c){c.focus();c.scrollIntoView({block:'center'});}break;}
    case '/':e.preventDefault();$('#search').focus();break;
    case 'j':e.preventDefault();moveRow(1);break;
    case 'k':e.preventDefault();moveRow(-1);break;
    case ']':if(S.drawerId){stepDrawer(1);render();}break;
    case '[':if(S.drawerId){stepDrawer(-1);render();}break;
    case '?':S.help=!S.help;render();break;
  }
});
window.addEventListener('hashchange',applyHash);

/* ---------- live clock & focus timer ---------- */
setInterval(()=>{
  document.querySelectorAll('[data-clock]').forEach(el=>{el.textContent=clockTime();});
  if(!S.focus)return;
  const ms=Date.now()-S.focus.start,it=byId(S.focus.id);
  document.querySelectorAll('[data-elapsed]').forEach(el=>{el.textContent=fmt(ms);});
  if(it&&it.minutes){
    const over=ms>it.minutes*60000;
    document.querySelectorAll('[data-elapsed-bar]').forEach(el=>{el.style.width=Math.min(100,ms/(it.minutes*600)).toFixed(1)+'%';});
    document.querySelectorAll('[data-elapsed-note]').forEach(el=>{el.textContent=over?'· past estimate':'';});
  }
},1000);

/* ---------- cloud sync (Tracker Sync v1) ----------
   Same engine as The Grind tasks and the Vault (sync/list-sync.js, sync/list-store.js): one record per
   item and one revision per field, so a change made on one device never overwrites a different change
   made on another, and nothing is lost offline. Cloud: planners/the-grind-scattabrain-2026/
   trackerSync/accounts/<uid>. The s2g.tracker.v1.* key stays as this browser's copy and backup source. */
const SYNC_FIELDS=TRACKED_FIELDS.filter(f=>f!=='comments').concat(['createdAt','updatedAt','doneAt','doneOrder','prevState','editedLocally','localFields','log']);
const SEEDED_KEY='s2g.tracker.sync-seeded.v1.'+s2gOwner.scope;
function toSync(it){
  const o={id:it.id};
  for(const f of SYNC_FIELDS){const v=it[f];if(v!==undefined&&v!==null&&v!==''&&v!==false&&!(Array.isArray(v)&&!v.length))o[f]=v}
  return o;
}
const syncBytes=list=>JSON.stringify(list.map(toSync));
const noteBytes=list=>JSON.stringify(list.map(it=>[it.id,it.comments||'']));
/* The store's live items as tracker items, keeping this browser's order and its device-only flags. */
function fromStore(){
  const raw=sync.store.items().map(r=>{const o={...r};delete o.updated;delete o.created;return o});
  const v=validatePayload({format:STORAGE_FORMAT,items:raw},{allowOpen:false,allowBackup:true});
  if(!v.ok){sync.note='Cloud copy unreadable';return null}
  const old=new Map(S.items.map((it,i)=>[it.id,{it,i}]));
  const notes=new Map(sync.notes?sync.notes.mirror().map(r=>[r.id,typeof r.text==='string'?r.text.slice(0,4000):'']):[]);
  sync.noteBase=notes;
  const fallback=new Map();
  for(const it of v.items){
    const o=old.get(it.id);
    if(o)it.isNew=!!o.it.isNew;
    if(notes.has(it.id))it.comments=notes.get(it.id);
    else{it.comments=o&&typeof o.it.comments==='string'?o.it.comments.slice(0,4000):'';fallback.set(it.id,it.comments);}
  }
  sync.noteFallback=fallback;
  syncSeen=new Map(v.items.map(it=>[it.id,toSync(it)]));
  return v.items.sort((a,b)=>{const x=old.get(a.id),y=old.get(b.id);
    if(x&&y)return x.i-y.i;if(x)return -1;if(y)return 1;return String(a.createdAt).localeCompare(String(b.createdAt))||(a.id<b.id?-1:1)});
}
/* Ready = this store is online and in step with the cloud right now (not just synced once): a cache lost while
   offline must not let a local fallback copy count as the cloud's answer. */
const notesReady=()=>{if(!sync.notes)return false;const st=sync.notes.status();return !!st.lastSynced&&st.cloud==='synced'};
function flushLocalNotes(){
  if(!notesReady())return;
  const have=new Set(sync.notes.mirror().map(r=>r.id));
  if(S.items.some(it=>it.comments&&!have.has(it.id)))setTimeout(syncCommit,0);
}
/* What each task looked like when this screen last took it from the records. Only what differs from that was changed here. */
const SYNC_GROUP=['state','doneAt','doneOrder','prevState'];
let syncSeen=new Map();
function changedHere(it,cur){
  const o=toSync(it),b=syncSeen.get(it.id);if(!b||!cur)return o;
  const out={id:it.id},same=f=>JSON.stringify(o[f])===JSON.stringify(b[f]),group=SYNC_GROUP.every(same);
  for(const f of SYNC_FIELDS){const keep=SYNC_GROUP.includes(f)?group:same(f),v=keep?cur[f]:o[f];if(v!==undefined)out[f]=v}
  return out;
}
function syncCommit(){
  if(!sync.store||sync.applying||RESTRICTED_STARTUP)return;
  const now=new Map(sync.store.mirror().map(r=>[r.id,r])),gone=new Set(sync.store.deleted().map(d=>d.id));
  /* Deleted elsewhere and untouched here: it stays deleted. Touched here since: the edit is kept. */
  const list=S.items.filter(it=>!(gone.has(it.id)&&syncSeen.has(it.id)&&JSON.stringify(toSync(it))===JSON.stringify(syncSeen.get(it.id)))).map(it=>changedHere(it,now.get(it.id)));
  syncSeen=new Map(S.items.map(it=>[it.id,toSync(it)]));
  /* An id this browser still holds but the store has deleted can only come from an explicit action here
     (Undo of a delete or clear, a re-import): S.items is replaced from the store on every cloud update. */
  const dead=new Set(sync.store.deleted().map(d=>d.id));
  for(const it of list)if(dead.has(it.id))sync.store.restore(it.id);
  sync.store.commitList(list);
  if(sync.notes){
    const existing=new Map(sync.notes.items().map(r=>[r.id,typeof r.text==='string'?r.text:'']));
    const seen=new Set();
    const noteList=[];
    const pushed=[];
    const seenAs=id=>sync.noteBase.has(id)?sync.noteBase.get(id):(sync.noteFallback.get(id)||'');
    for(const it of S.items){
      seen.add(it.id);
      const text=it.comments||'';
      if(existing.has(it.id)){
        const changed=text!==seenAs(it.id);
        noteList.push({id:it.id,text:changed?text:existing.get(it.id)});
        if(changed)pushed.push([it.id,text]);
      }else if(text!==seenAs(it.id)||(text&&notesReady())){
        noteList.push({id:it.id,text});
        pushed.push([it.id,text]);
      }
    }
    for(const [id,text] of existing)if(!seen.has(id))noteList.push({id,text});
    for(const [id,text] of pushed)sync.noteBase.set(id,text);
    const deadNotes=new Set(sync.notes.deleted().map(d=>d.id));
    for(const n of noteList)if(deadNotes.has(n.id))sync.notes.restore(n.id);
    sync.notes.commitList(noteList);
  }
}
function applyRemote(){
  sync.timer=0;
  if(!sync.store)return;
  const ae=document.activeElement;
  if(ae&&(ae.tagName==='TEXTAREA'||(ae.tagName==='INPUT'&&ae.dataset.field))){sync.waiting=true;updateSyncUI();return}
  sync.waiting=false;
  const next=fromStore();
  if(!next){updateSyncUI();return}
  if(syncBytes(next)===syncBytes(S.items)&&noteBytes(next)===noteBytes(S.items)){updateSyncUI();flushLocalNotes();return}
  S.items=next;
  for(const it of next)if(typeof it.doneOrder==='number'&&it.doneOrder>S.seq)S.seq=it.doneOrder;
  if(S.drawerId&&!byId(S.drawerId)){S.drawerId=null;setHash('')}
  if(S.focus&&!byId(S.focus.id))S.focus=null;
  if(S.pinned&&!byId(S.pinned))S.pinned=null;
  sync.applying=true;try{saveLocal()}finally{sync.applying=false}
  flushLocalNotes();
  render();
}
const scheduleRemote=()=>{if(!sync.timer)sync.timer=setTimeout(applyRemote,30)};
function startSync(){
  if(RESTRICTED_STARTUP||locked)return;
  const fb=window.firebase;
  if(!window.ListStore||!window.ListSync||!fb||typeof fb.database!=='function'){sync.note='Sync unavailable · this browser only';return}
  let db;try{db=fb.database()}catch(e){sync.note='Sync unavailable · this browser only';return}
  sync.store=ListStore.create({list:'tracker',label:'Tracker',groups:[['state','doneAt','doneOrder','prevState']]});
  sync.notes=ListStore.create({list:'trackerComments',label:'Tracker comments'});
  /* First signed-in visit in this browser: its board joins the shared one. Union only: an item deleted
     elsewhere is never brought back, and any newer cloud edit wins over this copy. */
  let seeded=null;try{seeded=localStorage.getItem(SEEDED_KEY)}catch(e){}
  if(seeded!=='1'){
    if(S.items.length)sync.store.importLegacy(S.items.map(toSync),{file:true});
    const seedNotes=S.items.filter(i=>i.comments).map(i=>({id:i.id,text:i.comments}));
    if(sync.notes&&seedNotes.length)sync.notes.importLegacy(seedNotes,{file:true});
    try{localStorage.setItem(SEEDED_KEY,'1')}catch(e){}
  }
  const first=fromStore();
  if(first){S.items=first;sync.applying=true;try{saveLocal()}finally{sync.applying=false}}
  sync.store.subscribe(scheduleRemote);
  if(sync.notes)sync.notes.subscribe(scheduleRemote);
  sync.store.attach(db.ref(ListSync.pathFor('tracker')+s2gOwner.uid));
  if(sync.notes)sync.notes.attach(db.ref(ListSync.pathFor('trackerComments')+s2gOwner.uid));
  try{db.ref('.info/connected').on('value',s=>{const off=s.val()!==true;if(sync.store)sync.store.setOffline(off);if(sync.notes)sync.notes.setOffline(off)})}catch(e){}
  document.addEventListener('focusout',()=>{if(sync.waiting)setTimeout(()=>{if(sync.waiting)applyRemote()},0)});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(sync.store)sync.store.sync();if(sync.notes)sync.notes.sync()}});
  addEventListener('online',()=>{if(sync.store)sync.store.sync();if(sync.notes)sync.notes.sync()});
}

/* ---------- app bar: profiles (clock & nav live in ../shared/appbar.js) ---------- */
function setSpace(v,quiet){
  S.space=VIEWS.includes(v)?v:'home';
  try{localStorage.setItem(SPACE_KEY,S.space)}catch(e){}
  document.documentElement.dataset.space=S.space;
  if(S.drawerId){const it=byId(S.drawerId);if(it&&!inSpace(it)){S.drawerId=null;setHash('')}}
  if(S.focus){const it=byId(S.focus.id);if(it&&!inSpace(it))S.focus=null}
  if(S.pinned){const it=byId(S.pinned);if(it&&!inSpace(it))S.pinned=null}
  if(!quiet){announce(viewLabel(S.space)+'.');render()}
}
function setHideWork(hide,quiet){
  S.hideWork=!!hide;
  try{localStorage.setItem(HIDE_WORK_KEY,S.hideWork?'1':'0')}catch(e){}
  if(S.hideWork&&S.space==='work')setSpace('home',true);
  paintMode();
  if(!quiet){announce(S.hideWork?'Work hidden.':'Work shown.');render()}
}
function toggleHomeWork(){
  const next=!S.hideWork;
  if(S.space!=='home')setSpace('home',true);
  setHideWork(next);
}
function paintMode(){
  const box=$('#profiles');if(!box)return;
  const open=S.items.filter(i=>!isDone(i));
  for(const b of box.querySelectorAll('[data-view]')){
    const v=b.dataset.view,n=open.filter(i=>inView(i,v)).length;
    b.setAttribute('aria-pressed',String(S.space===v));
    b.classList.toggle('in-home',S.space==='home'&&v!=='work'&&v!=='home');
    if(v==='work')b.hidden=!!S.hideWork;
    b.querySelector('small').textContent=n;
  }
}
(()=>{
  let saved=null,hideWork=false;
  try{saved=localStorage.getItem(SPACE_KEY);hideWork=localStorage.getItem(HIDE_WORK_KEY)==='1';}catch(e){}
  S.hideWork=hideWork;
  setSpace(hideWork&&saved==='work'?'home':saved,true);
  paintMode();
  const pb=$('#profiles');
  if(pb)pb.addEventListener('click',e=>{
    const b=e.target.closest('[data-view]');if(!b)return;
    const v=b.dataset.view;
    if(v==='home'){toggleHomeWork();return;}
    if(v==='work'&&S.hideWork)return;
    setSpace(S.space===v?'home':v);
  });
})();

/* ---------- boot ---------- */
loadLocal();
// Local one-way copy. No cloud session, write-back, or automatic reopening of a closed copy.
function copyOld(){
 if(RESTRICTED_STARTUP||locked)return;
 const incoming=[],seen=new Set(S.items.map(x=>x.id));let skipped=0;
 function read(key){try{return JSON.parse(localStorage.getItem(key)||'null')}catch{skipped++;return null}}
 const plan=read('grind.plan.v1'),up=read('s2g.dash.up-next.v1');
 function add(row){
   if(seen.has(row.id))return;
   const check=validatePayload({format:OPEN_FORMAT,items:[row]});if(!check.ok){skipped++;return}
   incoming.push(row);seen.add(row.id)
 }
 if(plan!==null&&!Array.isArray(plan))skipped++;
 for(const x of Array.isArray(plan)?plan:[]){
  if(x?.status==='done')continue;
  if(!x||typeof x.id!=='string'||!x.id.trim()||!['todo','doing','later',undefined,''].includes(x.status)){skipped++;continue}
  const who=Array.isArray(x.people)?x.people.filter(v=>typeof v==='string').join(', '):x.person||'';
  const i={id:'plan:'+x.id,title:x.task,project:'The Grind',state:x.status==='doing'?'active':x.status==='later'?'later':'ready',source:'The Grind · browser copy',owner:who,notes:x.notes||'',why:[x.time&&'Scheduled '+x.time,x.showOn&&'Show '+x.showOn,x.dueTime&&'Due time '+x.dueTime,Number.isFinite(x.priority)&&'Priority '+x.priority].filter(Boolean).join(' · ')};
  if(x.due)i.due=x.due;add(i)
 }
 if(up!==null&&!Array.isArray(up?.open))skipped++;
 for(const x of Array.isArray(up?.open)?up.open:[]){if(!x||typeof x.id!=='string'||!x.id.trim()){skipped++;continue}add({id:'dash:'+x.id,title:x.title,project:'Up next',source:'Dashboard · browser copy',state:'ready'})}
 let n=incoming.length?s2gImportOpen({format:OPEN_FORMAT,items:incoming}):0;
 const msg=n+' new local tasks copied. '+(skipped?skipped+' could not be mapped. Check originals. ':'')+'Existing tracker items kept.';
 $('#copy-status').textContent=msg;
 if(skipped||n){S.toast={msg,undo:n>0,err:!!skipped};render()}
}
if(!RESTRICTED_STARTUP){
 $('#copy-old').onclick=copyOld;
 $('#raw-save').onclick=()=>{if(typeof lastBytes!=='string')return;const a=document.createElement('a');a.download='tracker-prior-'+Date.now()+'.json';a.href=URL.createObjectURL(new Blob([lastBytes],{type:'application/json'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)};
 if(locked&&typeof lastBytes==='string')$('#raw-save').hidden=false;
 startSync();
 if(!sync.store&&!locked&&lastBytes===null)copyOld();
}
applyHash();
window.s2gBoardReady=true;
})();
