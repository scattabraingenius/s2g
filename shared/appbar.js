/* Shared S2G App Bar (2026-12-18).
   Renders the SB2G brand, 12-hour live clock (no AM/PM, small purple seconds), date,
   optional profile pills (Tracker), and unified nav row across all S2G pages. */
(function (rootScope) {
  'use strict';

  function pad2(n) { return String(n).padStart(2, '0'); }

  function formatClock(date) {
    const d = date instanceof Date ? date : new Date(date);
    const h12 = (d.getHours() % 12) || 12;
    return {
      hm: h12 + ':' + pad2(d.getMinutes()),
      sec: ':' + pad2(d.getSeconds())
    };
  }

  function buildNavItems(root) {
    return [
      { id: 'home', label: 'Home', href: root + 'mm/', x: 0, y: 0 },
      { id: 'studio', label: 'Studio', href: root + 'studio/desk/', x: 0, y: 1 },
      { id: 'dash', label: 'Dash', href: root + 'dash/', x: 1, y: 1 },
      { id: 'tracker', label: 'Tracker', href: root + 'tracker/', x: 2, y: 1 },
      { id: 'roster', label: 'Roster', href: root + 'roster/', x: 2, y: 0 }
    ];
  }

  function buildLifeItems(root) {
    return [
      { id: 'calendar', label: 'Calendar', href: root + 'mm/#calendar' },
      { id: 'agenda', label: 'Agenda', href: root + 'mm/#agenda' },
      { id: 'ehah', label: 'EHAH', href: root + 'mm/#ehah' },
      { id: 'clothing', label: 'Clothing', href: root + 'mm/#clothing' },
      { id: 'chores', label: 'Chores', href: root + 'mm/#funds' },
      { id: 'bank', label: 'Bank', href: root + 'mm/#bank' }
    ];
  }

  function renderHTML(opts) {
    const root = (opts && opts.root) || '../';
    const current = (opts && opts.current) || '';
    const showProfiles = !!(opts && opts.profiles);
    const navItems = buildNavItems(root);
    const lifeItems = buildLifeItems(root);

    const profilesHTML = showProfiles
      ? '<div class="rw-profiles" id="profiles" role="group" aria-label="Profile">' +
          '<button type="button" class="rw-chip pf-home" data-view="home" aria-keyshortcuts="h" title="Home: Life, Studio and ALL CAPS (click or press H to hide/show Work)"><kbd>H</kbd>Home<small></small></button>' +
          '<button type="button" class="rw-chip pf-life" data-view="life" aria-keyshortcuts="1" title="Life only (key 1; press again for Home)"><kbd>1</kbd>Life<small></small></button>' +
          '<button type="button" class="rw-chip pf-studio" data-view="studio" aria-keyshortcuts="2" title="Studio only (key 2; press again for Home)"><kbd>2</kbd>Studio<small></small></button>' +
          '<button type="button" class="rw-chip pf-allcaps" data-view="allcaps" aria-keyshortcuts="3" title="ALL CAPS only (key 3; press again for Home)"><kbd>3</kbd>ALL CAPS<small></small></button>' +
          '<button type="button" class="rw-chip pf-work" data-view="work" aria-keyshortcuts="4" title="Work only (key 4; press again for Home)"><kbd>4</kbd>Work<small></small></button>' +
        '</div>'
      : '';

    const navButtons = navItems.map(function (it) {
      const cur = current === it.id ? ' aria-current="page"' : '';
      return '<a class="rw-btn" href="' + it.href + '" data-nav="' + it.id + '" title="' + it.label + '" aria-label="' + it.label + '"' + cur + '>' +
        '<span class="rw-ico" style="--x:' + it.x + ';--y:' + it.y + '" aria-hidden="true"></span>' +
        '<span>' + it.label + '</span></a>';
    }).join('');

    const lifeLinks = lifeItems.map(function (it) {
      return '<a href="' + it.href + '" data-nav="' + it.id + '">' + it.label + '</a>';
    }).join('');

    return (
      '<a class="rw-sb2g" href="' + root + 'tracker/" aria-label="SB2G Tracker">' +
        '<img src="' + root + 'icon-192.png" alt="" width="34" height="34"><span>SB2G</span>' +
      '</a>' +
      '<div class="rw-time">' +
        '<div class="rw-clock" id="rw-clock">--:--<span class="sec">:--</span></div>' +
        '<div class="rw-dt"><span class="rw-day" id="rw-day"></span><span class="rw-date" id="rw-date"></span></div>' +
      '</div>' +
      profilesHTML +
      '<nav class="rw-nav" aria-label="S2G apps">' +
        navButtons +
        '<details class="rw-life" id="rw-life">' +
          '<summary class="rw-btn" title="Life" aria-label="Life"><span class="rw-ico" style="--x:0;--y:2" aria-hidden="true"></span><span>Life</span>' +
            '<svg class="rw-chev" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          '</summary>' +
          '<div class="rw-menu">' + lifeLinks + '</div>' +
        '</details>' +
        '<a class="rw-btn" href="' + root + '../" data-nav="all-apps" title="All apps" aria-label="All apps">' +
          '<span class="rw-ico" style="--x:2;--y:2" aria-hidden="true"></span><span>All apps</span>' +
        '</a>' +
      '</nav>'
    );
  }

  let clockTimer = 0;

  function tickClock(bar) {
    const c = bar ? bar.querySelector('#rw-clock') : document.getElementById('rw-clock');
    if (!c) return;
    const d = new Date();
    const parts = formatClock(d);
    if (c.firstChild && c.firstChild.nodeType === 3) {
      c.firstChild.nodeValue = parts.hm;
    } else {
      c.textContent = parts.hm;
    }
    const secEl = c.querySelector('.sec');
    if (secEl) secEl.textContent = parts.sec;
    const dayEl = bar ? bar.querySelector('#rw-day') : document.getElementById('rw-day');
    const dateEl = bar ? bar.querySelector('#rw-date') : document.getElementById('rw-date');
    if (dayEl) dayEl.textContent = d.toLocaleDateString([], { weekday: 'long' });
    if (dateEl) dateEl.textContent = d.toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });
  }

  function mount(el) {
    if (!el || el.dataset.rwMounted === '1') return;
    const root = el.dataset.root || '../';
    const current = el.dataset.current || '';
    const profiles = el.dataset.profiles === '1';
    el.innerHTML = renderHTML({ root: root, current: current, profiles: profiles });
    el.dataset.rwMounted = '1';

    tickClock(el);
    if (!clockTimer) {
      clockTimer = setInterval(function () { tickClock(el); }, 1000);
    }

    const life = el.querySelector('#rw-life');
    if (life) {
      document.addEventListener('click', function (e) {
        if (life.open && !life.contains(e.target)) life.open = false;
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && life.open) {
          life.open = false;
          const sum = life.querySelector('summary');
          if (sum) sum.focus();
        }
      });
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator &&
        (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register(root + 'service-worker.js').catch(function () {});
    }
  }

  const api = {
    formatClock: formatClock,
    buildNavItems: buildNavItems,
    buildLifeItems: buildLifeItems,
    renderHTML: renderHTML,
    tickClock: tickClock,
    mount: mount
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    rootScope.S2GAppBar = api;
    if (typeof document !== 'undefined') {
      const bar = document.getElementById('rw-bar');
      if (bar) mount(bar);
      else document.addEventListener('DOMContentLoaded', function () {
        const b = document.getElementById('rw-bar');
        if (b) mount(b);
      });
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
