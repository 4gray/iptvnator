---
name: iptvnator-epg
description: Use when changing IPTVnator desktop or web programme guides, Stalker or Xtream EPG requests, XMLTV imports and mappings, channel previews, time offsets or archive availability.
---

# IPTVnator EPG

## Trace the affected surface

Read the relevant sections of `docs/architecture/m3u-playlist-module.md`
(Global EPG preference, EPG display offset, XMLTV source lifecycle),
`docs/architecture/stalker-epg.md` or
`docs/architecture/xtream-portal-compatibility.md` (Provider EPG, Catch-Up
Playback URLs). TV has a separate adapter in the provider contract in
`docs/architecture/tv-application.md`.

- Check the committed preference through `EpgPreferencesService`. Wait for
  hydration and discard late results even across an off/on cycle. Disabling
  stops imports and lookups while preserving sources, mappings, committed
  programmes and provider logos.
- Check `supportsProviderEpg` for portal requests, including the PWA.
  Resolve XMLTV through `EPG_RUNTIME_BACKEND` at call time. An override
  owns the entire interface. Missing methods disable their capabilities.
  Keep the backend identity stable while the guide is active.
  Keep background failures silent while retaining retry and fallback signals.
- For Electron XMLTV, distinguish parser/import from read-only programme
  search and current-programme batches. All remote XMLTV downloads use
  `XTREAM_CLIENT_USER_AGENT`, regardless of playlist overrides.
  See `iptvnator-sqlite-db-worker`
  and `docs/architecture/sqlite-db-worker.md` (Worker Architecture).
- Trace live rows, the active panel, the guide grid and collections separately.
  Scope asynchronous results to their source, account and channel. Test an
  account switch that reuses the same channel ID.

## Choose the lookup path

- Stalker ITV starts deduplicated `get_epg_info` after reset as soon as
  category or overview rows exist. When settled bulk lacks “now”, queue
  visible previews through `StalkerEpgPreviewQueue` and merge the selected
  channel's short guide with future bulk entries. A saved manual mapping
  owns that live channel even when empty. Widen short requests with
  `shortEpgWindowSize` under negative offsets. Radio skips EPG.
- Xtream Live and visible Recently added cards share `EpgQueueService`.
  Provider previews use `get_short_epg` at zero offset. With any correction,
  cut the preview from the full schedule via `windowEpgItemsAtProviderClock`.
  Panel and grid share `XtreamFullEpgService`.
  Preserve `get_simple_data_table` → legacy `get_simple_date_table`,
  retryable failures, uploaded-guide priority and name recovery. A manual
  mapping excludes automatic name recovery.
- Favorites and Recent use `StreamResolverService` in
  `libs/portal/shared/data-access`. Check both detail and batch paths.
  Stalker collections can fall back to short EPG when mapped data is empty.
  `StalkerRowEpgCache` shares row requests by playlist, session, channel
  and window size. Retire results on source revision changes. Keep the
  detail request independent.
  Use the shared playlist-scoped mapping keys with provider IDs.

## Display and verify

Use `app-live-epg-panel` with `createLiveEpgPanelState()` for timeline/list.
Apply the display offset once per comparison via `epgDisplayTimeMs` or
`epgProviderClockMs`. Preserve raw timestamps for recording and catch-up.
Test both offset signs and a programme boundary. Check M3U and Xtream guide
opening before playback and visible rows loading ahead of coverage scans.

Run affected provider, `services`, `epg-data-access`, `portal-shared-data-access`
or `ui-epg` tests. Pick matching flows from `pnpm nx show project web-e2e`
or `electron-backend-e2e`, including `epg-global-toggle.e2e.ts` in both
runtimes for preference changes, `stalker-live-overview.e2e.ts` and
`xtream-provider-epg.e2e.ts` on web, or `epg-guide.e2e.ts` on desktop.
