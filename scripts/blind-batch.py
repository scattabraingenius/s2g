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
a plan must share one audio extension (WAV, MP3 or M4A) and have no embedded tags/artwork (use
--allow-tags only for tests; BLIND_BATCH_TEST_FAIL_AFTER_KEY=1 is a test-only failure hook).
Because copies are byte-identical, each copy's file size matches its original; keep both the
sealed key and the originals folder outside the listener's view. Codec, sample-rate, bit-depth,
bitrate, and LAME/Xing encoder-string differences remain format fingerprints until transcoding exists.

  python3 scripts/blind-batch.py --plan plan.csv --batch pilot-01 --out-dir <dir> --key-out <file> [--seed N]
"""
from __future__ import annotations  # Python 3.9 (macOS system python) for `str | None`
import argparse, csv, hashlib, json, os, random, re, secrets, shutil, sys
from collections import Counter
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SOURCES = ('suno', 'flow', 'local')
AUDIO_EXT = {'.wav', '.mp3', '.m4a'}
WAV_ALLOWED = {b'fmt ', b'data', b'fact', b'JUNK', b'PAD ', b'FLLR'}


def inside(child: Path, parent: Path) -> bool:
    try:
        child.expanduser().resolve().relative_to(parent.expanduser().resolve())
        return True
    except ValueError:
        return False


def _path_inside_ci(child: Path, parent: Path) -> bool:
    c_parts = [p.lower() for p in child.parts]
    p_parts = [p.lower() for p in parent.parts]
    return len(c_parts) >= len(p_parts) and c_parts[:len(p_parts)] == p_parts


def in_synced_folder(path: Path) -> bool:
    resolved = path.expanduser().resolve()
    home = Path.home().resolve()
    roots = [
        home / 'SYNCt',
        home / 'Library' / 'CloudStorage',
        home / 'Library' / 'Mobile Documents',
        home / 'Google Drive',
        home / 'Dropbox',
        home / 'Desktop',
        home / 'Documents',
    ]
    try:
        for entry in home.iterdir():
            if entry.name.lower().startswith('onedrive') and entry.is_dir():
                roots.append(entry.resolve())
    except OSError:
        pass
    existing_roots = []
    for root in roots:
        try:
            if root.exists():
                existing_roots.append(root.resolve())
        except OSError:
            pass
        if _path_inside_ci(resolved, root):
            return True
    for ancestor in (resolved, *resolved.parents):
        try:
            if not ancestor.exists():
                continue
        except OSError:
            continue
        for root in existing_roots:
            try:
                if os.path.samefile(ancestor, root):
                    return True
            except OSError:
                pass
        if os.path.lexists(ancestor / '.stfolder'):
            return True
    return False


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def read_plan(path: Path):
    rows = []
    line_no = 1
    try:
        with path.open(newline='', encoding='utf-8') as fh:
            reader = csv.DictReader(fh)
            if not reader.fieldnames or {'set', 'source', 'file'} - set(reader.fieldnames):
                raise SystemExit('plan must have columns: set,source,file')
            line_no = 2
            for i, r in enumerate(reader, 2):
                line_no = i
                src = (r.get('source') or '').strip().lower()
                st = (r.get('set') or '').strip()
                raw_file = (r.get('file') or '').strip()
                if src not in SOURCES:
                    raise SystemExit(f'line {i}: source must be one of {SOURCES}')
                if not st or len(st) > 40:
                    raise SystemExit(f'line {i}: set name must be 1 to 40 characters')
                if not raw_file:
                    raise SystemExit(f'line {i}: file not found')
                f = Path(raw_file).expanduser()
                if not f.is_file():
                    raise SystemExit(f'line {i}: file not found')
                if f.suffix.lower() not in AUDIO_EXT:
                    raise SystemExit(f'line {i}: unsupported audio extension ({f.suffix}); WAV, MP3 or M4A only')
                rows.append({'row': i, 'set': st, 'source': src, 'file': f})
                line_no = i + 1
    except (UnicodeDecodeError, csv.Error, ValueError):
        raise SystemExit(f'line {line_no}: malformed plan CSV')
    if not rows or len(rows) > 300:
        raise SystemExit('plan must list 1 to 300 clips')
    if len({r['file'].resolve() for r in rows}) != len(rows):
        raise SystemExit('a file is listed twice')
    exts = Counter(r['file'].suffix.lower() for r in rows)
    if len(exts) > 1:
        counts = ', '.join(f'{ext}: {n}' for ext, n in sorted(exts.items()))
        raise SystemExit(f'mixed audio extensions ({counts}); all files must share one extension')
    return rows


def _read_mp4_boxes(fh, start: int, end: int):
    boxes = []
    pos = start
    while pos < end:
        if pos + 8 > end:
            raise ValueError('unparseable M4A')
        fh.seek(pos)
        hdr = fh.read(8)
        if len(hdr) < 8:
            raise ValueError('unparseable M4A')
        size, btype = int.from_bytes(hdr[:4], 'big'), hdr[4:8]
        hdr_len = 8
        if size == 1:
            if pos + 16 > end:
                raise ValueError('unparseable M4A')
            ext = fh.read(8)
            if len(ext) < 8:
                raise ValueError('unparseable M4A')
            size, hdr_len = int.from_bytes(ext, 'big'), 16
        elif size == 0:
            size = end - pos
        if size < hdr_len or pos + size > end:
            raise ValueError('unparseable M4A')
        boxes.append((btype, pos + hdr_len, pos + size))
        pos += size
    return boxes


def _meta_payload_start(fh, payload: int, end: int) -> int:
    if payload + 8 <= end:
        fh.seek(payload)
        peek = fh.read(12)
        if len(peek) >= 8 and peek[4:8] == b'hdlr':
            return payload
    return payload + 4


def _check_m4a(fh, size: int):
    if size < 8:
        return 'invalid M4A header'
    try:
        top = _read_mp4_boxes(fh, 0, size)
        if not top or top[0][0] != b'ftyp':
            return 'invalid M4A header'
        def meta_bad(payload: int, end: int):
            cstart = _meta_payload_start(fh, payload, end)
            if cstart > end:
                raise ValueError('unparseable M4A')
            for ct, _, _ in _read_mp4_boxes(fh, cstart, end):
                if ct in (b'ID32', b'ilst'):
                    return f'M4A {ct.decode("ascii")} metadata'
            return None
        seen_moov = False
        for btype, payload, box_end in top:
            if btype == b'uuid':
                return 'M4A uuid metadata'
            if btype == b'ID32':
                return 'M4A ID32 metadata'
            if btype == b'meta':
                err = meta_bad(payload, box_end)
                if err:
                    return err
            elif btype == b'moov':
                seen_moov = True
                for mt, mp, me in _read_mp4_boxes(fh, payload, box_end):
                    if mt == b'uuid':
                        return 'M4A uuid metadata'
                    if mt == b'ID32':
                        return 'M4A ID32 metadata'
                    if mt == b'meta':
                        return 'M4A moov/meta metadata'
                    if mt == b'udta' and mp < me and _read_mp4_boxes(fh, mp, me):
                        return 'M4A moov/udta metadata'
                    if mt == b'trak':
                        for tt, tp, te in _read_mp4_boxes(fh, mp, me):
                            if tt == b'ID32':
                                return 'M4A ID32 metadata'
                            if tt == b'udta' and tp < te and _read_mp4_boxes(fh, tp, te):
                                return 'M4A trak/udta metadata'
                            if tt == b'meta':
                                err = meta_bad(tp, te)
                                if err:
                                    return err
        return None if seen_moov else 'unparseable M4A'
    except ValueError as e:
        return str(e)


def _check_wav(fh, size: int):
    head = fh.read(12)
    if head[:3] == b'ID3':
        return 'leading ID3 tag'
    if size < 12 or head[:4] != b'RIFF' or head[8:12] != b'WAVE':
        return 'invalid WAV header'
    if size >= 128:
        fh.seek(size - 128)
        if fh.read(3) == b'TAG':
            return 'trailing ID3v1 tag'
    if size >= 32:
        fh.seek(size - 32)
        if fh.read(8) == b'APETAGEX':
            return 'trailing APE tag'
    pos, seen_data = 12, False
    while pos < size:
        if pos + 8 > size:
            return 'unparseable'
        fh.seek(pos)
        hdr = fh.read(8)
        if len(hdr) < 8:
            return 'unparseable'
        cid, csize = hdr[:4], int.from_bytes(hdr[4:8], 'little')
        if any(b < 0x20 or b > 0x7E for b in cid):
            return 'unparseable'
        if cid == b'data' and csize in (0, 0xFFFFFFFF):
            return 'unparseable'
        if pos + 8 + csize > size:
            return 'unparseable'
        if cid not in WAV_ALLOWED:
            return f"disallowed WAV chunk '{cid.decode('ascii')}'"
        if cid == b'data':
            seen_data = True
        pos += 8 + csize + (csize & 1)
    return None if seen_data else 'unparseable'


def _check_mp3(fh, size: int):
    head = fh.read(3)
    if head == b'ID3':
        return 'ID3v2 tag'
    if len(head) < 2 or head[0] != 0xFF or (head[1] & 0xE0) != 0xE0:
        return 'invalid MP3 header'
    if size >= 128:
        fh.seek(size - 128)
        if fh.read(3) == b'TAG':
            return 'ID3v1 tag'
    for off in (32, 160):
        if size >= off:
            fh.seek(size - off)
            if fh.read(8) == b'APETAGEX':
                return 'APEv2 tag'
    for off in (9, 137):
        if size >= off:
            fh.seek(size - off)
            if fh.read(9) in (b'LYRICS200', b'LYRICSEND'):
                return 'Lyrics3 tag'
    if size >= 10:
        fh.seek(size - 10)
        if fh.read(3) == b'3DI':
            return 'appended ID3v2 tag'
    return None


def tag_problem(path: Path) -> str | None:
    ext = path.suffix.lower()
    if ext not in ('.mp3', '.wav', '.m4a'):
        return f'unsupported format ({ext})'
    try:
        size = path.stat().st_size
        with path.open('rb') as fh:
            if ext == '.mp3':
                return _check_mp3(fh, size)
            if ext == '.wav':
                return _check_wav(fh, size)
            return _check_m4a(fh, size)
    except OSError:
        return 'unreadable'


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
    if in_synced_folder(a.key_out):
        raise SystemExit('the key must not be in a synced folder')
    if inside(a.out_dir, REPO):
        raise SystemExit('--out-dir must be outside the repository (audio never goes in Git)')
    if a.key_out.exists():
        raise SystemExit('--key-out already exists; refusing to overwrite a sealed key')
    if a.out_dir.exists() and (not a.out_dir.is_dir() or any(a.out_dir.iterdir())):
        raise SystemExit('--out-dir must be empty or absent')

    rows = read_plan(a.plan)
    if not a.allow_tags:
        bad = []
        for r in rows:
            prob = tag_problem(r['file'])
            if prob is not None:
                bad.append(f'line {r["row"]}: {prob}')
        if bad:
            raise SystemExit(f'tag check refused {len(bad)} file(s): {"; ".join(bad)} (strip tags first, or pass --allow-tags for tests)')
    rng = random.Random(a.seed) if a.seed is not None else random.SystemRandom()
    order = shuffled(rows, rng)
    width = 3 if len(order) < 1000 else 4
    out_dir = a.out_dir.resolve()
    token = secrets.token_hex(6)
    stage = out_dir.parent / ('.' + out_dir.name + '.partial-' + token)
    failed_dir = out_dir.parent / ('.' + out_dir.name + '.failed-' + token)
    key_written = False
    try:
        stage.mkdir(parents=True, exist_ok=False)
        clips, key_clips = [], {}
        for n, r in enumerate(order, 1):
            code = f'BL-{n:0{width}d}'
            dest = stage / (code + r['file'].suffix.lower())
            shutil.copyfile(r['file'], dest)
            if not a.allow_tags:
                prob = tag_problem(dest)
                if prob is not None:
                    raise SystemExit(f'line {r["row"]}: copied file failed tag check ({prob})')
            clips.append({'code': code})
            key_clips[code] = {'source': r['source'], 'set': r['set'], 'original': r['file'].name,
                               'sha256': sha256_file(dest)}
        key = {'format': 's2g-blind-key-v1', 'batch': a.batch, 'nonce': secrets.token_hex(16), 'clips': key_clips}
        key_bytes = (json.dumps(key, indent=2, sort_keys=True) + '\n').encode('utf-8')
        manifest = {'format': 's2g-blind-batch-v1', 'id': a.batch, 'keySha256': hashlib.sha256(key_bytes).hexdigest(),
                    'sessionSize': a.session_size, 'clips': clips}
        if a.title:
            manifest['title'] = a.title[:80]
        (stage / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
        a.key_out.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(a.key_out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        key_written = True
        with os.fdopen(fd, 'wb') as fh:
            fh.write(key_bytes)
        if os.environ.get('BLIND_BATCH_TEST_FAIL_AFTER_KEY') == '1':  # test-only hook
            raise SystemExit('forced failure after key write (test-only)')
        os.rename(stage, out_dir)
    except BaseException:
        failed_key = a.key_out.with_name(a.key_out.name + '.failed-' + token)
        leftover_stage = None
        if stage.exists():
            try:
                os.rename(stage, failed_dir)
                leftover_stage = failed_dir
            except OSError:
                leftover_stage = stage
        leftover_key = None
        if key_written and a.key_out.exists():
            try:
                os.rename(a.key_out, failed_key)
                leftover_key = failed_key
            except OSError:
                leftover_key = a.key_out
        if leftover_stage is not None or leftover_key is not None:
            print(f'operator note: leftover files: stage={leftover_stage} key={leftover_key}', file=sys.stderr)
        raise
    per = {s: sum(r['source'] == s for r in rows) for s in SOURCES}
    print(f'{len(clips)} clips ({per["suno"]} suno, {per["flow"]} flow, {per["local"]} local) in '
          f'{len({r["set"] for r in rows})} sets -> {a.out_dir}; key sealed at {a.key_out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
