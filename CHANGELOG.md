# Changelog

## 2026-12-15 | Tracker: Import from Tasks (Google Tasks list "S2G") | Jig (Opus 5.5)

`tracker/tasks-import`, Kanban t_5e55bd15, Scatta's QDeck q25 to q28 (dedicated list named S2G; edits update; deletes stay; manual button first). New **Import from Tasks** button in the Tracker Data menu. It asks Google for the read-only Tasks scope through a popup for the account already signed in (`reauthenticateWithPopup`, token in memory only), reads only the list titled `S2G` with GETs, and shows the result in the existing apply panel: new and changed titles, "N already up to date", "N keep your Tracker edits". Nothing changes until Apply; one Undo reverts the batch. Items are keyed `gtask-<Google Task id>`, so re-imports never duplicate (test plan C2/T2) and identical titles stay separate (T5). Edits in Tasks update title, notes, due and completed in place (T3) unless that field was edited in the Tracker; tasks deleted in Tasks leave the Tracker item untouched (T6); other lists are ignored (T4). The apply panel now counts real changes for Tasks imports only; apply links are unchanged. No CSP change (`www.googleapis.com` was already allowed). Offline cache refreshed. Fake Firebase's GoogleAuthProvider gained `addScope`/`setCustomParameters`.

Verified: new `tests/tracker-tasks-import-browser.test.cjs` 10/10 (mocked Tasks API, fake Firebase, two devices); a mutation keying items by title instead of Task id makes it fail. Full suite before (clean main 112150a) 39 pass / 10 fail; after, 40 pass / 10 fail, the same 10 files (album-board, album-planner, album-sessions, album-status, album-sync-browser, audio-board, board-identities, boards-catalog-sync.cjs, lyric-multisession, lyric-navigation). Not run against real Google: needs Scatta's one-time setup. In the Google Cloud console for Firebase project `family-planner-ccafc`: enable the Google Tasks API; add the `.../auth/tasks.readonly` scope on the OAuth consent screen (Data access). Then he creates the `S2G` list, taps Import from Tasks, and approves the Google popup. Not merged, not deployed, no live Firebase write. Next: Scatta's setup, then live test plan T1 to T9.

Deployed 2026-12-17 | Switchboard (Opus 5.5) + Cold Read (Gemini 4 Neon Medium via agy): Scatta finished the setup (S2G list, Tasks API enabled, read-only scope granted). Recheck before merge: live tracker.js, tracker/index.html and service-worker.js matched main 112150a byte for byte; branch merged cleanly; tracker-tasks-import 10/10, tracker-answers 10/10, tracker-spaces 9/9, tracker-sync 9/9 on Mac Chromium 1243. Cold Read's no-tools diff review: no blockers; minor risks: legacy www.googleapis.com host, task-id regex skip label, popup in installed-PWA windows. Next: live test plan T1 to T9 with Scatta.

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
