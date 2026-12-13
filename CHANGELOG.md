# Changelog

## 2026-12-12 | Classic audio coverage | Switchboard (GPT-6.3 Astra)

`f63276b` deployed and verified on Pages. Follow-up on `build/studio-tracker-20261212`: Library now preserves out-of-catalog audio records in a read-only group. Lyric ID matches provide context, never a guessed take score. The signed-in tab title indicates when the board is ready. Refreshed cache and passed browser tests including unlinked notes, zero scores, sign-out and denial cases. Verify owner data locally, not through shared test fixtures.

## 2026-12-12 | Studio Desk and Tracker | Switchboard (GPT-6.3 Astra)

`build/studio-tracker-20261212`: added `studio/desk/`, `tracker/`, `sync/owner-board.js`, signed-in links, offline shell paths, cache hashing and browser coverage. No private seed data. Classic remains available. Verified signed-out Firebase page loads, simulated account denial and sign-out, Classic copy with synthetic edits, catalog parity, scoring, task import, undo, reload and phone/desktop layout. Selected Node checks 34/34, Studio build 9/9 and dashboard Up next checks passed. Separate existing board identity assertion still differs on the lyrics manifest. Verify live Pages, owner sign-in and data coverage separately. New edits are browser-only.

## 2026-12-11 | Studio catalog | Switchboard (GPT-6.3 Astra)

Branch `studio/catalog-20261211-62`: added 62 takes across nine songs to Audio, Lyrics and Studio, refreshed offline cache and updated parity tests. Preserved all 471 prior audio records and existing take-to-song and lyric mappings. During future imports check the nine song groups: the default importer split writer suffixes into extra cards. Verified 533 active IDs, 298 lyric versions, desktop and phone rendering, simulated saved scores and reload via both catalog browser suites. Studio model and Python build/import/sync checks passed with one private receipt skip. The separate manifest identity test expects /lyrics/ instead of / on both the base and this branch. Next: verify deployed files against the release and revisit that legacy manifest check separately.
