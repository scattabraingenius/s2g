(() => {
  'use strict';
  // No task data on named layouts (e.g. a wall screen) or in embedded dashboards.
  if (window.top !== window.self || new URLSearchParams(location.search).has('layout')) return;
  const get = id => document.getElementById('upNext' + id);
  const card = get('');
  if (!card) return;
  const key = 's2g.dash.up-next.v1';
  const title = get('Title'), done = get('Done'), undo = get('Undo'), add = get('Add');
  const form = get('Form'), input = get('Input'), details = get('Details');
  const summary = get('Summary'), list = get('List'), empty = get('Empty'), status = get('Status');
  let adding = false, busy = false, writable = false, quiet = 0;
  // Confirmations fade so the strip returns to one calm line.
  function say(message) {
    status.textContent = message;
    clearTimeout(quiet);
    quiet = setTimeout(() => { status.textContent = ''; }, 6000);
  }
  const valid = t => t && typeof t.id === 'string' && typeof t.title === 'string' && t.title.length <= 120;
  function read() {
    const raw = localStorage.getItem(key);
    if (raw === null) return {open: [], last: null};
    const s = JSON.parse(raw);
    if (!s || !Array.isArray(s.open) || !s.open.every(valid) ||
        !(s.last === null || (valid(s.last.task) && Number.isSafeInteger(s.last.index) && s.last.index >= 0))) {
      throw new Error('Invalid task state');
    }
    return s;
  }
  function paint(s) {
    writable = true;
    const next = s.open[0];
    title.textContent = next ? next.title : 'Nothing queued';
    done.hidden = !next;
    done.dataset.id = next?.id || '';
    done.setAttribute('aria-label', next ? `Done: ${next.title}` : 'Done');
    undo.hidden = !s.last;
    undo.dataset.id = s.last?.task.id || '';
    add.hidden = !next;
    add.setAttribute('aria-expanded', String(adding));
    form.hidden = !!next && !adding;
    details.hidden = false;
    summary.textContent = `All tasks (${s.open.length})`;
    empty.hidden = s.open.length !== 0;
    list.replaceChildren(...s.open.map(task => {
      const row = document.createElement('li');
      const text = document.createElement('span');
      text.dir = 'auto';
      text.textContent = task.title;
      const button = document.createElement('button');
      button.className = 'chip';
      button.type = 'button';
      button.textContent = 'Done';
      button.setAttribute('aria-label', `Done: ${task.title}`);
      button.addEventListener('click', () => finish(task.id, true));
      row.append(text, button);
      return row;
    }));
  }
  function refresh() {
    try { paint(read()); }
    catch {
      writable = false;
      title.textContent = 'Tasks unavailable in this browser.';
      for (const control of [done, undo, add, form, details]) control.hidden = true;
      list.replaceChildren();
    }
  }
  async function mutate(change, message, after, onSave) {
    if (!writable || busy) return;
    busy = true;
    try {
      const commit = () => {
        const current = read(), next = change(current);
        if (!next) return null;
        localStorage.setItem(key, JSON.stringify(next));
        return next;
      };
      const result = navigator.locks ? await navigator.locks.request(key, commit) : commit();
      if (!result) {
        refresh();
        say('Tasks changed in another tab.');
        return;
      }
      onSave?.();
      paint(result);
      say(message);
      after?.(result);
    } catch {
      say('Couldn’t save. Nothing was changed.');
    } finally { busy = false; }
  }
  // After a list row is completed or restored, keep keyboard and screen-reader users in the list.
  const rowButton = index => list.children[index]?.querySelector('button');
  function finish(id, fromList) {
    if (!id) return;
    let removed = -1;
    mutate(s => {
      const index = s.open.findIndex(task => task.id === id);
      if (index < 0) return null;
      removed = index;
      const [task] = s.open.splice(index, 1);
      return {...s, last: {task, index}};
    }, 'Task completed.', () => {
      const target = fromList && details.open
        ? rowButton(removed) || rowButton(removed - 1) || summary
        : undo;
      target.focus();
    });
  }
  done.addEventListener('click', () => finish(done.dataset.id, false));
  undo.addEventListener('click', () => {
    const id = undo.dataset.id;
    let restored = -1;
    mutate(s => {
      if (!s.last || s.last.task.id !== id) return null;
      restored = Math.min(s.last.index, s.open.length);
      s.open.splice(restored, 0, s.last.task);
      return {...s, last: null};
    }, 'Task restored.', () => (details.open ? rowButton(restored) || summary : done).focus());
  });
  add.addEventListener('click', () => {
    adding = !adding;
    refresh();
    if (adding) input.focus();
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !adding) return;
    adding = false;
    refresh();
    if (!add.hidden) add.focus();
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || text.length > 120) {
      input.setCustomValidity('Enter a task of 1–120 characters.');
      input.reportValidity();
      return;
    }
    const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    mutate(s => ({...s, open: [...s.open, {id, title: text}]}), 'Task added.', () => add.focus(), () => {
      input.value = '';
      adding = false;
    });
  });
  window.addEventListener('storage', e => { if (e.key === key || e.key === null) refresh(); });
  refresh();
  if (card.dataset.layoutHidden !== '1') card.hidden = false;
})();
