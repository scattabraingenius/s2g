"""Exercise both local boards in an isolated Chrome context. Only synthetic edits."""
import os, json
from playwright.sync_api import sync_playwright

url = os.environ.get('APP_BASE_URL','http://127.0.0.1:8765').rstrip('/')+'/'
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    ctx = browser.new_context(viewport={'width':1440,'height':900})
    p = ctx.new_page()
    p.set_default_timeout(4500)
    errors = []
    p.on('pageerror',lambda e: errors.append(str(e)))
    # Replace only the response in this isolated browser, never the deployed owner or authentication code.
    import hashlib, re
    from pathlib import Path
    fixture_uid='local-test-user'
    fixture_hash=hashlib.sha256(('s2g-owner/v1:'+fixture_uid).encode()).hexdigest()
    gate=Path(__file__).resolve().parents[1]/'sync/owner-board.js'
    test_gate=re.sub(r"const allow = '[a-f0-9]{64}'", "const allow = '"+fixture_hash+"'",gate.read_text())
    mode='out'
    def route(r):
        u=r.request.url
        if u==url+'sync/owner-board.js':return r.fulfill(content_type='application/javascript',body=test_gate)
        if u.startswith('https://www.gstatic.com/firebasejs/9.23.0/'):
            js="""(() => {
               const mode=MODE;
               const u=mode==='out'?null:{uid:mode==='wrong'?'other':'local-test-user',emailVerified:mode!=='unverified',providerData:[{providerId:'google.com'}],reload:async()=>{if(mode==='offline')throw Error('offline')}};
               const auth={currentUser:u,onAuthStateChanged(fn){window.simulateExit=()=>{auth.currentUser=null;fn(null)};fn(u)}};
               window.firebase={apps:[{}],auth:()=>auth};
            })()""".replace('MODE',json.dumps(mode))
            return r.fulfill(content_type='application/javascript',body=js)
        if u.startswith((url,'blob:')):return r.continue_()
        return r.abort()
    p.route('**/*',route)
    E, L = p.evaluate, p.locator
    def opened():p.wait_for_selector('html.owner-open',state='attached')
    p.add_init_script("""window.storeAccess=[];for(const key of ['getItem','setItem']){const old=Storage.prototype[key];Storage.prototype[key]=function(k,...args){if(/^grind[.]|^s2g[.]/.test(k))storeAccess.push(k);return old.call(this,k,...args)}}""")
    for mode in ['out','wrong','unverified','offline']:
        for page in ['tracker/','studio/desk/']:
            p.goto(url+page)
            p.wait_for_selector('#ownerLogin:visible')
            assert not E('!!window.s2gBoardReady||!!window.DeskCatalog||!!window.s2gImportOpen||storeAccess.length>0')
            assert not L('#top,#board').first.is_visible()
    mode='owner'
    print('Both pages denied signed out, wrong account, unverified and unavailable sessions before board reads')
    def widths():
        for width in [320,390,768,1440,1920]:
            p.set_viewport_size({'width':width,'height':860})
            p.wait_for_timeout(90)
            assert E('document.documentElement.scrollWidth') <= width, (width,p.url)
        p.set_viewport_size({'width':1440,'height':900})
    p.goto(url+'studio/desk/');opened()
    assert E('DeskCatalog.byId.size===TAKE_SONGS.length && !DeskCatalog.errors.length && !DeskCatalog.missing.size')
    assert E('TAKE_SONGS.every(t=>byTake.has("t"+t.slug))')
    # Match each visible take to its own clip, even among same-title siblings.
    runtimes=E(r"""()=>{
      const clips=new Map(STUDIO.clips.map(c=>[c.id,c.duration])), rows=[];
      for(const s of DeskCatalog.all){
        const t=takes(s)[0]; if(!t)continue;
        select(s,t);
        for(const b of document.querySelectorAll('#mapBody [data-map]')){
          const x=byTake.get(b.dataset.map);
          rows.push([x.stem,clips.get(x.stem),b.textContent]);
        }
      }
      return rows
    }""")
    assert len(set(x[0] for x in runtimes))==len(runtimes)==E('byTake.size')
    for stem,seconds,text in runtimes:
        if seconds and seconds>0:
            mins,secs=divmod(int(seconds+0.5),60)
            assert f'{mins}:{secs:02}' in text,(stem,text,seconds)
    print('Take map runtimes checked against exact clip IDs:',len(runtimes))
    # Prefer the reported short clip while present; tolerate later catalog changes.
    short,seconds,_=min((row for row in runtimes if row[1]),key=lambda row:abs(row[1]-46.4))
    mins,secs=divmod(int(seconds+0.5),60)
    E("id=>{const x=byTake.get('t'+id);select(owner.get(x.id),x);view('bench')}",short)
    for w in [1440,390]:
        p.set_viewport_size({'width':w,'height':900});p.wait_for_timeout(180)
        for panel in ['bench','map']:
            E('id=>view(id)',panel);p.wait_for_timeout(120)
            box=L('#'+panel)
            assert f'{mins}:{secs:02}' in box.inner_text(),panel
            assert box.evaluate('b=>b.scrollWidth<=b.clientWidth') and E('document.documentElement.scrollWidth<=innerWidth')
            if os.getenv('RUNTIME_SHOTS'):box.screenshot(path=os.environ['RUNTIME_SHOTS']+panel+str(w)+'.png')
    p.set_viewport_size({'width':1440,'height':900});E("view('bench')")
    print('Short take check:',L('#identity').inner_text(),L('#mapBody [data-map]').all_text_contents())
    # Selecting a sibling must update the rating panel, not just the highlight.
    for tile in L('#mapBody [data-map]').all():
        tid=tile.get_attribute('data-map')
        tile.click()
        assert E('focusTake().id')==tid
        clock=tile.locator('.takeDur').inner_text()
        assert clock==L('#audition .takeTime').inner_text(),(tid,clock)
        assert clock==L('.song.current .runtime').inner_text(),(tid,clock)
    assert E("[0,null,-1,Infinity,NaN].every(n=>runtime(n)==='--:--') && runtime(599.9)==='10:00'")
    p.reload();opened()
    summary=E(r"""()=>{
      const ts=[...DeskCatalog.byId.values()].filter(t=>t.provenance), clips=new Map(STUDIO.clips.map(c=>[c.id,c.title]));
      for(const t of ts){const m=clips.get(t.stem).trim().match(/v(\d+)_(coldread|mischief)$/i);
        if(!m||who(t)!==(m[2].toLowerCase()==='coldread'?'Cold Read':'MisChief')+' v'+m[1]||who(ver(t))!==who(t))throw Error(t.id)}
      return [ts.length,ts.filter(t=>t.writer==='MisChief').length,ts.filter(t=>t.writer==='Cold Read').length,new Set(ts.map(t=>owner.get(t.id).id)).size,new Set(ts.map(t=>t.vid)).size]
    }""")
    print('Title credits, MisChief, Cold Read, songs, lyrics:',summary)
    assert summary==[58,30,28,9,28]
    L('#search').fill('Cold Read v2');assert E("results.length>0&&results.every(s=>s.takes.some(t=>who(t)==='Cold Read v2'))")
    E("()=>{const s=results[0];select(s,s.takes.find(t=>who(t)==='Cold Read v2'));view('bench')}")
    assert 'Cold Read v2' in L('#benchBody .subtitle').inner_text()
    for w in [390,1440]:
        p.set_viewport_size({'width':w,'height':900});p.wait_for_timeout(180)
        assert E('document.documentElement.scrollWidth<=innerWidth')
        if os.getenv('CREDIT_SHOTS'):L('#benchBody .subtitle').screenshot(path=os.environ['CREDIT_SHOTS']+str(w)+'.png')
    L('#openLibrary').click();L('#findRecord').fill('MisChief v4');assert 'Uneven Scale' in L('#recordList').inner_text()
    L('#closeLibrary').click();p.reload();opened()
    assert E('LYRIC_SONGS.every(s=>s.versions.every(v=>DeskCatalog.all.some(d=>d.versions.some(a=>a.stem===v.stem))))')
    print('Desk entries, takes, lyrics:',E('[DeskCatalog.all.length,byTake.size,DeskCatalog.versionCount]'))
    # Listening sessions: every playlist take resolves, the dropdown filters to play order,
    # progress follows a rating, the choice survives reload, and leaving restores the library.
    assert E("sessionList.length>0&&sessionList.every(x=>x.playlist.startsWith('https://suno.com/playlist/')&&sessionTakes(x).length===x.takes.length)")
    assert E("sessionList.every(x=>new Set(x.takes).size===x.takes.length)")
    L('#session').select_option('mine-az')
    assert E("session.id==='mine-az' && session.takes.length===416 && $('sessionOpen').href===session.playlist && $('session').selectedOptions[0].textContent.includes('My Voice A-Z')")
    assert E("JSON.stringify(sessionTakes(session).map(t=>t.stem))===JSON.stringify(session.takes)")
    for w in [390,1440]:
        p.set_viewport_size({'width':w,'height':900});p.wait_for_timeout(180)
        assert E('document.documentElement.scrollWidth<=innerWidth'),w
        if os.getenv('AZ_SHOTS'):p.screenshot(path=os.environ['AZ_SHOTS']+str(w)+'.png')
    p.reload();opened();assert E("session?.id==='mine-az'")
    L('#session').select_option('')
    first=E('sessionList[0].id')
    before=E('snapshot()')
    L('#session').select_option(first)
    assert E("session.id===sessionList[0].id&&$('sort').disabled&&!$('sessionBar').hidden&&$('sessionOpen').href===session.playlist")
    assert E("JSON.stringify(results.map(s=>getTarget(s).stem))===JSON.stringify(session.takes.filter((c,i,a)=>a.findIndex(d=>owner.get(byTake.get('t'+d).id)===owner.get(byTake.get('t'+c).id))===i))")
    assert E("results.flatMap(takes).length===session.takes.length&&results.flatMap(takes).every(t=>session.order.has(t.id))")
    progress=L('#sessionProgress').inner_text().lower();assert '/'+str(E('session.takes.length'))+' rated' in progress, progress
    rated=E("sessionTakes(session).filter(t=>t.score!==null).length")
    E("()=>{const t=sessionTakes(session).find(x=>x.score===null);if(t){select(owner.get(t.id),t);for(const k of keys.slice(1))t[k]=80;calculate(t);persist(true);sessionUI()}}")
    assert E("sessionTakes(session).filter(t=>t.score!==null).length")==min(rated+1,E('session.takes.length'))
    for w in [390,1440]:
        p.set_viewport_size({'width':w,'height':900});p.wait_for_timeout(150)
        assert E('document.documentElement.scrollWidth<=innerWidth'),w
        if os.getenv('SESSION_SHOTS'):p.screenshot(path=os.environ['SESSION_SHOTS']+str(w)+'.png')
    p.reload();opened();assert E("session?.id===sessionList[0].id&&$('session').value===sessionList[0].id")
    L('#session').select_option('');assert E("!session&&!$('sort').disabled&&$('sessionBar').hidden&&results.length>14")
    E('raw=>{install(validate(raw));persist(true)}',before)
    print('Listening sessions:',E('sessionList.length'),'playlists, filter, order, progress, reload and exit passed')
    widths()
    L('[data-tool="column"]').click()
    initial=E('snapshot()')
    assert E("inkOrder.map(i=>penKeys[i]).join('')==='gpoyrb'")
    E("""()=>{const d=JSON.parse(snapshot());delete d.inkOrder;delete d.extraIds;
      d.labels=['🔥','Revisit','Rewrite','False','Sounds 🔥'];d.pen=4;
      const i=lyric.lines.findIndex(x=>x.trim().split(/\\s+/).length>=2);
      d.marks=[[lyric.id,[[i,[0,4]]]]];localStorage.setItem(storageKey,JSON.stringify(d))}""")
    p.reload();opened()
    assert E("!blocked&&labels[4]==='🎧 Sounds 🔥'&&penKeys[4]==='o'&&pen===4&&labels[5]==='👑 All-Timer'&&Array.from(document.querySelectorAll('.w.ink'),w=>w.title).join('|')==='🔥 Dope|🎧 Sounds 🔥'")
    p.keyboard.press('p');E("()=>{const i=lyric.lines.findIndex(x=>x.trim());inkCells([[i,0]],pen,false);persist(true)}")
    p.reload();opened();assert E("pen===5&&document.querySelector('.w.ink').title==='👑 All-Timer'")
    E('raw=>{install(validate(raw));persist(true)}',initial)
    L('#editLabels').click();L('[data-ink="0"] [data-shift="1"]').click()
    p.keyboard.press('1');assert E('pen===5')
    p.keyboard.press('g');assert E('pen===0')
    E("()=>{const i=lyric.lines.findIndex(x=>x.trim());inkCells([[i,0]],0,false)}")
    L('#nextInk').select_option('6');L('#addInk').click();L('[data-label="6"]').fill('New teal')
    L('[data-ink="6"] [data-shift="-1"]').click();p.keyboard.press('t');assert E('pen===6')
    E("()=>{const i=lyric.lines.findIndex(x=>x.trim().split(/\\s+/).length>=2);inkCells([[i,1]],6,false)}")
    p.reload();opened()
    assert E("!blocked&&pen===6&&inkOrder.join()==='5,0,4,1,2,6,3'&&labels[6]==='New teal'&&inks[6]==='#55dbbc'&&document.querySelector('.ink[title=\"New teal\"]')!==null&&document.querySelector('.ink[title=\"🔥 Dope\"]')!==null")
    E('raw=>{install(validate(raw));persist(true)}',initial)
    print('Palette order, hotkeys, new color, old marks, reload and legacy backup passed')
    lineBefore=E("getComputedStyle(document.querySelector('#lines .lyric'),'::before').content")
    assert E("!$('lineNums').checked&&!$('lines').classList.contains('nums')") and lineBefore in ('none','normal'),lineBefore
    L('#lineNums').check()
    assert E("$('lines').classList.contains('nums')&&/\\d/.test(getComputedStyle(document.querySelector('#lines .lyric'),'::before').content)")
    p.reload();opened();assert E("$('lineNums').checked&&$('lines').classList.contains('nums')")
    L('#lineNums').uncheck();p.reload();opened();assert E("!$('lineNums').checked&&!$('lines').classList.contains('nums')")
    print('Line numbers hidden by default, toggle and reload passed')
    ln=E("""()=>{const i=lyric.lines.findIndex(x=>x.trim().split(/\\s+/).length>=3);inkCells([[i,0]],1,false);inkCells([[i,1]],0,false);inkCells([[i,2]],2,false);setPen(1);persist(true);return i}""")
    used=E("[...marks.values()].reduce((n,m)=>n+[...m.values()].reduce((a,arr)=>a+arr.filter(x=>x===1).length,0),0)")
    assert used>=1
    if not E("$('editLabels').textContent==='Done'"):L('#editLabels').click()
    dlg=[]
    p.once('dialog',lambda d:(dlg.append(d.message),d.dismiss()))
    L('[data-ink="2"] [data-del]').click()
    assert dlg and 'Delete' in dlg[0] and E("inkOrder.includes(2)&&lineMarks(lyric).get("+str(ln)+")[2]===2"),dlg
    p.once('dialog',lambda d:(dlg.append(d.message),d.accept()))
    L('[data-ink="1"] [data-del]').click()
    assert (f'on {used} words') in dlg[-1],dlg
    assert E("!inkOrder.includes(1)&&pen===inkOrder[0]&&!document.querySelector('#palette [data-pen=\"1\"]')&&[...marks.values()].every(m=>[...m.values()].every(a=>!a.includes(1)))&&lineMarks(lyric).get("+str(ln)+")[1]===0&&lineMarks(lyric).get("+str(ln)+")[2]===2")
    assert E("[...$('nextInk').options].some(o=>o.value==='1')&&!!validate(snapshot())")
    p.keyboard.press('y');assert E('pen!==1')
    p.locator('body').click(position={'x':2,'y':2});p.keyboard.press('Control+z')
    p.reload();opened()
    assert E("!inkOrder.includes(1)&&[...marks.values()].every(m=>[...m.values()].every(a=>!a.includes(1)))&&lineMarks(lyric).get("+str(ln)+")?.[1]===0")
    if not E("$('editLabels').textContent==='Done'"):L('#editLabels').click()
    L('#nextInk').select_option('1');L('#addInk').click()
    assert E("inkOrder.at(-1)===1&&labels[1]==='Yellow'&&!!document.querySelector('#palette [data-pen=\"1\"]')")
    def no_dialog(d):
        dlg.append('UNEXPECTED '+d.message);d.dismiss()
    p.on('dialog',no_dialog)
    L('[data-ink="1"] [data-del]').click()
    p.remove_listener('dialog',no_dialog)
    assert not any(s.startswith('UNEXPECTED') for s in dlg) and E("!inkOrder.includes(1)"),dlg
    p.set_viewport_size({'width':390,'height':900});p.wait_for_timeout(150)
    assert E('document.documentElement.scrollWidth<=innerWidth')
    assert E("[...document.querySelectorAll('.inkRow')].every(r=>r.scrollWidth<=r.clientWidth+1)")
    if os.getenv('INK_SHOTS'):p.screenshot(path=os.environ['INK_SHOTS']+'390.png')
    p.set_viewport_size({'width':1440,'height':900});p.wait_for_timeout(150)
    if os.getenv('INK_SHOTS'):p.screenshot(path=os.environ['INK_SHOTS']+'1440.png')
    E("()=>{inkOrder=[0];wordsPanel()}");assert E("document.querySelector('[data-ink=\"0\"] [data-del]').disabled")
    E('raw=>{install(validate(raw));persist(true)}',initial)
    print('Delete color: confirm, cancel, marks erased, pen moved, undo safe, reload, re-add, unused delete, last color and 390px passed')
    for idx,key in enumerate('gyrbop'):
        p.keyboard.press(key);assert E('pen')==idx
    p.keyboard.press('Shift+b');assert E("penMode==='bars'&&pen===5")
    p.keyboard.press('Shift+p');assert E("penMode==='word'&&pen===5")
    p.keyboard.press('e');assert E('pen')==-1
    p.keyboard.press('3');assert E('pen')==4
    p.keyboard.press('5');assert E('pen')==2
    L('#search').fill('');L('#search').focus();p.keyboard.press('b');assert E('pen')==2
    L('#search').fill('');L('#inkKeys').select_option('numbers');p.reload();opened()
    assert L('#inkKeys').input_value()=='numbers'
    p.keyboard.press('b');assert E("penMode==='bars'&&pen===2")
    L('#inkKeys').select_option('off');p.keyboard.press('1');assert E('pen')==2
    L('#inkKeys').select_option('colors');p.keyboard.press('Shift+p');p.keyboard.press('g')
    L('#layout').click()
    print('Color initials, numbers, modes, typing, off and reload passed')
    L('[data-tool="column"]').click()
    box=lambda q:L(q).bounding_box()
    assert box('#words')['height']>box('#desk')['height']-24 and box('#bench') and box('#songs')
    def drag(q,x,y):
        b=box(q);cx=b['x']+b['width']/2;cy=b['y']+b['height']/2
        p.mouse.move(cx,cy);p.mouse.down();p.mouse.move(cx+x,cy+y,steps=5);p.mouse.up()
    assert box('#words')['x']>box('#bench')['x']>box('#songs')['x']
    assert box('#bench')['y']<box('#map')['y']<box('#duel')['y']
    first=box('#words')['width'];second=box('#bench')['height']
    drag('.vertical[data-index="1"]',45,0)
    drag('#middle .horizontal[data-index="0"]',0,24)
    drag('#middle .horizontal[data-index="1"]',0,-15)
    assert abs(box('#words')['width']-first+45)<3 and abs(box('#bench')['height']-second-24)<3
    L('[data-tab="duel"]').click();assert not box('#duel') and box('#map')
    p.reload();opened()
    assert not box('#duel') and E('fullLyrics')
    L('[data-tab="duel"]').click()
    assert abs(box('#words')['width']-first+45)<3 and abs(box('#bench')['height']-second-24)<3
    for card in ['words','bench','map','songs']:
        L('[data-tab="'+card+'"]').click();assert not box('#'+card)
    assert box('#duel')['width']>1390
    for card in ['words','bench','map','songs']:L('[data-tab="'+card+'"]').click()
    p.set_viewport_size({'width':1024,'height':810})
    assert box('#words') and box('#bench') and box('#songs') and box('#duel')
    L('[data-tool="column"]').click();assert E("order[0]==='songs'&&!fullLyrics")
    p.set_viewport_size({'width':390,'height':810})
    L('[data-tab="words"]').click();assert box('#words') and not box('#songs')
    tab=L('[data-tab="songs"]')
    tab.click();assert box('#filters')
    height=box('#scroll')['height']
    E("$('scroll').scrollTop=150")
    state="[current.id,$('scroll').scrollTop,$('search').value,album,mode]"
    before=E(state)
    tab.click();assert not box('#filters') and tab.get_attribute('aria-expanded')=='false'
    assert box('#scroll')['height']>height and E(state)==before
    fits="document.documentElement.scrollWidth<=innerWidth && $('songsBody').scrollWidth<=$('songsBody').clientWidth"
    assert E(fits)
    L('[data-tab="bench"]').click();tab.click();assert not box('#filters')
    tab.click();assert box('#filters') and tab.get_attribute('aria-expanded')=='true'
    tab.click()
    p.set_viewport_size({'width':1440,'height':900})
    assert box('#filters') and E(fits)
    L('#layout').click();assert E('JSON.stringify(sizes)===JSON.stringify(initialSizes())')
    print('Right lyrics, 3-card stack, tabs, resize, restore and phone passed')
    assert E('results.every(s=>takes(s).length&&versions(s).every(v=>takes(s).some(t=>t.vid===v.id)))')
    assert E("queue().length===byTake.size")
    assert E("()=>{const s=current,old=focusTake();s.takes.forEach(x=>x.unavailable=true);refresh();const ok=!results.includes(s)&&!queue().includes(old)&&current!==s&&!available(old)&&!!byTake.get(old.id);s.takes.forEach(x=>x.unavailable=false);refresh();select(s,old);return ok}")
    L('#lyricsOnly').click()
    assert E("$('libKind').value==='lyrics'&&!$('recordList').querySelector('button')")
    print('Lyrics-only groups',L('#found').inner_text(),E('DeskCatalog.all.filter(s=>!s.takes.length&&s.linked).length'))
    L('#closeLibrary').click()
    assert E('new Set([...document.querySelectorAll(".headings span")].map(e=>e.offsetTop)).size')==1
    old=E(r"""()=>{
      const t=focusTake(),v=ver(t),text=v.lines.join('\n'),quote=text.slice(0,4);
      const mark={start:0,end:4,quote,color:'blue',fingerprint:ReviewTools.fingerprint(text)};
      const source={'grind.audio.v1':{ratings:{[t.stem]:{score:0,note:'fixture'},[v.stem]:{score:81},'archived':{score:0,note:'old note'}}},
        'grind.album.v1':{v:2,ratings:{[v.stem]:{'mark:test':mark,'mark:old':{...mark,quote:'mismatch'}}}},
        'grind.planner.v1':{albums:{x:{name:'a',order:[t.stem]}}},
        'grind.studio.v1':{songs:{[current.source]:{notes:'check'}}},
        'grind.outcomes.v1':{outcomes:{[t.stem]:{outcome:'Keep'}}}};
      for(const [k,v] of Object.entries(source))localStorage.setItem(k,JSON.stringify(v));
      return Object.keys(source).map(k=>[k,localStorage.getItem(k)])
    }""")
    p.reload();opened()
    assert E('[focusTake().score,focusTake().note,DeskCatalog.anchors,DeskCatalog.unmatched,current.note,focusTake().classicDecision.outcome,current.album]')==[0,'fixture',1,1,'check','Keep',True]
    L('#openLibrary').click()
    assert L('#recordList article').count()==E('DeskCatalog.all.length+2')
    L('#libKind').select_option('legacy')
    assert L('#recordList article').count()==2 and L('#recordList button').count()==0
    assert 'Score: 0' in L('#recordList').inner_text() and 'old note' in L('#recordList').inner_text()
    assert E('DeskCatalog.legacy.filter(x=>x.lyric).length')==1
    assert E('focusTake().score')==0
    L('#closeLibrary').click()
    inputs=L('.song.current .num')
    for i,n in enumerate([92,96,85,81],1):
        inputs.nth(i).fill(str(n))
        if i<4:
            p.keyboard.press('Tab')
            assert inputs.nth(i+1).evaluate('e=>document.activeElement===e')
    assert E('focusTake().score')==90
    p.keyboard.press('Control+z')
    assert E('focusTake().score')==0
    p.keyboard.press('Control+Shift+z')
    assert E('focusTake().score')==90
    p.reload();opened()
    assert E('focusTake().score')==90 and not E('blocked')
    assert E("()=>{const ids=songs.slice(0,2).map(s=>s.id);archive('song',songs.slice(0,2));restore([ids[0]]);undoStep();undoStep();redoStep();undoStep();return ids.every(id=>!retired.has(id))}")
    assert not L('#deck,#stream,audio').count()
    calls=[]
    def intercept_suno(r):
        calls.append(r.request.url)
        r.fulfill(status=200,content_type="text/html",body="")
    ctx.route('https://suno.com/**',intercept_suno)
    for selector,expr in [('.song.current .play','focusTake()'),('#audition','focusTake()'),('[data-switch="0"]','pair[0]'),('[data-switch="1"]','pair[1]')]:
        seen=len(calls)
        L(selector).click()
        for _ in range(80):
            if len(calls)>seen:break
            p.wait_for_timeout(25)
        assert len(calls)==seen+1 and calls[-1]=='https://suno.com/embed/'+E(expr+'.stem')
    for _ in range(80):
        if len(ctx.pages)==2 and ctx.pages[-1].locator('iframe').count()==1:break
        p.wait_for_timeout(25)
    print("Popup requests and windows",len(calls),len(ctx.pages))
    assert len(calls)==4 and len(ctx.pages)==2
    popup=ctx.pages[-1]
    assert popup.locator('a').get_attribute('href')==calls[-1].replace('/embed/','/song/')
    popup.get_by_text('Retry').click()
    for _ in range(80):
        if len(calls)==5:break
        p.wait_for_timeout(25)
    assert len(calls)==5 and calls[-1]==calls[-2]
    popup.close()
    p.bring_to_front()
    E('window.open=()=>null')
    L('#audition').click()
    assert L('#sunoFallback').is_visible() and L('#sunoFallback').get_attribute('href')=='https://suno.com/embed/'+E('focusTake().stem')
    assert E("()=>{const d=JSON.parse(snapshot());delete d.albumNames;delete d.mode;delete d.sort;return validate(JSON.stringify(d)).mode==='all'}")
    for kind in ['inst','vocals']:
        L('[data-mode="'+kind+'"]').click()
        assert E("queue().length>0&&queue().every(t=>(t.type==='Instrumental')===(mode==='inst'))&&inMode(focusTake())")
        print(kind,E('queue().length'),E('queue().filter(t=>Number.isFinite(Date.parse(t.createdAt))).length'))
        for order in ['old','new']:
            L('#sort').select_option(order)
            dates=E('queue().map(t=>Date.parse(t.createdAt)).filter(Number.isFinite)')
            assert dates and dates==sorted(dates,reverse=order=='new')
    p.once('dialog',lambda d:d.accept('Blue test'))
    L('#newAlbum').click()
    L('.song.current .pick').click()
    p.reload();opened()
    assert E("albums[album]==='Blue test'&&picked(current)&&mode==='vocals'&&$('sort').value==='new'&&!blocked")
    assert E('pairs=>pairs.every(([k,v])=>localStorage.getItem(k)===v)',old)
    oldData=E('[JSON.parse(snapshot()).ratings,JSON.parse(snapshot()).notes,JSON.parse(snapshot()).albums.slice(0,-1)]')
    p.once('dialog',lambda d:d.accept('Changed name'))
    L('#renameAlbum').click();assert E("albums[album]==='Changed name'&&picked(current)")
    p.once('dialog',lambda d:d.dismiss());L('#deleteAlbum').click();assert E("albums[album]==='Changed name'")
    p.once('dialog',lambda d:d.accept());L('#deleteAlbum').click();p.reload();opened()
    assert E("!albums.includes('Changed name')&&!blocked")
    assert oldData==E('[JSON.parse(snapshot()).ratings,JSON.parse(snapshot()).notes,JSON.parse(snapshot()).albums]')
    print('Album cancel, rename, delete and preservation passed')
    print('Classic copy, weighted ratings, Tab, undo, restore, Suno URL and reload passed')
    p.goto(url+'tracker/');opened()
    assert E("localStorage.getItem('s2g.tracker.v1.'+s2gOwner.scope)") is None
    E("""()=>{localStorage.setItem('grind.plan.v1',JSON.stringify([{id:'a',task:'Plan',status:'doing'},{id:'b',task:'Done',status:'done'}]));localStorage.setItem('s2g.dash.up-next.v1',JSON.stringify({open:[{id:'a',title:'Dashboard'}],last:null}))}""")
    p.reload();opened()
    read=lambda:E("JSON.parse(localStorage.getItem('s2g.tracker.v1.'+s2gOwner.scope)).items")
    assert {x['id'] for x in read()}=={'plan:a','dash:a'}
    rows=[dict(id='q'+str(i),title='Example '+str(i),minutes=5,source='x'*133) for i in range(71)]
    add=lambda items:E('items=>s2gImportOpen({format:"s2g-open-v1",items})',items)
    assert add(rows)==71 and len(read())==73
    widths()
    assert L('.eff-line button').count()==73
    L('.tick[data-id="q2"]').click()
    assert add([rows[3]])==0
    p.keyboard.press('Control+z')
    row=next(x for x in read() if x['id']=='q2')
    assert row['state']=='ready' and not row['localFields']
    assert add([dict(id='q9',title='Revision')])==1
    p.keyboard.press('Control+z')
    assert next(x for x in read() if x['id']=='q9')['title']=='Example 9'
    assert E("localStorage.getItem('s2g.dash.up-next.v1')!==null")
    L('#cap-board').fill('Quick test')
    L('#cap-board').press('Enter')
    assert len(read())==74
    L('[data-act=undo]').click()
    assert len(read())==73
    assert add([dict(id='a'*121,title='Invalid')])==0 and not E('s2gImportOpen.lastResult.ok')
    p.reload();opened()
    assert len(read())==73
    E("localStorage.setItem('s2g.tracker.v1.'+s2gOwner.scope,'{')")
    p.reload();opened()
    L('#cap-board').fill('Test')
    L('#cap-board').press('Enter')
    assert E("localStorage.getItem('s2g.tracker.v1.'+s2gOwner.scope)")=="{"
    mode='out'
    E('simulateExit()')
    p.wait_for_selector('#ownerLogin:visible')
    assert not E('window.s2gBoardReady||window.s2gImportOpen')
    mode='owner'
    p.goto(url+'tracker/?layout=test')
    assert L('#ownerGate').is_visible() and not E('window.s2gImportOpen')
    assert not errors,errors
    print('Tracker copy, id checks, density, quick add, undo, corrupt storage and layout gate passed')
    browser.close()