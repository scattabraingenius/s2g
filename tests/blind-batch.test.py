"""scripts/blind-batch.py: codes, shuffle, sealed key and the manifest the blind board accepts.
   python3 tests/blind-batch.test.py   (synthetic files in a temp folder; no real audio)"""
import csv, hashlib, json, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / 'scripts' / 'blind-batch.py'


def run(*args):
    return subprocess.run([sys.executable, '-I', str(TOOL), *map(str, args)], capture_output=True, text=True)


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
                f.write_bytes(f'{source}{s}'.encode() * 50)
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
        r = run('--plan', self.plan, '--batch', 'b', '--out-dir', out, '--key-out', out / 'key.json')
        self.assertNotEqual(r.returncode, 0)
        r = run('--plan', self.plan, '--batch', 'b', '--out-dir', ROOT / 'test-artifacts' / 'blind', '--key-out', self.dir / 'k.json')
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse((ROOT / 'test-artifacts' / 'key.json').exists())
        _, key = self.make()
        r = run('--plan', self.plan, '--batch', 'pilot-01', '--out-dir', self.dir / 'blind2', '--key-out', key)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('refusing to overwrite', r.stderr)

    def test_bad_source_is_refused(self):
        bad = self.dir / 'bad.csv'
        bad.write_text('set,source,file\nS01,udio,' + str(next(self.src.iterdir())) + '\n')
        r = run('--plan', bad, '--batch', 'b', '--out-dir', self.dir / 'o', '--key-out', self.dir / 'k.json')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('source must be one of', r.stderr)


if __name__ == '__main__':
    unittest.main(verbosity=2)
