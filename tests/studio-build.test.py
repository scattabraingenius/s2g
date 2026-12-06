"""Studio Board index builder: song joins, newer Suno takes, and no Studio file paths in the public output."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("studio_build", Path(__file__).resolve().parents[1] / "studio" / "build_studio.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)

T1, T2, T3 = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"


class StudioBuildTest(unittest.TestCase):
    def build(self, songs, takes, catalog):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "songs.js").write_text('window.ALBUM_BUILT = "2026-10-29T15:40-04:00";\nwindow.ALBUM_SONGS = ' + json.dumps(songs) + ";\n", encoding="utf-8")
            (root / "tracks.js").write_text('window.ALBUM_BUILT = "2026-10-29T15:40-04:00";\nwindow.ALBUM_SONGS = ' + json.dumps(takes) + ";\n", encoding="utf-8")
            (root / "catalog.json").write_text(json.dumps(catalog), encoding="utf-8")
            return builder.build(root / "songs.js", root / "tracks.js", root / "catalog.json")

    def test_clean_title(self):
        self.assertEqual(builder.clean_title("Faceless v05_cue-10-08"), "Faceless")
        self.assertEqual(builder.clean_title("Dearly Beloved.iC2.1"), "Dearly Beloved")
        self.assertEqual(builder.clean_title("Fallen Petals v5 (Backing Vocals)"), "Fallen Petals")
        self.assertEqual(builder.clean_title("Two People to Mourn - Cue"), "Two People to Mourn")
        self.assertEqual(builder.tkey("Me Though Thought"), "thewakeofhellsbirth")

    def test_i_prefix_and_take_codes(self):
        # i_ marks an instrumental (approved 2026-11-30); the prefix and one-letter arrangement tag leave the song title
        self.assertEqual(builder.clean_title("i_Faceless_A v7_cue"), "Faceless")
        self.assertEqual(builder.clean_title("i_One of One_A v2_cue"), "One of One")
        self.assertEqual(builder.clean_title("i_BP01 - Beneath the Stone"), "BP01 - Beneath the Stone")
        self.assertEqual(builder.clean_title("i_Fixture v3_inst"), "Fixture")
        self.assertEqual(builder.clean_title("Fixture v3_inst"), "Fixture")
        # a Suno take code names the recording, not the song
        self.assertEqual(builder.clean_title("The 101_C1B v1_cue"), "The 101")
        self.assertEqual(builder.clean_title("Faceless_C7D v7_cue"), "Faceless")
        self.assertEqual(builder.clean_title("Plan_B v1_cue"), "Plan_B", "a one-letter tag only goes under i_")
        self.assertEqual(builder.clean_title("i_Plan_B"), "Plan_B", "no version: a real trailing one-letter word stays")
        self.assertEqual(builder.clean_title("I_Plan_B"), "Plan_B")
        self.assertEqual(builder.clean_title("i_Plan_B v1_cue"), "Plan")
        self.assertEqual(builder.clean_title("i_Dearly Beloved.iC2.1"), "Dearly Beloved")
        self.assertTrue(builder.take_coded("i_Faceless_A v7_cue") and builder.take_coded("Faceless_C7D v7_cue"))
        self.assertFalse(builder.take_coded("Faceless v7_cue") or builder.take_coded("Plan_B v1_cue"))

    def test_instrumental_tag(self):
        self.assertEqual(builder.clean_title("Edge On v2_cue (Instrumental) B ext"), "Edge On")
        self.assertEqual(builder.clean_title("Love is Blind v3_cue (Instrumental) B ext2"), "Love is Blind")
        self.assertEqual(builder.clean_title("Me, Though Thought (Instrumental) A ext"), "Me, Though Thought")
        self.assertTrue(builder.take_coded("Faceless v7_cue (Instrumental)"))
        self.assertFalse(builder.instrumental_title("Fallen Petals v5 (Backing Vocals)"))
        self.assertEqual(builder.clip_mode({"title": "Edge On v2_cue (Instrumental)", "mode": "Vocal / unspecified"}), "Instrumental (title)")
        self.assertEqual(builder.clip_mode({"title": "i_Edge On_A v2_cue", "mode": "Instrumental requested"}), "Instrumental requested")
        self.assertEqual(builder.clip_mode({"title": "Edge On v2_cue", "mode": "Vocal / unspecified"}), "Vocal / unspecified")
        # an i_ clip joins its song even when an older catalog grouped it under its own "i_..." song
        catalog = {"songs": [{"id": "faceless", "title": "Faceless", "file_ids": [], "clip_ids": [T1], "home": None, "status": "", "location": "suno", "suggestions": []},
                             {"id": "ifacelessav7cue", "title": "i_Faceless_A", "file_ids": [], "clip_ids": [T2], "home": None, "status": "", "location": "suno", "suggestions": []}],
                   "clips": [{"id": T1, "title": "Faceless v7_cue", "base_title": "Faceless", "trashed": False},
                             {"id": T2, "title": "i_Faceless_A v7_cue", "base_title": "i_Faceless_A", "trashed": False}]}
        data = self.build([], [], catalog)
        self.assertEqual({c["id"]: c["song"] for c in data["clips"]}, {T1: "faceless", T2: "faceless"})

    def test_archive_songs_without_an_active_take(self):
        songs = [{"slug": "written", "title": "Written", "versions": []}]
        takes = [{"slug": T1, "title": "Live v1_cue", "baseTitle": "Live", "versions": [{}]}]
        catalog = {"songs": [
            {"id": "live", "title": "Live", "file_ids": [], "clip_ids": [T1], "home": None, "status": "", "location": "suno", "suggestions": []},
            {"id": "gone", "title": "Gone", "file_ids": [], "clip_ids": [T2], "home": None, "status": "", "location": "suno", "suggestions": []},
            {"id": "empty", "title": "Empty", "file_ids": [], "clip_ids": [], "home": None, "status": "", "location": "suno", "suggestions": []},
            {"id": "written", "title": "Written", "file_ids": [], "clip_ids": [], "home": None, "status": "", "location": "local", "suggestions": []}],
            "clips": [{"id": T1, "title": "Live v1_cue", "base_title": "Live", "trashed": True},
                      {"id": T3, "title": "Live v2_cue", "base_title": "Live", "trashed": False},
                      {"id": T2, "title": "Gone v1_cue", "base_title": "Gone", "trashed": True}]}
        by = {s["key"]: s for s in self.build(songs, takes, catalog)["songs"]}
        self.assertEqual((by["live"]["archived"], by["live"]["activeTakes"]), ("", 1), "one active take keeps the song")
        self.assertEqual((by["gone"]["archived"], by["gone"]["activeTakes"]), ("trashed", 0), "every take trashed")
        self.assertEqual(by["empty"]["archived"], "empty", "a catalog entry with no takes and nothing written")
        self.assertEqual(by["written"]["archived"], "", "a written song with no take yet stays")
        self.assertEqual(len(by), 4, "archiving deletes nothing")

    def test_a_deleted_board_take_builds_only_when_the_sync_archived_it(self):
        catalog = {"songs": [{"id": "song", "title": "Song", "file_ids": [], "clip_ids": [T1, T2], "home": None, "status": "", "location": "suno", "suggestions": []}],
                   "clips": [{"id": T1, "title": "Song v1_cue", "base_title": "Song", "trashed": True, "deleted": True},
                             {"id": T2, "title": "Song v2_cue", "base_title": "Song", "trashed": False}]}
        take = lambda tid, **v: {"slug": tid, "title": "Song v1_cue", "baseTitle": "Song", "versions": [v]}
        with self.assertRaisesRegex(ValueError, "removed from the audio board or archived"):
            self.build([], [take(T1), take(T2)], catalog)
        data = self.build([], [take(T1, archived="deleted"), take(T2)], catalog)
        self.assertEqual(data["takeSong"], {T1: "song", T2: "song"}, "the archived take keeps its song, so its ratings keep their take")
        song = next(s for s in data["songs"] if s["key"] == "song")
        self.assertEqual((song["activeTakes"], song["archived"]), (1, ""), "an archived deleted take is not counted active")
        only = self.build([], [take(T1, archived="deleted")], {**catalog, "clips": catalog["clips"][:1]})
        self.assertEqual(next(s for s in only["songs"] if s["key"] == "song")["archived"], "trashed")

    def test_joins_and_privacy(self):
        songs = [{"slug": "clear", "title": "Clear", "versions": []}, {"slug": "carried", "title": "Carried", "versions": []}]
        takes = [{"slug": T1, "title": "Clear v01_cue-10-08", "baseTitle": "Clear", "versions": [{"lyricSlug": "clear"}]}]
        catalog = {"built": "2026-11-07", "songs": [
            {"id": "clear", "title": "Clear", "file_ids": ["file:1"], "clip_ids": [], "home": {"title": "Clear", "path": "01 Songs/Clear/00 Song Home.md", "fields": {"Status": "Unreviewed"}}, "status": "needs_review", "location": "local", "suggestions": []},
            {"id": "carried", "title": "Carried", "file_ids": ["file:2"], "clip_ids": [], "home": None, "status": "needs_review", "location": "local", "suggestions": []},
            {"id": "oneofone", "title": "one of one", "file_ids": [], "clip_ids": [T2, T3], "home": None, "status": "needs_review", "location": "suno", "suggestions": []}],
            "clips": [{"id": T2, "title": "One of One v1_cue", "base_title": "One of One", "trashed": False, "receipt_paths": ["07 Batches/x.json"]},
                      {"id": T3, "title": "One of One v1_cue", "base_title": "One of One", "trashed": True}],
            "files": [{"id": "file:1", "path": "07 Batches/Writing/secret/clear_v01_Cue_lyrics.md"}]}
        data = self.build(songs, takes, catalog)
        by = {s["key"]: s for s in data["songs"]}
        self.assertEqual(by["clear"]["location"], "both", "a board take means the song reached Suno even if the catalog missed it")
        self.assertEqual(by["carried"]["location"], "local")
        self.assertEqual(by["oneofone"]["title"], "One Of One")
        self.assertEqual((by["oneofone"]["newTakes"], by["oneofone"]["trashedTakes"]), (1, 1))
        text = json.dumps(data)
        for private in ("07 Batches", "00 Song Home.md", "receipt_paths", "file:1"):
            self.assertNotIn(private, text)

    def test_same_song_under_two_lyric_slugs(self):
        songs = [{"slug": "me-though-thought", "title": "Me, Though Thought", "versions": []}, {"slug": "the-wake-of-hells-birth", "title": "The Wake of Hell's Birth", "versions": []}]
        data = self.build(songs, [], {"songs": [], "clips": []})
        self.assertEqual(len(data["songs"]), 1)
        self.assertEqual(sorted(data["songs"][0]["lyrics"]), ["me-though-thought", "the-wake-of-hells-birth"])

    def test_legacy_take_joins_only_when_title_and_lyric_agree(self):
        lyrics = [{"slug": "the-draft", "title": "The Draft", "versions": [{"stem": "writing-v1", "lyrics": "Same words"}]}]
        takes = [{"slug": T1, "title": "Draft M3.4", "versions": [{"type": "Vocal", "lyrics": "Same\nwords"}]},
                 {"slug": T2, "title": "Draft v3.1", "versions": [{"type": "Vocal", "lyrics": "Different words"}]}]
        data = self.build(lyrics, takes, {})
        self.assertEqual(data["takeSong"], {T1: "thedraft", T2: "draftv31"})
        self.assertEqual(data["songAliases"], {"draftm34": "thedraft"})
        self.assertEqual(data["takeLyrics"][T1], "writing-v1")

    def test_recorded_words_are_shared_and_keep_their_review_id(self):
        takes = [{"slug": T1, "title": "Song v1_cue", "versions": [{"type": "Vocal", "lyrics": "Some words"}]},
                 {"slug": T2, "title": "Song v1_cue", "versions": [{"type": "Vocal", "lyrics": "Some words"}]},
                 {"slug": T3, "title": "Song v1_cue (Instrumental)", "versions": [{"type": "Vocal", "lyrics": "Style only"}]}]
        data = builder.build_data([], takes, {}, {})
        by_lyric = data["songs"][0]["recordedLyrics"]
        stem, ids = next(iter(by_lyric.items()))
        self.assertEqual(ids, [T1, T2])
        self.assertNotIn("Some words", builder.catalog_script(data))
        self.assertNotIn(T3, data["takeLyrics"])
        writing = [{"slug": "song", "title": "Song", "versions": [{"stem": "studio-v1", "lyrics": "Some words"}]}]
        rebuilt = builder.build_data(writing, takes[1:], {}, {}, data)
        self.assertEqual(rebuilt["takeLyrics"], {T2: stem})

    def test_analysis_export_does_not_create_a_song(self):
        catalog = {"songs": [{"id": "results", "title": "Results", "file_ids": ["file:analysis"]}],
                   "files": [{"id": "file:analysis", "kind": "raw_spellmap"}]}
        self.assertEqual(self.build([], [], catalog)["songs"], [])


if __name__ == "__main__":
    unittest.main()
