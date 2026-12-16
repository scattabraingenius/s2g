#!/usr/bin/env python3
"""Prepare a blind listening batch for studio/blind/ (Suno vs Flow Music vs local).

Input: a CSV plan with columns set,source,file (source is suno, flow or local; file is a path to an
existing audio file). One row per clip; a matched set is the rows that share a set name.

Output:
  <out-dir>/BL-001.<ext> ...   byte copies of each file under a neutral code (originals untouched)
  <out-dir>/manifest.json      codes in play order + SHA-256 of the key file. Safe to load in the board.
  <key-out>                    the sealed source key (source, set, original name, file SHA-256, nonce).
                               Switchboard holds it; the owner loads it in the board only after locking.

Reads only files already on disk. It never downloads anything (Suno downloads are capped at 60 a month),
so a Suno take that is not already on disk cannot go into a batch.

Play order is shuffled so no two clips of the same matched set are back to back (when possible).
The key path must be outside the repository, outside <out-dir> and outside any synced folder
(for example ~/SYNCt); it is written with mode 0600.

Not done here (see README): loudness matching, trimming, transcoding and tag stripping. All files in
a plan must share one audio extension and have no embedded tags/artwork (use --allow-tags only for
tests). Because copies are byte-identical, each copy's file size matches its original; keep both the
sealed key and the originals folder outside the listener's view.

  python3 scripts/blind-batch.py --plan plan.csv --batch pilot-01 --out-dir <dir> --key-out <file> [--seed N]
"""
import argparse, csv, hashlib, json, os, random, re, secrets, shutil, sys
from collections import Counter
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SOURCES = ('suno', 'flow', 'local')
AUDIO_EXT = {'.wav', '.mp3', '.m4a', '.flac', '.aif', '.aiff'}


def inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def read_plan(path: Path):
    rows = []
    with path.open(newline='', encoding='utf-8') as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or {'set', 'source', 'file'} - set(reader.fieldnames):
            raise SystemExit('plan must have columns: set,source,file')
        for i, r in enumerate(reader, 2):
            src, st, f = r['source'].strip().lower(), r['set'].strip(), Path(r['file'].strip()).expanduser()
            if src not in SOURCES:
                raise SystemExit(f'line {i}: source must be one of {SOURCES}')
            if not st or len(st) > 40:
                raise SystemExit(f'line {i}: set name must be 1 to 40 characters')
            if not f.is_file():
                raise SystemExit(f'line {i}: file not found')
            if f.suffix.lower() not in AUDIO_EXT:
                raise SystemExit(f'line {i}: not an audio file extension ({f.suffix})')
            rows.append({'set': st, 'source': src, 'file': f})
    if not rows or len(rows) > 300:
        raise SystemExit('plan must list 1 to 300 clips')
    if len({r['file'].resolve() for r in rows}) != len(rows):
        raise SystemExit('a file is listed twice')
    exts = Counter(r['file'].suffix.lower() for r in rows)
    if len(exts) > 1:
        counts = ', '.join(f'{ext}: {n}' for ext, n in sorted(exts.items()))
        raise SystemExit(f'mixed audio extensions ({counts}); all files must share one extension')
    return rows


def _find_mp4_box(fh, start: int, end: int, path) -> bool:
    pos = start
    while pos + 8 <= end:
        fh.seek(pos)
        hdr = fh.read(8)
        if len(hdr) < 8:
            break
        size, btype = int.from_bytes(hdr[:4], 'big'), hdr[4:8]
        hdr_len = 8
        if size == 1:
            if pos + 16 > end:
                break
            size, hdr_len = int.from_bytes(fh.read(8), 'big'), 16
        elif size == 0:
            size = end - pos
        if size < hdr_len:
            break
        box_end = min(pos + size, end)
        if btype == path[0]:
            if len(path) == 1:
                return True
            child = pos + hdr_len + (4 if btype == b'meta' else 0)
            if child <= box_end and _find_mp4_box(fh, child, box_end, path[1:]):
                return True
        pos = box_end
    return False


def has_tags(path: Path) -> bool:
    ext = path.suffix.lower()
    size = path.stat().st_size
    with path.open('rb') as fh:
        if ext == '.mp3':
            if fh.read(3) == b'ID3':
                return True
            if size < 128:
                return False
            fh.seek(size - 128)
            return fh.read(3) == b'TAG'  # ID3v1 block is exactly the last 128 bytes
        if ext == '.wav':
            if fh.read(4) != b'RIFF' or size < 12:
                return False
            pos = 12
            while pos + 8 <= size:
                fh.seek(pos)
                hdr = fh.read(8)
                if len(hdr) < 8:
                    break
                cid, csize = hdr[:4], int.from_bytes(hdr[4:8], 'little')
                if cid in (b'id3 ', b'ID3 '):
                    return True
                if cid == b'LIST' and fh.read(4) == b'INFO':
                    return True
                pos += 8 + csize + (csize & 1)
            return False
        if ext in ('.m4a', '.mp4'):
            return _find_mp4_box(fh, 0, size, (b'moov', b'udta', b'meta', b'ilst'))
    return False


def shuffled(rows, rng):
    """Random order with no two clips of one matched set back to back, when that is possible."""
    best = None
    for _ in range(2000):
        order = rows[:]
        rng.shuffle(order)
        clashes = sum(a['set'] == b['set'] for a, b in zip(order, order[1:]))
        if best is None or clashes < best[0]:
            best = (clashes, order)
        if clashes == 0:
            break
    if best[0]:
        print(f'warning: {best[0]} back-to-back matched-set pair(s) remain', file=sys.stderr)
    return best[1]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--plan', required=True, type=Path)
    ap.add_argument('--batch', required=True, help='batch id, letters/digits/._- only')
    ap.add_argument('--title', default='')
    ap.add_argument('--out-dir', required=True, type=Path)
    ap.add_argument('--key-out', required=True, type=Path)
    ap.add_argument('--session-size', type=int, default=10)
    ap.add_argument('--seed', type=int, default=None, help='only for tests; omit for a real batch')
    ap.add_argument('--allow-tags', action='store_true', help='only for tests; allow files with embedded tags')
    a = ap.parse_args(argv)

    if not 1 <= a.session_size <= 100:
        ap.error('--session-size must be between 1 and 100')
    if not re.fullmatch(r'[A-Za-z0-9._-]{1,64}', a.batch):
        raise SystemExit('bad --batch id')
    if inside(a.key_out, REPO) or inside(a.key_out, a.out_dir):
        raise SystemExit('--key-out must be outside the repository and outside --out-dir')
    if inside(a.out_dir, REPO):
        raise SystemExit('--out-dir must be outside the repository (audio never goes in Git)')
    if a.key_out.exists():
        raise SystemExit('--key-out already exists; refusing to overwrite a sealed key')
    if a.out_dir.exists() and any(a.out_dir.iterdir()):
        raise SystemExit('--out-dir must be empty or absent')

    rows = read_plan(a.plan)
    if not a.allow_tags:
        tagged = sum(has_tags(r['file']) for r in rows)
        if tagged:
            raise SystemExit(f'{tagged} file(s) contain embedded tags/artwork; strip tags first (or pass --allow-tags for tests)')
    rng = random.Random(a.seed) if a.seed is not None else random.SystemRandom()
    order = shuffled(rows, rng)
    width = 3 if len(order) < 1000 else 4
    a.out_dir.mkdir(parents=True, exist_ok=True)
    clips, key_clips = [], {}
    for n, r in enumerate(order, 1):
        code = f'BL-{n:0{width}d}'
        dest = a.out_dir / (code + r['file'].suffix.lower())
        shutil.copyfile(r['file'], dest)
        clips.append({'code': code})
        key_clips[code] = {'source': r['source'], 'set': r['set'], 'original': r['file'].name,
                           'sha256': hashlib.sha256(dest.read_bytes()).hexdigest()}
    key = {'format': 's2g-blind-key-v1', 'batch': a.batch, 'nonce': secrets.token_hex(16), 'clips': key_clips}
    key_bytes = (json.dumps(key, indent=2, sort_keys=True) + '\n').encode('utf-8')
    a.key_out.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(a.key_out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'wb') as fh:
        fh.write(key_bytes)
    manifest = {'format': 's2g-blind-batch-v1', 'id': a.batch, 'keySha256': hashlib.sha256(key_bytes).hexdigest(),
                'sessionSize': a.session_size, 'clips': clips}
    if a.title:
        manifest['title'] = a.title[:80]
    (a.out_dir / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    per = {s: sum(r['source'] == s for r in rows) for s in SOURCES}
    print(f'{len(clips)} clips ({per["suno"]} suno, {per["flow"]} flow, {per["local"]} local) in '
          f'{len({r["set"] for r in rows})} sets -> {a.out_dir}; key sealed at {a.key_out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
