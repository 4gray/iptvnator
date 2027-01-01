# shared-sync

Renderer clients that sync watch activity (playback positions) and history
(recently viewed) with the local store and, in server mode, the home server.

- `@iptvnator/shared/sync/activity`: activity client, delivery, IndexedDB and
  Electron local stores.
- `@iptvnator/shared/sync/history`: history client and IndexedDB store.

The small contracts other features import (`@iptvnator/services/activity-changes`,
`@iptvnator/services/activity-events`) stay in `services`. Neither project
imports the other. The activity and favorites adapters share the record store
from `@iptvnator/shared/sync-storage`. Profile refusal handling comes from
`@iptvnator/shared/interfaces/profiles`.

Run `pnpm nx test shared-sync` for the clients and `pnpm nx test shared-sync-storage`
for IndexedDB. The historical SQLite and backup integration scenarios run under
`pnpm nx test workspace-runtime-data-access`.
