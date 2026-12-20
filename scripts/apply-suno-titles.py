#!/usr/bin/env python3
"""Apply verified Suno take titles to the board data, joined by exact clip ID.

Input: a register of [clip_id, new_title] pairs, one JSON array per line, as read back
live from Suno (for example the Suno Naming Convention v2 rename's verified.jsonl).

Changes only title strings:
  audio/tracks.js   ALBUM_SONGS[].versions[].title, plus a song's own `title` when it
                    equals the old title of that song's `latest` take
  studio/catalog.js STUDIO.clips[].title
IDs, ratings keys, order, lyrics, writers and every other field stay byte-identical.
Read-only unless --write. Rerunning with the same register changes nothing.
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGETS = [
    ('audio/tracks.js', 'window.ALBUM_SONGS', {'ensure_ascii': False}),
    ('studio/catalog.js', 'window.STUDIO', {'ensure_ascii': False, 'separators': (',', ':')}),
]


def load_block(text, marker):
    i = text.index(marker)
    j = i + text[i:].index('=') + 1
    while text[j] == ' ':
        j += 1
    obj, n = json.JSONDecoder().raw_decode(text[j:])
    return obj, j, j + n


def read_register(path):
    titles = {}
    for line in Path(path).read_text(encoding='utf-8').splitlines():
        if not line.strip():
            continue
        clip_id, title = json.loads(line)
        if titles.get(clip_id, title) != title:
            sys.exit(f'conflicting titles for {clip_id}')
        if not title.strip():
            sys.exit(f'empty title for {clip_id}')
        titles[clip_id] = title
    return titles


def apply_tracks(songs, titles, changes):
    for song in songs:
        old_latest = None
        for take in song.get('versions', []):
            new = titles.get(take.get('stem'))
            if new and take.get('title') != new:
                if take['stem'] == song.get('latest'):
                    old_latest = take['title']
                changes.append(('tracks', take['stem'], take['title'], new))
                take['title'] = new
        if old_latest is not None and song.get('title') == old_latest:
            new = titles[song['latest']]
            changes.append(('tracks-song', song.get('slug'), song['title'], new))
            song['title'] = new


def apply_catalog(studio, titles, changes):
    for clip in studio.get('clips', []):
        new = titles.get(clip.get('id'))
        if new and clip.get('title') != new:
            changes.append(('catalog', clip['id'], clip['title'], new))
            clip['title'] = new


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('register', help='JSONL of [clip_id, title] pairs')
    ap.add_argument('--write', action='store_true')
    ap.add_argument('--report', help='write the change list as CSV here')
    args = ap.parse_args()
    titles = read_register(args.register)
    changes = []
    outputs = {}
    for rel, marker, dump_kw in TARGETS:
        path = ROOT / rel
        text = path.read_text(encoding='utf-8')
        obj, start, end = load_block(text, marker)
        if json.dumps(obj, **dump_kw) != text[start:end]:
            sys.exit(f'{rel}: block does not round-trip; refusing to rewrite')
        if rel.startswith('audio/'):
            apply_tracks(obj, titles, changes)
        else:
            apply_catalog(obj, titles, changes)
        outputs[path] = text[:start] + json.dumps(obj, **dump_kw) + text[end:]
    kinds = {}
    for kind, *_ in changes:
        kinds[kind] = kinds.get(kind, 0) + 1
    print(json.dumps({'register': len(titles), 'changes': kinds}))
    if args.report:
        import csv
        with open(args.report, 'w', newline='', encoding='utf-8') as fh:
            w = csv.writer(fh)
            w.writerow(['file', 'id', 'old_title', 'new_title'])
            w.writerows(changes)
    # lyrics/songs.js: its blocks do not round-trip through json.dumps, so replace only exact
    # `"id": "<clip>", "title": "<old>"` pairs, with the old title read from tracks.js above.
    import re
    lyr = ROOT / 'lyrics/songs.js'
    text = lyr.read_text(encoding='utf-8')
    old_by_id = {cid: old for kind, cid, old, _ in changes if kind == 'tracks'}
    for cid, new in titles.items():
        olds = {old_by_id[cid]} if cid in old_by_id else set()
        olds |= set(re.findall(r'"id":\s*"%s",\s*"title":\s*("(?:[^"\\]|\\.)*")' % re.escape(cid), text))
        for old in olds:
            old_json = old if old.startswith('"') else json.dumps(old, ensure_ascii=False)
            if json.loads(old_json) == new:
                continue
            pat = re.compile(r'("id":\s*"%s",\s*"title":\s*)%s' % (re.escape(cid), re.escape(old_json)))
            text, n = pat.subn(lambda m: m.group(1) + json.dumps(new, ensure_ascii=False), text)
            changes.extend([('lyrics', cid, json.loads(old_json), new)] * n)
    outputs[lyr] = text
    kinds = {}
    for kind, *_ in changes:
        kinds[kind] = kinds.get(kind, 0) + 1
    print(json.dumps({'after lyrics': kinds}))
    if args.write:
        for path, text in outputs.items():
            path.write_text(text, encoding='utf-8')
        print('written')
    else:
        print('dry run (add --write)')


if __name__ == '__main__':
    main()
