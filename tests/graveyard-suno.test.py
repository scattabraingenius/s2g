"""Graveyard -> Suno Trash tool: archive first, dry-run manifest, approval-count gate, never a download.

Runs against a fake `suno` CLI (tests/fixtures written to a temp dir). No network, no real Suno account.
Synthetic IDs and synthetic text only.
"""
import contextlib
import importlib.util
import io
import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('graveyard_suno', Path(__file__).resolve().parents[1] / 'scripts' / 'graveyard-suno.py')
gs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gs)

ACTIVE, ACTIVE2, TRASHED, GONE = ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222',
                                  '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444')
FILLER = [f'5555555{i}-5555-4555-8555-555555555555' for i in range(5)]
SECRET = 'SYNTHETIC-LYRIC-LINE do not leak'

FAKE = r'''
import json, os, sys
st_path = os.environ['FAKE_SUNO_STATE']
st = json.load(open(st_path))
args = sys.argv[1:]
open(os.environ['FAKE_SUNO_LOG'], 'a').write(json.dumps(args) + '\n')
def ok(data): print(json.dumps({'version': '1', 'status': 'success', 'data': data})); sys.exit(0)
def err(code, ex): sys.stderr.write(json.dumps({'version': '1', 'status': 'error', 'error': {'code': code, 'message': code}})); sys.exit(ex)
cmd = args[0]
if cmd == 'list':
    start = int(args[args.index('--cursor') + 1]) if '--cursor' in args else 0
    page = st['active'][start:start + 2]
    more = start + 2 < len(st['active'])
    ok({'clips': [dict(st['clips'][i], id=i) for i in page], 'has_more': more, 'next_cursor': str(start + 2) if more else None})
if cmd == 'info':
    cid = args[1]
    if cid in st['clips']: ok(dict(st['clips'][cid], id=cid))
    err('not_found', 3)
if cmd == 'delete':
    if st.get('delete_broken'): err('server_error', 2)
    cid = args[1]
    st['active'] = [i for i in st['active'] if i != cid]
    json.dump(st, open(st_path, 'w'))
    ok({'trashed': [cid]})
err('unknown_command', 3)
'''


def clip(title, instrumental=False):
    return {'title': title, 'status': 'complete', 'model_name': 'chirp-test', 'created_at': '2026-12-01T00:00:00Z',
            'image_url': '', 'audio_url': 'https://example.invalid/forbidden', 'is_download_unlocked': False,
            'metadata': {'tags': 'synthetic tags', 'prompt': '' if instrumental else SECRET, 'duration': 120.5,
                         'type': 'gen', 'make_instrumental': instrumental, 'has_stem': False, 'is_remix': False, 'avg_bpm': None}}


class GraveyardSunoTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.root, self.out, self.log, self.state = t / 'ALL CAPS' / 'Graveyard', t / 'out', t / 'suno.log', t / 'state.json'
        self.fake = t / 'suno'
        self.fake.write_text('#!' + sys.executable + '\n' + FAKE, encoding='utf-8')
        os.chmod(self.fake, self.fake.stat().st_mode | stat.S_IEXEC)
        clips = {ACTIVE: clip('Synthetic One v1_cue'), ACTIVE2: clip('Synthetic: Two / Inst', instrumental=True),
                 TRASHED: clip('Synthetic Three')}
        clips.update({f: clip('Filler') for f in FILLER})
        self.state.write_text(json.dumps({'active': FILLER[:3] + [ACTIVE] + FILLER[3:] + [ACTIVE2], 'clips': clips}))
        os.environ.update(FAKE_SUNO_STATE=str(self.state), FAKE_SUNO_LOG=str(self.log))
        rec = lambda tid, title, outcome='trash': {'takeId': tid, 'title': title, 'outcome': outcome, 'writer': 'cue',
                                                    'voiceName': 'Synthetic Voice', 'personalVoice': True,
                                                    'ratings': {'score': 3}, 'whatMissed': 'synthetic', 'decidedAt': '2026-12-09T20:00:00Z',
                                                    'seed': {'provenance': 'unknown'}}
        self.export = t / 'graveyard-2026-12-10.json'
        self.export.write_text(json.dumps({'app': 'studio-outcomes', 'kind': 'trash', 'exported': '2026-12-10T12:00:00Z', 'records': [
            rec(ACTIVE, 'Synthetic One v1_cue'), rec(ACTIVE2, 'Synthetic: Two / Inst'), rec(TRASHED, 'Synthetic Three'),
            rec(GONE, 'Synthetic Gone'), rec(FILLER[0], 'Filler', 'remake'), rec('not-a-uuid', 'Bad')]}))

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *argv):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            result = gs.main(['--suno', str(self.fake), *argv])
        return result, buf.getvalue()

    def plan(self, *extra):
        return self.run_tool('plan', '--records', str(self.export), '--archive-root', str(self.root), '--out-dir', str(self.out), *extra)

    def calls(self):
        return [json.loads(l) for l in self.log.read_text().splitlines()] if self.log.exists() else []

    def assertNoDownloads(self):
        for c in self.calls():
            self.assertNotIn(c[0], {'download', 'dl', 'status'})
            self.assertFalse(set(c) & {'--download', 'purge', 'empty-trash', '--restore'}, c)

    def test_plan_archives_and_writes_dry_run_manifest(self):
        m, stdout = self.plan()
        self.assertEqual(m['counts'], {'records': 4, 'skipped': 2, 'active': 2, 'likelyInTrash': 1, 'gone': 1,
                                       'localVerified': 4, 'excludedNoLocalCopy': 0, 'toTrash': 2})
        self.assertEqual({x['takeId'] for x in m['toTrash']}, {ACTIVE, ACTIVE2})
        self.assertEqual(m['activeFeed'], {'pages': 4, 'clips': 7})
        rows = {r['takeId']: r for r in m['takes']}
        self.assertEqual(rows[ACTIVE]['alreadyInSunoTrash'], 'no')
        self.assertTrue(rows[TRASHED]['alreadyInSunoTrash'].startswith('likely'))
        self.assertTrue(rows[GONE]['alreadyInSunoTrash'].startswith('gone'))
        one = self.root / f'Synthetic One v1_cue - {ACTIVE}'
        self.assertIn(SECRET, (one / 'lyrics.md').read_text())
        record = json.loads((one / 'record.json').read_text())
        self.assertEqual(record['board']['voiceName'], 'Synthetic Voice')
        self.assertEqual(record['suno']['tags'], 'synthetic tags')
        self.assertEqual(record['suno']['duration'], 120.5)
        self.assertNotIn('prompt', json.dumps(record['suno']))
        self.assertTrue((self.root / f'Synthetic_ Two _ Inst - {ACTIVE2}' / 'lyrics.md').read_text().count('Instrumental'))
        self.assertFalse((self.root / f'Synthetic Gone - {GONE}' / 'lyrics.md').exists())
        self.assertTrue((self.root / f'Synthetic Gone - {GONE}' / 'record.json').exists())
        index = (self.root / 'Graveyard Index.csv').read_text().splitlines()
        self.assertEqual(len(index), 5)
        for text in (stdout, (self.out / 'manifest.json').read_text(), (self.out / 'manifest.csv').read_text()):
            self.assertNotIn(SECRET, text)   # lyric text only ever lands in the archive .md
        self.assertNotIn('delete', [c[0] for c in self.calls()])
        self.assertNoDownloads()

    def test_plan_never_overwrites_and_index_is_append_only(self):
        self.plan()
        rec = self.root / f'Synthetic One v1_cue - {ACTIVE}' / 'record.json'
        rec.write_text('{"hand edited": true}\n')
        m, _ = self.plan()
        self.assertEqual(rec.read_text(), '{"hand edited": true}\n')
        self.assertEqual(len((self.root / 'Graveyard Index.csv').read_text().splitlines()), 5)
        self.assertEqual(m['counts']['toTrash'], 2)   # verified = present + hash recorded at this run

    def test_no_archive_excludes_takes_without_local_copy(self):
        m, _ = self.plan('--no-archive')
        self.assertEqual(m['counts']['localVerified'], 0)
        self.assertEqual(m['counts']['excludedNoLocalCopy'], 4)
        self.assertEqual(m['toTrash'], [])
        self.assertFalse(self.root.exists())

    def test_missing_export_gives_empty_manifest(self):
        m, out = self.run_tool('plan', '--records', str(self.export.with_name('graveyard-none.json')),
                               '--archive-root', str(self.root), '--out-dir', str(self.out))
        self.assertEqual(m['counts']['records'], 0)
        self.assertIn('No board export found', out)
        self.assertEqual(self.calls(), [])

    def test_execute_requires_matching_count(self):
        self.plan()
        with self.assertRaises(SystemExit) as cm:
            self.run_tool('execute', '--manifest', str(self.out / 'manifest.json'), '--approved-count', '3')
        self.assertIn('does not match', str(cm.exception))
        self.assertNotIn('delete', [c[0] for c in self.calls()])

    def test_execute_blocks_when_archive_changed(self):
        self.plan()
        (self.root / f'Synthetic One v1_cue - {ACTIVE}' / 'lyrics.md').write_text('changed')
        with self.assertRaises(SystemExit) as cm:
            self.run_tool('execute', '--manifest', str(self.out / 'manifest.json'), '--approved-count', '2')
        self.assertIn('Local copy changed', str(cm.exception))
        self.assertNotIn('delete', [c[0] for c in self.calls()])

    def test_execute_trashes_only_manifest_ids_and_verifies(self):
        self.plan()
        ev, _ = self.run_tool('execute', '--manifest', str(self.out / 'manifest.json'), '--approved-count', '2')
        deletes = [c for c in self.calls() if c[0] == 'delete']
        self.assertEqual(sorted(c[1] for c in deletes), sorted([ACTIVE, ACTIVE2]))
        self.assertTrue(all('--yes' in c for c in deletes))
        self.assertEqual(ev['counts'], {'approved': 2, 'attempted': 2, 'deleted': 2, 'failed': 0, 'stillActive': 0, 'verifiedOutOfActiveFeed': 2})
        self.assertTrue(ev['before']['takes'][ACTIVE]['inActiveFeed'])
        self.assertFalse(ev['after']['takes'][ACTIVE]['inActiveFeed'])
        self.assertNotIn('fallback', ev)
        self.assertTrue(list(self.out.glob('evidence-*.json')))
        self.assertTrue((self.root / f'Synthetic One v1_cue - {ACTIVE}' / 'lyrics.md').exists())   # archive untouched
        self.assertNoDownloads()

    def test_broken_delete_falls_back_to_hand_list(self):
        self.plan()
        st = json.loads(self.state.read_text()); st['delete_broken'] = True; self.state.write_text(json.dumps(st))
        ev, out = self.run_tool('execute', '--manifest', str(self.out / 'manifest.json'), '--approved-count', '2')
        self.assertEqual(len([c for c in self.calls() if c[0] == 'delete']), 1)   # stops after the first failure
        self.assertEqual(ev['counts']['stillActive'], 2)
        hand = (self.out / 'delete-by-hand.csv').read_text()
        self.assertIn(ACTIVE, hand)
        self.assertIn('playlist', out)

    def test_guard_refuses_downloads_and_unarmed_delete(self):
        for bad in (['download', ACTIVE], ['dl', ACTIVE], ['status', ACTIVE, '--download', '.'], ['info', ACTIVE, '--download'],
                    ['generate'], ['delete', ACTIVE, '--restore'], ['purge'], ['empty-trash']):
            with self.assertRaises(PermissionError):
                gs.run_suno(str(self.fake), bad)
        with self.assertRaises(PermissionError):
            gs.run_suno(str(self.fake), ['delete', ACTIVE, '--yes'])
        self.assertEqual(self.calls(), [])

    def test_source_has_no_download_call_path(self):
        src = (Path(__file__).resolve().parents[1] / 'scripts' / 'graveyard-suno.py').read_text()
        self.assertEqual(gs.READ_COMMANDS | gs.WRITE_COMMANDS, {'list', 'info', 'delete'})
        for line in src.splitlines():
            if 'run_suno(' in line and 'def run_suno' not in line:
                self.assertNotIn('download', line)


if __name__ == '__main__':
    unittest.main()
