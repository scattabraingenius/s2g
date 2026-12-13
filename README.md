# S2G

## Signed-in boards

From `dash/`, the designated Google account sees **Studio Desk** and **Tracker**. Use the existing S2G profile, not a private window. `sync/owner-board.js` checks the Firebase session before loading either board. A direct link stays locked for other users, offline verification failures, frames and layout mode. Signing out of S2G closes the boards. GitHub Pages and the existing catalog are public. This is a display gate, not a server ACL or encryption of browser storage. Use a trusted browser profile. Never put personal records, backups or credentials in the site tree.

- `studio/desk/`: Open `studio/` (Classic) first to refresh its synced data. Desk reads local Classic records without writing them back. Library shows prior data and exceptions. Select **Unlinked Classic audio** to inspect older scores and notes without assigning them to active takes. Four ratings (Writing 30, Delivery 30, Hook 20, Production 20) produce Overall; earlier scores are preserved. Use the save indicator for JSON backup and restore. Select Vocals, Instrumentals or Both, then Suno newest/oldest. The list groups songs; Take arrows and Unrated ↗ follow take dates. + Album creates a local collection; + Pick adds the song. Play opens one separate Suno player window for the selected take. Press Play inside Suno if necessary. If blocked, use Open Suno in the header. No local transport or global Space shortcut.
- `tracker/`: Copies new open browser tasks from The Grind and Up next on first launch. Use Data for another copy, JSON import or backup. Imports merge by ID and keep local edits. Changes do not update the source boards or sync across devices.
- New edits are stored locally under the board and account. Back up before clearing data. For signed-out checks and isolated synthetic owner tests, run `python3 tests/desk-tracker.browser.py` with the local server below running, Chrome and Playwright installed. No real credentials are needed for those tests.

The AI usage banner shows the next verified free Codex reset expiry, separate from automatic quota windows. Missing or stale offers are unverified, not zero. Check Claude’s Limit resets via the banner link. Gemini quota windows do not establish promotional eligibility. On the Mac, `python3 ~/.hermes/scripts/reset_watch.py --preview` checks without saving or sending. The separate hourly watcher tracks each Codex expiration and prompts for a daily Claude check; it never redeems offers.

S2G is a static multi-page app. For the dashboard, run `python3 -m http.server 8765 --bind 127.0.0.1` from this directory and open `http://127.0.0.1:8765/dash/`. Choose All or a provider in AI usage. `dash/usage-widgets.js` calculates weekly and session pace; `dash/dashboard.js` reads the usage feed.

Antigravity uses the shared Gemini CLI weekly and 5h buckets, with starts derived from those durations and their resets. Its feed is snapshot-only: each browser saves current-cycle weekly points while the dashboard is open. The first measurement is a dot. A 24h rate requires a reading near that time in the same cycle. Until then, projections use the week average once available. Clearing site data clears this history.

Run `node --test tests/usage-widgets.test.cjs` for quota checks. Refresh the offline shell with `python3 scripts/refresh-board-cache.py` after dashboard changes.
