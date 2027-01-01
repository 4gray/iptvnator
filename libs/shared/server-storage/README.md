# shared-server-storage

The PWA's self-hosted server storage client: the server API client, the
access-token interceptor, user-data storage and its sync queue, server playlist
documents and the local-to-server migration.

Only the web app imports `@iptvnator/shared/server-storage`. The library builds
on `@iptvnator/services` (and the `@iptvnator/services/server-storage-support`
entry for Xtream user-data keys); `services` must not import from here.

Run its tests with `pnpm nx test shared-server-storage`.
