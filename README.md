# S2G

The AI usage banner shows the next verified free Codex reset expiry, separate from automatic quota windows. Missing or stale offers are unverified, not zero. Check Claude’s Limit resets via the banner link. Gemini quota windows do not establish promotional eligibility. On the Mac, `python3 ~/.hermes/scripts/reset_watch.py --preview` checks without saving or sending. The separate hourly watcher tracks each Codex expiration and prompts for a daily Claude check; it never redeems offers.

S2G is a static multi-page app. For the dashboard, run `python3 -m http.server 8765 --bind 127.0.0.1` from this directory and open `http://127.0.0.1:8765/dash/`. Choose All or a provider in AI usage. `dash/usage-widgets.js` calculates weekly and session pace; `dash/dashboard.js` reads the usage feed.

Antigravity uses the shared Gemini CLI weekly and 5h buckets, with starts derived from those durations and their resets. Its feed is snapshot-only: each browser saves current-cycle weekly points while the dashboard is open. The first measurement is a dot. A 24h rate requires a reading near that time in the same cycle. Until then, projections use the week average once available. Clearing site data clears this history.

Run `node --test tests/usage-widgets.test.cjs` for quota checks. Refresh the offline shell with `python3 scripts/refresh-board-cache.py` after dashboard changes.
