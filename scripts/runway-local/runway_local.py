#!/usr/bin/env python3
"""Install or refresh the macOS local-only S2G Runway companion."""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
DEST = Path.home() / 'Library/Application Support/RunwayLocal'
LIMIT = 4 * 1024 * 1024
BUCKETS = {'Weekly Limit Remaining': 'weekly', 'Five Hour Limit Remaining': 'fiveHour'}
ISO_UTC = re.compile(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z')


def quota(raw, now):
    out = {'observedAt': now.isoformat(), 'windows': {}}
    try:
        cmd = raw['command']
        if cmd['name'] != 'usage':
            return out
        groups = [x for x in cmd['data']['groups'] if isinstance(x, dict) and x.get('name') == 'Gemini Models']
        if len(groups) != 1:
            return out
        buckets = groups[0]['buckets']
        if not isinstance(buckets, list):
            return out
    except (TypeError, KeyError):
        return out
    for label, key in BUCKETS.items():
        rows = [x for x in buckets if isinstance(x, dict) and x.get('name') == label]
        if len(rows) != 1:
            continue
        n = rows[0].get('remaining_fraction')
        reset = rows[0].get('reset_time')
        try:
            if not isinstance(reset, str) or not ISO_UTC.fullmatch(reset):
                raise ValueError
            if datetime.fromisoformat(reset.replace('Z', '+00:00')).year == 1970:
                raise ValueError
        except ValueError:
            reset = None
        remaining = n * 100 if isinstance(n, (int, float)) and not isinstance(n, bool) and 0 <= n <= 1 else None
        out['windows'][key] = {'remainingPercent': remaining, 'resetsAt': reset}
    return out


def write_private(path, text, mode=0o600):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(text)
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def install():
    dash = HERE.parents[1] / 'dash'
    script = (dash / 'dashboard.js').read_text(encoding='utf-8')
    gist = re.search(r'const FEED_GIST\s*=\s*"([a-f0-9]{32})"', script)
    if not gist:
        raise ValueError('Runway feed locator not found')
    DEST.mkdir(mode=0o700)  # Never overwrite a prior local installation.
    html = (HERE / 'runway.html').read_text(encoding='utf-8')
    html = html.replace('/* DASH_CSS */', (dash / 'dashboard.css').read_text(encoding='utf-8'))
    html = html.replace('/* GRIND_WIDGETS */', (dash / 'usage-widgets.js').read_text(encoding='utf-8'))
    inline = html.split('<script>', 1)[1].split('</script>', 1)[0]
    digest = base64.b64encode(hashlib.sha256(inline.encode()).digest()).decode()
    html = html.replace('SCRIPT_HASH', "'sha256-" + digest + "'")
    write_private(DEST / 'Runway.html', html)
    write_private(DEST / 'runway_local.py', Path(__file__).read_text(encoding='utf-8'))
    write_private(DEST / 'feed-id', gist[1])
    write_private(DEST / 'Refresh Runway.command', '#!/bin/zsh\ncd -- "${0:A:h}" || exit 1\n/usr/bin/python3 -I ./runway_local.py refresh || exit 1\n/usr/bin/open ./Runway.html\n', 0o700)
    print('Installed Mac-local Runway.')


def read_public_feed():
    gist = (DEST / 'feed-id').read_text(encoding='utf-8').strip()
    if not re.fullmatch(r'[a-f0-9]{32}', gist):
        raise ValueError('Invalid feed locator')
    req = Request('https://api.github.com/gists/' + gist, headers={'User-Agent': 'S2G Runway Local', 'Cache-Control': 'no-cache'})
    with urlopen(req, timeout=12) as response:
        body = response.read(LIMIT + 1)
    if len(body) > LIMIT:
        raise ValueError('Feed too large')
    file = json.loads(body)['files']['usage.json']
    if file.get('truncated'):
        raise ValueError('Incomplete feed')
    data = json.loads(file['content'])
    # The existing feed is already public. Keep only fields needed by the reused Runway renderer.
    return {'providers': [p for p in data['providers'] if p['id'] in ('codex', 'claude')],
            'checkedAt': data.get('checkedAt'), 'history': data.get('history', [])}


def refresh():
    dest_stat = DEST.stat()
    if DEST.is_symlink() or dest_stat.st_uid != os.getuid() or dest_stat.st_mode & 0o077:
        raise PermissionError('Runway directory is not private')
    # Invalidate the previous file up front. A failed or interrupted refresh must not reuse it.
    write_private(DEST / 'Current Runway.json', '{"v":1}')
    try:
        p = subprocess.run([str(Path.home() / '.local/bin/agy'), 'usage', '--json'],
                           stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                           timeout=40, check=True, cwd=DEST)
        antigravity = quota(json.loads(p.stdout), datetime.now(timezone.utc))
        ag_ok = any(x['remainingPercent'] is not None for x in antigravity['windows'].values())
    except (ValueError, OSError, subprocess.SubprocessError):
        antigravity, ag_ok = None, False
    try:
        feed = read_public_feed()
    except (ValueError, KeyError, TypeError, OSError):
        feed = None
    write_private(DEST / 'Current Runway.json', json.dumps({'v': 1, 'antigravity': antigravity, 'feed': feed}, allow_nan=False))
    print('Antigravity: ' + ('collected' if ag_ok else 'unavailable') + '; Codex/Claude feed: ' + ('collected' if feed else 'unavailable'))
    print('Open Runway.html and choose Current Runway.json. No data was published.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('action', choices=('install', 'refresh'))
    try:
        {'install': install, 'refresh': refresh}[cli.parse_args().action]()
    except (OSError, ValueError) as exc:
        # Paths or URLs can be attached to exception details: print just the category.
        sys.exit('Runway operation failed: ' + type(exc).__name__)
