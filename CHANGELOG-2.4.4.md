# RP-BANK Discord Bot v2.4.4 — Automated Channel Boards

- Added administrator-only `/auto` command suite: `preset`, `configure`, `status`, `run`, `pause`, `resume`, `remove`, `global`, and `clear`.
- Added delivery modes: persistent editable board, or change-triggered alert message that suppresses duplicate content.
- Added persistent `auto_posts` D1 table with per-route channel, interval, layout, message ID, next run, status and error details.
- Added editable per-channel boards for all 21 configured Discord routes.
- Scheduled due-board checks every 30 seconds; minimum interval 15 minutes and maximum 7 days.
- Updates the same bot-authored message instead of posting repeatedly; all auto posts disable mentions.
- Added global pause control and per-route pause/resume controls.
- Public request, support, and feedback dashboards show aggregated counts to avoid exposing member-submitted details.
- Added `/news`, `/history`, and administrator `/broadcast` commands for previously under-served channels.
- Updated `/help` and README with automated-board commands, route coverage and permissions.
