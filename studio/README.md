# Studio Board

One page for every song: lyric versions beside Suno takes, with scores, album status, highlights, notes and song decisions together. It replaces juggling the Lyric Board, the Audio Board (Album Planner), the Classic view and the local Studio Track Catalog. The older pages (Lyric Board, Audio Board, Album Planner) are archived in place: they are not deleted, not redirected, and still work on the same data, but they now carry a banner pointing here and MM Home links to the Studio instead. Old `?song=<lyric slug>&version=<stem>&q=`, `?take=` and `?lyrics=` links open the matching song here. The Studio can be installed as its own app (id `/s2g/studio/`); the old `/s2g/lyrics/` and `/s2g/audio/` installs keep working. Not in the Studio yet: the lyric tracklist, custom lyric sessions and lyric-only scores, so use the Lyric Board for those.

Open it at `/s2g/studio/`.

## What's where

| View | What it does | Came from |
|---|---|---|
| Songs | One page per song. The header holds song status, chosen take, chosen lyric, next action and song notes. Take playback, score and notes are grouped at the top of each card, including newer takes. Lyrics and takes are side by side on wide screens and switchable on narrower screens. | Lyric Board, Classic view, catalog "Your call" |
| Triage, Album picks, Sessions, Albums | The Album Planner's own views, unchanged: keys, replace dialog, compare sessions, drag-to-order tracklists, What's missing. | Album Planner |
| Cleanup | Two lists: takes on Suno but not on the board yet, and songs written but never sent to Suno. Then possible duplicate songs, then the planner's delete and rename lists. | Album Planner, handoff gap lists |
| Inventory | Songs, Instrumentals and every Suno take as tables. Every field is a column you can show or hide (saved on this device only, in `grind.studio.v1.view`). Sort by any column, filter, click a row for all of its data, export the visible columns or everything as CSV. Lyric text is never shown or exported. Local mode adds Studio files, playlists and coverage. | Studio Track Catalog |

Use the play button beside a song to open its chosen take, or its newest visible take if no take is chosen. The player stays open as you review. It starts direct audio when available; otherwise press Play in the embedded Suno player. Use Open in Suno or Play a file if the embed cannot play a take. Local files are played on this device.

The album dock at the bottom is the planner's tracklist panel. Its "Adding to" choice decides which album the M, S, A and C buttons act on.

Keys: `S` `M` `A` `C` `U` set a take's status, `J`/`K` move between takes, `Space` opens the focused take in the Studio player, `Z` undoes, `[`/`]` move between songs, `/` searches, `?` lists them all.

## Rating a song

Every take card has a **Rate** button. It opens five sliders (0 to 100, steps of 5) and two short notes:

| Part | What it means |
|---|---|
| Overall | How much you like it as a whole. This is the same number as the Score box, so sorting and best-score views use it. |
| Lyrics | The words, story and writing |
| Chorus | Catchiness, identity, whether it sticks |
| Sound | Beat, production, vocal delivery |
| True to me | Did it catch the feeling you actually had? This one matters most for the seed system. |
| Best moment | The one line or part that hit hardest |
| What missed | A few words |

Drag a slider and let go to save. Tapping an unrated slider saves where you tapped. × clears one part. The card shows a short summary (for example `Lyrics 80 · Chorus 95 · True 100`). Inventory has a **Rating** column group, so the split can be exported as CSV for the writers.

The parts are stored on the take's Audio Board rating as `mark:rate-lyrics`, `mark:rate-chorus`, `mark:rate-sound`, `mark:rate-true`, `mark:rate-best` and `mark:rate-missed`. The `mark:` prefix is deliberate: every deployed copy of `lyrics/sync.js` already accepts `mark:*` rating fields, while a new field name would make older cached pages reject the whole cloud record set. Test: `tests/song-rating.browser.py`.

## Where the data lives

| Store | localStorage key | Firebase path under `planners/the-grind-scattabrain-2026/album/` | Written by |
|---|---|---|---|
| Lyric reviews, highlights, your copies | `grind.album.v1` | `accounts/<uid>` | `stores.js` with `lyrics/sync.js` |
| Take scores, notes, readiness | `grind.audio.v1` | `audio/accounts/<uid>` | `audio/album/planner.js` |
| Albums, statuses, sessions, renames, delete tags | `grind.planner.v1` | `planner/accounts/<uid>` | `audio/album/planner.js` |
| Song decisions, last viewed lyric | `grind.studio.v1` | `studio/accounts/<uid>` | `stores.js` with `studio-sync.js` |

The first three use the old boards' exact record formats, so the old pages read everything the Studio Board writes. Song decisions get their own path because the old pages reject record kinds they don't know. If the database rules don't allow that path yet, song decisions stay on the device and the sync line says so; everything else still syncs.

`planner.js` runs inside this page through `host.js` (`window.PLANNER_HOST`). On the Audio Board page that object doesn't exist, so the planner behaves exactly as before.

## Updating the song index

`catalog.js` joins `lyrics/songs.js`, `audio/tracks.js` and the Studio Track Catalog's `data/catalog.json` into one song list. The desktop catalog refresh inventories local writing and Suno recordings. The Board refresh uses that snapshot to update both board catalogs and the Studio index together.

Use `scripts/sync-studio-boards.py` with `--studio`, `--catalog` and a `--private-dir` outside the repository. The default dry run writes a private report. Add `--write` to rebuild the lyric catalog, audio catalog, Studio index and offline cache in the checkout. Review the generated changes before publishing.

When updating only the index, run:

    python studio/build_studio.py
    python scripts/refresh-board-cache.py

The index links a vocal recording to a writing draft when the song identity and lyric text agree. Where no exact draft is available, the Lyrics tab uses the words from the existing Audio Board record. Matching vocal takes share one reviewable version. Its ID stays stable if one take is removed or a writing draft is imported later. The index stores references to the takes. Studio file paths, song-home paths and receipt paths stay off the public site.

Check **Cleanup → Songs missing lyrics** for active song cards that still need a source. Cleanup also shows a notice if the lyric or audio catalog has been refreshed separately from the index.

## Local mode

When the Studio Track Catalog server serves this page (`http://localhost:<port>/s2g/studio/`, with `s2g_root` set in its `config.local.json`), the page also gets:

- a Studio files panel on each song, with Open and Copy path
- Studio files, Playlists and Coverage tabs in Inventory, plus Refresh inventory
- **Save to Studio** on your own copies, which writes a new `<Song> - Lyrics - vNN - Scatta - <date>.md` in the song's `01 Songs/<Song>/Lyrics/` folder and never overwrites
- song decisions copied into the catalog's `data/annotations.json`

Use `localhost`, not `127.0.0.1`, so Google sign-in works.

## Tests

    node tests/studio-board.test.cjs
    python tests/studio-build.test.py
