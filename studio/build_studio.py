#!/usr/bin/env python3
"""Build the Studio board's song index from the Lyric Board, the Audio Board and a Studio Track Catalog export.

Reads lyrics/songs.js and audio/tracks.js (already published) plus the catalog's data/catalog.json, then writes
studio/catalog.js. Only song-level facts and Suno take facts are written; Studio file paths, receipt paths and
song-home paths stay off the public site (local mode reads them from the catalog server instead).
"""
import argparse, datetime, json, re, unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DEFAULT_CATALOG = Path(r"D:\SYNCt\01 Studio\98 Working\Studio Track Catalog\data\catalog.json")
ALIASES = {
    "methoughthought": "thewakeofhellsbirth",
    "highhorse": "getoffyourhighhorse",
}
UUID = re.compile(r"^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
WRITERS = r"(?:cue|misc|cg|scatta|q|que|claude)"


def window_json(path, name):
    text = Path(path).read_text(encoding="utf-8-sig")
    match = re.search(r"^window\." + name + r"\s*=\s*(.*?);?\s*$", text, re.M)
    if not match:
        raise ValueError(f"{path}: window.{name} not found")
    return json.loads(match.group(1).rstrip(";"))


def window_str(path, name):
    match = re.search(r"^window\." + name + r'\s*=\s*"([^"]*)"', Path(path).read_text(encoding="utf-8-sig"), re.M)
    return match.group(1) if match else ""


def tkey(text):
    ascii_text = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode()
    key = re.sub(r"[^a-z0-9]", "", ascii_text.lower())
    return ALIASES.get(key, key)


# Suno take code before the version, e.g. "Faceless_C7D v7_cue": writer letter, version, take letter(s).
# Applied on Suno 2026-11-27 (Talkback rename pilot); it names a recording, not a song, so grouping drops it.
TAKE_CODE = re.compile(r"_[A-Z]\d+[A-Z]{1,2}$")


def instrumental_prefix(title):
    """A leading i_ marks an instrumental title (approved 2026-11-30): 'i_One of One_A v2_cue'."""
    return str(title or "").strip()[:2].lower() == "i_" and len(str(title or "").strip()) > 2


# "(Instrumental)" in a Suno title, optionally followed by an extension tag: 'Edge On v2_cue (Instrumental) B ext'.
# Older takes used this instead of the i_ prefix and were generated without Suno's instrumental switch.
INSTRUMENTAL_TAG = re.compile(r"\s*\(\s*instrumental\s*\)(?:\s+[A-Z]\s+ext\d*)?\s*$", re.I)


def instrumental_title(title):
    """True for an i_ prefix or an '(Instrumental)' tag at the end of the title."""
    t = str(title or "").strip()
    return instrumental_prefix(t) or bool(INSTRUMENTAL_TAG.search(t))


def take_coded(title):
    """True for titles that carry an i_ prefix, an (Instrumental) tag or a take code, which the catalog's older
    grouping did not understand (it filed 'Edge On v2_cue (Instrumental) B ext' as its own song)."""
    t = str(title or "").strip()
    return instrumental_title(t) or bool(re.search(r"_[A-Z]\d+[A-Z]{1,2}\s+v\d", t))


def clean_title(title):
    """Drop take, version and writer suffixes: 'Faceless v05_cue-10-08' and 'Dearly Beloved.C2.1' become the song title.
    A take code goes too ('Faceless_C7D v7_cue' becomes 'Faceless'), and so do an i_ prefix and its one-letter
    arrangement tag ('i_Faceless_A v7_cue' becomes 'Faceless')."""
    t = str(title or "").strip()
    instrumental = instrumental_prefix(t)
    if instrumental:
        t = t[2:]
    versioned = False  # the one-letter tag goes only when a version follows it: 'i_Plan_B' keeps its B
    for _ in range(3):
        before = t
        t = INSTRUMENTAL_TAG.sub("", t)
        t = re.sub(r"\s*\([^)]*\)\s*$", "", t)
        t = re.sub(r"\.i?[CMS]\d+(?:\.\d+)?\.\d+$", "", t)
        if t != before and re.search(r"\.i?[CMS]\d+(?:\.\d+)?\.\d+$", before):
            versioned = True
        pre_ver = t
        t = re.sub(r"\s+v\d+[a-z]?(?:[_ ](?:" + WRITERS + r"|inst))?(?:-\d{2}-\d{2})?$", "", t, flags=re.I)
        versioned = versioned or t != pre_ver
        t = re.sub(r"\s+-\s+" + WRITERS + r"$", "", t, flags=re.I)
        t = re.sub(r"\s+" + WRITERS + r"$", "", t, flags=re.I)
        t = TAKE_CODE.sub("", t)
        if instrumental and versioned:
            t = re.sub(r"_[A-Z]$", "", t)
        if t == before:
            break
    return t.strip() or str(title or "").strip()


def clip_mode(clip):
    """Suno's request mode, except that an instrumental title outranks 'Vocal / unspecified' (Suno's default when
    the instrumental switch was off). The board reads any mode starting with 'Instrumental' as an instrumental."""
    mode = clip.get("mode") or ""
    if not mode.startswith("Instrumental") and instrumental_title(clip.get("title")):
        return "Instrumental (title)"
    return mode


def display(title):
    title = clean_title(title)
    return title.title() if title == title.lower() and re.search(r"[a-z]", title) else title


def is_prompt(title):
    return bool(re.match(r"^\d{2}\s", title or "")) or tkey(title) == "beattastemap"


def build(songs_js, tracks_js, catalog_path):
    lyric_songs = window_json(songs_js, "ALBUM_SONGS")
    takes = window_json(tracks_js, "ALBUM_SONGS")
    catalog = json.loads(Path(catalog_path).read_text(encoding="utf-8")) if catalog_path else {"songs": [], "clips": []}

    songs = {}

    def song(key, title):
        if key not in songs:
            songs[key] = {"key": key, "title": display(title), "lyrics": [], "cat": None, "bases": []}
        return songs[key]

    by_slug = {}
    for s in lyric_songs:
        key = tkey(s["slug"])
        entry = song(key, s["title"])
        entry["lyrics"].append(s["slug"])   # e.g. Me, Though Thought and The Wake of Hell's Birth are one song
        by_slug[s["slug"]] = key

    take_song, take_ids = {}, set()
    for t in takes:
        v = t["versions"][0]
        tid = t["slug"]
        if not UUID.match(tid):
            raise ValueError(f"Invalid take id {tid}")
        take_ids.add(tid)
        key = by_slug.get(v.get("lyricSlug") or "") or tkey(clean_title(t.get("baseTitle") or t["title"]))
        entry = song(key, t.get("baseTitle") or t["title"])
        base = t.get("baseTitle") or t["title"]
        if base not in entry["bases"]:
            entry["bases"].append(base)
        take_song[tid] = key

    for c in catalog.get("songs", []):
        key = ALIASES.get(c["id"], c["id"])
        entry = song(key, c["title"])
        home = c.get("home") or None
        if c["id"] != key and entry["cat"] and entry["cat"]["id"] == key:
            continue
        if home:
            entry["title"] = display(home.get("title") or entry["title"])
        fields = (home or {}).get("fields") or {}
        entry["cat"] = {
            "id": c["id"],
            "status": c.get("status") or "needs_review",
            "writers": c.get("writers") or [],
            "versions": c.get("versions") or [],
            "batches": c.get("batches") or [],
            "files": len(c.get("file_ids") or []),
            "packets": {"complete": c.get("complete_packets", 0), "incomplete": c.get("incomplete_packets", 0)},
            "home": {"status": fields.get("Status") or "", "chosenLyric": fields.get("Chosen lyric") or "",
                     "chosenAudio": fields.get("Chosen audio") or "", "next": fields.get("Next action") or ""} if home else None,
            "suggestions": [{"key": ALIASES.get(x["id"], x["id"]), "title": display(x["title"]), "similarity": x.get("similarity")} for x in c.get("suggestions") or []],
            "updated": c.get("updated") or "",
            "archivedOnly": bool(c.get("archived_only")),
        }

    clip_song = {}
    for c in catalog.get("songs", []):
        for cid in c.get("clip_ids") or []:
            clip_song[cid] = ALIASES.get(c["id"], c["id"])
    clips = []
    deleted_by_song = {}
    for c in catalog.get("clips", []):
        if not UUID.match(c.get("id", "")):
            continue
        # An i_ or take-coded title names its song directly; older catalogs grouped it under a separate
        # "i_..." or "Song_C1A" song.
        own = tkey(clean_title(c.get("title"))) if take_coded(c.get("title")) else None
        key = take_song.get(c["id"]) or own or clip_song.get(c["id"]) or tkey(clean_title(c.get("base_title") or c.get("title")))
        song(key, c.get("base_title") or c.get("title"))
        if c.get("deleted") is True:
            if c["id"] in take_ids:
                raise ValueError("Permanently deleted takes must be removed from the audio board before building Studio.")
            deleted_by_song.setdefault(key, set()).add(c["id"])
            continue
        clips.append({
            "id": c["id"], "title": c.get("title") or "", "base": c.get("base_title") or "", "version": c.get("version") or "",
            "writer": c.get("writer") or "", "duration": c.get("duration") or 0, "created": c.get("created") or "",
            "model": c.get("model") or "", "trashed": bool(c.get("trashed")), "mode": clip_mode(c),
            "rejected": bool(c.get("rejected")), "song": key, "onBoard": c["id"] in take_ids,
        })

    takes_per_song = {}
    for key in take_song.values():
        takes_per_song[key] = takes_per_song.get(key, 0) + 1
    # Keep deleted takes in the private catalog. Their former songs still have Suno history for archiving.
    trashed = {c["id"] for c in clips if c["trashed"]}
    ids_per_song = {}
    for tid, key in take_song.items():
        ids_per_song.setdefault(key, set()).add(tid)
    for c in clips:
        ids_per_song.setdefault(c["song"], set()).add(c["id"])
    for entry in songs.values():
        ids = ids_per_song.get(entry["key"], set())
        deleted = deleted_by_song.get(entry["key"], set())
        entry["activeTakes"] = len(ids - trashed)
        cat = entry["cat"]
        own_clips = [c for c in clips if c["song"] == entry["key"]]
        written = bool(entry["lyrics"]) or bool(cat and cat["files"])
        # Soft archive (hidden until "Show archived songs"): no active Suno take. Either every take is trashed,
        # or the song is an empty catalog entry whose takes all sit under another song. Written-only songs stay.
        entry["archived"] = "trashed" if (ids or deleted) and not entry["activeTakes"] else "empty" if not ids and not written else ""
        on_suno = bool(ids or deleted)
        entry["location"] = "both" if written and on_suno else "local" if written else "suno"
        entry["prompt"] = is_prompt(entry["title"])
        entry["boardTakes"] = takes_per_song.get(entry["key"], 0)
        entry["newTakes"] = sum(1 for c in own_clips if not c["onBoard"] and not c["trashed"])
        entry["trashedTakes"] = sum(1 for c in own_clips if c["trashed"])

    ordered = sorted(songs.values(), key=lambda s: (s["title"].lower(), s["key"]))
    return {
        "built": datetime.datetime.now().astimezone().isoformat(timespec="minutes"),
        "sources": {"lyrics": window_str(songs_js, "ALBUM_BUILT"), "takes": window_str(tracks_js, "ALBUM_BUILT"), "catalog": catalog.get("built", "")},
        "songs": ordered,
        "takeSong": take_song,
        "clips": clips,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG, help="Studio Track Catalog data/catalog.json")
    parser.add_argument("--out", type=Path, default=HERE / "catalog.js")
    args = parser.parse_args()
    data = build(ROOT / "lyrics" / "songs.js", ROOT / "audio" / "tracks.js", args.catalog if args.catalog.is_file() else None)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    args.out.write_text("/* Generated by studio/build_studio.py. Song-level facts only; no Studio file paths. */\nwindow.STUDIO = " + text + ";\n", encoding="utf-8")
    songs = data["songs"]
    print(f"{len(songs)} songs ({sum(s['location']=='both' for s in songs)} written and on Suno, "
          f"{sum(s['location']=='local' and not s['prompt'] for s in songs)} written only, {sum(s['location']=='suno' for s in songs)} Suno only, "
          f"{sum(s['prompt'] for s in songs)} beat prompts); {len(data['takeSong'])} board takes; "
          f"{sum(1 for c in data['clips'] if not c['onBoard'] and not c['trashed'])} newer Suno takes not on the board; "
          f"{sum(bool(s['archived']) for s in songs)} archived (no active Suno take) -> {args.out}")


if __name__ == "__main__":
    main()
