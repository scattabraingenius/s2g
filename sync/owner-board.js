// This controls presentation, NOT server permissions. Ship no personal records here.
// Classic owns its Firebase stores. New private edits stay in this browser.
(() => {
  'use strict';
  const allow = '8488b6cf4df16ca7464026634e39fdab0416ecab82033fb56f666860ac521dee';
  const root = document.documentElement;
  const kind = document.currentScript.dataset.board;
  const links = document.querySelectorAll('[data-owner-link]');
  const status = document.getElementById('ownerStatus');
  const button = document.getElementById('ownerLogin');
  const show = (text, action) => {
    if (!kind) return;
    status.textContent = text;
    button.hidden = !action;
    if (action) button.textContent = action;
  };
  const hide = () => {
    if (kind) root.classList.remove('owner-open');
    for (const el of links) { el.hidden = true; el.style.display = 'none'; }
  };
  hide();
  if (window.top !== self || new URLSearchParams(location.search).has('layout')) {
    show('Open the board directly to check your account.'); return;
  }
  const digest = async uid => {
    const bytes = new TextEncoder().encode('s2g-owner/v1:' + uid);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    return Array.from(hash, b => b.toString(16).padStart(2,'0')).join('');
  };
  let serial = 0, active = false, auth;
  const fail = () => {hide(); show('Cannot verify sign-in. Check your connection and retry.', 'Retry');};
  async function load(user, id) {
    const files = kind === 'desk'
      ? ['../../lyrics/songs.js','../../audio/tracks.js','../catalog.js','../model.js','../../lyrics/review-tools.js','../stores.js','catalog-bridge.js','sessions.js','desk.js?v=20261219-archive1']
      : kind === 'roster'
        ? ['roster-model.js?v=20261219-roster4','roster.js?v=20261219-roster4']
        : ['tracker.js'];
    const ok = () => serial===id && auth.currentUser?.uid===user.uid;
    active = true;
    window.s2gOwner = Object.freeze({uid:user.uid, scope:allow, ok});
    for (const path of files) {
      if (!ok()) return;
      await new Promise((resolve,reject) => {
        const s = document.createElement('script');s.src=path;s.onload=resolve;s.onerror=reject;document.head.append(s);
      });
      if (path==='../../lyrics/songs.js') window.LYRIC_SONGS=window.ALBUM_SONGS;
      if (path==='../../audio/tracks.js') window.TAKE_SONGS=window.ALBUM_SONGS;
    }
    if (!ok()) return;
    if (!window.s2gBoardReady) throw Error('Board unavailable');
    const boardTitle = kind === 'tracker' ? 'Tracker' : kind === 'roster' ? 'Roster' : 'Studio Desk';
    document.title = boardTitle + ' | S2G · Signed in';
    root.classList.add('owner-open');
    window.dispatchEvent(new Event('resize'));
  }
  async function changed(user) {
    const id = ++serial;
    hide();
    if (active) {location.reload();return;}
    if (!user) {show('Sign in with your S2G Google account to open this private board.', 'Sign in with Google');return;}
    try {
      if(kind) await user.reload(); // Validate the persisted session before any board store is opened.
      const match = user.emailVerified && user.providerData?.some(p=>p.providerId==='google.com') && await digest(user.uid)===allow;
      if(id!==serial || auth.currentUser?.uid!==user.uid) return;
      if(!match){show('This Google account does not have access.', 'Switch Google account');return;}
      if(kind) {show('Opening your board…');await load(user,id);}
      else for (const el of links) {el.hidden=false;el.style.removeProperty('display');}
    } catch {if(id===serial)fail();}
  }
  if(kind){
    button.onclick = async () => {
      if(button.textContent==='Retry') {location.reload();return;}
      try {
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({prompt:'select_account'});
        await auth.signInWithPopup(provider);
      } catch {show('Sign-in did not finish. Allow the Google popup or sign in from S2G.', 'Sign in with Google');}
    };
    addEventListener('pagehide',hide);
    addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
    setTimeout(()=>{if(!active && status.textContent.startsWith('Checking'))fail()},15000);
  }
  function watch(){
    try {
      if(!window.firebase?.auth || !firebase.apps.length){
        if(!kind) return false;
        firebase.initializeApp(GrindCloud.CONFIG);
      }
      auth=firebase.auth();
      auth.onAuthStateChanged(changed,()=>{++serial;fail();if(active)location.reload()});
    } catch {fail();}
    return true;
  }
  if(!watch()){
    const timer=setInterval(()=>{if(watch())clearInterval(timer)},400);
    setTimeout(()=>clearInterval(timer),30000);
    addEventListener('online',()=>{if(!auth)setTimeout(watch,2000)});
  }
})();
