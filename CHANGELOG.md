# Changelog

## 2027-01-02 | Hand-over page for a browser's own saved data | Switchboard (Claude Opus 5.6)

- New `move/index.html`. Opened directly it says there is nothing to do. It only reads, makes no network request, and hands a copy of this browser's saved entries only to a window that proves itself with a signature. It holds no songs and no personal data.
- No other page, script or offline-cache entry changed, so the offline cache name stays the same.
- The page and its receiving side passed 46 browser checks (2 skipped) in Chromium 161, Firefox 162 and desktop WebKit 27.2, with test data.

## 2027-01-02 | Lost edits and wrong-account fixes | Switchboard (Claude Opus 5.6)

- Only S2G's own Google account is connected to the cloud. Before, signing in with a different Google account on Capture, Dash, Lyrics or Studio Classic tried to upload this browser's entries to that account's path (the database rules decide whether that is accepted). Now nothing is sent and the page says so. `capture/cloud.js`, `lyrics/sync.js`, `studio/studio-sync.js`, `audio/album/planner-sync.js`.
- Vault: editing an entry in one tab while another tab is sending it no longer loses the newer words. `capture/vault-store.js`.
- Tracker: typing on one device while another changes or deletes tasks no longer puts old versions back, and two tasks added in the same millisecond on two devices both stay. `tracker/tracker.js`.
- Dash: two open windows no longer overwrite each other's settings and layouts. `dash/dashboard.js`.
- Desk: an edit made while an older song list is loaded no longer drops the highlights of songs that list lacks. `studio/desk/desk.js`.
- Code only. No song, take, lyric, prompt or playlist changed. Script tags and the offline cache name bumped. Tabs that are already open keep the old code until reloaded.
- Tests with made-up data: new `tests/lost-edits-browser.test.cjs`, 8 checks, all failing on the previous version and all passing now in Chromium 161, Firefox 162 and desktop WebKit 27.2. Every other test file gives the same result before and after. The ones that already failed expect older pages or data, or need files this Mac lacks; `tracker-drawer-comments` passes only some of the time on both versions. No real Google sign-in or phone tested.

## 2027-01-01 | Family planner sign-out lock and safe sync (1.22-beta) | Switchboard (Claude Opus 5.6)

- Sign-out now hides the planner and removes this device's copy. Unsent edits are set aside for the same account and send at its next sign-in (hidden, not encrypted).
- Edits merge by entry, and uploads run in a transaction, so phones no longer replace each other's lists. Offline edits survive closing and reopening the app. The badge shows unsent edits.
- Tests with made-up data on local Firebase emulators and the real access rules: 15 of 15 scenarios, 1,500 random two-phone histories with no lost edits. Opening a private copy of the real planner changed nothing the earlier version did not.
- Devices still running an older copy can still overwrite edits until they reopen the planner online.
- Same fix as the separate MM..HOME app. Only `mm/index.html` and the offline cache name changed.

## 2026-12-31 | Vault sync works when the cloud Vault is empty | Switchboard (Claude Opus 5.6)

- Firebase drops empty objects, so an empty cloud Vault reads back as a bare `{v: 1}`. `capture/vault-sync.js` rejected that as damaged data, so the Vault never synced for such an account. It now counts as empty. Any other unexpected shape is still refused.
- Script tag and offline cache bumped on the capture page, dashboard and legacy page.
- Tests: `tests/vault-sync.test.cjs` (18 pass, 3 new checks inside). An offline rehearsal on copies of real data synced every entry. The Vault and Tasks browser tests, pointed at the legacy page, give the same results before and after; one older dashboard test already failed.

## 2026-12-31 | Save This Device page | Switchboard (Claude Opus 5.6) and Cold Read review (agy gemini-4-neon-medium)

- New `sync/save-device.html`: downloads an encrypted copy of what this site keeps in the current browser. Only a private key on the Mac opens it. Leaves out sign-ins, changes nothing on the device, sends nothing.

## 2026-12-31 | Restoring a review backup brings back take scores | Switchboard (Claude Opus 5.6) and Cold Read (agy gemini-4-neon-medium)

- Studio: "Import or restore" ignored the take scores inside a review backup but said it was restored. It now restores them.
- Studio and Lyric Board share one restore, `AlbumSync.restoreReview` in `lyrics/sync.js`. A newer edit or deletion beats an older backup, another account's file changes nothing, changes saved by another tab are kept, and a save that fails is reported and does not reach the account. Restoring the same file again is safe.
- The message now says how many details came back, how many newer deletions were kept, and whether the backup had take scores.
- Tests: `tests/review-restore.test.cjs` (29) and `tests/review-restore-browser.test.cjs` (12, real pages, fake Firebase). 21 existing test files give the same results before and after; several of them already failed.

## 2026-12-30 | Two old Questions entries removed | Switchboard (Claude Opus 5.6)

- At Scatta's request, removed the two `v00` library imports of Questions from `lyrics/songs.js`, and their two labels from `studio/catalog.js`. 310 to 308 lyric versions. The five later Questions versions, all takes and all ratings are unchanged.
- Direct data edit, not a catalog sync: the plain sync would also add 44 unapproved takes. The source files are gone from Studio. Do not re-import them from an old backup or clone.

## 2026-12-29 | Suno titles use permanent V#### and i#### numbers | Switchboard (Claude Opus 5.6)

- Names only, from the Dec 29 catalog refresh: 541 of 565 takes get their new Suno title (`V0741 The Uneven Scale c2.1`, `i0197 The Uneven Scale c2.1`). The other 24 are vocal stems. No takes added or removed, no lyric text changed, ratings untouched (stored by take ID).
- The retired `001` to `034` prefixes and `n of 16 Falcon` names no longer make separate songs. 60 old song names are kept as aliases so notes saved under them still open.
- Three takes now link to their exact lyric.
- 44 newer takes (Dec 27 to 29) are held off this public board until Scatta approves them. Do not run the plain catalog sync before then: it adds all of them.
- Desk and sync read the new titles. `build_studio.py` keeps aliases for songs that only exist in the catalog.

## 2026-12-25 | Desk playlists are the e## sets | Switchboard (claude-sonnet-5-6) and Cold Read (agy gemini-helium-low, build-e-sessions.py)

- Catalog sync from the Dec 25 refresh: 565 takes (4 added, 0 removed, 24 updated). No lyric versions added.
- `studio/desk/sessions.js`: the 11 old sessions pointed at Suno playlists that are now deleted. Replaced by the 14 `e## | V or i | R or AB` playlists, built by the new `scripts/build-e-sessions.py` from the Suno Playlist Catalog. The voice-az `build_sessions_js.py` output is superseded; do not run it over this file. Radio group is gone with its playlists. Ratings are untouched.
- Sync script needs Python 3.10+ for `--write`.
- Tests: active parity, Desk sync browser (15) and unit (10, 1 skipped) pass. studio-board fails the same way on main.

## 2026-12-23 23:34 EST | Vocals 028 and 029 | Cold Read (agy Gemini Neon Medium), Switchboard (GPT-6.2-sol)

- Add 20 finished takes to Studio Desk in both Suno listening orders. Keep existing take IDs and scores, reuse five exact lyric versions and add six. The board goes from 541 to 561 takes and 304 to 310 lyric versions.
- Scatta approved shipping this batch's links and lyric text to the existing public Pages site. No changes to repository or Suno playlist visibility, or to account ratings.
- Four Suno takes still report `submitted` with no runtime and are not in the rating queue. Studio `Outputs/unsent-1223/` holds the local receipt.

## 2026-12-23 | Roster: fixes for Tripwire's round 5 findings | Jig (Claude Opus 5.6)

Local only on `desk/dream-team-roster-1223`, on top of c105639. Not pushed or deployed. Tripwire re-review still to do.

- **Model identity:** a model's id came from its name, so adding a model under a name freed by a rename replaced the renamed model and took its seats, and "QA 2.1" and "QA 2-1" were one model. New models now get a random id, and seats store the id. Rename, reuse of a name, delete and add again, undo, reset, export and restore keep every model and every seat's choice. Models with name-derived ids, records from the deployed version and older backups keep their ids; seats that stored only a name are matched to the model that had it.
- **Names:** one that matches another model, or a built-in's id, name or short label, ignoring case, spaces and punctuation, is refused on add, rename and import. The form keeps what was typed, and an import sets the model aside under Earlier edits. Two devices adding the same name offline keep both models; every device shows the later one as "Name (2)" with a notice.
- **Open model row:** if the model is deleted elsewhere, what was typed stays with a message, and Save adds the model back.
- **Mind conflict:** a seat left on a model outside its Minds is in the notice as needing a choice, with a button to allow the Mind, and a backup restores it as it was. Writers still accept only their pinned Mind.
- **Import:** a label that was already saved was written again, which closed an open conflict over it. Export now lists a model's former names, so a renamed model with an older id is recognised.
- **Undo** for adding, editing and importing.
- **New test:** `tests/roster-fuzz-browser.test.cjs` runs random actions on two or three devices, sometimes with the deployed version open, and checks that no saved value disappears and all devices agree.
- **Known:** two devices both on the deployed version still overwrite each other. Opening a page with thousands of edits is still slow. `tests/board-identities.test.cjs` still fails as on origin/main.
- **Rollback:** revert this commit, c105639, 871b065, 347f3b5, f9e3c1a and 41fdac4 together. Nothing is deleted.

## 2026-12-23 | Roster: fixes for Tripwire's round 4 findings | Jig (Claude Opus 5.6)

Local only on `desk/dream-team-roster-1223`, on top of 5f72428. Not pushed or deployed. Tripwire re-review still to do.

- **Catalog edits:** saving a model wrote all its fields, so of two devices' edits one was lost with no notice. An edit now saves only the fields it changes, and custom and built-in models settle field by field, like seats. Different fields both count. For the same field every device uses the same value, and the other is in the notice, Earlier edits and Export JSON, where it can be reapplied. An edit made after seeing another always wins, whatever the clocks say.
- **Delete, rename, add, reset:** a model with an edit the delete hadn't seen stays, and the delete is listed. Seats set to a model's earlier name follow a rename. A model added on two devices lists the values not used. An edit made while another device resets keeps the whole model.
- **Older version writing at the same time:** its model values are used where this version hasn't changed the field, and listed where they differ.
- **Assigned while a reset cleared it:** the notice says the model left the catalog, and Reapply adds it back with its details.
- **Open model row:** synced data arriving no longer clears what is typed. If the same field changed elsewhere, a message says so before you save.
- **Importer:** a writer in the deck list that the full list omits or doesn't mark on deck is reported and kept off deck.
- **Known:** Minds and model are separate fields, so if one device removes a Mind while another picks a model from it, the seat keeps both changes and shows a model outside its Minds; writers can't. Opening a page with thousands of edits is still slow. `tests/board-identities.test.cjs` still fails as on origin/main.
- **Rollback:** revert this commit, 871b065, 347f3b5, f9e3c1a and 41fdac4 together. Nothing is deleted.

## 2026-12-23 | Roster: fixes for Tripwire's round 3 findings | Jig (Claude Opus 5.6)

Local only on `desk/dream-team-roster-1223`, on top of 765b9f9. Not pushed or deployed. Tripwire re-review still to do.

- **Importer identity:** a seat named Cold Read with Hermes ID `agy (sealed)` imported as an ordinary seat. `scripts/sync-roster.py` now reads each writer's identifiers from `IDENTITY_FIELDS` and the seats in `roster/roster-model.js`, with no list of its own, and stops if a writer has a text field not classified there. One matching identifier is enough to hold a seat to the pin. Seats matching two writers, two rows claiming one writer, and a deck list that disagrees with the full list are refused; a seat that says it is a writer but matches none is refused and kept off deck. The ordinary Cold Read seat (`agy`) imports as before.
- **Reset:** it cleared everything before a time, so a fast clock hid another device's later offline edit. A reset now lists the records its device had seen and clears only those. Undoing one of two resets says when the other still applies.
- **Two devices, one seat:** an edit made after seeing another always wins, whatever the clocks say. Edits made without seeing each other settle the same way on every device, and the other one is shown in a notice, under Data → Earlier edits, and in Export JSON, where it can be reapplied. Undo messages say when the seat was also changed elsewhere.
- **Known:** if a reset clears a custom model while an offline device assigns it, the seat keeps the model's name but the model needs adding again. Two devices editing the same custom model's details: the later one wins with no notice. Records are never removed, so pages with thousands of edits open slowly (3.7 s at 3,000 in a simulated account). `tests/board-identities.test.cjs` still fails as on origin/main.
- **Rollback:** revert this commit, 347f3b5, f9e3c1a and 41fdac4 together. Nothing is deleted.

## 2026-12-23 | Roster: fixes for Tripwire's round 2 findings | Jig (Claude Opus 5.6)

Local only on `desk/dream-team-roster-1223`, on top of f9e3c1a. Not pushed or deployed. Tripwire re-review still to do.

- **An older page can't destroy new edits:** its Reset marks every record in the shared list deleted, and its Undo writes back old values. This version now only adds records (one per edit, undo or reset) and ignores delete marks on them, so edits survive with this version open, closed, or first opened on a new device. Undo and Reset here still sync and stay in effect after an old Reset and Undo. Same `rosterSync/accounts/<uid>` path, no new Firebase rules. The Dashboard card reads the same way.
- **Importer:** `scripts/sync-roster.py` checks Cue, MisChief and Cold Read · writer against the pins in `roster/roster-model.js`, by id, name, aka or Hermes id in any spelling, for exports and `.ods`. The file's own Minds are ignored. A bad assignment is reported as INVALID WRITER and written with no active model.
- **Earlier edits:** incomplete copies are filled in from their source; complete ones are never replaced. The notice says "saved in your account" only once confirmed, otherwise pending or failed. Export JSON includes them, Import restores them without duplicates or applying them, and an older version's backup has its seat edits set aside instead of dropped.
- **Known:** records are never removed, so the list grows by one or two small records per edit. `tests/board-identities.test.cjs` still fails as on origin/main; not changed here.
- **Rollback:** revert this commit, f9e3c1a and 41fdac4 together. Earlier versions ignore the new records; nothing is deleted.

## 2026-12-23 | Roster: fixes for Tripwire's three findings | Jig (Claude Opus 5.6)

Local only on `desk/dream-team-roster-1223`, on top of 41fdac4. Not pushed or deployed. Tripwire re-review still to do.

- **Writers accept built-in models only:** Cue, MisChief and Cold Read · writer refuse any custom, new or unknown model, whatever Mind it is labelled with, and don't offer it. Before, relabelling DeepSeek with the pinned Mind got it onto all three. Other seats can still use custom models. `scripts/sync-roster.py` checks writers the same way.
- **Built-in models can't be replaced or relabelled:** by id or name, including case, spacing and punctuation variants, from saved records or from old or current backups. Accounts already changed this way heal on load. Level, score, access and note of a built-in can still be edited; its name and Mind can't.
- **Earlier edits are kept:** this version saves seat edits under new record ids, so it never overwrites what an older version saved. Older edits are also copied once to their own records in the same account storage. A notice names the seats, with View, Download and Reapply; Reapply follows the writer, bench, Hold and On call rules. No new Firebase rules or paths.
- **Tests:** new `tests/roster-upgrade-browser.test.cjs` saves seats with the real c98c5f7 code, upgrades, then makes an unrelated edit. It also covers a second device, offline then reconnect, an older client still writing, both backup baselines and an already changed account.
- **Known:** `tests/board-identities.test.cjs` fails the same way on unmodified origin/main (root identity is `/s2g/tracker/`, test expects `/`). Not changed here.
- **Rollback:** revert this commit and 41fdac4 together. The version before them ignores the new edit records, so seats show their pre-upgrade edits again; nothing is deleted.

## 2026-12-23 | Roster: Dream Team v02, 20 seats | Cold Read first pass (agy gemini-4-neon-medium), Jig (Claude Opus 5.6) review and fixes

Local only on `desk/dream-team-roster-1223` from c98c5f7. Not pushed or deployed. Independent QA (Tripwire) still to do.

- **Seats:** 20 records in five rooms. 9 Core on deck, 5 On call (Receipts plus role cards Fader, Sightline, Patchbay, Vault), Needle on Hold, Customs, Radar and Unc Benched, plus Scatta (Owner) and Roadies (helper). Cold Read · writer is its own sealed seat, separate from Cold Read the challenger.
- **Models:** active models are what Hermes runs now, not the workbook's first choices. Changed since Dec 21: Switchboard is on Opus 5.6, Tripwire on GPT Astra 6.3.
- **Guards:** writer Minds are pinned (A / O / G) against saved records, imports, rule edits and relabelled catalog models. Records and backups from an older baseline can't change model, level, Minds or status, or put Hold, Benched or On call seats on deck. An older "hide from dash" is still honored. Restoring a pre-Dec 23 backup now keeps current seats and brings in only its custom models and logs.
- **Importer:** `scripts/sync-roster.py` counts Core seats as on deck (it returned 0 for the new workbook) and still reads older Rank-column sheets the same way.
- **First pass:** Cold Read ran three sandboxed prompts with credits off and no fallback. Jig then added the relabelled-model guard, fixed option order and asset versions, and extended the tests.
- **Checks (macOS, headless Chrome, simulated accounts only):** roster unit 10/10, roster browser 14/14 (Grid and Rooms overflow at 1920/1440/768/390, Dashboard card at 1440/390), importer 6/6, list-sync 19/19, unified PWA passed, separate PWA identities 6/6, app bar 11/11, dashboard rebuild 8/8. The v02 workbook imports as 20 seats, 9 on deck.
- **Rollback:** revert this commit. The older code ignores the models in records saved on this baseline, but does read their status, level, Minds and On Dash.


## 2026-12-23 | Board sync: 160 trashed takes out, 156 newer takes in | Switchboard (Claude Opus 5.6)

- Scatta approved the removals. The board now has 541 takes. All 304 lyric versions kept their ID, song and words.
- Ten removed takes had a saved score or mark. They are saved outside this repo in Studio `Outputs/s2g-removed-takes-20261223/`. The account records were not changed.
- Studio Desk: a saved desk or backup that names a removed take now opens. Before, it stopped at "Not saved". The prior browser copy is kept once per day, and account scores of removed takes are never cleared.
- Sync: a renamed take keeps its lyric link while the words are identical. Wordless takes with `[i.` in the title, or "instrumental" in the style, are instrumentals. "MisChief (title)" credits read as the writer.
- Studio list: loose recordings and notes with no lyric or take sit behind Show archived songs. "10 of 16" titles are not beat prompts. 14 written songs moved behind the same switch because all their Suno takes are in the trash.
- Checked: every test file that passed before still passes. The 15 that already failed on main were left alone.

## 2026-12-23 | Board sync reads the archived Studio folders | Cold Read (agy gemini-4-neon-medium), checked by Switchboard (Claude Opus 5.6)

- Studio moved `01 Songs` and the old `07 Batches` contents into `99 Archive/Old Working Folders`. `scripts/sync-studio-boards.py` and `lyrics/studio_import.py` now treat those paths as their old names, so ranking and lyric IDs do not change. New packets in `07 Batches/Writing` are still read.
- Verified in throwaway clones against the real folders: all 304 published lyric IDs, including the 42 built from old folder paths, kept their song and exact lyrics. No lyric versions added by the board sync. Old and new layouts gave identical board files. Five new tests; the seven Python test files pass (one existing test skipped, private receipt absent).
- Code only. No board data, page or offline cache changed. No live board sync was run.
- Before the next board sync: it would remove 160 takes now trashed or deleted on Suno and add 156. Removal needs Scatta's OK and `--remove-unavailable`.

## 2026-12-21 05:48 EST | Switchboard (GPT-6.3-astra) + Cold Read (agy gemini-4-neon-medium) | Desk vocals

Local only: desk/voices-1221 from 525b7d8. Added exactly 12 verified Never Enough and Mouth Open vocals, 6 matching lyric versions and two ordered sessions. 533 older take records kept. Updated cache and parity assertions. No ratings accessed. Both widths tested with synthetic owner: exact words/IDs, session selection and order, score and ink reload. Sync 13 passed; active parity passed. Legacy tracker harness timed out at owner-open also on base. Whole-inventory comparison requires private companion fixtures and removal approval, not used. Hold Pages release for explicit approval of these tracks and lyrics.

## 2026-12-20 | Suno Naming Convention v2 titles on the boards | Switchboard (Claude Opus 5.5)

- New `scripts/apply-suno-titles.py`: applies a register of live Suno titles (`[clip_id, title]` JSONL) by exact clip ID to `audio/tracks.js`, `studio/catalog.js` and the `"id","title"` pairs in `lyrics/songs.js`. Title strings only; dry run unless `--write`; rerun is a no-op.
- Applied the Dec 19 v2 rename register (432 verified titles): 372 takes retitled, e.g. `For What_C2A v2_cue` -> `For What [c.2.1]`. IDs, rating keys, order, lyrics and every other field unchanged (masked-diff check), Desk probe: same 299 songs / 533 take IDs before and after.
- `studio/desk/catalog-bridge.js`: writer credit also reads v2 codes (`[m.x.y]` -> MisChief, `[r.x.y]` -> Cold Read) for Unknown-writer takes. Net: 3 takes Unknown -> MisChief; 3 Get Out of My Head takes now show the Suno version (v4/v5).
- `tests/studio-active-parity.test.cjs` expectations moved to the new titles. Node suite: same results as origin/main except that test, which now passes; desk-sync-browser 13 passed. Remaining failures also fail on origin/main (missing fixtures/harness). Offline cache refreshed.

## 2026-12-19 | Desk direct Suno pages | Switchboard (GPT-6.3-astra)

- Removed desktop embed and retry popup. Song list, Workbench and A/B now open the selected song in Suno in a separate tab, keeping mobile app routing. No data changes. Updated loader and shell cache.
- Local checks: Desk browser 13 passed including five links across four user agents, Studio build 9 passed, combined Node suite 54 passed and 1 skipped. Legacy Python browser expectations updated but not run. Pending live verification and real-device handoff.

## 2026-12-19 | Tracker details modal (replaces skinny right-edge drawer) | Antigravity

- Replaced the `460px` far-right docked drawer (`--drw: min(460px, 40vw)`) in `tracker/index.html` and `tracker/tracker.js` with a centered two-column modal dialog (`min(960px, calc(100vw - 48px))`, `max-height: min(calc(100dvh - 48px), 880px)`, `aria-modal="true"`) over a full-viewport blurred backdrop scrim (`z-index: 35`, covering `.rw-bar` cleanly on desktop/tablet and closing on backdrop click). Removed `body.drawer-open` board-squeezing padding/reflow rules; added `scrollbar-gutter: stable` on `html` and `overflow: hidden` when open; kept the phone bottom sheet below `760px` and single-column modal collapse below `820px`.
- Restructured `drawerHTML` with a sticky header (project/lane + prev/next/close), a top summary + inline action bar, a left main column (Title, Next step, Why, Notes, Scatta Comments), and a right metadata sidebar (Readiness, Profile, Project, Owner, Minutes, Value, Important date, Blocker, Source/ID, History, deep link). Converted `First action / Next step`, `Why`, and `Blocker / Waiting on` to auto-growing single-line textareas (`data-singleline`) that wrap cleanly without horizontal clipping and commit on `Enter` with newlines collapsed. Updated `autoGrow` to include border height and `closeDrawer` to commit any focused `[data-field]` before closing. Refreshed offline shell cache (`scattabrain-unified-shell-v5-816254dc1777`).
- Verified (Linux, headless Google Chrome, fake Firebase): `tracker-drawer-comments-browser` 19/19 (updated for centered 1280/2560/900px modal, 780px 1-column collapse, scrim close, `next` autogrow/Enter, and 390px bottom sheet), `tracker-spaces-browser` 9/9 (closes modal cleanly after move), `tracker-sync-browser` 9/9, `tracker-answers-browser` 10/10, `tracker-tasks-import-browser` 10/10, `appbar` 11/11, `list-sync` 19/19; `git diff --check` clean. Screenshots inspected at `2560x1030`, `1440x900`, `900x900`, and `390x844`. Rollback: revert PR merge commit.

## 2026-12-19 | Desk archive sync | Switchboard (GPT) and Cold Read (migration test scenario)

- Clear, bulk Clear, retired takes and History Restore use independent archive flags on the existing account path. Old browsers contribute only known hidden song/take IDs at seed priority, even when ratings already synced. Preserve the original IDs locally before importing. A newer Restore wins. No Suno edits or rules changes. History sits above the phone navbar. Mobile Suno links shipped in PR #53.
- Desk browser 13 passed with simulated accounts (including 390px Restore, offline bulk, Undo/Redo, old profiles, scores preserved). Desk/List unit 29 passed, optional export skipped; Studio board/build, PWA and app bar passed. Legacy Python fixture still times out at owner-open as on prior base. Signed-out Desk accounts read denied. No user exports supplied. Rollback: revert merge to 88b6800; previous code ignores archive records. Live i7 and phone confirmation pending.

## 2026-12-19 | Studio Desk mobile Suno links | Switchboard + Cold Read (Helium Low draft)

- Songs, Workbench and A/B use the selected Suno song on mobile, with Android Chrome intent and HTTPS fallback. Desktop popup unchanged. Updated loader and offline cache. Local only, not deployed; needs phone check after approval.
- Desk sync browser 10 passed incl. mobile click destinations, sync unit, PWA, Studio board and build passed (optional exports skipped). Older desk-tracker.browser.py times out at owner-open on both base bb673a6 and branch. No live audio or account tests.

## 2026-12-19 | Roster: Switchboard on Astra 6.3 (quota plan) | Switchboard (Opus 5.5)

Scatta: "look at roster, quota, and set each agent to the model you think they should be set at for today."

- **Fresh meters, 12:52 EST:**
  - Claude Pro weekly: 79% left, resets Fri 9 AM. Burning 18–19%/d against a 13.5%/d budget, on pace to run out Wed.
  - Codex Plus weekly: 78% left, resets Thu 3:40 PM. Burning 6–12%/d against 15.2%/d.
  - Antigravity Gemini weekly: 36% left, resets today 4:51 PM.
- **Profile tokens, last 48h:** `default` (Switchboard) was ~97M of ~102M Claude tokens. Next were Jig 2.8M, Ledger 1.2M and Talkback 1.1M.
- **Live change (outside the repo):** `~/.hermes/config.yaml` changed from `claude-opus-5-5[1m]` to `gpt-6.3-astra` / `openai-codex`, the same block as MisChief. A test call ran as `gpt-6.3-astra` / `openai-codex` in `state.db`. Other profiles are unchanged.
- **Roster:** Switchboard `activeModel` is now GPT Astra 6.3, `MODEL_BASELINE` is `live-2026-12-19b` (so records saved for the earlier Opus baseline no longer override it), and a history row was added. Tests flipped to match. Assets bumped to `?v=20261219-roster4`; cache `scattabrain-unified-shell-v5-b81fab7a9b4c`.

Verified: unit tests 80/80; `roster-browser` 12/12; `appbar` 11/11; `dashboard-rebuild` 8/8; `tracker-spaces`, `tracker-sync`, `desk-sync` 9/9 each; `unified-pwa` PASS; `dashboard-up-next` PASS; diff check clean.

## 2026-12-19 | Roster: active models match live Hermes configs | Switchboard (Opus 5.5)

Scatta: "update data to match current data including active models."

- **Active models (`roster/roster-model.js`):** refreshed from each profile's `config.yaml` `model.default` (`hermes profile list`, 12:35 EST). Switchboard, Talkback, Tripwire and Jig changed from GPT Astra 6.3 to **Opus 5.5**. The other seats already matched: Cue, Receipts and Ledger on Opus 5.5; MisChief and Needle on Astra 6.3; Cold Read on Gemini Neon; Customs on DeepSeek V4.1 Flash; Radar on OpenRouter Auto; Unc on DeepSeek Unc; Roadies (compression) on Haiku 5.5 in every profile.
- **Seat info:** Cold Read's role is now **Default runner · Outside reader**. Its job and notes describe the Dec 13 routing: most bounded work runs on Gemini Neon through agy, with no fallback and standing S2G/Studio approval, and the OpenRouter `neon` profile stays public-only. Jig's note matches its live model. New history row, and the baseline note now reads "match live Hermes configs as of Dec 19, 2026, 1:00 PM". Open items: Talkback's sign-in item notes it now runs on the Claude route. New item: the Dec 19 workbook still lists Astra for those four seats.
- **Saved records no longer mask a refresh:** On Dash toggles used to copy the seat's model into Firebase, so an old snapshot would have hidden the new defaults. Seat records are now stamped `baseline: "live-2026-12-19"` (`MODEL_BASELINE`). `mergeState` applies a saved `activeModel` only when its record carries the current tag, and `seatToRecord` snapshots the model the page is showing, not the stored one. On Dash, level, Minds and status edits still carry over.
- Bumped roster assets to `?v=20261219-roster3`; cache `scattabrain-unified-shell-v5-56f54979cc8c`.

Verified (macOS, Google Chrome, fake Firebase): unit tests 80/80 (new baseline test checks all 14 seat models plus untagged, old-tag and current-tag records); `roster-browser` 12/12 (Switchboard change flow now goes Opus → Astra → Undo); `appbar` 11/11; `dashboard-rebuild` 8/8; `tracker-spaces`, `tracker-sync`, `desk-sync` 9/9 each; `unified-pwa` PASS; `dashboard-up-next.browser.py` PASS; `sync-roster.test.py` 4/4. Cross-version probe: deployed `6777d8c` toggles Talkback (saving an Astra snapshot), then the new code on the same backend shows Opus 5.5 with On Dash still off, and a new toggle plus reload keeps Opus and stamps the record. Control: without the `seatToRecord` change, that toggle brought back Astra. `git diff --check` clean.

## 2026-12-19 | Roster: Import JSON respects allowed Minds | Switchboard (Opus 5.5)

Follow-up to PR #49 review note 1.

- **`roster/roster.js`, `roster/roster-model.js`:** Import JSON now applies the dropdown's rule. Each imported seat's `activeModel` must belong to one of that seat's allowed Minds (imported Minds, or the current ones if the file has none). Otherwise the seat keeps its current model and the toast names it ("kept current model for Cue (Mind not allowed)"). New `modelFitsMinds()` helper. The check is on the import path only, so editing Mind rules never silently swaps a live model.
- Bumped `roster-model.js` / `roster.js` to `?v=20261219-roster2` (`dash/index.html`, `sync/owner-board.js`, `service-worker.js`); cache refreshed to `scattabrain-unified-shell-v5-e84cb43deb1b`.

Verified (macOS, Google Chrome, fake Firebase): node unit tests 79/79 (new `modelFitsMinds` test); `roster-browser` 12/12 (new import check fails on the pre-fix `roster.js` and passes on the fix); `appbar` 11/11; `dashboard-rebuild` 8/8; `tracker-spaces`, `tracker-sync`, `desk-sync` 9/9 each; `unified-pwa` PASS; `dashboard-up-next.browser.py` PASS; `sync-roster.test.py` 4/4; `git diff --check` clean.

## 2026-12-19 | Roster page & Dashboard On deck card | Antigravity

Branch `roster/page-and-dash-card`. **Merged 2026-12-19 as `fa4ea9a` (PR #49) and deployed.** Switchboard's Mac review on head `cdc1a20` passed every suite, including `unified-pwa.test.cjs` on macOS Chrome. GitHub Pages build `fa4ea9a` is `built`, and 10 changed files (roster/*, dash/index.html, dash/roster-card.js, dash/dashboard.js, shared/appbar.js, service-worker.js, sync/owner-board.js) are HTTP 200 and byte-identical to the merge commit.

- **New `/roster/` page (`roster/roster-model.js`, `roster/index.html`, `roster/roster.css`, `roster/roster.js`):** Owner-gated (`sync/owner-board.js`, `data-board="roster"`, matching Tracker CSP and dark-purple Runway theme) with Scatta hero, four color-coded rooms (**The Lab** blue, **The Booth** purple, **Research Desk** green, **Guest** amber), and **Roadies** helper bar. Seeded from `Lower Education Roster 2026-12-19.ods` with the Cue=`A` / MisChief=`O` Mind swap fixed and no private local paths.
- **Model switching & rules:** Dropdowns strictly enforce each seat's allowed Mind (`A` / `O` / `G` / `Custom`), grouping seat-level/recommended options above same-Mind step-downs, with an explicit **Change** button, Undo toast, inline mid-round confirmation guard on writers (**Cue**, **MisChief**), **On Dash** switches (defaults exclude Scatta, Radar, Unc, Roadies), **Edit rules** mode (Level, Minds, Status, `+ Add model`), filter pills (`Active`, `On Dash`, `Benched`, `All`), search, and tabbed reference panels (`Model Levels`, `Rooms`, `Change Log`, `Open Items`). Tombstoned records are restored automatically before upserts and Undo.
- **Cross-device sync & Dashboard card (`dash/roster-card.js`, `dash/index.html`, `dash/dashboard.js`, `dash/dashboard.css`):** Syncs via existing `ListStore`/`ListSync` at `planners/the-grind-scattabrain-2026/rosterSync/accounts/<uid>` (covered by verified owner-only RTDB rules; no rule changes). Added movable/resizable read-only **On deck** card (`data-card="roster"`, hidden on `?layout=` wall screens and iframes) plus **Roster** owner chip on Dashboard. Model changes on S2G do not modify local Hermes configs.
- **Nav, offline cache, agent export & CLI (`shared/appbar.js`, `sync/owner-board.js`, `scripts/refresh-board-cache.py`, `service-worker.js`, `scripts/sync-roster.py`):** Added **Roster** to the shared app bar (`runway-atlas.png` slot `2,0`), bumped `?v=20261219-roster1` on modified assets, added `/roster/` offline shell/fallback, refreshed cache (`scattabrain-unified-shell-v5-26cd7ba0923f`), and added **Copy On-Deck** (Markdown), **Export JSON** (`s2g-roster-on-deck-v1`), Import JSON, and stdlib-only dry-run-by-default `scripts/sync-roster.py` (refuses repo writes unless overridden; warns on Mind mismatches in `.ods`/exports). Updated `README.md`.

Verified (Linux, headless Google Chrome via Playwright, fake Firebase):
- `node --test tests/roster-model.test.cjs` 7/7; `dashboard-layout` / `dashboard-hourly` / `dashboard-weather` / `next-task` / `usage-widgets` / `list-sync` passed (71/71).
- `python3 -B tests/sync-roster.test.py` 4/4; `python3 -B tests/usage-feed.test.py` 4/4.
- `tests/roster-browser.test.cjs` 11/11 (owner gate, Mind filtering, Change/Log/Undo, writer guard, cross-device sync to Roster B + Dashboard On deck, `?layout=wall`, Edit rules, Export JSON, reset + re-edit tombstone check, 1920/1440/768/390px overflow).
- `tests/appbar.test.cjs` 11/11 (now includes `/roster/`); `tests/dashboard-rebuild.browser.test.cjs` 8/8 (checks `#rosterCard` hidden on `?layout=wall`); `tests/tracker-spaces-browser.test.cjs` 9/9; `tests/tracker-sync-browser.test.cjs` 9/9; `tests/desk-sync-browser.test.cjs` 9/9 (1 optional real-export skip); `python3 tests/dashboard-up-next.browser.py` PASS (all 4 groups).
- Offline SW check passed for `mm/`, `tracker/`, `roster/`, and `dash/` under `scattabrain-unified-shell-v5-26cd7ba0923f`. `tests/unified-pwa.test.cjs` stopped at line 63 on untouched archived `index-legacy.html` (`400px > 390px` under Linux headless font metrics).
- `git diff --check` clean; synthetic screenshots inspected at 1440px and 390px (polished dropdown labels and search placeholder). No Google Drive files edited; no deploy or merge.

## 2026-12-18 | Dashboard: clock fills its card, drag-corner resize | Switchboard (Opus 5.5)

`dash/clock-resize-1218`, Scatta's feedback on the rebuilt dashboard: "I need my clock big… fill the card", "remove date", "drag corner to resize… the + − < > snaps are way too big".

- **Clock (`dash/index.html`, `dash/dashboard.js`, `dash/dashboard.css`):** removed the date line from the Clock card (the app bar still shows the date) and the card header. `fitClock()` measures the time at 100px and scales it to fill the card's inner box (width or height, whichever runs out first) on every tick and card resize. AM/PM is a small chip that appears on hover. Default card height 180px.
- **Resize (`dash/layout.js`):** removed the ◀ ▶ − + ↓ ↑ buttons. Edit layout now shows ⠿ Move (drag to reorder, unchanged), Hide, and a resize corner on every card. The grid runs 4 sub-columns per column (24 at 1920, 16 at 1440; phones stay 1), so width snaps in quarter-column steps; height is free in px (60–2400), sticks to other cards' bottom edges within 10px, and any card can keep one (overflow scrolls). Arrow keys on the corner nudge; double-click clears the height. Old saved fractions still resolve. Phones force every card full width. Window resizes re-measure immediately.
- Cache: `?v=20261218-dash3` on dashboard.css/js and layout.js; offline shell refreshed.

Verified (Mac, Chrome for Testing 1243 via Playwright): `tests/dashboard-layout.test.cjs` 11/11 (3 new: fine grid, corner snap, heights); `tests/dashboard-rebuild.browser.test.cjs` 8/8 six runs in a row (new: real mouse drag of the handle and corner, clock fills ≥85% of its box with no date and its font grows >1.5× after a corner drag); usage-widgets 22/22, hourly 6/6, weather 3/3, next-task 10/10, appbar 10/10, unified-pwa pass, dashboard-up-next.browser.py pass. Screenshot checked at 1920: clock fills the card width, no clipping. The 390px check initially failed intermittently (layout settled after ~200ms with the new sub-columns); fixed by a resize listener and a full-width phone rule, and the test now waits for the layout rather than a fixed 80ms. Not yet checked on Scatta's 4K screen.

Deployed 2026-12-18 | Switchboard: PR #48 merged (00fc996); GitHub Pages built 00fc996; live layout.js, dashboard.js, dashboard.css, dash/index.html and service-worker.js match main byte for byte. Open: Scatta's check on his screen (reload the dashboard once so the new service worker takes over).

## 2026-12-18 | Dashboard rebuild (Scatta's S2G list items 12–13) | Cold Read (Gemini 4 Neon Medium via agy)

`s2g/nav-cleanup-1218` (local only, not deployed).

- **Split AI usage into 7 movable, resizable cards (`dash/index.html`, `dash/dashboard.js`, `dash/dashboard.css`):** Broke up the monolithic AI usage block into independent layout cards: (1) AI usage chart + provider filter (`usage-chart`), (2) Codex (`usage-codex`), (3) Claude (`usage-claude`), (4) Antigravity (`usage-antigravity`), (5) Usage alerts (`usage-alerts`), (6) Quota per day (`usage-daily`), and (7) Local log activity (`usage-logs`). Kept all existing data and forecast logic in `dash/usage-widgets.js`.
- **Movable, compact Up Next (`dash/index.html`, `dash/up-next.js`, `dash/dashboard.css`):** Unfroze the Up Next panel and moved it into `main.grid` as a normal `data-card="up-next"` tile that can be reordered, resized, and hidden in Edit layout mode, while staying compact when empty and hidden on `?layout=` wall screens.
- **Read-only Tracker card (`dash/tracker-card.js`, `dash/dashboard.js`):** Added a `Tracker` card (`data-card="tracker"`) that reads open items read-only from the existing Tracker sync store (`planners/the-grind-scattabrain-2026/trackerSync/accounts/<uid>` via `ListSync`, with read-only local cache fallback `grind.tracker.v2` — no new sync rules needed). Shows the top 5 open items with title, due date/lane hint, and profile pill (`Life`, `Studio`, `ALL CAPS`, `Work`), plus an **Open Tracker** link. Hidden on `?layout=` wall screens.
- **Balanced non-stretching grid & consistent card headers (`dash/dashboard.css`, `dash/layout.js`):** Switched `.grid` to `align-items: start; grid-auto-flow: dense;` so tall cards no longer stretch their neighbours into empty space. Made Clock compact at the top, let Weather and Calendar shrink to their content, unified `.tile-head` styling across all cards, and tuned default spans for 1920 (6 cols), 1440 (4 cols), 1024 (3 cols), and 390 (1 col). Added legacy layout fallback (`legacyIds: ["usage"]`) in `dash/layout.js` so old saved layouts fall back cleanly to the new defaults. Kept the shared app bar on `dash/`.
- **Rounded floats, legend & end-label fixes (`dash/usage-widgets.js`):** Rounded 6h speed-up points, daily points, and used percentages to 1 decimal place (eliminating raw floats like `6.66999999999995` and `46.35999999999999`). Grouped the runway chart legend into two balanced rows (series/pace + resets) and increased minimum vertical separation between end labels to prevent collisions.
- **Cache & versioning:** Bumped `?v=20261218-dash2` on updated `dash/` assets, added `./dash/tracker-card.js?v=20261218-dash2` to `service-worker.js` `APP_SHELL`, and refreshed the offline shell (`scattabrain-unified-shell-v5-4360706c363e`).

Verified (before → after):
- `node --test tests/usage-widgets.test.cjs`: 21/21 → 22/22 (added float rounding & legend row test)
- `node tests/dashboard-layout.test.cjs`: 7/7 → 8/8 (added legacy layout fallback test)
- `node tests/dashboard-hourly.test.cjs`: 6/6 → 6/6
- `node tests/dashboard-weather.test.cjs`: 3/3 → 3/3
- `node tests/next-task.test.cjs`: 10/10 → 10/10
- `node tests/dashboard-rebuild.browser.test.cjs` (new, Chrome via Playwright): 7/7 (split cards, float rounding, read-only Tracker card, movable/resizable Up Next, legacy fallback, 1920/1440/1024/390px layout & compact Clock, `?layout=wall` privacy)
- `python3 tests/dashboard-up-next.browser.py`: PASS (app shell precache, 1440px, 390px, edges)
- `node tests/appbar.test.cjs`: 10/10; `node tests/unified-pwa.test.cjs`: PASS. Local only, not deployed.

## 2026-12-18 | Nav cleanup (Scatta's S2G list items 4, 6–10) | Cold Read (Gemini 4 Neon Medium via agy)

`s2g/nav-cleanup-1218` (local only, not deployed).

- **Item 4 (Root → Tracker):** Archived the old root page as `index-legacy.html` and replaced `index.html` with an immediate client-side redirect (`location.replace`) to `./tracker/` that preserves `location.search` and `location.hash` (keeping `#apply=` links working).
- **Item 6 (Retire Time):** Removed the `Time` nav button everywhere and retired the `#time` route in `index-legacy.html` (hidden, `#timeView` and Grind engine code kept intact; `tests/og-engine.test.html` pointed at `../index-legacy.html`).
- **Item 7 (Studio → Desk):** `Studio` nav button links to `./studio/desk/` relative to site root (`/s2g/studio/desk/`).
- **Item 8 (Shared app bar + 12h clock):** Built one shared component (`shared/appbar.js?v=20261218-nav1`, `shared/appbar.css?v=20261218-nav1`) and wired it into `tracker/`, `dash/`, `studio/desk/`, and `studio/` (Classic). Switched the app bar clock to 12-hour format (`7:05` not `19:05`, no AM/PM text) with small purple seconds and responsive reflow. Updated CSPs on `tracker/index.html` and `studio/desk/index.html` to allow `'self'` stylesheets/images. Added `shared/` assets to `service-worker.js` precache and `scripts/refresh-board-cache.py`, bumped `studio/studio.css?v=20261218-nav1`, and refreshed the offline shell cache.
- **Item 9 (Calendar & Agenda in Life):** Moved `Calendar` and `Agenda` out of the main nav row and into the `Life` dropdown as its first two items (followed by `EHAH`, `Clothing`, `Chores`, `Bank`).
- **Item 10 (Home/Work pill toggle):** Clicking the `Home` profile pill or pressing `H` hides or shows the `Work` pill, stored per device in `localStorage` (`s2g.tracker.hideWork.v1.<scope>`, not synced).

Verified (Chrome via Playwright): new `tests/appbar.test.cjs` 10/10 (items 4, 6–10, 12h clock, all 4 pages at 390/768/1440px, zero page errors); `tests/unified-pwa.test.cjs` pass (updated for root→Tracker redirect and `#time` retirement); `tests/tracker-spaces-browser.test.cjs` 9/9 (updated for 12h clock, Studio→Desk, no Time, H toggle); `tests/dashboard-layout.test.cjs` 7/7; `tests/tracker-sync-browser.test.cjs` 9/9; `tests/tracker-answers-browser.test.cjs` 10/10; `tests/tracker-tasks-import-browser.test.cjs` 10/10; `tests/tracker-drawer-comments-browser.test.cjs` 19/19; `tests/desk-sync-browser.test.cjs` 9/9 (1 optional skip); unit suite (`usage-widgets`, `dashboard-hourly`, `dashboard-weather`, `next-task`, `list-sync`, `vault-sync`, `desk-sync`) 86/86 (1 optional skip). Local only, not deployed.

## 2026-12-17 | Tracker docked details, Scatta Comments; quieter reset note | Cold Read (Gemini 4 Neon Medium via agy) + Switchboard (Opus 5.5)

`tracker/drawer-notes-comments-1217`, Scatta's screenshots of 2026-12-17. (1) "I don't like how the window pops out on the right": on screens wider than 760px the item drawer is now a flush, full-height side panel, and the page (app bar and board) narrows to make room through `body.drawer-open` padding instead of being covered. Phones keep the bottom sheet and scrim. (2) "Make the Notes box expand to the text" / "I need a Scatta Comments section too": Notes grows to fit its text, and the new synced field `comments` (label **Scatta Comments**, 4,000 characters) sits under it. It is handled like `notes` in sync, backups, imports and apply links, field log names and search. Google Tasks import leaves it alone. A ResizeObserver grows the boxes once the drawer has a real size, because a deep link (`#item-…`) draws the drawer before the owner gate shows the page. (3) Dashboard: the active "free full reset" note no longer has the gold box. It is plain muted text. `dashboard.css?v=20261217-blend`; shell cache refreshed.

Executors: Cold Read wrote the three diffs from no-tools briefs. Switchboard merged the overlapping render hunk, added the ResizeObserver fix (the first build did not grow Notes on a deep-link reload) and wrote the new test. Switchboard also made the reset note quieter (no border, normal weight). Codex reviewed the diff read-only.

Verified: new `tests/tracker-drawer-comments-browser.test.cjs` 9/9; it fails on main (drawer not flush). tracker-answers 10/10, tracker-spaces 9/9, tracker-sync 9/9, tracker-tasks-import 10/10, usage-widgets pass, desk-tracker.browser.py pass. Screenshots checked: docked drawer at 1440 px with nothing covered, full Notes and Comments text, reset note muted.

**Status at handoff (2026-12-17 23:04, partial, not committed):** After the entry above, Codex's read-only review found that an old open Tracker tab could erase every Scatta Comment, that the docked layout overflowed at 900px and 1280px, and that Focus mode left out comments. Cold Read's b5 fix plus Switchboard edits added a `commentsCleared` marker (set by `syncCommit` whenever cloud comments go empty), recovery in `applyRemote`, docking only from 1180px, narrow-layout rules while docked, and comments in Focus mode. Codex re-checked: Focus mode is FIXED; old tab and layout are PARTIAL, and it raised races and import or Undo edge cases. The last run of the new test passed 9 checks, then failed on the apply-link check ("A applies the link" timed out). The 1280px check never ran. The full suite fails the same 12 files on main and the branch. That run overlapped the final edits, so it is not a clean result.

**Follow-up (2026-12-18, Switchboard Opus 5.5 + Cold Read b6–b9, Codex read-only reviews; not committed):** The marker approach above was replaced. Comments now sync through their own ListStore `trackerComments` (`planners/the-grind-scattabrain-2026/trackerCommentsSync/accounts/<uid>`, records `{id, text}`). `comments` is no longer a part of the tracker store, so a tab running the old code can't write it. A tab sends a comment only when the text differs from what it last showed (`noteBase` or `noteFallback`), so a tab holding back updates, or a browser with only a local copy, can't overwrite a newer cloud comment. Genuine edits and clears made before the comments store connects are still sent. A local-only comment is created in the cloud only after the store has heard from the cloud (`notesReady`). The sync pill combines both stores. Shared engine: `ListSync.recordsOf` treats a bare `{v:1}` as empty, because Realtime Database drops an empty `records` object and an empty list would otherwise lock itself out. All other shapes still throw. The apply-link check had failed because it targeted an item whose comment was edited by hand, which imports never overwrite (main behaves the same way). It now uses a fresh item. The drawer test loads the pre-change tracker from git `6b15fcd` by default, so the old-tab checks always run.

Verified 2026-12-18: `tests/tracker-drawer-comments-browser.test.cjs` 18/18 (consecutive runs, plus a clean final run). It covers old-tab save, the cloud record surviving, an old tab after a deliberate clear, held-back stale save, local-only stale copy, offline genuine edit, apply-link set and clear, 1280px docked, 900px overlay and phone sheet. Each new regression check failed before its fix. list-sync 19/19, desk-tracker.browser.py pass. Full suite on the final tree: the same 12 failing files as origin/main (album, audio-board, board-identities, boards-catalog-sync, lyric, tasks-sync-browser, vault-sync-browser), nothing new; all tracker, desk, list-sync and vault-sync tests pass. Screenshots at 1440 (docked), 1280 (docked, nothing under the panel) and 900 (overlay) checked. Codex rounds 2–5: old-tab erase, layout, Focus mode, empty envelope and offline-edit loss FIXED. Clearing a comment the tab never saw is accepted as designed (Codex agreed). Codex round 6: the `seenAs` fix confirmed FIXED; two High edge cases remained. (1) Undo of an import after another device cleared a comment brings it back. That is main's whole-board import Undo (it reverts every field, not only comments), accepted as known for this release. (2) A tab that synced, went offline and lost its comments cache could resend a stale comment. `notesReady()` now also requires the comments store to be online and synced right now. A browser test for this path (`a tab that lost its comments cache while offline…`) passes, but it also passed before the change, so the exact race is guarded, not reproduced. Final: drawer test 19/19 twice; tracker, desk, list-sync and vault suites pass. Open: comment records for deleted items stay in the cloud; first-visit seeding shares the tracker seed flag; live Firebase rules for the new path not read (the planner-level owner rule should cover it). Reload every Tracker tab after deploying.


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
