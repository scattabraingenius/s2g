#!/usr/bin/env python3
"""Graveyard -> Suno Trash, archive first.

Scatta's rule: a take marked Trash on the Studio Board is removed from Suno (recoverable Suno Trash), is never
deleted from ALL CAPS, and stays in the board's Graveyard. This tool:

  plan     Reads a board export (Graveyard or Remake "Export JSON", app "studio-outcomes"), writes a text archive
           per take under ALL CAPS (lyrics .md + record.json + a row in the folder's index CSV), checks each take's
           Suno state with free reads, and writes a dry-run manifest. Nothing in Suno changes.
  execute  Moves exactly the manifest's to-trash IDs to Suno Trash (`suno delete <id> --yes`), only when
           --approved-count equals the manifest count and every archive file still matches its recorded hash.
           Then verifies each ID left the active feed and writes before/after evidence.

Hard limits, enforced in run_suno(): only `list`, `info` and (execute only) `delete` are ever called. Never
`download`, `status` (it can download), purge, restore, generation or anything that spends credits or the
monthly download allowance. Nothing inside ALL CAPS is moved, overwritten or deleted; archive files are only
created when missing. Lyric text goes into the archive .md only, never to stdout, the manifest or evidence.
"""
import argparse
import csv
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

STUDIO = Path.home() / 'ALL CAPS' / '01 LOWER EDUCATION'
ARCHIVE_ROOTS = {'trash': STUDIO / '99 Archive' / 'Graveyard', 'remake': STUDIO / '07 Batches' / 'Remake'}
INDEX_NAMES = {'trash': 'Graveyard Index.csv', 'remake': 'Remake Index.csv'}
EXPORT_PREFIX = {'trash': 'graveyard', 'remake': 'remake'}
DEFAULT_OUT = Path.home() / 'Hermes-Sandbox' / 'Studio' / 'Outputs' / 'graveyard-suno'
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
INDEX_COLS = ['takeId', 'title', 'outcome', 'writer', 'voiceName', 'score', 'decidedAt', 'folder', 'archivedAt']
SUNO_FIELDS = ['id', 'title', 'status', 'model_name', 'created_at', 'image_url']
SUNO_META_FIELDS = ['tags', 'duration', 'type', 'make_instrumental', 'has_stem', 'is_remix', 'avg_bpm']

# ---------- the only door to Suno ----------
READ_COMMANDS = {'list', 'info'}
WRITE_COMMANDS = {'delete'}
FORBIDDEN = {'download', 'dl', 'status', 'purge', 'empty-trash', 'restore', '--restore', '--download', 'generate',
             'describe', 'extend', 'concat', 'cover', 'remaster', 'stems', 'set', 'publish', 'persona', 'auth'}
_write_armed = False


class SunoError(Exception):
    def __init__(self, code, message, exit_code):
        super().__init__(f'{code}: {message}')
        self.code, self.exit_code = code, exit_code


def run_suno(suno, args, retries=3):
    """Run one suno CLI call and return its `data`. Refuses anything outside the allow-list."""
    if not args or args[0] not in READ_COMMANDS | WRITE_COMMANDS:
        raise PermissionError(f'suno command not allowed: {args[:1]}')
    if any(a in FORBIDDEN for a in args):
        raise PermissionError(f'forbidden suno argument in {args[0]}')
    if args[0] in WRITE_COMMANDS and not _write_armed:
        raise PermissionError('suno delete is only allowed in execute mode')
    argv = [suno, *args, '--json', '--no-browser']
    for attempt in range(retries):
        p = subprocess.run(argv, capture_output=True, text=True, timeout=180)
        raw = p.stdout.strip() or p.stderr.strip()
        try:
            env = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            env = {}
        if p.returncode == 0 and env.get('status') in ('success', 'no_results'):
            return env.get('data') or {}
        err = env.get('error') or {}
        if p.returncode in (1, 4) and attempt + 1 < retries:   # transient / rate limited
            time.sleep(5 * (attempt + 1))
            continue
        raise SunoError(err.get('code') or f'exit_{p.returncode}', err.get('message') or 'no JSON envelope', p.returncode)


def active_feed(suno, max_pages=1000):
    """Every clip ID in the active library feed (trashed clips are not in it). Keeps IDs only, no lyrics."""
    ids, cursor, pages = set(), None, 0
    while True:
        data = run_suno(suno, ['list'] + (['--cursor', cursor] if cursor else []))
        pages += 1
        ids.update(c['id'] for c in data.get('clips') or [] if c.get('id'))
        cursor = data.get('next_cursor')
        if not data.get('has_more') or not cursor:
            return ids, pages
        if pages >= max_pages:
            raise RuntimeError('active feed did not end; refusing to guess trash state')


def clip_info(suno, clip_id):
    """(state, info). state: 'found' or 'not_found'. Other errors raise."""
    try:
        return 'found', run_suno(suno, ['info', clip_id])
    except SunoError as e:
        if e.code == 'not_found':
            return 'not_found', None
        raise


# ---------- board export ----------
def load_export(path):
    data = json.loads(Path(path).read_text(encoding='utf-8-sig'))
    if not isinstance(data, dict) or data.get('app') != 'studio-outcomes' or not isinstance(data.get('records'), list):
        raise ValueError('not a Studio board outcomes export (expected app "studio-outcomes" with records[])')
    return data


def newest_export(kind, folder=Path.home() / 'Downloads'):
    files = sorted(Path(folder).glob(EXPORT_PREFIX[kind] + '-*.json'), key=lambda p: p.stat().st_mtime, reverse=True)
    return files[0] if files else None


def records_of(export, kind):
    out, skipped = [], []
    for r in export['records']:
        tid = (r or {}).get('takeId') or ''
        if r.get('outcome') != kind:
            skipped.append((tid, 'outcome is ' + str(r.get('outcome'))))
        elif not UUID.match(tid):
            skipped.append((tid, 'take id is not a Suno clip UUID'))
        else:
            out.append(r)
    return out, skipped


# ---------- archive (create-only) ----------
def safe_name(title):
    s = re.sub(r'[\x00-\x1f/\\:*?"<>|]', '_', title or '').strip(' .')
    return (s or 'Untitled')[:120]


def take_folder(root, title, clip_id):
    existing = sorted(Path(root).glob('* - ' + clip_id)) if Path(root).exists() else []
    return existing[0] if existing else Path(root) / f'{safe_name(title)} - {clip_id}'


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_new(path, text):
    """Create a file; never overwrite. Returns True if written."""
    try:
        with open(path, 'x', encoding='utf-8', newline='\n') as f:
            f.write(text)
        return True
    except FileExistsError:
        return False


def suno_snapshot(info):
    if not info:
        return None
    snap = {k: info.get(k) for k in SUNO_FIELDS}
    meta = info.get('metadata') or {}
    snap.update({k: meta.get(k) for k in SUNO_META_FIELDS})
    snap['persona'] = info.get('persona')   # suno 0.10.1 `info` does not return a persona; kept null when absent
    snap['url'] = 'https://suno.com/song/' + info['id']
    return snap


def lyrics_md(title, info):
    meta = (info or {}).get('metadata') or {}
    if meta.get('make_instrumental'):
        body = '(Instrumental. Suno has no lyrics for this take.)'
    else:
        body = meta.get('prompt') or '(Suno returned no lyrics for this take.)'
    return f'# {title}\n\nLyrics as sent to Suno (from `suno info`, read {today()}).\n\n{body.rstrip()}\n'


def today():
    return datetime.datetime.now().astimezone().strftime('%Y-%m-%d')


def now():
    return datetime.datetime.now().astimezone().isoformat(timespec='seconds')


def archive_take(root, kind, rec, info, export_meta):
    """Create the take's folder files if missing. Returns (folder, files {name: sha256}, created [names])."""
    cid, title = rec['takeId'], rec.get('title') or (info or {}).get('title') or 'Untitled'
    folder = take_folder(root, title, cid)
    folder.mkdir(parents=True, exist_ok=True)
    created = []
    record = {'takeId': cid, 'title': title, 'outcome': kind, 'board': rec, 'suno': suno_snapshot(info),
              'sunoState': 'found' if info else 'not_found', 'archivedAt': now(),
              'source': export_meta, 'tool': 'scripts/graveyard-suno.py'}
    if write_new(folder / 'record.json', json.dumps(record, ensure_ascii=False, indent=2) + '\n'):
        created.append('record.json')
    if info and write_new(folder / 'lyrics.md', lyrics_md(title, info)):
        created.append('lyrics.md')
    files = {n: sha256(folder / n) for n in ('record.json', 'lyrics.md') if (folder / n).is_file()}
    return folder, files, created


def append_index(root, kind, rows):
    """Append rows for take IDs not yet in the index. Never rewrites existing rows."""
    path = Path(root) / INDEX_NAMES[kind]
    have = set()
    if path.exists():
        with path.open(encoding='utf-8-sig', newline='') as f:
            have = {r.get('takeId') for r in csv.DictReader(f)}
    new = [r for r in rows if r['takeId'] not in have]
    if new:
        fresh = not path.exists()
        with path.open('a', encoding='utf-8', newline='') as f:
            w = csv.DictWriter(f, fieldnames=INDEX_COLS, extrasaction='ignore')
            if fresh:
                w.writeheader()
            w.writerows(new)
    return path, len(new)


def verified(folder, files, found):
    need = ['record.json'] + (['lyrics.md'] if found else [])
    return all((Path(folder) / n).is_file() and n in files and sha256(Path(folder) / n) == files[n] for n in need)


# ---------- plan ----------
def plan(args):
    kind = args.kind
    src = Path(args.records) if args.records else newest_export(kind)
    root = Path(args.archive_root or ARCHIVE_ROOTS[kind])
    out = Path(args.out_dir or DEFAULT_OUT / datetime.datetime.now().strftime('%Y%m%dT%H%M%S'))
    out.mkdir(parents=True, exist_ok=True)
    manifest = {'tool': 'scripts/graveyard-suno.py', 'mode': 'dry-run', 'kind': kind, 'created': now(),
                'recordsFile': str(src) if src else None, 'archiveRoot': str(root), 'takes': [], 'skipped': [],
                'toTrash': [], 'counts': {}}
    if not src or not src.is_file():
        manifest['note'] = f'No board export found ({EXPORT_PREFIX[kind]}-*.json). Use Export JSON on the board shelf.'
        recs, export = [], {'exported': None}
    else:
        export = load_export(src)
        recs, skipped = records_of(export, kind)
        manifest['skipped'] = [{'takeId': t, 'reason': why} for t, why in skipped]
    export_meta = {'recordsFile': src.name if src else None, 'exported': export.get('exported')}
    feed, pages = (active_feed(args.suno) if recs else (set(), 0))
    manifest['activeFeed'] = {'pages': pages, 'clips': len(feed)}
    index_rows = []
    for rec in recs:
        cid = rec['takeId']
        state, info = clip_info(args.suno, cid)
        in_feed = cid in feed
        trash = 'no' if in_feed else ('likely (found by ID, not in active feed)' if state == 'found' else 'gone (not found by ID)')
        if args.no_archive:
            folder = take_folder(root, rec.get('title') or (info or {}).get('title'), cid)
            files = {n: sha256(folder / n) for n in ('record.json', 'lyrics.md') if (folder / n).is_file()}
            created = []
        else:
            folder, files, created = archive_take(root, kind, rec, info, export_meta)
        ok = verified(folder, files, state == 'found')
        row = {'takeId': cid, 'title': rec.get('title') or (info or {}).get('title'), 'sunoState': state,
               'inActiveFeed': in_feed, 'alreadyInSunoTrash': trash, 'localCopy': str(folder),
               'localCopyVerified': ok, 'files': files, 'created': created}
        manifest['takes'].append(row)
        if ok:
            index_rows.append({'takeId': cid, 'title': row['title'], 'outcome': kind, 'writer': rec.get('writer'),
                               'voiceName': rec.get('voiceName'), 'score': (rec.get('ratings') or {}).get('score'),
                               'decidedAt': rec.get('decidedAt'), 'folder': folder.name, 'archivedAt': now()})
        if kind == 'trash' and ok and in_feed and state == 'found':
            manifest['toTrash'].append({'takeId': cid, 'title': row['title'], 'files': files, 'localCopy': str(folder)})
    if index_rows and not args.no_archive:
        idx, added = append_index(root, kind, index_rows)
        manifest['index'] = {'path': str(idx), 'rowsAdded': added}
    t = manifest['takes']
    manifest['counts'] = {'records': len(t), 'skipped': len(manifest['skipped']),
                          'active': sum(r['inActiveFeed'] for r in t),
                          'likelyInTrash': sum(r['alreadyInSunoTrash'].startswith('likely') for r in t),
                          'gone': sum(r['sunoState'] == 'not_found' for r in t),
                          'localVerified': sum(r['localCopyVerified'] for r in t),
                          'excludedNoLocalCopy': sum(not r['localCopyVerified'] for r in t),
                          'toTrash': len(manifest['toTrash'])}
    mpath = out / 'manifest.json'
    mpath.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    with (out / 'manifest.csv').open('w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['takeId', 'title', 'alreadyInSunoTrash', 'localCopyVerified', 'localCopy', 'toTrash'])
        tt = {x['takeId'] for x in manifest['toTrash']}
        for r in t:
            w.writerow([r['takeId'], r['title'], r['alreadyInSunoTrash'], 'yes' if r['localCopyVerified'] else 'no',
                        r['localCopy'], 'yes' if r['takeId'] in tt else 'no'])
    print(json.dumps({'manifest': str(mpath), 'recordsFile': manifest['recordsFile'], 'counts': manifest['counts'],
                      'activeFeed': manifest['activeFeed'], **({'note': manifest['note']} if 'note' in manifest else {})}, indent=2))
    return manifest


# ---------- execute ----------
def fallback_list(out, items, reason):
    path = Path(out) / 'delete-by-hand.csv'
    with path.open('w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['takeId', 'title', 'url'])
        for it in items:
            w.writerow([it['takeId'], it['title'], 'https://suno.com/song/' + it['takeId']])
    return {'fallback': str(path), 'reason': reason,
            'next': 'suno CLI 0.10.1 has no playlist command. Add these to a Suno playlist "Graveyard" (Talkback\'s '
                    'Suno MCP if it exposes playlists, or suno.com), then Scatta deletes them himself.'}


def execute(args):
    global _write_armed
    mpath = Path(args.manifest)
    manifest = json.loads(mpath.read_text(encoding='utf-8'))
    if manifest.get('tool') != 'scripts/graveyard-suno.py' or manifest.get('kind') != 'trash':
        raise SystemExit('Not a Graveyard dry-run manifest from this tool.')
    items = manifest['toTrash']
    if args.approved_count != len(items):
        raise SystemExit(f'--approved-count {args.approved_count} does not match the manifest ({len(items)} to trash). Nothing changed.')
    for it in items:   # archive-first gate: every file must still be there, unchanged
        if not verified(it['localCopy'], it['files'], True):
            raise SystemExit(f'Local copy changed or missing for {it["takeId"]}. Nothing changed.')
    out = mpath.parent
    ev = {'manifest': str(mpath), 'started': now(), 'approvedCount': args.approved_count, 'before': {}, 'deleted': [],
          'failed': [], 'after': {}}
    feed, pages = active_feed(args.suno)
    ev['before'] = {'activeFeed': {'pages': pages, 'clips': len(feed)},
                    'takes': {it['takeId']: {'inActiveFeed': it['takeId'] in feed, 'info': clip_info(args.suno, it['takeId'])[0]} for it in items}}
    todo = [it for it in items if ev['before']['takes'][it['takeId']]['inActiveFeed']]
    _write_armed = True
    try:
        for n, it in enumerate(todo):
            try:
                run_suno(args.suno, ['delete', it['takeId'], '--yes'])
                ev['deleted'].append(it['takeId'])
            except (SunoError, subprocess.TimeoutExpired) as e:
                ev['failed'].append({'takeId': it['takeId'], 'error': str(e)[:200]})
                if n == 0:   # the first delete failing means the delete path itself is broken: stop, hand over
                    ev['fallback'] = fallback_list(out, todo, 'first suno delete failed: ' + str(e)[:200])
                    break
    finally:
        _write_armed = False
    feed2, pages2 = active_feed(args.suno)
    ev['after'] = {'activeFeed': {'pages': pages2, 'clips': len(feed2)},
                   'takes': {it['takeId']: {'inActiveFeed': it['takeId'] in feed2, 'info': clip_info(args.suno, it['takeId'])[0]} for it in items}}
    still = [t for t, v in ev['after']['takes'].items() if v['inActiveFeed']]
    if still and 'fallback' not in ev:
        ev['fallback'] = fallback_list(out, [it for it in items if it['takeId'] in still], 'still in the active feed after delete')
    ev['finished'] = now()
    ev['counts'] = {'approved': len(items), 'attempted': len(todo), 'deleted': len(ev['deleted']),
                    'failed': len(ev['failed']), 'stillActive': len(still), 'verifiedOutOfActiveFeed': len(items) - len(still)}
    epath = out / ('evidence-' + datetime.datetime.now().strftime('%Y%m%dT%H%M%S') + '.json')
    epath.write_text(json.dumps(ev, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'evidence': str(epath), 'counts': ev['counts'], **({'fallback': ev['fallback']} if 'fallback' in ev else {})}, indent=2))
    return ev


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--suno', default=os.environ.get('SUNO_BIN', 'suno'), help='suno CLI executable')
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('plan', help='archive + dry-run manifest (no Suno changes)')
    p.add_argument('--records', help='board export JSON (default: newest ~/Downloads/graveyard-*.json or remake-*.json)')
    p.add_argument('--kind', choices=['trash', 'remake'], default='trash')
    p.add_argument('--archive-root', help='override the archive folder (tests)')
    p.add_argument('--out-dir', help='where the manifest goes (default Hermes-Sandbox/Studio/Outputs/graveyard-suno/<stamp>)')
    p.add_argument('--no-archive', action='store_true', help='only check existing archive files; write none')
    e = sub.add_parser('execute', help='move the manifest IDs to Suno Trash (recoverable)')
    e.add_argument('--manifest', required=True)
    e.add_argument('--approved-count', type=int, required=True, help="Scatta's approved count; must equal the manifest")
    a = ap.parse_args(argv)
    return plan(a) if a.cmd == 'plan' else execute(a)


if __name__ == '__main__':
    main()
