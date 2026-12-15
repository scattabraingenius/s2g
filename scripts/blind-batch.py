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
The key path must be outside the repository and outside <out-dir>.

Not done here (see README): loudness matching, trimming and metadata stripping. The copies are
byte-identical to the originals, so embedded tags (title, encoder, cover art) survive. Strip them with a
separate, reviewed step before a real pilot.

  python3 scripts/blind-batch.py --plan plan.csv --batch pilot-01 --out-dir <dir> --key-out <file> [--seed N]
"""
import argparse, csv, hashlib, json, random, re, secrets, shutil, sys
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
    return rows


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
    a = ap.parse_args(argv)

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
    rng = random.Random(a.seed) if a.seed is not None else random.SystemRandom()
    order = shuffled(rows, rng)
    width = 3 if len(order) < 1000 else 4
    a.out_dir.mkdir(parents=True, exist_ok=True)
    clips, key_clips = [], {}
    for n, r in enumerate(order, 1):
        code = f'BL-{n:0{width}d}'
        data = r['file'].read_bytes()
        shutil.copyfile(r['file'], a.out_dir / (code + r['file'].suffix.lower()))
        clips.append({'code': code})
        key_clips[code] = {'source': r['source'], 'set': r['set'], 'original': r['file'].name,
                           'sha256': hashlib.sha256(data).hexdigest()}
    key = {'format': 's2g-blind-key-v1', 'batch': a.batch, 'nonce': secrets.token_hex(16), 'clips': key_clips}
    key_bytes = (json.dumps(key, indent=2, sort_keys=True) + '\n').encode('utf-8')
    a.key_out.parent.mkdir(parents=True, exist_ok=True)
    a.key_out.write_bytes(key_bytes)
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
