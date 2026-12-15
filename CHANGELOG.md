# Changelog

## 2026-12-15 | Blind listening view for the Suno vs Flow vs local beat pilot (QDeck q20-23) | Jig (Opus 5.5)

`blind/pilot-view` (PR for review, not merged or deployed). This is a new separate signed-in page, `studio/blind/` (`index.html`, `blind.js`). It scores clips by opaque code (`BL-001`…) on Desk's four metrics, with fixed weights W30/D30/H20/P20. The source is hidden until scores are locked. The client only ever receives a manifest of codes plus a SHA-256 commitment of the sealed key. A manifest with any other field is refused. The key is accepted only after the scores are locked, and only if its bytes match the commitment. Playback is full-length from blind copies already on disk (`blob:`), so nothing is streamed and no Suno download is ever needed (Scatta's cap is 60 a month). Scores stay local in `s2g.blind.v1.<scope>`. There are no Desk-ratings writes and no Firebase reads or writes. The reveal shows per-source mean/SD/range, matched-set pairs and a winner per metric, using the design's proposed 5-point and majority rule. Export JSON for Switchboard. Also new: `scripts/blind-batch.py` (prep: codes, shuffle with no matched set back to back, byte copies, sealed key written outside the repo; no loudness, trim or tag strip yet). The Desk Library hint links to the view. The offline shell lists the 3 new files, and the cache has been refreshed. **Shared module touched:** `sync/owner-board.js`, 2 lines (a `blind` board kind loads `blind.js`, plus its page title). It needs an independent Opus diff review. `stores.js`, `studio-sync.js` and `host.js` are untouched. Tests: new `tests/blind-listening-browser.test.cjs` 12/12 and `tests/blind-batch.test.py` 5/5. Full suite: main 112150a 33 pass / 16 fail; branch 35 pass / 16 fail, the same 16 files. In the first branch run, triage-cleanup and unified-pwa hit ERR_CONNECTION_REFUSED (the port-8765 server died mid-run); both pass on rerun. No listening session was run (listening tests are on hold). Open questions are on Kanban card t_92362884.

## 2026-12-14 | Desk Sync v1: ratings follow the signed-in account | Jig (Opus 5.5)

`desk/cloud-sync`: Studio Desk scores (Writing, Delivery, Hook, Production), take notes, weights, highlight labels, albums and picks, and selected takes now sync across signed-in devices at `planners/the-grind-scattabrain-2026/deskSync/accounts/<uid>` (ListStore engine, one revision per field). The first signed-in visit adds this browser's filled-in values at the lowest revision, so it never blanks another device. When two first visits disagree, a deliberate rule settles it (`DeskSync.seedRank`): higher score, longer note, larger label palette (whole); other choices by a fixed value order. Desk keeps no save time, so "most recently saved" cannot be used. The losing device shows "N seed conflicts resolved" once and logs them. Shared engine: `ListSync.importLegacy`/`ListStore.importLegacy` take an optional `rank`, and `ListStore.record(id)` returns one merged record; without `rank` nothing changes (list-sync 19/19, vault-sync 18/18, tracker-sync 9/9, tasks-sync, vault-sync browser, tracker-answers 10/10, tracker-spaces 9/9 pass). Cleared scores sync as blank, never 0. Restoring a backup while synced merges it. Lyric marks, archive and view stay per device; Classic data untouched. Rules: `deskSync` sits inside the planner node like `trackerSync`, which the Tracker cloud sync entry below records as covered by the existing owner rule, so no new rule is expected; Switchboard confirms the live rules read-only before go-live. Tests: `tests/desk-sync.test.cjs` (10 pass with both real exports via `DESK_EXPORTS`), `tests/desk-sync-browser.test.cjs` (11 pass, fake Firebase). Not deployed.

## 2026-12-13 | Tracker: answer buttons, Copy answers, apply links | Switchboard (Opus 5.5)

Closing a question now takes one tap. A question item carries `choices`, one per line, and the Next Action card, the focus card and the item drawer show each choice as a button, plus **You decide**. A tap saves the choice in `answer`, marks the item done, and both fields sync. Undo reverts the answer too. A **Copy answers** pill appears when there are answers this device has not copied yet. It puts them on the clipboard as one `TRACKER ANSWERS` block to paste to Switchboard. Agents can send an apply link, `tracker/#apply=<base64url JSON s2g-apply-v1>` with `close` ids and/or `items`, made by `Hermes-Sandbox/Runway-Private/tracker_link.py`. The Tracker shows what the link will close, update and add, changes nothing until **Apply** is tapped, removes the link from the address bar, and reverts the whole batch with one Undo. Items merge through the normal import, so local edits still win. A damaged link shows an error and changes nothing. The payload stays in the URL hash, so it is never sent to GitHub, but anyone holding the link can read it. Apply links also accept readable URL-encoded JSON (chat tools mask long base64 strings); `tracker_link.py` makes the readable form by default. New `tests/tracker-answers-browser.test.cjs`: 10/10. Also passed: tracker-spaces 9/9, tracker-sync 9/9, list-sync 19/19, desk-tracker browser suite, unified PWA. Phone and desktop screenshots were reviewed.

## 2026-12-13 | Desk lyrics: Line # toggle and delete colors | Neon via Antigravity + Switchboard (Opus 5.5)

`desk/ink-delete`: Lyric line numbers are now hidden by default. A **Line #** checkbox in the lyrics toolbar shows them, and the choice is saved per account in this browser (`s2g.studio.lineNums.<scope>`). Edit labels now has a **×** button on every color; it is disabled when only one color is left. Deleting a color in use asks for confirmation first, showing how many words and versions it is on. Confirming erases only that color's marks in every version and removes the color from the palette, hotkeys and order. Ink IDs are never renumbered, so other marks keep their colors. Undo history is cleared, so Ctrl/Cmd+Z can't bring the erased marks back. The **+ Color** list now covers all nine colors that aren't in use, including deleted base colors. Re-adding a color reuses its old ID and resets its label to the color name. `validate()` now accepts any non-empty, unique `inkOrder`, which lets a deletion persist. Legacy backups still load with the default order. Refreshed the offline shell. Tests: `desk-tracker.browser.py` passes, including new checks for the line-number toggle and for delete (cancel, confirm, counts, pen moving to another color, undo-safety, reload, re-add, deleting an unused color without a prompt, last color protected, no overflow at 390 px). Updated the existing add-Teal test because the dropdown values changed. The node suites match `main`: the same 16 files fail on both, and `triage-cleanup` passes when run alone. Neon wrote the desk.js/index.html changes; Switchboard reviewed them and wrote the tests and docs.

## 2026-12-13 | Desk My Voice A-Z | Switchboard (GPT Astra)

`desk/voice-az`: Added verified 416-clip Suno order to Vocals and refreshed offline cache. Six sessions unchanged. Chrome Desk/Tracker, 390/1440, reload, exact IDs and unified PWA passed. Separate album-sessions line 21 fails also on unchanged b095135. Local only; publish after approval and check live assets.

## 2026-12-13 | Desk take runtimes | Neon via Antigravity + Switchboard (GPT Astra)

`desk/runtime`: Desk joins Suno duration by exact clip ID and shows m:ss on the selected song row, Workbench, Take map, A/B and Library. Unknown times show --:--. No score or backup schema change. Refreshed offline shell. Local Chrome tests checked 533 map entries, sibling switches, a 46-second take, owner gate, backups and scoring; 390/1440 layouts and unified PWA passed. Next: publish and compare deployed files to the commit.

## 2026-12-13 | Tracker profiles: Life, Studio, ALL CAPS, Work | Switchboard (Opus 5.5)

Replaced the Home/Work toggle with profiles. Each item belongs to one profile: Life, Studio, ALL CAPS or Work. Home shows Life, Studio and ALL CAPS together. **H** switches between Home and Work, and keys **1–4** show one profile (pressing the same key again returns to Home). The app bar chips do the same thing and show open counts. An item without an explicit profile is filed by its project: Studio/Seeds go to Studio; Hermes/S2G/Runway/Lab/4 Elements go to ALL CAPS; THCE goes to Work; everything else goes to Life. Existing items sort themselves this way, and no synced data is rewritten. The item's profile syncs. The chosen view is per device. Quick add uses the current profile. The drawer's Profile picker moves an item. Chip classes use a `pf-` prefix because `.work` is the page grid. `tests/tracker-spaces-browser.test.cjs` was rewritten and passes 9/9. Also passed: tracker-sync 9/9, desk-tracker browser suite, unified PWA. No overflow at 390, 768 or 1440 px.

## 2026-12-13 | Voice playlists in Desk sessions | Switchboard (Opus 5.5)

Replaced the 32 numbered sessions (Vocals 001–024, Inst 001–008) with six: three new Suno playlists created at Scatta's request (Studio Vocals · My Voice 417, Not My Voice 6, Instrumentals · All 110, board Suno-newest order) plus the existing Studio Radio Vocals 423, Instrumentals 110 and All 533. Live Suno library read 533/533, all matched to the board; voice from `audio/tracks.js` personalVoice (persona "Write what I can"), not re-read from Suno. All three new playlists read back in exact order. Desk dropdown gains a Studio Radio group; browser test now checks per-session uniqueness and uses the first session. desk-tracker browser suite passed (6 sessions). 16 .cjs tests fail identically on origin/main 2b5db3d (pre-existing). Cache refreshed. The 32 old playlists still exist on Suno: the Suno connection has no delete-playlist tool. Plan and tools: Hermes-Sandbox/Studio/Outputs/voice-playlists/.

## 2026-12-13 | Tracker app bar, Home/Work | Switchboard (Opus 5.5)

Tracker now has the SB2G app bar: live clock with day and date, plus link buttons for Home, Calendar, Agenda, Studio, Dash, Tracker, Time, a Life menu (EHAH, Clothing, Chores, Bank) and All apps (the front door). New Runway-palette icon atlas `icons/nav/runway-atlas.png`, made with ChatGPT image generation through Codex, using the Neon atlas as the style reference; added to the offline cache. New Home/Work spaces: press **H**, or tap the mode button, to switch between At home and At work. Items carry a synced `space` field. The chosen mode is per device and is not synced. Quick add files items into the current mode. The detail drawer has a Space selector. Counts, Next Action, projects and Done show only the current mode, and the mode button shows how many open items the other mode has. Removed the duplicate "← Dashboard" link, since Dash is in the bar. New `tests/tracker-spaces-browser.test.cjs` 7/7. Also passed: tracker-sync 9/9, desk-tracker browser suite, unified PWA. No overflow at 390, 768 or 1440 px.

## 2026-12-13 | Tracker cloud sync | Switchboard (Opus 5.5)

`tracker/cloud-sync`: Tracker now syncs per field across signed-in devices with the existing ListSync/ListStore engine (`trackerSync/accounts/<uid>`, inside the planner node the owner rule already covers). Added sync pill, database SDK, CSP for `*.firebaseio.com`, first-visit union seeding, explicit restore on Undo/re-import, deferred remote apply while typing, all-device Delete wording; stopped automatic Grind copy on synced boards. New `tests/tracker-sync-browser.test.cjs` 9/9 (union of two boards, add, complete, offline add/complete surviving an unsent page close then merging with another device's rename, undo-delete stays deleted after reload, new device receives all). Also passed: desk-tracker browser suite, list-sync 19/19, tasks-sync, vault-sync, unified PWA; no overflow at 390/1440. Refreshed cache. Live rules not read directly (archived rules grant owner the whole planner node); first live sign-in confirms. Published to main with Scatta's approval (rebased onto 4388a03).

## 2026-12-13 | Listening sessions | Switchboard (Claude Opus)

Added a Listening Session dropdown to Studio Desk (`studio/desk/sessions.js`, Desk JS/HTML, loader, cache, browser test). Created 32 Suno playlists with Scatta's approval: Studio Vocals 001–024 (423 takes) and Studio Instrumentals 001–008 (110 takes), all 533 active takes once each in board Suno-newest order. Sessions are about 1 hour long, and take pairs are never split. Every playlist was read back across all pages: 32/32 exact order. Selecting a session filters the Desk to its takes in play order, shows rated/total progress and take position, and links to the playlist. The selection persists per account. Ratings and marks unchanged. Full browser suite passed; visual check at 390 and 1440 px. Plan, receipts and tools: Hermes-Sandbox/Studio/Outputs/listening-sessions/. New takes are not added automatically; build the next numbered session from them.

## 2026-12-13 | Mobile Songs published | Switchboard (GPT-6.3 Astra)

Pushed 19bfab6 to main with approval. Live Desk HTML, JS and service worker matched commit bytes. Isolated local JSON restore and reload preserved albums, picks, ratings and marks. No private data published. Cross-device sync remains separate.

## 2026-12-12 | Mobile Songs controls | Switchboard (GPT-6.3 Astra)

desk/mobile-songs-fold: active Songs tab folds the filter panel on phones. Updated Desk JS, HTML, cache and browser tests. Chrome verified scroll and selection, tab switches, desktop controls, backup compatibility and reload; 21 widget checks passed. Live catalog and audio each match all 533 active inventory IDs. No cross-device sync or user data changes. Local only, pending publish approval. Shared inbox unavailable at /Users/sbgmac/ALL CAPS/98 Handoffs; used 98 HANDOFFS (1)/README.md.

## 2026-12-12 | Desk writer credits | Jig (Claude) and Switchboard

Desk bridge and UI fill missing credits from exact Suno clip titles and display searchable writer versions without renumbering. Isolated Chrome tests checked 533 take IDs, 58 credits (30 MisChief, 28 Cold Read), 9 songs, 28 lyric versions, both searches, owner gates, layout and saved data. All 21 widget tests passed. Cache refreshed. Pages verified byte-for-byte at 553eede (bridge, Desk JS and worker). Classic and catalog files unchanged.

## 2026-12-12 | Studio palette release | Switchboard (GPT-6.3 Astra)

Approved release of violet theme, contrast, keyboard controls and palette editing. Order G/P/O/Y/R/B. Old purple pen ID stays with its marks and becomes orange. New All-Timer has a separate ID. Isolated browser tests passed old five-label migration, new purple reload, ordering, shortcuts, saved ratings and layout. Verified desktop/mobile rendering and 21 widget tests. No Hall of Fame board in this release. Next: verify deployed assets.

## 2026-12-12 | Palette order and extra inks | Switchboard (GPT-6.3 Astra)

Desk Edit labels now supports reordering and four additional optional colors. Ink IDs stay fixed; numbers follow position. Updated cache, README and tests. Chrome verified old backup migration, old/new marks, shortcuts, persistence and 390/1440 editor fit. Local only pending publication.

## 2026-12-12 | Highlight shortcuts | Switchboard (GPT-6.3 Astra)

Added saved per-account color, numeric and off choices, with Shift+B/P for stroke modes in color mode. Updated README and offline cache. Isolated Chrome passed key conflicts, typing, reload and Desk/Tracker regression checks. Local pending publication.

## 2026-12-12 | Lyric contrast | Switchboard (GPT-6.3 Astra)

Black text over lightened highlights for saved marks and drag previews in Desk. Refreshed cache. Chrome samples of all five saved colors exceeded 10:1 at 390/1440 px; Desk/Tracker regression suite passed. Local only alongside the pending violet theme.

## 2026-12-12 | Tracker theme | Switchboard (GPT-6.3 Astra)

`studio/blue-libraries`: matched Desk and popup controls to Tracker's violet palette, retained rating and marking categories, refreshed cache and README. Verified Chrome at 390 and 1440 px, Desk/Tracker browser suite, 21 widget checks and diff whitespace. Local only, pending publication approval. No catalog changes.

## 2026-12-12 | Rating cleanup and card layout | Switchboard (GPT-6.3 Astra)

`studio/blue-libraries` from `5a9ac2f`. Guarded Desk against missing, trashed and nonpositive-duration catalog clips without dropping saved IDs. Separated lyric versions with no active take. Added player startup delay, Retry, direct links, desktop card visibility, right-side lyrics, three-card middle stack, and local album rename/delete. Updated docs, tests and cache. No catalog or Suno writes. Live inventory matched all 533 IDs; observed both reported examples advancing in muted Chrome using official embeds. Isolated Desk/Tracker browser tests, active parity, widgets and eight Python sync tests passed. Private companion comparison not run (workspace source check blocked); used the supplied handoff rules. Published `9f99d8d`; matched live Desk HTML, both scripts, service worker and both catalogs byte-for-byte. Voice-related reasons for historic trash remain unverified.

## 2026-12-12 | Desk published | Switchboard (GPT-6.3 Astra)

Scatta approved publication. Verified origin/main at `4360a81` and byte-matched the live GitHub Pages Desk HTML, desk.js, catalog-bridge.js and service-worker.js to that commit. Signed-in Suno playback and autoplay remain unverified.

## 2026-12-12 | Desk resizing | Switchboard (GPT-6.3 Astra)

`studio/blue-libraries` · `87ac805` local only. Added full-height Lyrics/Restore, resizable columns and stacked cards, per-account layout persistence and reset. Updated README, browser suite and cache. Chrome passed dragging, reload, compact tabs, restore/reset and previous Desk/Tracker checks; visually inspected desktop and phone, 21 widget tests passed. Shared inbox unavailable; followed attached README. Next: approval before publication, then check on live split screen.

## 2026-12-12 | Studio Desk listening | Switchboard (GPT-6.3 Astra)

`studio/blue-libraries` at `553c1bb`, local only, not deployed. Used attached handoff rules (shared path unavailable). Blue Desk, separate take filters, Suno date order, named local song collections, one pop-out Suno player instead of both transports. Refreshed cache. Isolated Chrome verified four exact URLs in one popup with Suno requests intercepted, blocked-window link, 423 vocal and 110 instrumental dated takes, old backup validation, reload, ratings, gates and Tracker. Usage widgets 21 passed; diff clean. Next: obtain publish approval and check actual signed-in Suno playback and popup position. Autoplay unverified.

## 2026-12-12 | Classic audio coverage | Switchboard (GPT-6.3 Astra)

`f63276b` deployed and verified on Pages. Follow-up on `build/studio-tracker-20261212`: Library now preserves out-of-catalog audio records in a read-only group. Lyric ID matches provide context, never a guessed take score. The signed-in tab title indicates when the board is ready. Refreshed cache and passed browser tests including unlinked notes, zero scores, sign-out and denial cases. Verify owner data locally, not through shared test fixtures.

## 2026-12-12 | Studio Desk and Tracker | Switchboard (GPT-6.3 Astra)

`build/studio-tracker-20261212`: added `studio/desk/`, `tracker/`, `sync/owner-board.js`, signed-in links, offline shell paths, cache hashing and browser coverage. No private seed data. Classic remains available. Verified signed-out Firebase page loads, simulated account denial and sign-out, Classic copy with synthetic edits, catalog parity, scoring, task import, undo, reload and phone/desktop layout. Selected Node checks 34/34, Studio build 9/9 and dashboard Up next checks passed. Separate existing board identity assertion still differs on the lyrics manifest. Verify live Pages, owner sign-in and data coverage separately. New edits are browser-only.

## 2026-12-11 | Studio catalog | Switchboard (GPT-6.3 Astra)

Branch `studio/catalog-20261211-62`: added 62 takes across nine songs to Audio, Lyrics and Studio, refreshed offline cache and updated parity tests. Preserved all 471 prior audio records and existing take-to-song and lyric mappings. During future imports check the nine song groups: the default importer split writer suffixes into extra cards. Verified 533 active IDs, 298 lyric versions, desktop and phone rendering, simulated saved scores and reload via both catalog browser suites. Studio model and Python build/import/sync checks passed with one private receipt skip. The separate manifest identity test expects /lyrics/ instead of / on both the base and this branch. Next: verify deployed files against the release and revisit that legacy manifest check separately.
