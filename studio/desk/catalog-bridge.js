// Read-only adapter. The original Studio, Audio and Lyric stores remain canonical for Classic.
'use strict';
window.DeskCatalog=(()=>{
 if(!window.s2gOwner?.ok()||window.top!==window.self||new URLSearchParams(location.search).has('layout'))return null;
 const errors=[],own=(o,k)=>Object.hasOwn(o||{},k)?o[k]:undefined, obj=o=>o&&typeof o==='object'&&!Array.isArray(o)?o:{}, str=x=>typeof x==='string'?x:'', arr=x=>Array.isArray(x)?x:[], dur=x=>{if(typeof x==='boolean'||x==null||x==='')return null;const n=Number(x);return Number.isFinite(n)&&n>0?n:null};
 function read(k){try{const raw=localStorage.getItem('grind.'+k+'.v1');if(!raw)return {};const o=JSON.parse(raw);if(obj(o)!==o)throw Error();if(o._sync?.owner && o._sync.owner!==s2gOwner.uid){errors.push(k+' (account mismatch)');return {}}return o}catch{errors.push(k);return {}}}
 const audio=read('audio'),planner=read('planner'),studio=read('studio'),outcomes=read('outcomes');
 const ls=window.LYRIC_SONGS,ts=window.TAKE_SONGS,st=window.STUDIO;
 if(!ls?.length||!ts?.length||!st?.songs?.length)throw Error('Missing catalog');
 StudioModel.syncTitles(ts,st);const m=StudioModel.create({lyricSongs:ls,takeSongs:ts,studio:st});
 let lyrics=read('album');try{lyrics=StudioStores.migrateLyric(lyrics,m.lyricBySlug)}catch{errors.push('lyric migration')}
 const custom=Object.fromEntries(Object.entries(obj(lyrics.custom)).map(([k,v])=>[k,arr(v).filter(x=>typeof x?.stem==='string')]));
 const key=(kind,x)=>kind+Array.from(new TextEncoder().encode(x),n=>n.toString(16).padStart(2,'0')).join('');
 const clips=new Map(arr(st.clips).map(c=>[c.id,c]));
 const all=[],catalog=[],marks=new Map(),byId=new Map(),missing=new Set(Object.keys(obj(audio.ratings))),removed=new Set();
 const albums=Object.entries(obj(planner.albums)).filter(([,a])=>a&&typeof a==='object').map(([id,a])=>({id,name:str(a.name)||'Album',order:new Set(arr(a.order)),cut:new Set(arr(a.cut))}));
 let prior=0,anchors=0,unmatched=0,versionCount=0;
 function convert(v,i){
  const id=key('v',v.stem),text=String(v.custom?(v.suno?.lyrics??v.lyrics??''):(v.lyrics||v.suno?.lyrics||'')),lines=text.split(/\r?\n/),rating=obj(own(lyrics.ratings,v.stem));
  const rows=new Map(),valid=[];
  for(const mark of ReviewTools.marks(rating)){if(ReviewTools.valid(mark,text)){valid.push(mark);anchors++}else unmatched++}
  if(valid.length){let offset=0;lines.forEach((line,n)=>{const colors=[];let j=0;for(const hit of line.matchAll(/\S+/g)){const a=offset+hit.index,b=a+hit[0].length;for(const mark of valid)if(mark.start<b&&mark.end>a)colors[j]=ReviewTools.colors.findIndex(x=>x[0]===mark.color);j++}if(colors.length)rows.set(n,colors);offset+=line.length+(text[offset+line.length]==='\r'?2:1)});if(rows.size)marks.set(id,rows)}
  versionCount++;return {id,label:'V'+(i+1),writer:str(v.writer)||'Unknown',lines,stem:v.stem,description:v.custom?str(v.label)||'My copy':m.shortVersionLabel(v,v.title)||str(v.title),note:str(rating.note),classicScore:Number.isFinite(rating.score)?rating.score:null};
 }
 // Writer from the catalog clip's own title, joined by exact take ID. Only fills a missing or Unknown credit.
 // Suno Naming Convention v2 titles end in [writer.version.take], e.g. 'Three Asks [r.1.2]' or '[i.c.2.2]'.
 // v3 titles are 'V0741 The Uneven Scale c2.1' and 'i0197 The Uneven Scale c2.1'.
 const titleWriters={coldread:'Cold Read',mischief:'MisChief',r:'Cold Read',m:'MisChief'},unknown=w=>!w||w==='Unknown';
 let credited=0,versionCredits=0;
 function credit(row,clip){
  const title=str(clip?.id===row.stem&&clip.title),trimmed=title.trimEnd(),v2=/\[(?:i\.)?([mr])\.(\d+)\.\d+\]$/.exec(trimmed)||/^[Vi]\d{4,} \S.* ([mr])(\d+)\.\d+$/.exec(trimmed);
  const hit=v2?[v2[0],v2[2],v2[1]]:/\bv(\d+)_(coldread|mischief)$/i.exec(trimmed);
  if(!hit||!unknown(row.writer))return;
  Object.assign(row,{writer:titleWriters[hit[2].toLowerCase()],writerVersion:'v'+Number(hit[1]),creditTitle:title,provenance:'From Suno title: '+title});credited++;
 }
 // A lyric version takes a credit only when every titled take linked to it agrees and its own credit is unknown.
 function creditVersions(item){
  for(const v of item.versions){
   if(v.placeholder||v.custom||!unknown(v.writer))continue;
   const linked=item.takes.filter(t=>t.vid===v.id),named=linked.filter(t=>t.provenance);
   const votes=new Set(named.map(t=>t.writer+' '+t.writerVersion));
   if(!named.length||named.length!==linked.length||votes.size!==1)continue;
   const t=named[0];Object.assign(v,{writer:t.writer,writerVersion:t.writerVersion,provenance:'From linked take titles: '+[...new Set(named.map(x=>x.creditTitle))].join(', ')});
   v.description=v.description.replace(/\bUnknown\b/,t.writer+' '+t.writerVersion);versionCredits++;
  }
 }
 for(const s of m.songs){
  const versions=m.versionsOf(s,custom).map(convert),links=new Map(versions.map(v=>[v.stem,v.id])),id=key('s',s.key),d=obj(own(studio.songs,s.key)||arr(s.aliases).map(k=>own(studio.songs,k)).find(Boolean));
  const item={id,title:str(s.title)||'Untitled',versions,takes:[],album:false,note:str(d.notes),decision:d,source:s.key,classic:'../?song='+encodeURIComponent(s.key),linked:versions.length};
  const placeholders=new Map();for(const stem of s.takeIds){
   const t=m.takes[stem],r=obj(own(audio.ratings,stem)),flag=obj(own(planner.considered,stem));if(!t)continue;
   if(!/^[a-f0-9-]{36}$/i.test(stem)||byId.has('t'+stem)){errors.push('take ID');continue}
   if(flag.delDone){removed.add(stem);continue}
   let vid=links.get(t.lyricStem);if(!vid){const kind=t.type==='Instrumental'?'Instrumental':'Unlinked';if(!placeholders.has(kind)){const blank={id:key('x',kind+s.key),label:kind==='Instrumental'?'Inst':'N/A',writer:kind,lines:[],placeholder:true};placeholders.set(kind,blank);versions.push(blank)}vid=placeholders.get(kind).id}
   const rating=Number.isFinite(r.score)&&r.score>=0&&r.score<=100?r.score:null;
   missing.delete(stem);if(rating!==null)prior++;
   const picks=albums.filter(a=>a.order.has(stem)).map(a=>a.name);if(picks.length)item.album=true;
   // Keep original IDs available for saved scores even when the catalog retires audio.
   const clip=clips.get(stem),unavailable=!clip||!!clip.trashed||!(Number(clip.duration)>0);
   const duration=dur(clip?.id===stem?clip.duration:null)??dur(t.stem===stem?t.duration:null);
   const row={unavailable,id:'t'+stem,stem,label:'T'+(item.takes.length+1),vid,seed:stem,createdAt:str(t.createdAt),duration,score:rating,note:str(r.note),sourceTitle:str(flag.rename)||str(t.title),picks,priorData:r,classicDecision:obj(own(outcomes.outcomes,stem)),legacyStatus:flag,type:str(t.type),writer:str(t.writer),voice:t.personalVoice};
   credit(row,clip);item.takes.push(row);byId.set(row.id,row);
  }
  creditVersions(item);all.push(item);if(item.takes.length)catalog.push(item);
 }
 const p=new URLSearchParams(location.search),wanted=p.get('take'),asked=p.get('song');
 const rank=s=>s.takes.some(t=>t.stem===wanted)||s.source===asked?0:s.takes.some(t=>t.type!=='Instrumental')?1:2;
 catalog.sort((a,b)=>rank(a)-rank(b)||a.title.localeCompare(b.title));
 window.SONGS=catalog;window.clipURL=()=>'';
 // A lyric stem is not a take ID. Preserve unlinked records without guessing a take.
 const lyricNames=new Map();
 for(const s of all)for(const v of s.versions)if(!v.placeholder)lyricNames.set(v.stem,s.title+' · '+v.label);
 const legacy=Array.from(missing,stem=>{
  const record=obj(own(audio.ratings,stem));
  return {stem,record,lyric:lyricNames.get(stem)||'',title:str(obj(own(planner.considered,stem)).rename)||str(record.title)||stem};
 });
 return {all,catalog,byId,marks,albums,errors,legacy,prior,anchors,unmatched,removed,missing,versionCount,credited,versionCredits,wanted,asked,sessionCount:Object.keys(obj(lyrics.collections)).length+Object.keys(obj(audio.collections)).length};
})();