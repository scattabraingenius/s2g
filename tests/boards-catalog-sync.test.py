"""Fail-closed coverage, exact-version links, deduplication, and source immutability."""
import csv
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location('boards_sync', Path(__file__).resolve().parents[1]/'scripts/sync-studio-boards.py')
sync = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sync)


class CatalogSyncTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.repo, self.studio, self.catalog, self.private = [self.base/n for n in ['repo', 'studio', 'catalog', 'private']]
        self.old_root = sync.ROOT
        sync.ROOT = self.repo
        self.addCleanup(setattr, sync, 'ROOT', self.old_root)
        for rel in ['lyrics', 'audio', 'scripts']:
            (self.repo/rel).mkdir(parents=True)
        for rel in ['data', 'dist', '.private/runs/20261109T120000000000Z']:
            (self.catalog/rel).mkdir(parents=True)
        self.batch = self.studio/'07 Batches/Writing/2026-11-05-Cue-Test'
        (self.batch/'Suno Pass').mkdir(parents=True)
        self.rows = []
        for name, version, text in [('song', '01', 'First lyric'), ('song', '02', 'Second lyric'), ('clear', '01b', 'Corrected lyric')]:
            p = self.batch/f'{name}_v{version}_Cue_lyrics.md'
            p.write_text('# '+name.title()+'\n\n'+text, encoding='utf-8')
            self.add_file(p, name, 'v'+version)
        duplicate = self.studio/'98 Working/export/song_v02_Cue_lyrics.md'
        duplicate.parent.mkdir(parents=True)
        duplicate.write_bytes((self.batch/'song_v02_Cue_lyrics.md').read_bytes())
        self.add_file(duplicate, 'song', 'v02')
        legacy = dict(stem='legacy-song-v1', file_stem='song_v01_Cue', version=1, writer='Cue', folder='2026-11-05-Cue-Test', session='Nov 5 Cue Test', source='song_v01_Cue_lyrics.md', title='Song', lyrics='First lyric', suno={'title':'Song','lyrics':None,'style':'','exclude':''}, header='', chars=11)
        (self.repo/'lyrics/songs.js').write_text(sync.encode_js('ALBUM_SONGS', [dict(slug='song', title='Song', ep=False, latest=legacy['stem'], session=legacy['session'], versions=[legacy])]), encoding='utf-8')
        (self.repo/'audio/tracks.js').write_text(sync.encode_js('ALBUM_SONGS', []), encoding='utf-8')
        (self.repo/'lyrics/audio-links.js').write_text(sync.encode_js('LYRIC_AUDIO_COUNTS', {}), encoding='utf-8')
        (self.repo/'audio/voice-personas.json').write_text('{"personas":{}}', encoding='utf-8')
        (self.repo/'scripts/refresh-board-cache.py').write_text('', encoding='utf-8')
        self.cid = '1062c997-8fff-4e93-bcac-dabb89ccee21'
        coverage = dict(started='2026-11-09T12:00:00+00:00', sources={'studio':{'status':'scanned'}, 'Suno active':{'status':'exhausted'}, 'Suno trash':{'status':'exhausted'}, 'exact_ids':{'status':'checked'}}, counts={'stale_takes':0}, unresolved_ids=[])
        self.dataset = dict(built='2026-11-09T12:00:01+00:00', coverage=coverage, clips=[dict(id=self.cid, title='Song v1_cue', base_title='Song', writer='Cue', version='v1', trashed=False, duration=120, mode='Vocal / unspecified')], files=self.rows)
        raw = {'data':{'clips':[dict(id=self.cid, title='Song v1_cue', metadata={'prompt':'First lyric'})]}}
        (self.catalog/'.private/runs/20261109T120000000000Z/0001-clip-list.json').write_text(json.dumps(raw), encoding='utf-8')
        (self.catalog/'.private/runs/20261109T120000000000Z/0002-clip-status.json').touch()
        self.save_catalog()

    def add_file(self, path, title, version):
        self.rows.append(dict(id=str(len(self.rows)), title=title, writer='Cue', version=version, kind='lyrics', path=path.relative_to(self.studio).as_posix(), sha256=hashlib.sha256(path.read_bytes()).hexdigest()))

    def save_catalog(self):
        (self.catalog/'data/catalog.json').write_text(json.dumps(self.dataset), encoding='utf-8')
        with (self.catalog/'dist/suno-track-list.csv').open('w', encoding='utf-8', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=['Suno clip ID', 'Trashed'])
            writer.writeheader(); writer.writerow({'Suno clip ID':self.cid, 'Trashed':'False'})
        with (self.catalog/'dist/studio-file-list.csv').open('w', encoding='utf-8', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=['Relative path', 'Writer', 'Version', 'SHA256'])
            writer.writeheader()
            for row in self.rows:
                writer.writerow(dict(zip(writer.fieldnames, [row['path'], row['writer'], row['version'], row['sha256']])))

    def test_preserves_ids_and_source_bytes_deduplicates_and_links_the_exact_version(self):
        before = {p:p.read_bytes() for p in self.studio.rglob('*') if p.is_file()}
        r = sync.sync(self.studio, self.catalog, self.private, write=True)
        songs = sync.read_js(self.repo/'lyrics/songs.js')
        song = next(s for s in songs if s['slug']=='song')
        self.assertEqual(len(song['versions']), 2)
        self.assertIn('legacy-song-v1', [v['stem'] for v in song['versions']])
        self.assertIn('_v02_Cue', song['latest'])
        take = sync.read_js(self.repo/'audio/tracks.js')[0]['versions'][0]
        self.assertEqual(take['lyricStem'], 'legacy-song-v1')
        self.assertEqual(take['packetVersion'], '1')
        index = sync.read_js(self.repo/'studio/catalog.js', 'STUDIO')
        self.assertEqual(index['takeLyrics'], {self.cid: 'legacy-song-v1'})
        self.assertEqual(set(index['sources'].values()), {self.dataset['built']})
        clear = next(s for s in songs if s['slug']=='clear')
        self.assertTrue(clear['versions'][0]['versionLabel'].startswith('v01b Cue'))
        self.assertEqual(len(r['duplicates']), 1)
        self.assertTrue(r['duplicates'][0]['canonical'].startswith('07 Batches/Writing/'))
        self.assertEqual(before, {p:p.read_bytes() for p in self.studio.rglob('*') if p.is_file()})
        first = (self.repo/'lyrics/songs.js').read_bytes()
        sync.sync(self.studio, self.catalog, self.private/'again', write=True)
        self.assertEqual(first, (self.repo/'lyrics/songs.js').read_bytes())

    def test_a_stem_keeps_its_published_parent_song_on_every_run(self):
        self.dataset['clips'][0].update(title='Song (Bass)', base_title='Song (Bass)')
        self.save_catalog()
        published = [dict(slug=self.cid, title='Song (Bass)', baseTitle='Song', versions=[dict(stem=self.cid, type='Instrumental')])]
        (self.repo/'audio/tracks.js').write_text(sync.encode_js('ALBUM_SONGS', published), encoding='utf-8')
        sync.sync(self.studio, self.catalog, self.private, write=True)
        self.assertEqual(sync.read_js(self.repo/'audio/tracks.js')[0]['baseTitle'], 'Song')
        first = (self.repo/'audio/tracks.js').read_bytes()
        sync.sync(self.studio, self.catalog, self.private/'again', write=True)
        self.assertEqual(first, (self.repo/'audio/tracks.js').read_bytes())

    def test_a_renamed_take_keeps_its_lyric_only_while_the_words_match(self):
        sync.sync(self.studio, self.catalog, self.private, write=True)
        self.dataset['clips'][0].update(title='Other Name [c.3.1]', base_title='Other Name', version='v3', writer='Misc (title)')
        self.save_catalog()
        sync.sync(self.studio, self.catalog, self.private/'renamed', write=True)
        take = sync.read_js(self.repo/'audio/tracks.js')[0]['versions'][0]
        self.assertEqual((take['lyricStem'], take['writer']), ('legacy-song-v1', 'Cue'))
        receipt = self.catalog/'.private/runs/20261109T120000000000Z/0001-clip-list.json'
        receipt.write_text(receipt.read_text(encoding='utf-8').replace('First lyric', 'Different words'), encoding='utf-8')
        sync.sync(self.studio, self.catalog, self.private/'reworded', write=True)
        take = sync.read_js(self.repo/'audio/tracks.js')[0]['versions'][0]
        self.assertEqual((take['lyricStem'], take['writer']), (None, 'Misc'))

    def test_a_wordless_take_titled_as_an_instrumental_is_not_a_vocal(self):
        receipt = self.catalog/'.private/runs/20261109T120000000000Z/0001-clip-list.json'
        original = receipt.read_text(encoding='utf-8')
        self.dataset['clips'][0].update(title='Beat Lab Pilot 1 [i.1.1]', base_title='Beat Lab Pilot 1')
        self.save_catalog()
        for number, (words, kind) in enumerate([('', 'Instrumental'), ('First lyric', 'Vocal')]):
            (self.repo/'audio/tracks.js').write_text(sync.encode_js('ALBUM_SONGS', []), encoding='utf-8')
            receipt.write_text(original.replace('First lyric', words), encoding='utf-8')
            sync.sync(self.studio, self.catalog, self.private/str(number), write=True)
            self.assertEqual(sync.read_js(self.repo/'audio/tracks.js')[0]['versions'][0]['type'], kind)

    def test_partial_feed_stops_before_board_writes(self):
        self.dataset['coverage']['sources']['Suno active']['status']='partial'
        self.save_catalog()
        before=(self.repo/'lyrics/songs.js').read_bytes()
        with self.assertRaisesRegex(ValueError, 'Incomplete catalog'):
            sync.sync(self.studio, self.catalog, self.private, write=True)
        self.assertEqual(before, (self.repo/'lyrics/songs.js').read_bytes())

    def test_a_missing_board_take_requires_separate_user_approval(self):
        missing='22222222-2222-4222-8222-222222222222'
        (self.repo/'audio/tracks.js').write_text(sync.encode_js('ALBUM_SONGS',[{'slug':missing,'title':'Existing take','versions':[{'stem':missing}]}]),encoding='utf-8')
        before=(self.repo/'audio/tracks.js').read_bytes()
        with self.assertRaisesRegex(ValueError,'removals require user GO'):
            sync.sync(self.studio,self.catalog,self.private,write=True)
        self.assertEqual(before,(self.repo/'audio/tracks.js').read_bytes())
        with self.assertRaisesRegex(ValueError, 'not verified'):
            sync.sync(self.studio, self.catalog, self.private, write=True, remove_unavailable=True)
        self.assertEqual(before,(self.repo/'audio/tracks.js').read_bytes())

    def test_approved_removals_drop_trash_and_deleted_takes_from_all_board_links(self):
        retired = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
        self.dataset['clips'].extend(dict(id=cid, trashed=True, deleted=deleted) for cid, deleted in zip(retired, (False, True)))
        self.save_catalog()
        (self.repo/'audio/tracks.js').write_text(sync.encode_js('ALBUM_SONGS', [{'slug':cid,'title':'Old take','versions':[{'stem':cid}]} for cid in retired]), encoding='utf-8')
        path = self.repo/'lyrics/songs.js'
        lyrics = sync.read_js(path)
        lyrics[0]['versions'][0]['clips'] = [{'id':cid} for cid in retired]
        path.write_text(sync.encode_js('ALBUM_SONGS', lyrics), encoding='utf-8')
        report = sync.sync(self.studio, self.catalog, self.private, write=True, remove_unavailable=True)
        self.assertEqual(report['audio_removed'], retired)
        self.assertEqual([t['slug'] for t in sync.read_js(self.repo/'audio/tracks.js')], [self.cid])
        self.assertTrue(all(cid not in path.read_text(encoding='utf-8') for cid in retired))

    def test_disagreeing_blueprint_and_export_stop_before_board_writes(self):
        (self.batch/'song_v02_Cue_blueprint.md').write_text('### Suno Style\n\n```text\nOne style\n```', encoding='utf-8')
        (self.batch/'Suno Pass/song_v02_Cue_suno-style.txt').write_text('Different style', encoding='utf-8')
        before=(self.repo/'lyrics/songs.js').read_bytes()
        with self.assertRaisesRegex(ValueError, 'disagree'):
            sync.sync(self.studio, self.catalog, self.private, write=True)
        self.assertEqual(before, (self.repo/'lyrics/songs.js').read_bytes())

    def test_private_receipts_cannot_be_written_in_studio_or_repo(self):
        for private in [self.repo/'report', self.studio/'report']:
            with self.assertRaisesRegex(ValueError, 'outside'):
                sync.sync(self.studio, self.catalog, private, write=True)

    def test_archived_non_packet_lyric_keeps_logical_stem(self):
        archived = self.studio/'99 Archive/Old Working Folders/01 Songs/Older/Lyrics/Older - Lyrics - v00 full - Scatta.md'
        archived.parent.mkdir(parents=True)
        archived.write_text('# Older\n\nArchived library lyric', encoding='utf-8')
        self.add_file(archived, 'Older', 'v00')
        self.save_catalog()
        sync.sync(self.studio, self.catalog, self.private, write=True)
        songs = sync.read_js(self.repo/'lyrics/songs.js')
        older = next(s for s in songs if s['slug'] == 'older')
        stem = older['versions'][0]['stem']
        self.assertEqual(stem, 'studio/01 Songs/Older/Lyrics/Older - Lyrics - v00 full - Scatta.md')
        self.assertNotIn('99 Archive', stem)

    def test_archived_batches_produce_byte_identical_boards(self):
        repo_archived = self.base/'repo-archived'
        shutil.copytree(self.repo, repo_archived)
        outputs = ['lyrics/songs.js', 'audio/tracks.js', 'lyrics/audio-links.js', 'studio/catalog.js']
        sync.sync(self.studio, self.catalog, self.private/'unmoved', write=True)
        unmoved = {rel: (self.repo/rel).read_bytes() for rel in outputs}
        archive_dir = self.studio/'99 Archive/Old Working Folders'
        archive_dir.mkdir(parents=True)
        shutil.move(self.studio/'07 Batches', archive_dir/'07 Batches')
        for row in self.rows:
            if row['path'].startswith('07 Batches/'):
                row['path'] = '99 Archive/Old Working Folders/' + row['path']
        self.save_catalog()
        sync.ROOT = repo_archived
        sync.sync(self.studio, self.catalog, self.private/'archived', write=True)
        archived = {rel: (repo_archived/rel).read_bytes() for rel in outputs}
        self.assertEqual(unmoved, archived)


class InstrumentalTitleTest(unittest.TestCase):
    def test_instrumental_title_matches_the_studio_board(self):
        for title in ['i_Faceless_A v7_cue', 'I_Faceless_A v7_cue', 'i_Plan_B', 'I_Plan_B', 'Edge On v2_cue (Instrumental) B ext']:
            self.assertTrue(sync.instrumental_title(title), title)
        for title in ['', None, 'i_', 'Faceless v7_cue', 'Plan_B v1_cue', 'xi_Faceless']:
            self.assertFalse(sync.instrumental_title(title), title)


if __name__ == '__main__':
    unittest.main(verbosity=2)
