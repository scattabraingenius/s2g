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
import functools
import json
import re
import sys
import unicodedata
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


def canonical_model(name):
    raw = (name or "").strip()
    return SHORT_ALIASES.get(raw.lower(), raw)


def name_key(value):
    """Spelling-proof form of a name: case, spacing, punctuation and width don't count."""
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", str(value or "")).casefold())


@functools.lru_cache(maxsize=None)
def board_rules():
    """The board's own rules from roster/roster-model.js: built-in models with their Minds, and the pinned writers.
    Nothing in an imported file can change them. Stops if they can't be read in full."""
    text = (ROOT / "roster" / "roster-model.js").read_text(encoding="utf-8")
    try:
        models = {}
        for m in js_array(text, "MODEL_CATALOG"):
            for spelling in (m["id"], m["name"], m["shortName"]):
                models[name_key(spelling)] = (m["name"], m["mind"])
        for alias, name in SHORT_ALIASES.items():
            if name_key(name) in models:
                models[name_key(alias)] = models[name_key(name)]

        fields = js_array(text, "IDENTITY_FIELDS")
        known = {*fields, *js_array(text, "DESCRIPTIVE_FIELDS")}
        writers = {}
        for s in js_array(text, "DEFAULT_SEATS"):
            if not s.get("writerGuard"):
                continue
            unlisted = [k for k, v in s.items() if isinstance(v, str) and k not in known]
            if unlisted or len(s["minds"]) != 1:
                raise ValueError(f"{s['id']}: {unlisted or s['minds']}")
            keys = set().union(*(identity_keys(s.get(f)) for f in fields))
            writers[s["id"]] = {"mind": s["minds"][0], "keys": keys, "role": name_key(s["role"])}
        if not models or not fields or not writers:
            raise ValueError("nothing found")
    except (ValueError, KeyError, IndexError, TypeError, AttributeError) as e:
        raise ValueError(f"Could not read the writer pins from roster/roster-model.js ({e}). Nothing was imported.") from e
    return models, writers, fields


def js_array(text, name):
    """A constant array of plain data in roster-model.js. Anything that isn't plain data is an error."""
    body = text.split(f"const {name} = [", 1)[1]
    body = "[" + re.split(r"\n  \];|(?<=[\"\]])\];", body, maxsplit=1)[0] + "]"
    out = []
    for string, comment, key, other in re.findall(r'("(?:[^"\\]|\\.)*")|(/\*.*?\*/|//[^\n]*)|(\w+)(?=\s*:)|(.)', body, re.S):
        out.append(string or (f'"{key}"' if key else "" if comment else other))
    return json.loads(re.sub(r",(\s*[\]}])", r"\1", "".join(out)))


def identity_keys(value):
    """A value's key, plus one for each name in a list like "Rivet / Coder". A value all in brackets, like
    "(role card)", describes a kind of seat, not one seat, so it has none."""
    if re.fullmatch(r"\(.*\)", str(value or "").strip()):
        return set()
    return {name_key(v) for v in (value, *re.split(r"\s/\s", str(value or "")))} - {""}


def identity_claims(seat, extra=None):
    """Every identity field the file gives for a seat, however the column or key is spelled: {field: keys}."""
    by_key = {name_key(f): f for f in board_rules()[2]}
    claims = {}
    for source in (seat, extra or {}):
        for k, v in source.items():
            if name_key(k) in by_key and identity_keys(v):
                claims.setdefault(by_key[name_key(k)], set()).update(identity_keys(v))
    return claims


def writers_named(claims):
    """Ids of the writers named by any identifier. Any field may name one, so swapped columns still match."""
    named = set().union(*claims.values()) if claims else set()
    return [wid for wid, w in board_rules()[1].items() if named & w["keys"]]


def refuse_writer(seat, pins, reason):
    asked = seat["invalidAssignment"]["model"] if "invalidAssignment" in seat else seat.get("activeModel")
    seat.update(minds=pins, writerGuard=True, activeModel=None, activeModelMind=None, activeModelLevel=None,
                invalidAssignment={"model": asked, "reason": reason})
    label = seat.get("name") or seat.get("id")
    pinned = f"pinned to Mind {' or '.join(pins)}, but " if pins else ""
    return f"Mind mismatch: {label} (INVALID WRITER): {pinned}{reason}. Written with no active model{'' if pins else ' and kept off deck'}."


def check_writer(seat, claims):
    """Hold a writer seat to its pin. A bad assignment is written with no active model, so nothing that reads the
    output can take it for a valid one. claims: from identity_claims.
    Returns warnings, or None when the seat is not a writer."""
    models, writers, _ = board_rules()
    ids = writers_named(claims)
    role = name_key(seat.get("role"))
    if not ids:
        says = "writer" in role or any("writer" in k for keys in claims.values() for k in keys)
        if not says and seat.get("writerGuard") not in (True, "true"):
            return None
        seat.pop("invalidAssignment", None)
        seat["onDash"] = False
        return [refuse_writer(seat, [], "it says it is a writer but matches no writer on the board")]
    ids += [wid for wid, w in writers.items() if role and role == w["role"] and wid not in ids]
    label = seat.get("name") or seat.get("id")
    asked = seat.get("activeModel") if isinstance(seat.get("activeModel"), str) else ""
    name, mind = models.get(name_key(asked), (asked.strip(), "Custom"))
    pins = sorted({writers[i]["mind"] for i in ids})
    listed = seat.get("minds") or []
    seat.pop("invalidAssignment", None)  # Only this check decides that, not the file.
    seat.update(minds=pins, writerGuard=True)
    warnings = []
    if listed and listed != pins:
        warnings.append(f"Mind mismatch: {label} is pinned to Mind {' or '.join(pins)}; the file's allowed Minds {listed} were ignored.")
    if len(ids) == 1:
        odd = [f for f, keys in claims.items() if not keys & writers[ids[0]]["keys"]]
        if odd:
            warnings.append(f"Writer check: {label} was matched to {ids[0]} and is held to its pin, but its {', '.join(odd)} differs from the board.")
    if len(ids) == 1 and mind == pins[0]:
        seat.update(activeModel=name, activeModelMind=mind)
        return warnings
    if len(ids) > 1:
        reason = f"it matches more than one writer ({', '.join(ids)})"
    elif not asked.strip():
        reason = "it has no active model"
    elif mind == "Custom":
        reason = f"'{name}' is not a built-in model with that Mind"
    else:
        reason = f"'{name}' is Mind {mind}"
    warnings.append(refuse_writer(seat, pins, reason))
    return warnings


def shared_writers(rows, deck=()):
    """Seats claiming a writer that another row also claims, as (seat, pins, reason) for refuse_writer. rows and
    deck: (seat, claims) pairs. A deck row repeats its row in the full list, so it only conflicts when it differs."""
    out = []
    for wid, w in board_rules()[1].items():
        mine, on_deck = ([(s, c) for s, c in group if wid in writers_named(c)] for group in (rows, deck))
        differs = any(name_key(s.get("activeModel")) != name_key(d.get("activeModel")) or any(c[f] != e[f] for f in c.keys() & e.keys())
                      for s, c in mine for d, e in on_deck)
        if len(mine) > 1 or len(on_deck) > 1:
            reason = f"{max(len(mine), len(on_deck))} seats claim to be {wid}"
        elif differs:
            reason = f"the deck list and the full list disagree about {wid}"
        else:
            continue
        out += [(s, [w["mind"]], reason) for s, _ in mine + on_deck]
    return out


def matching_rows(seat, rows):
    """The full-list rows a deck row repeats: same id, name or Hermes ID."""
    own = identity_claims(seat)
    return [(s, c) for s, c in rows if any(own.get(f, set()) & c.get(f, set()) for f in ("id", "name", "hermesId"))]


def deck_claims(seat, rows):
    """A deck row's identity, with what its full-list row says, so leaving a field out can't hide a writer."""
    claims = {f: set(keys) for f, keys in identity_claims(seat).items()}
    for _, c in matching_rows(seat, rows):
        for f, keys in c.items():
            claims.setdefault(f, set()).update(keys)
    return claims


def off_deck_writers(deck, rows):
    """Writers the deck list has but the full list leaves out or doesn't mark on deck, as (deck seat, warning)."""
    out = []
    for seat, claims in deck:
        for wid in writers_named(claims):
            mine = [s for s, c in rows if wid in writers_named(c)]
            if any(s.get("onDash") in (True, "true") for s in mine):
                continue
            why = "the full list doesn't mark it on deck" if mine else "it is missing from the full list"
            out.append((seat, f"Writer check: {seat.get('name') or seat.get('id')} ({wid}) is in the deck list, but {why}. Kept off deck."))
            break
    return out


def is_unknown_writer(seat):
    return bool(seat.get("invalidAssignment")) and seat.get("writerGuard") is True and not seat.get("minds")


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

    id_columns = {f: i for f in board_rules()[2] for i, h in enumerate(header) if name_key(h) == name_key(f)}
    seats = []
    warnings = []
    claimed = []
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
        seat = {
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
            "activeModelMind": None if fixed else infer_mind(active),
            "modelOptions": options_by_name.get(name, []),
            "onDash": (not fixed) and (not helper) and (not role_card) and status_low in ("core", "active"),
            "writerGuard": False,
            "roleCard": role_card,
            "helper": helper,
            "hermesId": hid,
        }
        claims = identity_claims(seat, {f: get(i) for f, i in id_columns.items()})
        claimed.append((seat, claims))
        writer_warnings = check_writer(seat, claims)
        if writer_warnings is not None:
            warnings.extend(writer_warnings)
        elif not fixed and minds and active and infer_mind(active) not in minds:
            warnings.append(
                f"Mind mismatch: {name} has allowed Minds {minds} but Active Model '{active}' infers Mind '{infer_mind(active)}'."
            )
        seats.append(seat)

    warnings.extend(refuse_writer(*r) for r in shared_writers(claimed))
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
    given_deck = data["onDeck"] if isinstance(data.get("onDeck"), list) else None
    if any(not isinstance(s, dict) for s in data["allSeats"] + (given_deck or [])):
        raise ValueError("Export JSON has a seat that is not an object.")
    warnings = []
    rows = [(s, identity_claims(s)) for s in data["allSeats"]]
    deck = [(s, deck_claims(s, rows)) for s in given_deck or []]
    # Compared as the file gives them, before the checks below change anything.
    shared = shared_writers(rows, deck)
    off_deck = off_deck_writers(deck, rows)
    for s, claims in rows:
        writer_warnings = check_writer(s, claims)
        if writer_warnings is not None:
            warnings.extend(writer_warnings)
            continue
        minds = s.get("minds") or []
        active = s.get("activeModel") or ""
        fixed = s.get("id") == "scatta" or active.lower() == "brain"
        if not fixed and minds and active:
            m_mind = s.get("activeModelMind") or infer_mind(active)
            if m_mind not in minds:
                warnings.append(
                    f"Mind mismatch: {s.get('name')} has allowed Minds {minds} but Active Model '{active}' infers Mind '{m_mind}'."
                )
    for s, claims in deck:
        warnings.extend(w for w in check_writer(s, claims) or [] if w not in warnings)
    for refusal in shared:
        warning = refuse_writer(*refusal)
        if warning not in warnings:
            warnings.append(warning)
    warnings.extend(w for _, w in off_deck)
    if given_deck is None:
        data["onDeck"] = [s for s in data["allSeats"] if s.get("onDash")]
    else:
        data["onDeck"] = [s for s in given_deck if not is_unknown_writer(s) and not any(s is o for o, _ in off_deck)
                          and not any(is_unknown_writer(r) for r, _ in matching_rows(s, rows))]
    return data, warnings


def model_text(seat):
    bad = seat.get("invalidAssignment")
    return f"INVALID ({bad['reason']})" if bad else seat.get("activeModel", "")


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
        lines.append(f"| {s.get('name', '')}{tag} | {s.get('room', '')} | {lv} | {minds} | {model_text(s)} |")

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
            f"{s.get('name')} ({other_prefix(s)}{model_text(s)})"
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
