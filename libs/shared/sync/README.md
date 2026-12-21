# shared-sync

Renderer clients that sync watch activity (playback positions) and history
(recently viewed) with the local store and, in server mode, the home server.

- `@iptvnator/shared/sync/activity`: activity client, delivery, IndexedDB and
  Electron local stores.
- `@iptvnator/shared/sync/history`: history client and IndexedDB store.

The small contracts other features import (`@iptvnator/services/activity-changes`,
`@iptvnator/services/activity-events`) stay in `services`. This library builds
on `@iptvnator/services/sync-support`; `services` must not import from here.

Run its tests with `pnpm nx test shared-sync`.
