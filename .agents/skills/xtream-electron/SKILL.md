---
name: xtream-electron
description: Use when changing IPTVnator Xtream API connections, account status, EPG, catch-up, routes, Signal Store, content identity, imports, search, deletion or playback in Electron or the PWA.
---

# Xtream in Electron and the PWA

## Read First

- `docs/architecture/xtream-portal-compatibility.md`
- `docs/architecture/portal-detail-navigation.md`
- `docs/architecture/sqlite-db-worker.md`
- `docs/architecture/vod-multi-source.md`

## Ownership And Runtime

Routed screens live in `libs/portal/xtream/feature`; API, cache, Signal Store,
and data sources in `libs/portal/xtream/data-access`; collection services and
reusable multi-source discovery/resolution in
`libs/portal/shared/data-access`; reusable views in
`libs/portal/shared/ui`; pure contracts/helpers only in
`libs/portal/shared/util`. Screen-session multi-source orchestration stays in
the Xtream feature.

Select `ElectronXtreamDataSource` only through
`RuntimeCapabilitiesService.supportsXtreamSqliteDataSource`; otherwise use the
PWA data source. A generic `window.electron` check is not the capability
contract. Favorites and recent-item operations likewise follow the selected
data source and explicit capabilities.

## Connection and guide

- Use `normalizeXtreamServerUrl` before appending `player_api.php` once.
  Preserve panel subpaths. Reject URL userinfo and redact credentials.
  Try `get_account_info`, omitted action, then `get_profile` as needed.
  Use `resolveXtreamPortalStatus` for auth, status and expiry.
  Only explicit connection testing may opt into HTTP fallback under
  `XtreamConnectionTestService` rules. Never downgrade on auth failure.
- Follow `iptvnator-epg` for short previews, full schedules and XMLTV.
  Use `ProviderCatchUpService.enabled()` for archive actions, including
  experimental web opt-in. Check downloads independently. Use the raw
  programme start and stored server timezone for timeshift URLs.

## Data And Navigation Contracts

- Xtream identity is playlist + normalized content type + provider
  `xtream_id`; collection keys include type and ID. Never resolve colliding
  live/movie/series IDs by number alone. Distinguish SQLite row IDs from
  provider `xtream_id` / `stream_id` / `series_id`.
- Browse and search use canonical item routes. Favorites/recent use
  collection-owned inline detail. Preserve enough provider/route identity to
  recover hidden categories without sending a local database ID to the API.
- Sparse VOD publishes the fallback selection first and recovers its provider
  category in the background. A playable candidate pairs a positive stream ID
  with an extension or an explicit HTTP(S) direct address. Never combine fields
  from incomplete candidates; Favorite/Watched do not require playback fields.
- Electron VOD multi-source covers Xtream movie versions within and across
  playlists, plus locally saved Stalker catalogs. Keep optional card grouping separate from stored identity.

Keep `XtreamStore` lazy via `@iptvnator/portal/xtream/data-access/store`.
Allow saved reads before account confirmation. Guard remote loads and
unfinished import cleanup with `beforeRemote`. Use `XtreamRefreshFlowService`
for refresh. Preserve saved rows during download, unchanged-catalog checks
and merge recovery.
Bind sync progress and the import overlay to the routed playlist. Once the
store matches it, release each ready catalog section independently. Search
and Recently added wait for all enabled types. Reject late detail responses
from the previous selection.

On the SQLite path, large import/search/delete/restore work remains
worker-backed. Renderer-visible DB progress and cancellation use
`operationId`. Xtream API requests use `requestId`, import sessions use
`sessionId`, and the DB worker also has an internal transport request ID; never
conflate any of them.

## Validation

Run both data-source specs plus affected Xtream store/feature tests. Use the
closest atomized flow:

- `web-e2e:e2e-ci--src/xtream.e2e.ts`
- `web-e2e:e2e-ci--src/xtream-connection.e2e.ts`
- `web-e2e:e2e-ci--src/xtream-background-sync.e2e.ts`
- `electron-backend-e2e:e2e-ci--src/xtream-import-wait.e2e.ts`
- `electron-backend-e2e:e2e-ci--src/xtream-catchup-timezone.e2e.ts`
- `electron-backend-e2e:e2e-ci--src/xtream-responsiveness.e2e.ts`
- `electron-backend-e2e:e2e-ci--src/xtream-vod-details.e2e.ts`
- `electron-backend-e2e:e2e-ci--src/vod-multi-source.e2e.ts`
