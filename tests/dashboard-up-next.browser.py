"""Exercise the real S2G dashboard with an isolated browser. Requires Python Playwright and Chrome."""
import argparse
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome', default='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    parser.add_argument('--screenshot')
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=ROOT)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=args.chrome)
            base = f'http://127.0.0.1:{server.server_port}'
            exercise(browser, base, 1440, args.screenshot)
            exercise(browser, base, 390, None)
            browser.close()
        server.shutdown()
