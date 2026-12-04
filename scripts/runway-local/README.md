# Mac-local Runway companion

A separate usage-only copy of S2G Runway for macOS. It never starts a listener or changes the hosted dashboard, collector, scheduler, or feed. The local page makes no network requests. It reads the file you explicitly pick and does not store it in browser storage. Do not copy the snapshot to a hosted or synced folder or commit it.

From the checkout, run `/usr/bin/python3 -I scripts/runway-local/runway_local.py install`. It installs in `~/Library/Application Support/RunwayLocal` and refuses to overwrite an existing installation. It uses the already signed-in `~/.local/bin/agy`; no sign-in is performed by the installer.

Double-click `Refresh Runway.command` in that folder. This manually runs `agy usage --json`, retains only the shared Gemini group's two quota windows, and anonymously reads the existing public Codex/Claude feed. It writes `Current Runway.json` (mode 0600) in the private local directory and opens `Runway.html`. Choose `Current Runway.json` in the page. A stale Antigravity reading is hidden after 30 minutes, and the reset of a reported window also hides its prior reading. Failed sources do not block each other. There is no automatic provider polling, model generation, credit usage, or publishing.

To undo, close the local Runway tab and move the `RunwayLocal` folder to the Trash. There is no background job to remove. Changes to the existing public dashboard are not required.
