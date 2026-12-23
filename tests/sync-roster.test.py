#!/usr/bin/env python3
"""Unit tests for scripts/sync-roster.py (stdlib-only)."""
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "sync-roster.py"


def build_synthetic_ods(path: Path):
    content_xml = """<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:spreadsheet>
    <table:table table:name="Roster">
      <table:table-header-rows>
        <table:table-row>
          <table:table-cell><text:p>#</text:p></table:table-cell>
          <table:table-cell><text:p>Name</text:p></table:table-cell>
          <table:table-cell><text:p>Aka</text:p></table:table-cell>
          <table:table-cell><text:p>Active Model</text:p></table:table-cell>
          <table:table-cell><text:p>Level</text:p></table:table-cell>
          <table:table-cell><text:p>Mind</text:p></table:table-cell>
          <table:table-cell><text:p>Model Options</text:p></table:table-cell>
          <table:table-cell><text:p>Role</text:p></table:table-cell>
          <table:table-cell><text:p>Job</text:p></table:table-cell>
          <table:table-cell><text:p>Room</text:p></table:table-cell>
          <table:table-cell><text:p>Status</text:p></table:table-cell>
          <table:table-cell><text:p>Hermes ID</text:p></table:table-cell>
        </table:table-row>
      </table:table-header-rows>
      <table:table-row>
        <table:table-cell><text:p>4</text:p></table:table-cell>
        <table:table-cell><text:p>Cue</text:p></table:table-cell>
        <table:table-cell><text:p>cue</text:p></table:table-cell>
        <table:table-cell><text:p>Opus 5.5</text:p></table:table-cell>
        <table:table-cell><text:p>5</text:p></table:table-cell>
        <table:table-cell><text:p>O</text:p></table:table-cell>
        <table:table-cell><text:p>Opus 5.5</text:p></table:table-cell>
        <table:table-cell><text:p>Writer</text:p></table:table-cell>
        <table:table-cell><text:p>Writes</text:p></table:table-cell>
        <table:table-cell><text:p>The Booth</text:p></table:table-cell>
        <table:table-cell><text:p>Active</text:p></table:table-cell>
        <table:table-cell><text:p>cue</text:p></table:table-cell>
      </table:table-row>
      <table:table-row>
        <table:table-cell><text:p>2</text:p></table:table-cell>
        <table:table-cell><text:p>Switchboard</text:p></table:table-cell>
        <table:table-cell><text:p>sb</text:p></table:table-cell>
        <table:table-cell><text:p>GPT Astra 6.3</text:p></table:table-cell>
        <table:table-cell><text:p>5</text:p></table:table-cell>
        <table:table-cell><text:p>A O G</text:p></table:table-cell>
        <table:table-cell><text:p>Astra 6.3</text:p></table:table-cell>
        <table:table-cell><text:p>Ops</text:p></table:table-cell>
        <table:table-cell><text:p>Runs ops</text:p></table:table-cell>
        <table:table-cell><text:p>The Lab</text:p></table:table-cell>
        <table:table-cell><text:p>Active</text:p></table:table-cell>
        <table:table-cell><text:p>default</text:p></table:table-cell>
      </table:table-row>
    </table:table>
    <table:table table:name="Model Options">
      <table:table-row>
        <table:table-cell><text:p>Switchboard</text:p></table:table-cell>
        <table:table-cell><text:p>Astra 6.3</text:p></table:table-cell>
        <table:table-cell><text:p>Opus 5.5</text:p></table:table-cell>
      </table:table-row>
    </table:table>
  </office:spreadsheet></office:body>
</office:document-content>"""
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("content.xml", content_xml)


def build_ods_from_rows(path: Path, headers, rows):
    def render_row(cells):
        inner = "".join(
            f"<table:table-cell><text:p>{escape(str(c))}</text:p></table:table-cell>"
            for c in cells
        )
        return f"<table:table-row>{inner}</table:table-row>"

    header_xml = render_row(headers)
    rows_xml = "\n      ".join(render_row(r) for r in rows)
    content_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:spreadsheet>
    <table:table table:name="Roster">
      <table:table-header-rows>
        {header_xml}
      </table:table-header-rows>
      {rows_xml}
    </table:table>
  </office:spreadsheet></office:body>
</office:document-content>"""
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("content.xml", content_xml)


class SyncRosterTests(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run([sys.executable, "-B", str(SCRIPT), *args], capture_output=True, text=True)

    def test_dry_run_writes_nothing(self):
        with tempfile.TemporaryDirectory() as td:
            tdp = Path(td)
            export = tdp / "export.json"
            out_dir = tdp / "out"
            export.write_text(json.dumps({
                "format": "s2g-roster-on-deck-v1",
                "exportedAt": "2026-12-19T15:00:00Z",
                "onDeck": [{"id": "switchboard", "name": "Switchboard", "room": "The Lab", "level": 5, "minds": ["A", "O", "G"], "activeModel": "Opus 5.5", "onDash": True}],
                "allSeats": [{"id": "switchboard", "name": "Switchboard", "room": "The Lab", "level": 5, "minds": ["A", "O", "G"], "activeModel": "Opus 5.5", "onDash": True}],
            }), encoding="utf-8")
            res = self.run_cli("--from-export", str(export), "--out-dir", str(out_dir))
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("Dry run only", res.stdout)
            self.assertFalse(out_dir.exists())

    def test_write_from_export_creates_json_and_md(self):
        with tempfile.TemporaryDirectory() as td:
            tdp = Path(td)
            export = tdp / "export.json"
            out_dir = tdp / "out"
            export.write_text(json.dumps({
                "format": "s2g-roster-on-deck-v1",
                "exportedAt": "2026-12-19T15:00:00Z",
                "onDeck": [{"id": "switchboard", "name": "Switchboard", "room": "The Lab", "level": 5, "minds": ["A", "O", "G"], "activeModel": "Opus 5.5", "onDash": True}],
                "allSeats": [
                    {"id": "switchboard", "name": "Switchboard", "room": "The Lab", "level": 5, "minds": ["A", "O", "G"], "activeModel": "Opus 5.5", "onDash": True},
                    {"id": "radar", "name": "Radar", "room": "Guest", "status": "Benched", "level": 2, "minds": ["Custom"], "activeModel": "OpenRouter Auto", "onDash": False},
                ],
            }), encoding="utf-8")
            res = self.run_cli("--from-export", str(export), "--out-dir", str(out_dir), "--write")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertTrue((out_dir / "on-deck.json").exists())
            md = (out_dir / "on-deck.md").read_text(encoding="utf-8")
            self.assertIn("| Switchboard | The Lab | L5 | A O G | Opus 5.5 |", md)
            self.assertIn("Radar (Benched, OpenRouter Auto)", md)

    def test_ods_warns_on_mind_mismatch(self):
        with tempfile.TemporaryDirectory() as td:
            tdp = Path(td)
            ods = tdp / "roster.ods"
            build_synthetic_ods(ods)
            out_dir = tdp / "out"
            res = self.run_cli("--ods", str(ods), "--out-dir", str(out_dir), "--write")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("Mind mismatch: Cue", res.stderr)
            data = json.loads((out_dir / "on-deck.json").read_text(encoding="utf-8"))
            sb = next(s for s in data["allSeats"] if s["name"] == "Switchboard")
            self.assertEqual(sb["modelOptions"], ["GPT Astra 6.3", "Opus 5.5"])

    def test_writer_mind_ignores_export_label_and_name_guess(self):
        with tempfile.TemporaryDirectory() as td:
            tdp = Path(td)
            export = tdp / "export.json"
            out_dir = tdp / "out"
            def seat(i, name, mind, model, label):
                return {"id": i, "name": name, "room": "Booth", "level": 5, "minds": [mind], "activeModel": model, "activeModelMind": label, "onDash": True}
            export.write_text(json.dumps({"format": "s2g-roster-on-deck-v1", "allSeats": [
                seat("cue", "Cue", "A", "DeepSeek V4.1 Flash", "A"),
                seat("mischief", "MisChief", "O", "DeepSeek Sol", "O"),
                seat("cold-read-writer", "Cold Read", "G", "Gemini Neon", "O"),
            ]}), encoding="utf-8")
            res = self.run_cli("--from-export", str(export), "--out-dir", str(out_dir), "--write")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("Mind mismatch: Cue", res.stderr)
            self.assertIn("Mind mismatch: MisChief", res.stderr)
            self.assertNotIn("Mind mismatch: Cold Read", res.stderr)
            data = json.loads((out_dir / "on-deck.json").read_text(encoding="utf-8"))
            self.assertEqual([(s["activeModel"], s["activeModelMind"]) for s in data["onDeck"]], [(None, None), (None, None), ("Gemini Neon", "G")])

    def assert_writer_refused(self, args, out_dir, name, model, pin):
        res = self.run_cli(*args, "--out-dir", str(out_dir), "--write")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn(f"Mind mismatch: {name} (INVALID WRITER): pinned to Mind {pin}", res.stderr)
        data = json.loads((out_dir / "on-deck.json").read_text(encoding="utf-8"))
        for s in data["allSeats"] + data["onDeck"]:
            self.assertEqual((s["activeModel"], s["activeModelMind"], s["minds"], s["writerGuard"]), (None, None, [pin], True))
            self.assertEqual(s["invalidAssignment"]["model"], model)
        md = (out_dir / "on-deck.md").read_text(encoding="utf-8")
        self.assertIn("INVALID", md)
        self.assertNotIn(f"| {model} |", md)

    # A file that allows the wrong Mind for a writer, with every way of naming the writer.
    WRITERS = {
        "A": [("cue", "Cue", ""), ("seat-4", "CUE", ""), ("x", "Someone", " Cue "), ("Cue", "", "")],
        "O": [("mischief", "MisChief", "misc"), ("x", "Mis-Chief", ""), ("x", "Someone", "MISC"), ("MISCHIEF", "", "")],
        "G": [("cold-read-writer", "Cold Read", ""), ("x", "cold read / WRITER", ""), ("cold-read", "Cold Read", "Cold · R"), ("Cold_Read_Writer", "", "")],
    }
    BAD = {"A": [("Gemini Neon", "G"), ("Mystery 9", "Custom"), ("Mystery 9", "A"), ("Brain", "A")],
           "O": [("Opus 5.6", "A"), ("Mystery 9", "Custom"), ("Mystery 9", "O"), ("Brain", "O")],
           "G": [("GPT Astra 6.3", "O"), ("Mystery 9", "Custom"), ("Mystery 9", "G"), ("Brain", "G")]}

    def test_export_cannot_widen_a_writers_minds(self):
        for pin, names in self.WRITERS.items():
            for sid, name, aka in names:
                for model, mind in self.BAD[pin]:
                    for with_deck in (True, False):
                        with self.subTest(id=sid, name=name, aka=aka, model=model, mind=mind, onDeck=with_deck), tempfile.TemporaryDirectory() as td:
                            seat = {"id": sid, "name": name, "aka": aka, "minds": [mind], "activeModel": model, "activeModelMind": mind, "onDash": True}
                            export = Path(td) / "export.json"
                            export.write_text(json.dumps({"format": "s2g-roster-on-deck-v1", "allSeats": [seat], **({"onDeck": [seat]} if with_deck else {})}), encoding="utf-8")
                            self.assert_writer_refused(["--from-export", str(export)], Path(td) / "out", name or sid, model, pin)

    def test_ods_cannot_widen_a_writers_minds(self):
        headers = ["#", "Name", "Aka", "Active Model", "Level", "Mind", "Model Options", "Role", "Job", "Room", "Status", "Hermes ID"]
        for pin, names in {"A": [("Cue", "cue"), ("C u e", "x"), ("Someone", "CUE")], "O": [("MisChief", "misc"), ("Mis Chief", "x"), ("Someone", "Misc")],
                           "G": [("Cold Read · writer", "cold · r"), ("Cold Read Writer", "x"), ("Cold Read", "cold r")]}.items():
            for name, aka in names:
                for model, mind in self.BAD[pin]:
                    with self.subTest(name=name, aka=aka, model=model, mind=mind), tempfile.TemporaryDirectory() as td:
                        ods = Path(td) / "roster.ods"
                        build_ods_from_rows(ods, headers, [["4", name, aka, model, "5", mind, model, "Writer", "Writes", "Booth", "Core", "x"]])
                        self.assert_writer_refused(["--ods", str(ods)], Path(td) / "out", name, model, pin)

    FIELDS = ["id", "name", "aka", "initials", "hermesId", "formerly", "credit"]
    HEADERS = {"id": "Id", "name": "Name", "aka": "Aka", "initials": "Initials", "hermesId": "Hermes ID", "formerly": "Formerly", "credit": "Credit"}

    def import_seats(self, kind, seats, deck=None):
        """Import seats (dicts) as an export or a workbook. Returns (stderr, data)."""
        with tempfile.TemporaryDirectory() as td:
            src, out = Path(td) / f"in.{kind}", Path(td) / "out"
            if kind == "json":
                src.write_text(json.dumps({"format": "s2g-roster-on-deck-v1", "allSeats": [{"onDash": True, **s} for s in seats],
                                           **({} if deck is None else {"onDeck": deck})}), encoding="utf-8")
            else:
                extra = [f for f in self.FIELDS if f != "name"]
                headers = ["#", "Name", *[self.HEADERS[f] for f in extra], "Active Model", "Level", "Mind", "Model Options", "Role", "Job", "Room", "Status"]
                build_ods_from_rows(src, headers, [[str(i + 1), s.get("name", ""), *[s.get(f, "") for f in extra], s.get("activeModel", ""), "5",
                                                    " ".join(s.get("minds", [])), "", s.get("role", ""), "", "Booth", "Core"] for i, s in enumerate(seats)])
            res = self.run_cli("--from-export" if kind == "json" else "--ods", str(src), "--out-dir", str(out), "--write")
            self.assertEqual(res.returncode, 0, res.stderr)
            return res.stderr, json.loads((out / "on-deck.json").read_text(encoding="utf-8"))

    def board_seats(self):
        """The seats and identity fields as JavaScript reads them, to compare with what the importer reads."""
        res = subprocess.run(["node", "-e", "const M=require(process.argv[1]);console.log(JSON.stringify([M.IDENTITY_FIELDS,M.DEFAULT_SEATS]))",
                              str(ROOT / "roster" / "roster-model.js")], capture_output=True, text=True, check=True)
        return json.loads(res.stdout)

    def test_every_writer_is_found_by_every_identifier(self):
        fields, seats = self.board_seats()
        self.assertEqual(fields, self.FIELDS)
        writers = [s for s in seats if s.get("writerGuard")]
        self.assertEqual(len(writers), 3)
        bad = {"A": "GPT Astra 6.3", "O": "Opus 5.6", "G": "Opus 5.6"}
        tried = 0
        for w in writers:
            pin = w["minds"][0]
            for f in fields:
                if not w.get(f) or w[f] == "—":
                    continue
                for kind in ("json", "ods"):
                    for model, valid in ((bad[pin], False), (w["activeModel"], True)):
                        with self.subTest(writer=w["id"], field=f, kind=kind, model=model):
                            tried += 1
                            err, data = self.import_seats(kind, [{"name": "Someone", f: w[f], "activeModel": model, "minds": ["A", "O", "G"]}])
                            [s] = data["allSeats"]
                            self.assertEqual((s["minds"], s["writerGuard"], s["activeModel"]), ([pin], True, model if valid else None))
                            self.assertEqual("INVALID WRITER" in err, not valid)
                            if f != "name":
                                self.assertIn(f"matched to {w['id']}", err)
        self.assertGreaterEqual(tried, 3 * 4 * 4)

    def test_sealed_hermes_id_under_the_challengers_name(self):
        for kind in ("json", "ods"):
            with self.subTest(kind=kind):
                err, data = self.import_seats(kind, [{"name": "Cold Read", "role": "Writer", "hermesId": "agy (sealed)", "activeModel": "Opus 5.6", "minds": ["A"]}])
                self.assertIn("Cold Read (INVALID WRITER): pinned to Mind G", err)
                [s] = data["onDeck"]
                self.assertEqual((s["activeModel"], s["minds"], s["writerGuard"]), (None, ["G"], True))

    def test_ordinary_seats_import_as_themselves(self):
        seats = [{"id": s["id"], "name": s["name"], "aka": s["aka"], "hermesId": s["hermesId"], "formerly": s["formerly"], "role": s["role"],
                  "activeModel": s["activeModel"], "minds": s["minds"]} for s in self.board_seats()[1] if not s.get("writerGuard") and s["minds"] and s["id"] != "scatta"]
        self.assertIn("agy", [s["hermesId"] for s in seats])
        for kind in ("json", "ods"):
            with self.subTest(kind=kind):
                err, data = self.import_seats(kind, seats)
                self.assertNotIn("Writer", err)
                self.assertNotIn("WRITER", err)
                self.assertEqual([s["name"] for s in data["allSeats"] if s.get("writerGuard") or not s["activeModel"]], [])

    def test_unknown_conflicting_and_repeated_writers_are_refused(self):
        cue = {"name": "Cue", "hermesId": "cue", "activeModel": "Opus 5.6", "minds": ["A"]}
        for kind in ("json", "ods"):
            with self.subTest(kind=kind, case="unknown"):
                err, data = self.import_seats(kind, [{"name": "Quill", "role": "Ghost writer", "hermesId": "quill", "activeModel": "Opus 5.6", "minds": ["A"]}])
                self.assertIn("Quill (INVALID WRITER): it says it is a writer but matches no writer on the board", err)
                self.assertEqual((data["onDeck"], data["allSeats"][0]["activeModel"]), ([], None))
            with self.subTest(kind=kind, case="two writers in one row"):
                err, data = self.import_seats(kind, [{**cue, "hermesId": "mischief"}])
                self.assertIn("matches more than one writer", err)
                self.assertIsNone(data["onDeck"][0]["activeModel"])
            with self.subTest(kind=kind, case="another writer's role"):
                err, data = self.import_seats(kind, [{**cue, "role": "Blind writer · O"}])
                self.assertIn("matches more than one writer", err)
            with self.subTest(kind=kind, case="two rows, one writer"):
                err, data = self.import_seats(kind, [cue, {"name": "Someone", "hermesId": "CUE", "activeModel": "Opus 5.6", "minds": ["A"]}])
                self.assertIn("2 seats claim to be cue", err)
                self.assertEqual([(s["activeModel"], s["writerGuard"]) for s in data["onDeck"]], [(None, True)] * 2)

    def test_deck_list_cannot_hide_a_writer(self):
        sealed = {"id": "x", "name": "Someone", "hermesId": "agy (sealed)", "activeModel": "Opus 5.6", "minds": ["A"]}
        plain = {"id": "x", "name": "Someone", "activeModel": "Opus 5.6", "minds": ["A"], "onDash": True}
        err, data = self.import_seats("json", [sealed], [plain])
        self.assertEqual([(s["activeModel"], s["minds"], s["writerGuard"]) for s in data["onDeck"]], [(None, ["G"], True)])
        _, data = self.import_seats("json", [{**plain, "role": "Writer"}], [plain])
        self.assertEqual(data["onDeck"], [])
        cue = {"id": "cue", "name": "Cue", "activeModel": "Opus 5.6", "minds": ["A"]}
        err, data = self.import_seats("json", [cue], [{**cue, "activeModel": "Sonnet 5.6"}])
        self.assertIn("the deck list and the full list disagree about cue", err)
        self.assertIsNone(data["onDeck"][0]["activeModel"])
        err, data = self.import_seats("json", [cue], [cue])
        self.assertEqual((err, data["onDeck"][0]["activeModel"]), ("", "Opus 5.6"))

    def test_a_new_writer_field_must_be_classified(self):
        text = (ROOT / "roster" / "roster-model.js").read_text(encoding="utf-8")
        old = 'hermesId: "agy (sealed)",'
        self.assertEqual(text.count(old), 1)
        with tempfile.TemporaryDirectory() as td:
            for d in ("roster", "scripts"):
                (Path(td) / d).mkdir()
            script = Path(td) / "scripts" / "sync-roster.py"
            script.write_text(SCRIPT.read_text(encoding="utf-8"), encoding="utf-8")
            export = Path(td) / "in.json"
            export.write_text(json.dumps({"format": "s2g-roster-on-deck-v1", "allSeats": [
                {"id": "x", "name": "Someone", "badge": "G-7", "activeModel": "Opus 5.6", "minds": ["A"], "onDash": True}]}), encoding="utf-8")
            model = Path(td) / "roster" / "roster-model.js"
            run = lambda: subprocess.run([sys.executable, str(script), "--from-export", str(export)], capture_output=True, text=True)
            text = text.replace(old, old + ' badge: "G-7",')
            model.write_text(text, encoding="utf-8")
            res = run()
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("badge", res.stderr)
            model.write_text(text.replace('"formerly", "credit"]', '"formerly", "credit", "badge"]'), encoding="utf-8")
            res = run()
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("Someone (INVALID WRITER): pinned to Mind G", res.stderr)

    def test_valid_writers_pass_and_the_challenger_is_not_a_writer(self):
        with tempfile.TemporaryDirectory() as td:
            export, out_dir = Path(td) / "export.json", Path(td) / "out"
            seats = [("cue", "Cue", "cue", "A", "opus 5.6"), ("mischief", "MisChief", "misc", "O", "Sol 6.2"), ("cold-read-writer", "Cold Read · writer", "cold · r", "G", "Gemini Helium"),
                     ("cold-read", "Cold Read", "cold", "O", "GPT Astra 6.3")]
            export.write_text(json.dumps({"format": "s2g-roster-on-deck-v1", "allSeats": [
                {"id": i, "name": n, "aka": a, "minds": [m], "activeModel": model, "onDash": True} for i, n, a, m, model in seats]}), encoding="utf-8")
            res = self.run_cli("--from-export", str(export), "--out-dir", str(out_dir), "--write")
            self.assertEqual((res.returncode, res.stderr), (0, ""))
            data = json.loads((out_dir / "on-deck.json").read_text(encoding="utf-8"))
            self.assertEqual([s["activeModel"] for s in data["onDeck"]], ["Opus 5.6", "GPT Sol 6.2", "Gemini Helium", "GPT Astra 6.3"])

    def test_deck_writer_the_full_list_does_not_back(self):
        """A writer in the deck list that the full list omits, or doesn't mark on deck, is reported and kept off."""
        cue = {"id": "cue", "name": "Cue", "minds": ["A"], "activeModel": "Opus 5.6", "onDash": True}
        jig = {"id": "jig", "name": "Jig", "minds": ["A"], "activeModel": "Opus 5.6", "onDash": True}
        unmarked = {k: v for k, v in cue.items() if k != "onDash"}
        cases = [([jig], "missing from the full list"), ([jig, {**cue, "onDash": False}], "doesn't mark it on deck"),
                 ([jig, unmarked], "doesn't mark it on deck"), ([jig, cue], None)]
        with tempfile.TemporaryDirectory() as td:
            export, out_dir = Path(td) / "export.json", Path(td) / "out"
            for all_seats, why in cases:
                for deck_cue in (cue, {"name": "CUE", "activeModel": "Opus 5.6"}):
                    export.write_text(json.dumps({"format": "s2g-roster-on-deck-v1", "allSeats": all_seats, "onDeck": [jig, deck_cue]}), encoding="utf-8")
                    res = self.run_cli("--from-export", str(export), "--out-dir", str(out_dir), "--write")
                    self.assertEqual(res.returncode, 0, res.stderr)
                    names = [s["name"].lower() for s in json.loads((out_dir / "on-deck.json").read_text(encoding="utf-8"))["onDeck"]]
                    if why:
                        self.assertEqual(res.stderr.count("Kept off deck"), 1, res.stderr)
                        self.assertIn(why, res.stderr)
                        self.assertEqual(names, ["jig"])
                    else:
                        self.assertEqual((res.stderr, names), ("", ["jig", "cue"]))

    def test_refuses_write_inside_repo(self):
        with tempfile.TemporaryDirectory() as td:
            export = Path(td) / "export.json"
            export.write_text(json.dumps({
                "format": "s2g-roster-on-deck-v1",
                "allSeats": [],
            }), encoding="utf-8")
            res = self.run_cli("--from-export", str(export), "--out-dir", str(ROOT / "roster-tmp"), "--write")
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("Refusing to write", res.stderr)

    def test_new_14_col_20_seat_workbook(self):
        headers = [
            "#", "Name", "Aka", "Active Model", "Level", "Mind", "Model Options",
            "Role", "Job", "Room", "Status", "Hermes ID", "Formerly", "Notes",
        ]
        rows = [
            ["1", "ScattaBrain", "Scatta", "Brain", "", "", "", "Owner", "Calls the shots", "All", "Owner", "(human)", "", ""],
            ["2", "Switchboard", "sb", "Opus 5.5", "5", "A O G", "Opus 5.5", "Coordinator", "Routes tasks", "Control", "Core", "default", "", ""],
            ["3", "Talkback", "tb", "Opus 5.5", "5", "A O G", "Opus 5.5", "Producer", "Guides sessions", "Booth", "Core", "talkback", "", ""],
            ["4", "Cue", "cue", "Opus 5.5", "5", "A", "Opus 5.5", "Writer", "Drafts hooks", "Booth", "Core", "cue", "", ""],
            ["5", "MisChief", "mc", "GPT Astra 6.3", "5", "O", "Astra 6.3", "Writer", "Drafts verses", "Booth", "Core", "mischief", "", ""],
            ["6", "Cold Read · writer", "cw", "Gemini Neon", "4", "G", "Gemini Neon", "Writer", "Cold reads drafts", "Booth", "core", "cold-read-writer", "", ""],
            ["7", "Receipts", "rc", "Gemini Neon", "4", "G A", "Gemini Neon", "Research", "Checks facts", "Records", "Core", "receipts", "", ""],
            ["8", "Ledger", "lg", "Sonnet 5.5", "4", "A G", "Sonnet 5.5", "Records", "Files notes", "Records", "Core", "ledger", "", ""],
            ["9", "Jig", "jg", "GPT Astra 6.3", "5", "O A", "Astra 6.3", "Builder", "Builds tools", "Lab", "Core", "jig", "", ""],
            ["10", "Tripwire", "tw", "Sonnet 5.5", "4", "A O", "Sonnet 5.5", "QA", "Tests builds", "Lab", "Core", "tripwire", "", ""],
            ["11", "Fader", "fd", "Sonnet 5.5", "3", "A", "Sonnet 5.5", "Mix", "Balances levels", "Booth", "On call", "(role card)", "", ""],
            ["12", "Sightline", "sl", "Gemini Neon", "3", "G", "Gemini Neon", "Visuals", "Checks layout", "Lab", "On call", "(role card)", "", ""],
            ["13", "Patchbay", "pb", "GPT Sol 6.2", "3", "O", "Sol 6.2", "Wiring", "Maps routes", "Lab", "Hold", "(role card)", "", ""],
            ["14", "Vault", "vt", "Sonnet 5.5", "3", "A", "Sonnet 5.5", "Archive", "Stores logs", "Records", "Hold", "(role card)", "", ""],
            ["15", "Needle", "nd", "Gemini Neon", "4", "G", "Gemini Neon", "Audio", "Listens closely", "Booth", "On call", "needle", "", ""],
            ["16", "Bench One", "b1", "GPT Sol 6.2", "3", "O", "Sol 6.2", "Support", "Stands by", "Guest", "Hold", "bench-one", "", ""],
            ["17", "Radar", "rd", "OpenRouter Auto", "2", "Custom", "OpenRouter Auto", "Scout", "Scans updates", "Guest", "Benched", "radar", "", ""],
            ["18", "Backup", "bk", "GPT Terra 6.1", "2", "O", "Terra 6.1", "Reserve", "Keeps warm", "Guest", "benched", "backup", "", ""],
            ["19", "Roadie A", "ra", "GPT Terra 6.1", "1", "O", "Terra 6.1", "Helper", "Carries gear", "All", "Active", "(setting)", "", ""],
            ["20", "Roadie B", "rb", "Haiku 5", "1", "A", "Haiku 5", "Helper", "Runs errands", "All", "Active", "(setting)", "", ""],
        ]
        with tempfile.TemporaryDirectory() as td:
            tdp = Path(td)
            ods = tdp / "roster-14col.ods"
            out_dir = tdp / "out"
            build_ods_from_rows(ods, headers, rows)
            res = self.run_cli("--ods", str(ods), "--out-dir", str(out_dir), "--write")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("Seats: 20 total, 9 on deck", res.stdout)
            data = json.loads((out_dir / "on-deck.json").read_text(encoding="utf-8"))
            self.assertEqual(len(data["allSeats"]), 20)
            self.assertEqual(len(data["onDeck"]), 9)
            by_id = {s["id"]: s for s in data["allSeats"]}
            self.assertIn("cold-read-writer", by_id)
            self.assertTrue(by_id["cold-read-writer"]["onDash"])
            self.assertTrue(by_id["cold-read-writer"]["writerGuard"])
            self.assertTrue(by_id["cue"]["writerGuard"])
            self.assertTrue(by_id["mischief"]["writerGuard"])
            self.assertFalse(by_id["switchboard"]["writerGuard"])
            for rid in ("fader", "sightline", "patchbay", "vault"):
                self.assertTrue(by_id[rid]["roleCard"])
                self.assertFalse(by_id[rid]["onDash"])
            for oid in ("bench-one", "radar", "backup", "roadie-a", "roadie-b"):
                self.assertFalse(by_id[oid]["onDash"])
            self.assertTrue(by_id["roadie-a"]["helper"])
            md = (out_dir / "on-deck.md").read_text(encoding="utf-8")
            self.assertIn("Fader (On call, Sonnet 5.5)", md)
            self.assertIn("Bench One (Hold, GPT Sol 6.2)", md)
            self.assertIn("Backup (Benched, GPT Terra 6.1)", md)
            self.assertIn("Roadie A (Helper, GPT Terra 6.1)", md)

    def test_legacy_rank_column_workbook(self):
        headers = [
            "#", "Name", "Aka", "Active Model", "Level", "Mind", "Model Options",
            "Role", "Job", "Room", "Status", "Rank", "Hermes ID", "Formerly", "Notes",
        ]
        rows = [
            ["1", "ScattaBrain", "Scatta", "Brain", "", "", "", "Owner", "Calls the shots", "All", "Active", "0", "(human)", "", ""],
            ["2", "Switchboard", "sb", "GPT Astra 6.3", "5", "A O G", "Astra 6.3", "Ops", "Runs ops", "The Lab", "Active", "1", "default", "", ""],
            ["3", "Roadie A", "ra", "GPT Terra 6.1", "1", "O", "Terra 6.1", "Helper", "Carries gear", "All", "Active", "9", "(setting)", "", ""],
            ["4", "Radar", "rd", "OpenRouter Auto", "2", "Custom", "OpenRouter Auto", "Scout", "Scans updates", "Guest", "Benched", "10", "radar", "", ""],
        ]
        with tempfile.TemporaryDirectory() as td:
            tdp = Path(td)
            ods = tdp / "roster-legacy.ods"
            out_dir = tdp / "out"
            build_ods_from_rows(ods, headers, rows)
            res = self.run_cli("--ods", str(ods), "--out-dir", str(out_dir), "--write")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("Seats: 4 total, 1 on deck", res.stdout)
            data = json.loads((out_dir / "on-deck.json").read_text(encoding="utf-8"))
            by_id = {s["id"]: s for s in data["allSeats"]}
            self.assertEqual(by_id["switchboard"]["hermesId"], "default")
            self.assertTrue(by_id["switchboard"]["onDash"])
            self.assertEqual(by_id["scatta"]["hermesId"], "(human)")
            self.assertFalse(by_id["scatta"]["onDash"])
            self.assertEqual(by_id["roadie-a"]["hermesId"], "(setting)")
            self.assertTrue(by_id["roadie-a"]["helper"])
            self.assertFalse(by_id["roadie-a"]["onDash"])
            self.assertEqual(by_id["radar"]["hermesId"], "radar")
            self.assertFalse(by_id["radar"]["onDash"])


if __name__ == "__main__":
    unittest.main()
