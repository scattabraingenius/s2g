#!/usr/bin/env python3
"""Unit tests for scripts/sync-roster.py (stdlib-only)."""
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main()
