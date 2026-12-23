#!/usr/bin/env python3
"""Roster sync helper for agents (stdlib-only, dry-run by default).

Reads either:
  --from-export <s2g-roster-on-deck-YYYY-MM-DD.json>  (exported from /s2g/roster/)
  --ods <Lower Education Roster YYYY-MM-DD.ods>       (parses Roster + Model Options tabs)

Reports seat lineup, active models, and any Mind-vs-model mismatches.
Writes on-deck.json and on-deck.md to --out-dir only when --write is passed.
Refuses to write output files inside the s2g repository unless --allow-repo-write is set.
"""
import argparse
import datetime
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NS = {
    "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
    "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
}
SHORT_ALIASES = {
    "astra 6.3": "GPT Astra 6.3",
    "sol 6.2": "GPT Sol 6.2",
    "terra 6.1": "GPT Terra 6.1",
    "luna 6": "GPT Luna 6",
}
WRITER_GUARD_IDS = {"cue", "mischief", "cold-read-writer"}
STATUS_TAGS = {
    "benched": "Benched",
    "hold": "Hold",
    "on call": "On call",
}


def infer_mind(model_name):
    low = (model_name or "").lower()
    if re.search(r"\b(opus|sonnet|haiku|claude)\b", low):
        return "A"
    if re.search(r"\b(gpt|astra|sol|terra|luna|openai|codex)\b", low):
        return "O"
    if re.search(r"\b(gemini|neon|helium|carbon|hydrogen|google)\b", low):
        return "G"
    return "Custom"


def built_in_minds():
    """Built-in model names and their fixed Minds, read from the board's own MODEL_CATALOG."""
    text = (ROOT / "roster" / "roster-model.js").read_text(encoding="utf-8")
    block = text.split("const MODEL_CATALOG = [", 1)[1].split("];", 1)[0]
    return {n.lower(): m for n, m in re.findall(r'name: "([^"]+)", shortName: "[^"]+", mind: "([^"]+)"', block)}


def model_mind(seat_id, active, label=None):
    """Mind of a seat's active model. Writers fail closed: only a built-in model counts, never the file's own
    label or a guess from the name, because older boards let both be edited."""
    if seat_id in WRITER_GUARD_IDS:
        return built_in_minds().get(canonical_model(active).lower(), "Custom")
    return label or infer_mind(active)


def canonical_model(name):
    raw = (name or "").strip()
    return SHORT_ALIASES.get(raw.lower(), raw)


def slugify(text):
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower().strip()).strip("-")


def read_ods_row_cells(tr):
    cells = []
    for tc in tr.findall("table:table-cell", NS):
        rep_c = int(tc.attrib.get(f"{{{NS['table']}}}number-columns-repeated", "1"))
        texts = ["".join(p.itertext()) for p in tc.findall("text:p", NS)]
        val = " / ".join(t for t in texts if t != "")
        if rep_c > 30 and not val:
            continue
        for _ in range(min(rep_c, 25)):
            cells.append(val)
    while cells and cells[-1] == "":
        cells.pop()
    return cells


def read_ods_rows(sheet_elem):
    rows = []
    for tr in sheet_elem.findall("table:table-row", NS):
        rep_r = int(tr.attrib.get(f"{{{NS['table']}}}number-rows-repeated", "1"))
        cells = read_ods_row_cells(tr)
        if cells:
            for _ in range(min(rep_r, 5)):
                rows.append(cells)
    return rows


def parse_ods(path):
    p = Path(path)
    with zipfile.ZipFile(p) as z:
        root = ET.fromstring(z.read("content.xml"))
    sheets = {}
    for tbl in root.findall(".//table:table", NS):
        sname = tbl.attrib.get(f"{{{NS['table']}}}name", "")
        sheets[sname] = tbl
    if "Roster" not in sheets:
        raise ValueError("ODS file is missing a 'Roster' sheet.")

    roster_sheet = sheets["Roster"]
    header = []
    for hr in roster_sheet.findall(".//table:table-header-rows/table:table-row", NS):
        cells = read_ods_row_cells(hr)
        if any(cells):
            header = [c.strip() for c in cells]
            break
    if not header:
        for row in read_ods_rows(roster_sheet):
            low = [c.strip().lower() for c in row]
            if "name" in low and ("status" in low or "hermes id" in low):
                header = [c.strip() for c in row]
                break

    def col_idx(name, default):
        for i, h in enumerate(header):
            if h.lower() == name.lower():
                return i
        return default

    i_num = col_idx("#", 0)
    i_name = col_idx("Name", 1)
    i_aka = col_idx("Aka", 2)
    i_model = col_idx("Active Model", 3)
    i_level = col_idx("Level", 4)
    i_mind = col_idx("Mind", 5)
    i_role = col_idx("Role", 7)
    i_room = col_idx("Room", 9)
    i_status = col_idx("Status", 10)
    i_hid = col_idx("Hermes ID", 11)

    options_by_name = {}
    if "Model Options" in sheets:
        opt_rows = read_ods_rows(sheets["Model Options"])
        for row in opt_rows:
            if len(row) >= 2 and row[0].strip() not in ("", "Model Options", "Name", "Models on file"):
                if row[0].strip() in ("Claude", "GPT", "Gemini", "OpenRouter", "Venice"):
                    continue
                opts = [canonical_model(v) for v in row[1:] if v.strip()]
                if opts:
                    options_by_name[row[0].strip()] = opts

    seats = []
    warnings = []
    for row in read_ods_rows(roster_sheet):
        if len(row) < 4 or not row[i_num].strip().isdigit():
            continue
        get = lambda idx: row[idx].strip() if idx < len(row) else ""
        num = int(get(i_num))
        name = get(i_name)
        active = canonical_model(get(i_model))
        lv_raw = get(i_level)
        level = int(lv_raw) if lv_raw.isdigit() else None
        minds = [m for m in get(i_mind).split() if m in ("A", "O", "G", "Custom")]
        status = get(i_status) or "Active"
        status_low = status.lower()
        hid = get(i_hid)
        hid_low = hid.lower()
        seat_id = slugify(get(i_aka) if name.lower().startswith("scattabrain") else name)
        fixed = active.lower() == "brain" or hid_low == "(human)"
        helper = hid_low == "(setting)"
        role_card = hid_low == "(role card)"
        writer_guard = seat_id in WRITER_GUARD_IDS
        if not fixed and minds and active:
            m_mind = model_mind(seat_id, active)
            if m_mind not in minds:
                warnings.append(
                    f"Mind mismatch: {name} has allowed Minds {minds} but Active Model '{active}' infers Mind '{m_mind}'."
                )
        seats.append({
            "id": seat_id,
            "num": num,
            "name": name,
            "aka": get(i_aka),
            "room": get(i_room),
            "role": get(i_role),
            "status": status,
            "level": level,
            "minds": minds,
            "activeModel": active,
            "activeModelMind": None if fixed else model_mind(seat_id, active),
            "modelOptions": options_by_name.get(name, []),
            "onDash": (not fixed) and (not helper) and (not role_card) and status_low in ("core", "active"),
            "writerGuard": writer_guard,
            "roleCard": role_card,
            "helper": helper,
            "hermesId": hid,
        })

    on_deck = [s for s in seats if s["onDash"]]
    payload = {
        "format": "s2g-roster-on-deck-v1",
        "exportedAt": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
        "source": p.name,
        "onDeck": on_deck,
        "allSeats": seats,
    }
    return payload, warnings


def parse_export(path):
    p = Path(path)
    data = json.loads(p.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or data.get("format") != "s2g-roster-on-deck-v1":
        raise ValueError("Expected JSON with format 's2g-roster-on-deck-v1'.")
    if not isinstance(data.get("allSeats"), list):
        raise ValueError("Export JSON is missing 'allSeats' list.")
    warnings = []
    for s in data["allSeats"]:
        minds = s.get("minds") or []
        active = s.get("activeModel") or ""
        fixed = s.get("id") == "scatta" or active.lower() == "brain"
        if not fixed and minds and active:
            m_mind = model_mind(s.get("id"), active, s.get("activeModelMind"))
            if m_mind not in minds:
                warnings.append(
                    f"Mind mismatch: {s.get('name')} has allowed Minds {minds} but Active Model '{active}' infers Mind '{m_mind}'."
                )
    for s in data["allSeats"] + (data["onDeck"] if isinstance(data.get("onDeck"), list) else []):
        if isinstance(s, dict) and s.get("id") in WRITER_GUARD_IDS:
            s["activeModelMind"] = model_mind(s["id"], s.get("activeModel") or "")
    if not isinstance(data.get("onDeck"), list):
        data["onDeck"] = [s for s in data["allSeats"] if s.get("onDash")]
    return data, warnings


def format_markdown(data):
    date_part = (data.get("exportedAt") or "")[:10] or datetime.date.today().isoformat()
    lines = [
        f"# Lower Education — On Deck ({date_part})",
        "",
        "| Seat | Room | Lvl | Mind | Active Model |",
        "|---|---|---:|---|---|",
    ]
    for s in data.get("onDeck", []):
        lv = f"L{s['level']}" if s.get("level") is not None else "—"
        minds = " ".join(s.get("minds") or []) or "—"
        status_tag = STATUS_TAGS.get((s.get("status") or "").strip().lower())
        tag = f" ({status_tag})" if status_tag else " (Trial)" if s.get("trial") else ""
        lines.append(f"| {s.get('name', '')}{tag} | {s.get('room', '')} | {lv} | {minds} | {s.get('activeModel', '')} |")

    others = [s for s in data.get("allSeats", []) if not s.get("onDash") and s.get("id") != "scatta"]
    if others:
        def other_prefix(s):
            status_tag = STATUS_TAGS.get((s.get("status") or "").strip().lower())
            if status_tag:
                return f"{status_tag}, "
            if s.get("helper"):
                return "Helper, "
            return ""
        summary = ", ".join(
            f"{s.get('name')} ({other_prefix(s)}{s.get('activeModel')})"
            for s in others
        )
        lines.extend(["", f"Off dash / benched: {summary}."])
    lines.append("")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Validate and export Lower Education Roster on-deck files for agents.")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--from-export", help="Path to s2g-roster-on-deck-YYYY-MM-DD.json exported from /s2g/roster/")
    src.add_argument("--ods", help="Path to Lower Education Roster YYYY-MM-DD.ods")
    ap.add_argument("--out-dir", help="Directory where on-deck.json and on-deck.md will be written when --write is set")
    ap.add_argument("--write", action="store_true", help="Write on-deck.json and on-deck.md (dry run by default)")
    ap.add_argument("--allow-repo-write", action="store_true", help="Allow writing inside the s2g repository directory")
    args = ap.parse_args(argv)

    if args.from_export:
        payload, warnings = parse_export(args.from_export)
    else:
        payload, warnings = parse_ods(args.ods)

    on_deck = payload.get("onDeck", [])
    all_seats = payload.get("allSeats", [])
    print(f"Seats: {len(all_seats)} total, {len(on_deck)} on deck")
    for w in warnings:
        print(f"WARNING: {w}", file=sys.stderr)

    if args.write:
        if not args.out_dir:
            ap.error("--write requires --out-dir")
        out_dir = Path(args.out_dir).resolve()
        if not args.allow_repo_write and out_dir.is_relative_to(ROOT.resolve()):
            raise ValueError("Refusing to write generated roster files inside the s2g repo. Pass an external --out-dir or --allow-repo-write.")
        out_dir.mkdir(parents=True, exist_ok=True)
        json_path = out_dir / "on-deck.json"
        md_path = out_dir / "on-deck.md"
        json_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        md_path.write_text(format_markdown(payload), encoding="utf-8")
        print(f"Wrote {json_path}")
        print(f"Wrote {md_path}")
    else:
        print("Dry run only (pass --out-dir <dir> --write to save on-deck.json and on-deck.md).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
