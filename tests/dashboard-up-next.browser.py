"""Exercise the real S2G dashboard with an isolated browser. Requires Python Playwright and Chrome."""
import argparse
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
KEY = 's2g.dash.up-next.v1'


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def exercise(browser, base, width, screenshot):
    mobile = width < 600
    context = browser.new_context(viewport={'width': width, 'height': 920}, has_touch=mobile, is_mobile=mobile)
    context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(base + '/dash/')
    card = page.locator('#upNext')
    title = card.locator('#upNextTitle')
    entry = card.get_by_role('textbox', name='Next action')
    summary = card.locator('summary')
    expect(title).to_have_text('Nothing queued')
    expect(page.locator('#clockTime')).not_to_have_text('--:--')
    expect(page.locator('#calMonth')).not_to_be_empty()
    expect(page.locator('#nextBody')).to_be_visible()
    def press(target):
        (target.tap if mobile else target.click)()
    for count, text in enumerate(('Pack a cable', 'Check the mic', '<b>Plain text</b>'), start=1):
        if not entry.is_visible():
            press(card.get_by_role('button', name='+ Add'))
        entry.fill(text)
        press(card.get_by_role('button', name='Add task'))
        expect(summary).to_have_text(f'All tasks ({count})')
    expect(title).to_have_text('Pack a cable')
    expect(summary).to_have_text('All tasks (3)')
    expect(card.locator('details')).not_to_have_attribute('open', '')
    if screenshot:
        page.screenshot(path=screenshot)
    press(summary)
    tasks = card.locator('li')
    expect(tasks.locator('span')).to_have_text(['Pack a cable', 'Check the mic', '<b>Plain text</b>'])
    expect(tasks.locator('b')).to_have_count(0)
    if screenshot:
        page.screenshot(path=str(Path(screenshot).with_name(Path(screenshot).stem + '-expanded.png')))
    press(card.locator('li').get_by_role('button', name='Done: Check the mic'))
    expect(title).to_have_text('Pack a cable')
    expect(summary).to_have_text('All tasks (2)')
    press(card.get_by_role('button', name='Undo'))
    expect(tasks.locator('span')).to_have_text(['Pack a cable', 'Check the mic', '<b>Plain text</b>'])
    press(card.locator('#upNextDone'))
    expect(title).to_have_text('Check the mic')
    page.reload()
    expect(title).to_have_text('Check the mic')
    press(card.get_by_role('button', name='Undo'))
    expect(title).to_have_text('Pack a cable')
    assert page.evaluate('document.documentElement.scrollWidth === innerWidth')
    assert not errors, errors
    wall = context.new_page()
    wall.goto(base + '/dash/?layout=wall')
    expect(wall.locator('#upNext')).to_be_hidden()
    expect(wall.locator('#upNextTitle')).to_be_empty()
    if not mobile:
        second = context.new_page()
        second.goto(base + '/dash/')
        expect(second.locator('#upNextTitle')).to_have_text('Pack a cable')
        page.locator('#upNextDone').click()
        expect(second.locator('#upNextTitle')).to_have_text('Check the mic')
        page.evaluate('() => { Storage.prototype.setItem = () => { throw new Error("storage blocked"); }; }')
        page.locator('#upNextDone').click()
        expect(card.get_by_role('status')).to_have_text('Couldn’t save. Nothing was changed.')
        expect(title).to_have_text('Check the mic')
        assert page.evaluate('(key) => JSON.parse(localStorage.getItem(key)).open[0].title', KEY) == 'Check the mic'
    context.close()
    print(f'PASS {width}px: capture, collapsed/expanded list, out-of-order completion, advancement, reload, Undo, wall privacy' + (', multi-tab update and failed write' if not mobile else ''))


def check_app_shell():
    """Every versioned dashboard asset in the HTML must be precached by the service worker."""
    html = (ROOT / 'dash/index.html').read_text()
    shell = (ROOT / 'service-worker.js').read_text()
    assets = re.findall(r'(?:src|href)="((?!\.\./|https?:)[^"]+\?v=[^"]+)"', html)
    assert 'up-next.js?v=' in ' '.join(assets), assets
    missing = [a for a in assets if f'"./dash/{a}"' not in shell]
    assert not missing, f'Service worker APP_SHELL is missing {missing}'
    print(f'PASS app shell: {len(assets)} versioned dashboard assets precached')


def exercise_edges(browser, base):
    """Keyboard-only use, focus, long titles, zero tasks, embeds, bad storage and the offline shell."""
    context = browser.new_context(viewport={'width': 1440, 'height': 920})
    requests = []
    context.on('request', lambda request: requests.append(request.url + ' ' + (request.post_data or '')))
    context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(base + '/dash/')
    card = page.locator('#upNext')
    title, summary = card.locator('#upNextTitle'), card.locator('summary')
    entry = card.get_by_role('textbox', name='Next action')
    def expect_focus(name):
        # Saves finish asynchronously (Web Locks), so wait for focus to land rather than sampling once.
        page.wait_for_function('n => { const a = document.activeElement; return a && (a.id || a.getAttribute("aria-label")) === n; }', arg=name, timeout=5000)
    # Zero tasks: the entry is offered directly, with no list noise or Done button.
    expect(entry).to_be_visible()
    expect(card.locator('#upNextDone')).to_be_hidden()
    expect(card.get_by_role('button', name='+ Add')).to_be_hidden()
    # Keyboard-only capture: type, Enter, then + Add opens and Escape closes the entry.
    long_title = 'Synthetic ' + 'supercalifragilistic' * 5
    entry.focus()
    page.keyboard.type('Alpha task')
    page.keyboard.press('Enter')
    expect(title).to_have_text('Alpha task')
    expect_focus('upNextAdd')
    for text in ('Bravo task', 'Charlie task', long_title[:120]):
        page.keyboard.press('Enter')
        expect(entry).to_be_focused()
        page.keyboard.type(text)
        page.keyboard.press('Enter')
        expect(entry).to_be_hidden()
    expect(summary).to_have_text('All tasks (4)')
    page.keyboard.press('Enter')
    expect(entry).to_be_focused()
    page.keyboard.press('Escape')
    expect(entry).to_be_hidden()
    expect_focus('upNextAdd')
    # Keyboard list completion keeps focus in the list on the row that moved up.
    summary.focus()
    page.keyboard.press('Enter')
    expect(card.locator('details')).to_have_attribute('open', '')
    card.get_by_role('button', name='Done: Bravo task').focus()
    page.keyboard.press('Enter')
    expect(card.locator('li span')).to_have_text(['Alpha task', 'Charlie task', long_title[:120]])
    expect_focus('Done: Charlie task')
    # Undo from the list puts focus back on the restored row in its original place.
    card.get_by_role('button', name='Undo').focus()
    page.keyboard.press('Enter')
    expect(card.locator('li span')).to_have_text(['Alpha task', 'Bravo task', 'Charlie task', long_title[:120]])
    expect_focus('Done: Bravo task')
    # Completing the last row falls back to the row above it.
    card.locator('li').last.get_by_role('button').focus()
    page.keyboard.press('Enter')
    expect_focus('Done: Charlie task')
    # The confirmation fades so the strip returns to one calm line.
    expect(card.get_by_role('status')).to_have_text('Task completed.')
    expect(card.locator('#upNextStatus')).to_be_empty(timeout=9000)
    # Long titles wrap inside the strip at desktop and phone widths.
    page.evaluate('(key) => { const s = JSON.parse(localStorage.getItem(key)); s.open.unshift({id: "long", title: s.last.task.title}); s.last = null; localStorage.setItem(key, JSON.stringify(s)); }', KEY)
    page.reload()
    expect(title).to_have_text(long_title[:120])
    for width in (1440, 390, 320):
        page.set_viewport_size({'width': width, 'height': 900})
        # The saved-layout grid re-packs in JS after a resize; wait for it before measuring.
        page.wait_for_function('document.documentElement.scrollWidth <= innerWidth', timeout=5000)
        box = card.bounding_box()
        assert box['x'] >= 0 and box['x'] + box['width'] <= width, f'strip overflow at {width}px'
    page.set_viewport_size({'width': 1440, 'height': 920})
    # Clearing every task leaves a calm empty state with the entry ready.
    for _ in range(4):
        page.locator('#upNextDone').click()
    expect(title).to_have_text('Nothing queued')
    expect(summary).to_have_text('All tasks (0)')
    expect(entry).to_be_visible()
    # Embedded dashboards never show tasks.
    page.set_content(f'<iframe src="{base}/dash/" width="1200" height="800"></iframe>')
    frame = page.frame_locator('iframe')
    expect(frame.locator('#clockTime')).not_to_have_text('--:--')
    expect(frame.locator('#upNext')).to_be_hidden()
    expect(frame.locator('#upNextTitle')).to_be_empty()
    # Unreadable storage shows a plain message instead of throwing or offering broken controls.
    page.goto(base + '/dash/')
    page.evaluate('(key) => localStorage.setItem(key, "{not json")', KEY)
    page.reload()
    expect(title).to_have_text('Tasks unavailable in this browser.')
    for control in ('#upNextDone', '#upNextUndo', '#upNextAdd', '#upNextForm', '#upNextDetails'):
        expect(card.locator(control)).to_be_hidden()
    page.evaluate('(key) => localStorage.removeItem(key)', KEY)
    # The service worker installs with every shell URL, including this feature's assets.
    page.reload()
    page.evaluate('navigator.serviceWorker.ready')
    cached = page.evaluate('''async () => {
        const keys = await caches.keys();
        const urls = [];
        for (const key of keys) for (const r of await (await caches.open(key)).keys()) urls.push(r.url);
        return {keys, urls};
    }''')
    worker_cache = re.search(r'const CACHE_NAME = "([^"]+)"', (ROOT / 'service-worker.js').read_text()).group(1)
    assert any(k.startswith(worker_cache) for k in cached['keys']), cached['keys']
    for asset in re.findall(r'"\./dash/((?:up-next\.js|dashboard\.css)\?v=[^"]+)"', (ROOT / 'service-worker.js').read_text()):
        assert any(u.endswith('/dash/' + asset) for u in cached['urls']), f'{asset} not cached'
    # Task text never leaves the browser.
    leaks = [r for r in requests if any(t in r for t in ('Alpha', 'Bravo', 'Charlie', 'supercali'))]
    assert not leaks, leaks
    assert not errors, errors
    context.close()
    print('PASS edges: keyboard capture/Escape, list focus after Done and Undo, fading status, long titles at 1440/390/320px, '
          'zero tasks, embedded suppression, unreadable storage, service-worker cache, no task text in requests')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome', default='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    parser.add_argument('--screenshot')
    args = parser.parse_args()
    check_app_shell()
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=ROOT)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=args.chrome)
            base = f'http://127.0.0.1:{server.server_port}'
            exercise(browser, base, 1440, args.screenshot)
            exercise(browser, base, 390, None)
            exercise_edges(browser, base)
            browser.close()
        server.shutdown()
