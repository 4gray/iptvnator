---
name: stalker-portal
description: Use when changing IPTVnator Stalker or Ministra discovery, MAC or MAG identity, authentication, API transport, stores, routes, catalogs, series, playback, progress, collections, EPG or remote control.
---

# Stalker Portal

Read `docs/architecture/stalker-portal.md` by topic,
`docs/architecture/stalker-store-api-baseline.md` for store changes,
`docs/architecture/stalker-epg.md` for ITV and
`docs/architecture/remote-control.md` for remote playback.

## Discovery and authentication

- Preserve observed mode in lightweight metadata across restarts.
  `isFullStalkerPortalPlaylist()` uses URL shape only for legacy rows.
  A tokenless `itv/get_genres` list proves simple mode. Shared auth markers,
  HTTP 401/403 or a blank 200 body require authentication confirmation.
  Preserve redirect restrictions. Drain cancelled authentication before
  advancing to avoid invalidating the next candidate's session.
- Default to MAC only. Serial prefill and device ID derivation are separate
  import choices. Never invent identity fields or log credentials.
- Serialize auth by normalized endpoint and MAC. Share tokens only for
  matching wire MAC and session fingerprint. A new token or
  `not_valid` requires `get_profile`. Only status 2 triggers `do_auth`
  followed by another profile with `auth_second_step=1`. Preserve one auth
  retry, watchdog cadence (120 s default) and final HTTP status.
  Distinguish cancellation from empty responses.
- Route playlist-backed catalog, guide and playback requests through
  `executeStalkerRequest()`. Check exceptions in `stalker-request.utils.ts`.
  Probe for repair only on qualifying failures, at most once per source
  configuration per playlist per session. Retry only a proven change.
  Health checks apply completed repairs without starting discovery.
  Keep auth, discovery, profile refresh and row-less collection lookup
  outside this routing. Playlist metadata takes precedence over snapshots.

## Implementation

Keep routes in `libs/portal/stalker/feature`, normalization and store features
in `libs/portal/stalker/data-access`, neutral collections in
`libs/portal/shared/data-access`. Reuse identity, failure and `cmd` helpers
from `@iptvnator/shared/interfaces` across Electron and the web proxy.

- Load all regular season pages. Keep embedded VOD `series[]` separate
  from lazy Ministra markers. `isStalkerSeriesFlag()` accepts only true,
  1 and '1' for `is_series`. `isStalkerInlineSeriesFlag()` also accepts
  case-insensitive 'true' for scalar `series`. Preserve normalized markers,
  VOD origin, natural season order and quick-start parameters in collections.
  Match history by canonical ID (including zero), type and series mode.
- Key lazy progress by parent, provider episode, season key and episode
  number. Exact scoped rows win. Match legacy aliases only within the
  parent and compatible episode metadata. Clear confirmed legacy rows
  only after a successful scoped save.
  Carry `seriesXtreamId` and season/episode through handoff and writes.
- Establish sessions even for streams from `resolveStalkerStaticPlaybackUrl()`.
  Renew temporary links via `create_link` on reconnection, including
  web mini-player handovers. Only downloads persist links.
  Check playback headers and MAG User-Agent separately from authentication.
- Follow `iptvnator-epg` for bulk and short guides. Radio uses inline audio,
  skips EPG and external players, and retains `radio: 'true'`.

Keep `withStalkerContent` loaders on one runtime. Preserve nested categories,
locks, visibility and append retries. Read Local Catalog Copy before changing
Electron browsing. Crawl sequentially, stop on auth refusal or 429 and keep
paging tied to its source.

## Validation

Run affected `shared-interfaces`, `portal-stalker-data-access`,
`portal-stalker-feature`, shared portal and dashboard tests. Use
`web-e2e:e2e-ci--src/stalker.e2e.ts` for web. Choose relevant Electron discovery,
restart, playback headers, embedded MPV or lazy VOD flows.
See `docs/architecture/stalker-mock-server.md` for `reseller-panel`.
