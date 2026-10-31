# RP-BANK v2.5.2 — All-route automatic data synchronization

- Add a central D1 write hook in `lib.js`; successful INSERT/UPDATE/DELETE/REPLACE statements notify the Auto publisher after a short debounce.
- Add table-to-route dependencies so every dynamic Auto board refreshes when its source data changes: announcements, rates, market, converter, gold, history, economy news, world, events, country/currency/union registries, applications, support, feedback, admin, logs, and test status. Static manual/rules/community boards remain unchanged when their content has not changed.
- Extend immediate synchronization to all enabled routes across all configured Discord servers, not only `rates` and `market`.
- Keep `board` and `alert` delivery semantics, but compare fingerprints for both modes to prevent needless edits/posts when rendered content is unchanged.
- Add a rotating 30-second fingerprint scan (up to 80 active boards per tick) to detect direct D1 changes written by external tools that bypass the bot process.
- Re-sync all enabled routes after startup to catch up on data changes made while the bot was offline.
- `/auto global enabled:true`, `/auto preset`, and `/auto resume` now refresh all or the selected active boards immediately.
- Trigger price alerts as soon as currency, rate history, or alert records change; retain a 30-second source fingerprint scan as fallback for direct D1 updates.
- Trigger role Auto reconciliation when currency identity/name/owner/kind, representative, or union-membership data changes; poll a role-source fingerprint every 30 seconds for direct D1 updates while ignoring rate-only changes.
- Poll Auto configuration fingerprints as well, so external changes to channel, layout, delivery, enabled state, or interval trigger immediate refresh of enabled routes when the global board publisher is enabled.
- Version bumped to 2.5.2. No new environment variables or database migration required.
