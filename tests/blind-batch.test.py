"""scripts/blind-batch.py: codes, shuffle, sealed key and the manifest the blind board accepts.
   python3 tests/blind-batch.test.py   (synthetic files in a temp folder; no real audio)"""
import csv, hashlib, json, os, stat, struct, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / 'scripts' / 'blind-batch.py'


def run(*args, env=None):
    return subprocess.run([sys.executable, '-I', str(TOOL), *map(str, args)], capture_output=True, text=True, env=env)


def wav_chunk(cid: bytes, body: bytes) -> bytes:
    return cid + struct.pack('<I', len(body)) + body + (b'\x00' * (len(body) & 1))


def make_wav(pcm: bytes = b'\x00' * 16, extra: bytes = b'') -> bytes:
    return wav_chunk(b'RIFF', b'WAVE' + wav_chunk(b'fmt ', b'\x00' * 16) + extra + wav_chunk(b'data', pcm))


def mp4_box(btype: bytes, body: bytes) -> bytes:
    return struct.pack('>I', 8 + len(body)) + btype + body


def mp4_box64(btype: bytes, body: bytes) -> bytes:
    return struct.pack('>I4sQ', 1, btype, 16 + len(body)) + body


class BlindBatch(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        src = self.dir / 'originals'
        src.mkdir()
        rows = []
        for s in range(1, 11):                       # 10 matched sets x 3 sources = the approved pilot shape
            for source in ('suno', 'flow', 'local'):
                f = src / f'{source}-set{s:02d}-original.wav'
                f.write_bytes(make_wav(f'{source}{s}'.encode() * 20))
                rows.append({'set': f'S{s:02d}', 'source': source, 'file': str(f)})
        self.plan = self.dir / 'plan.csv'
        with self.plan.open('w', newline='') as fh:
            w = csv.DictWriter(fh, fieldnames=['set', 'source', 'file'])
            w.writeheader()
            w.writerows(rows)
        self.originals = {p.name: p.read_bytes() for p in src.iterdir()}
        self.src = src

    def tearDown(self):
        self.tmp.cleanup()

    def make(self, **kw):
        out, key = self.dir / 'blind', self.dir / 'sealed' / 'key.json'
        r = run('--plan', self.plan, '--batch', 'pilot-01', '--out-dir', out, '--key-out', key, '--seed', 7, *kw.get('extra', []))
        self.assertEqual(r.returncode, 0, r.stderr)
        return out, key

    def run_single(self, name: str, data: bytes, extra=()):
        f = self.dir / name
        f.write_bytes(data)
        p = self.dir / f'plan-{name}.csv'
        p.write_text(f'set,source,file\nS01,local,{f}\n')
        out, key = self.dir / f'out-{name}', self.dir / f'key-{name}.json'
        r = run('--plan', p, '--batch', 'b', '--out-dir', out, '--key-out', key, *extra)
        return r, out, key

    def test_manifest_has_codes_only_and_commits_to_key(self):
        out, key = self.make()
        m = json.loads((out / 'manifest.json').read_text())
        self.assertEqual(set(m), {'format', 'id', 'keySha256', 'sessionSize', 'clips'})
        self.assertEqual(m['format'], 's2g-blind-batch-v1')
        self.assertEqual(len(m['clips']), 30)
        self.assertTrue(all(set(c) == {'code'} for c in m['clips']))
        self.assertEqual(m['keySha256'], hashlib.sha256(key.read_bytes()).hexdigest())
        text = (out / 'manifest.json').read_text().lower()
        for word in ('suno', 'flow', 'local', 'original', 'set0'):
            self.assertNotIn(word, text)

    def test_key_covers_every_code_and_copies_match(self):
        out, key = self.make()
        k = json.loads(key.read_text())
        self.assertEqual(k['format'], 's2g-blind-key-v1')
        self.assertEqual(k['batch'], 'pilot-01')
        self.assertGreaterEqual(len(k['nonce']), 16)
        self.assertEqual(len(k['clips']), 30)
        for code, e in k['clips'].items():
            copy = out / f'{code}.wav'
            self.assertTrue(copy.is_file())
            self.assertEqual(hashlib.sha256(copy.read_bytes()).hexdigest(), e['sha256'])
            self.assertEqual(self.originals[e['original']], copy.read_bytes())
        self.assertEqual({p.name: p.read_bytes() for p in self.src.iterdir()}, self.originals)

    def test_no_matched_set_back_to_back(self):
        out, key = self.make()
        m, k = json.loads((out / 'manifest.json').read_text()), json.loads(key.read_text())
        sets = [k['clips'][c['code']]['set'] for c in m['clips']]
        self.assertFalse(any(a == b for a, b in zip(sets, sets[1:])))

    def test_refuses_key_inside_repo_or_out_dir_and_overwrite(self):
        out = self.dir / 'blind'
        r = run('--plan', self.plan, '--batch', 'b', '--out-dir', out, '--key-out', ROOT / 'test-artifacts' / 'key.json')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('outside the repository', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse((ROOT / 'test-artifacts' / 'key.json').exists())
        r = run('--plan', self.plan, '--batch', 'b', '--out-dir', out, '--key-out', out / 'key.json')
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(out.exists())
        r = run('--plan', self.plan, '--batch', 'b', '--out-dir', ROOT / 'test-artifacts' / 'blind', '--key-out', self.dir / 'k.json')
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse((ROOT / 'test-artifacts' / 'blind').exists())
        self.assertFalse((self.dir / 'k.json').exists())
        _, key = self.make()
        r = run('--plan', self.plan, '--batch', 'pilot-01', '--out-dir', self.dir / 'blind2', '--key-out', key)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('refusing to overwrite', r.stderr)
        self.assertFalse((self.dir / 'blind2').exists())

    def test_bad_source_is_refused(self):
        bad = self.dir / 'bad.csv'
        bad.write_text('set,source,file\nS01,udio,' + str(next(self.src.iterdir())) + '\n')
        out, key = self.dir / 'o', self.dir / 'k.json'
        r = run('--plan', bad, '--batch', 'b', '--out-dir', out, '--key-out', key)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('source must be one of', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())

    def test_mixed_extensions_refused(self):
        a, b = self.dir / 'a.wav', self.dir / 'b.mp3'
        a.write_bytes(make_wav())
        b.write_bytes(b'\xff\xfb\x90\x00' + b'\x00' * 32)
        p = self.dir / 'mix.csv'
        p.write_text(f'set,source,file\nS01,suno,{a}\nS01,flow,{b}\n')
        out, key = self.dir / 'o', self.dir / 'k.json'
        r = run('--plan', p, '--batch', 'b', '--out-dir', out, '--key-out', key)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('.mp3: 1', r.stderr)
        self.assertIn('.wav: 1', r.stderr)
        for word in ('suno', 'flow', 'a.wav', 'b.mp3'):
            self.assertNotIn(word, r.stderr.lower())
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())

    def test_mp3_with_id3_refused_and_allow_tags(self):
        f = self.dir / 'tagged.mp3'
        f.write_bytes(b'ID3\x03\x00' + b'\x00' * 32)
        p = self.dir / 'p.csv'
        p.write_text(f'set,source,file\nS01,suno,{f}\n')
        out0, key0 = self.dir / 'o', self.dir / 'k.json'
        r = run('--plan', p, '--batch', 'b', '--out-dir', out0, '--key-out', key0)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: ID3v2 tag', r.stderr)
        self.assertNotIn('tagged.mp3', r.stderr)
        self.assertFalse(out0.exists())
        self.assertFalse(key0.exists())
        out, key = self.dir / 'o2', self.dir / 'k2.json'
        r = run('--plan', p, '--batch', 'b', '--out-dir', out, '--key-out', key, '--allow-tags')
        self.assertEqual(r.returncode, 0, r.stderr)
        k = json.loads(key.read_text())
        self.assertEqual(k['clips']['BL-001']['sha256'], hashlib.sha256((out / 'BL-001.mp3').read_bytes()).hexdigest())

    def test_mp3_id3v1_and_apev2_refused(self):
        clean_mp3 = b'\xff\xfb\x90\x00' + b'\x00' * 64
        r, out, key = self.run_single('id3v1.mp3', clean_mp3 + b'TAG' + b'\x00' * 125)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: ID3v1 tag', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        r, out, key = self.run_single('apev2.mp3', clean_mp3 + b'APETAGEX' + b'\x00' * 24)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: APEv2 tag', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())

    def test_wav_with_list_info_refused(self):
        wav = make_wav(extra=wav_chunk(b'LIST', b'INFO' + wav_chunk(b'INAM', b'secret\x00')))
        r, out, key = self.run_single('tagged.wav', wav)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("line 2: disallowed WAV chunk 'LIST'", r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())

    def test_wav_id3_bext_truncated_garbage_refused_and_odd_junk_accepted(self):
        r, out, key = self.run_single('id3.wav', make_wav(extra=wav_chunk(b'id3 ', b'ID3\x03\x00\x00')))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("line 2: disallowed WAV chunk 'id3 '", r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        r, out, key = self.run_single('bext.wav', make_wav(extra=wav_chunk(b'bext', b'daw' + b'\x00' * 20)))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("line 2: disallowed WAV chunk 'bext'", r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        trunc = b'RIFF' + struct.pack('<I', 100) + b'WAVE' + b'fmt ' + struct.pack('<I', 16) + b'\x00' * 6
        r, out, key = self.run_single('trunc.wav', trunc)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: unparseable', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        r, out, key = self.run_single('garbage.wav', b'not a wav file at all' * 4)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: invalid WAV header', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        r, out, key = self.run_single('oddjunk.wav', make_wav(extra=wav_chunk(b'JUNK', b'odd')))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(out.is_dir())
        self.assertTrue(key.is_file())

    def test_flac_refused(self):
        r, out, key = self.run_single('clip.flac', b'fLaC' + b'\x00' * 40)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: unsupported audio extension (.flac)', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())

    def test_m4a_metadata_variants_refused_and_clean_accepted(self):
        ftyp = mp4_box(b'ftyp', b'M4A \x00\x00\x00\x00')
        ilst_m4a = ftyp + mp4_box(b'moov', mp4_box(b'udta', mp4_box(b'meta', b'\x00\x00\x00\x00' + mp4_box(b'ilst', b'\x00' * 8))))
        r, out, key = self.run_single('ilst.m4a', ilst_m4a)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: M4A moov/udta metadata', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        meta_m4a = ftyp + mp4_box(b'moov', mp4_box(b'meta', b'\x00\x00\x00\x00' + mp4_box(b'hdlr', b'\x00' * 12)))
        r, out, key = self.run_single('meta.m4a', meta_m4a)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: M4A moov/meta metadata', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        box64_m4a = ftyp + mp4_box64(b'moov', mp4_box(b'udta', mp4_box(b'meta', b'\x00\x00\x00\x00' + mp4_box(b'ilst', b'\x00' * 8))))
        r, out, key = self.run_single('box64.m4a', box64_m4a)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2: M4A moov/udta metadata', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        clean_m4a = ftyp + mp4_box(b'moov', mp4_box(b'mvhd', b'\x00' * 16))
        r, out, key = self.run_single('clean.m4a', clean_m4a)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(out.is_dir())
        self.assertTrue(key.is_file())

    def test_key_under_stfolder_refused(self):
        synced = self.dir / 'synced'
        (synced / '.stfolder').mkdir(parents=True)
        out, key = self.dir / 'o-sync', synced / 'sub' / 'key.json'
        r = run('--plan', self.plan, '--batch', 'b', '--out-dir', out, '--key-out', key)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('the key must not be in a synced folder', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())

    def test_session_size_bounds(self):
        for bad in (0, 101):
            out, key = self.dir / f'o{bad}', self.dir / f'k{bad}.json'
            r = run('--plan', self.plan, '--batch', 'b', '--out-dir', out, '--key-out', key, '--session-size', bad)
            self.assertNotEqual(r.returncode, 0)
            self.assertFalse(out.exists())
            self.assertFalse(key.exists())

    def test_key_mode_is_0600_and_hashes_match_copies(self):
        out, key = self.make()
        self.assertEqual(stat.S_IMODE(key.stat().st_mode), 0o600)
        m, k = json.loads((out / 'manifest.json').read_text()), json.loads(key.read_text())
        self.assertEqual(m['keySha256'], hashlib.sha256(key.read_bytes()).hexdigest())
        for code, e in k['clips'].items():
            self.assertEqual(e['sha256'], hashlib.sha256((out / f'{code}.wav').read_bytes()).hexdigest())

    def test_failure_after_key_leaves_failed_stage_and_key(self):
        out, key = self.dir / 'blind-fail', self.dir / 'sealed' / 'key.json'
        env = {**os.environ, 'BLIND_BATCH_TEST_FAIL_AFTER_KEY': '1'}
        r = run('--plan', self.plan, '--batch', 'pilot-01', '--out-dir', out, '--key-out', key, '--seed', 7, env=env)
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())
        failed_stages = list(out.parent.glob('.blind-fail.failed-*'))
        self.assertEqual(len(failed_stages), 1)
        self.assertTrue(failed_stages[0].is_dir())
        failed_keys = list(key.parent.glob('key.json.failed-*'))
        self.assertEqual(len(failed_keys), 1)
        self.assertTrue(failed_keys[0].is_file())
        self.assertIn('operator note', r.stderr)

    def test_key_under_desktop_refused(self):
        fake_home = self.dir / 'fake-home'
        desktop = fake_home / 'Desktop'
        desktop.mkdir(parents=True)
        out, key = self.dir / 'o-desk', desktop / 'key.json'
        env = {**os.environ, 'HOME': str(fake_home)}
        r = run('--plan', self.plan, '--batch', 'b', '--out-dir', out, '--key-out', key, env=env)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('the key must not be in a synced folder', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())

    def test_malformed_csv_short_row_refused(self):
        short_csv = self.dir / 'short.csv'
        short_csv.write_text('set,source,file\nS01,local\n')
        out, key = self.dir / 'o-short', self.dir / 'k-short.json'
        r = run('--plan', short_csv, '--batch', 'b', '--out-dir', out, '--key-out', key)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('line 2:', r.stderr)
        self.assertNotIn('Traceback', r.stderr)
        self.assertFalse(out.exists())
        self.assertFalse(key.exists())


if __name__ == '__main__':
    unittest.main(verbosity=2)
