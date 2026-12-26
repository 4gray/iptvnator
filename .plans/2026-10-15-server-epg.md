# Server-side EPG for the Self-hosted PWA — Overview

Spec: `docs/superpowers/specs/2026-10-15-server-epg-design.md`.
Updated 2026-12-26 through `3cffde19a`. The current contracts below take
precedence over the October file maps and snippets. Follow the repository's
[workflow](../docs/development/agent-workflow.md) for installs, scoped checks,
review rounds, integration and the final pre-push gate.

## Order of work

| Step | Deliverable | Dependency and verification |
| --- | --- | --- |
| [3a](2026-10-15-server-epg-3a-provider-epg.md) | Provider EPG in the browser, merged in #1963 | Preserve Xtream and Stalker independently of XMLTV. |
| Parser | Shared Node parser, merged in #2803 | Keep plain XML, chunk boundaries, CDATA (#2770), multilingual fields and date normalization. |
| [3b-2a](2026-10-15-server-epg-3b2-epg-store.md) | Shared XMLTV import and SQLite maintenance, merged in #2876 | Compare both full and unchanged imports with the desktop worker. No schema or IPC change. |
| 3b-2b | Shared read operations | Extract the schedule, current programme, metadata, freshness, time range and search queries behind injected readers. Exercise both the catalogue fallback and the dedicated guide. |
| [3b-1](2026-10-15-server-epg-3b1-renderer-seam.md) | Select the EPG backend at the renderer boundary (#2878) | Independent of the store. Default to the existing Electron bridge. Test each capability separately. |
| [3c](2026-10-15-server-epg-3c-backend.md) | Opt-in server worker and versioned API | Requires 3b-2a and 3b-2b. Validate stream limits, cancellation, profile isolation, restart and stale-source refresh. |
| [3d](2026-10-15-server-epg-3d-pwa.md) | M3U XMLTV in the PWA | Requires 3b-1 and 3c. Check enabled, disabled and offline operation. Release note, screenshots and #444. |
| 3e | Channel mappings and optional XMLTV fallback | After 3d, retain source and profile scoping. See the outline below. |

Each reviewable change starts in a separate worktree from a current base.
Keep dependent changes local until the prerequisite is merged unless the
maintainer requests stacked PRs. Keep open branch history intact. Apply
`no-release-note` to behavior-preserving refactors. Include the synthetic
before/after table and verify result equality alongside timing, peak RSS
and the existing rollback switches. Use fresh copies of the same starting
database for each run. Keep provider inputs and profile details private.

## Shared contracts

### A. Renderer EPG backend (3b-1; used by 3d)

`libs/shared/interfaces/src/lib/epg-runtime-backend.ts`, exported from the
`@iptvnator/shared/interfaces` barrel:

```ts
import type { ElectronBridgeApi } from './electron-api.interface';

/**
 * Bridge methods the renderer's EPG layer calls. A capability is "the method
 * is present on the selected backend".
 */
export const EPG_RUNTIME_BACKEND_METHODS = [
    'fetchEpg',
    'forceFetchEpg',
    'cancelEpgFetch',
    'openEpgFileDialog',
    'clearEpgData',
    'clearEpgDataForSource',
    'reconcileEpgSources',
    'getChannelPrograms',
    'getCurrentProgramsBatch',
    'getEpgChannelMetadata',
    'getEpgChannels',
    'checkEpgFreshness',
    'getEpgProgramsForChannels',
    'getEpgProgramCoverage',
    'searchEpgPrograms',
    'findEpgAirings',
    'onEpgProgress',
    'getEpgMapping',
    'getEpgMappingsBatch',
    'setEpgMapping',
    'deleteEpgMapping',
    'searchEpgChannels',
] as const;

export type EpgRuntimeBackendMethod =
    (typeof EPG_RUNTIME_BACKEND_METHODS)[number];

export type EpgRuntimeBackend = Partial<
    Pick<ElectronBridgeApi, EpgRuntimeBackendMethod>
>;
```

`libs/services/src/lib/epg-runtime-backend.token.ts`, exported from the
`@iptvnator/services` main barrel:

```ts
import { InjectionToken } from '@angular/core';
import type { EpgRuntimeBackend } from '@iptvnator/shared/interfaces';

/** Resolves the EPG backend on every call, as `window.electron` is read today. */
export type EpgRuntimeBackendResolver = () => EpgRuntimeBackend | undefined;

export const EPG_RUNTIME_BACKEND = new InjectionToken<EpgRuntimeBackendResolver>(
    'EPG_RUNTIME_BACKEND',
    {
        providedIn: 'root',
        factory: () => () =>
            typeof window === 'undefined' ? undefined : window.electron,
    }
);
```

- `RuntimeCapabilitiesService` delegates XMLTV checks to
  `EpgRuntimeCapabilities`. Each check inspects the selected backend only.
  Missing methods remain unavailable even if a different backend has them.
- Use `isElectronRuntime()` for the pre-bootstrap server instance probe
  before Angular injection is available.
- Resolve pending reads after preference hydration. Reconcile sources
  after playlist inventory loads. Only a preload acknowledgement updates
  native scheduler state.
- Keep a stable backend object per active guide. Xtream uses that identity
  to invalidate cached and in-flight name matches on a switch. In 3d create
  the server backend lazily to avoid a DI cycle with `ServerStorageSession`.
- Keep cancellation independent from progress. Explore airings require a
  separate optional method and the existing parental lock checks. The server
  does not implement that method in 3c. Desktop enablement of the background
  scheduler remains a desktop preference.
- `supportsProviderEpg` (3a) is a separate getter on
  `RuntimeCapabilitiesService` and does not use this token.

Keep the collection optimizations from master in the server adapter.

- #2877 reads the current programmes for Favorites and Recently viewed in
  one batch per load. Preserve the provider clock, the absence of a playlist
  source filter and a null entry for every unresolved key. Split requests at
  the server key limit after deduplication. Use per-channel schedules only
  when batch support is unavailable or the existing switch disables it.
- #2874 reuses fresh rows on selection for up to one minute. Keep the
  existing invalidation on source, mapping, preference and clock changes.
  Check both collection rollback switches and their removal dates in
  `tools/kill-switches/kill-switches.json` before changing these paths.

### B. Shared storage and queries (3b-2a, 3b-2b and 3c)

The [store entry point](../libs/shared/epg-store/src/index.ts) and the
[XMLTV contract](../docs/architecture/m3u-playlist-module.md#streaming-xmltv-parser)
define the import API. Pass one dedicated connection to `EpgImportWriter`.
Call `runEpgImport` with that writer, the URL and an opener which supplies a
decoded byte stream. Close the connection in the runtime's finally block.
`clearAllEpgData` and `clearEpgSource` take the connection and an explicit
flag for the validators table. Desktop catalogue handoff stays in Electron.

Preserve the following measured work from master in every runtime.

- #2686 and #2743 use a bounded timestamp cache and parse simple records
  directly. HTTP content decoding precedes gzip/XZ file detection.
- #2751 uses file-backed staging with 16 KiB pages, 250-row batches, indexed
  coverage and archive comparison. Recheck the data version at publication.
- #2759 skips unchanged payloads, handles sparse rescheduling and maintains
  only known indexes. Keep legacy files, custom indexes and rollback safe.
- #2772 raises the default 8 MiB guide cache to 32 MiB for a large publish
  and restores the previous budget even on failure. #2774 allows preparation
  of one additional remote guide during publication of at least 100,000 rows.
  A single writer publishes in order. Never bypass it on a 304.
- Keep conditional requests tied to the final target, strong ETag, ownership
  and retention boundary. Keep cancellation, commit heartbeats and freshness
  changes in the same transaction as the data.

For 3b-2b, preserve the current read-worker path, fallback on catalogue
migration, UTC instant comparisons, manual mappings and access checks.
Compare results and query plans on a populated guide, including a scoped
current-programme batch, one schedule, one guide window and search.
Keep reader dependencies out of the import worker.

The [query entry point](../libs/shared/epg-store/src/queries/index.ts)
is `@iptvnator/shared/epg-store/queries`. Load it from a reader, keeping
the import worker independent of the query code. The host owns the
connection, registers the SQLite time functions and selects the active
guide before any read.

```ts
const queries = new EpgQueries({ getDb, nowMs, logger, resolveMapping });
const guide = new EpgGuideQueries(getDb, queries, logger);
```

- Use `queries` for schedules, current programmes, names and metadata.
  Only Electron supplies the optional manual mapping callback for a single
  channel. Resolve batch and guide keys in the host. A server without a
  catalogue must be able to read a standalone guide.
- Use `guide` for bounded windows and coverage. Keep the existing worker
  fallback on strict read failures. Preserve the difference between
  empty coverage and a failed lookup.
- Pass the native guide handle to `searchEpgPrograms` for index detection.
  Pass the Drizzle connection and a cutoff to `isEpgSourceFresh`.
  Source authorization, aggregate freshness and scheduling belong to the host.
- A source URL filter expresses programme preference, including legacy and
  fallback matches. It does not isolate profiles. Select an authorized,
  isolated guide before applying these filters in 3c.

For 3c, bootstrap a dedicated guide using the existing
`@iptvnator/shared/database/epg-cache` schema and indexes, add the validator
table and verify migration idempotence. Use the same archive policy during
publication. Keep scheduled maintenance separate from playlist metadata and
invalidate stale HTTP validators if it removes programmes.

The static asset gzip configuration in #2880 affects delivery of the PWA.
Server imports still need independent streaming limits for XMLTV bodies.
Introduce bounded streaming in the web backend before exposing server import.
Keep the existing `/parse-xml` response and provider limits compatible for
external callers. The PWA should query windows through `/v1/epg`. Maintain
independent limits for wire and decompressed bytes, validate every redirect,
abort and close on overflow, and reject local files. The opener applies
decoding, passes transport errors through and maps failures at the server
boundary. Proposed `ValidatedHttpClient` streaming mode:
`stream(url, { maxBytes, timeout?, signal?, headers?, params?, onConnect? })`
resolves at the final 2xx headers with
`WebBackendHttpStream { stream, requestUrl, finalUrl, headers, status }`,
body not decompressed. Failures before headers are `ProviderRequestError`
as in `get()`; the stream fails with `ProviderBodyTooLargeError`
(`code === PROVIDER_BODY_TOO_LARGE_CODE`, `'ERR_PROVIDER_BODY_TOO_LARGE'`,
exported from `provider-response.ts`) past `maxBytes` wire bytes, or with
`ECONNABORTED` after `timeout` of socket inactivity.

Electron keeps its worker entry, fetch orchestration, generation fences,
error classification (private network, TLS) and IPC; they call this API.

### C. HTTP contract (3c; used by 3d)

`libs/shared/interfaces/src/lib/server-epg.contract.ts`, exported from the
barrel. Routes under `/v1/epg` (`/api/v1/epg` behind the Docker nginx).

```ts
import type {
    ElectronBridgeEpgProgressStats,
    ElectronBridgeSecurityErrorCode,
} from './electron-api.interface';

export const SERVER_EPG_ROUTES = {
    settings: '/v1/epg/settings',
    status: '/v1/epg/status',
    import: '/v1/epg/import',
    clear: '/v1/epg/clear',
    current: '/v1/epg/current',
    metadata: '/v1/epg/metadata',
    channelPrograms: '/v1/epg/channel-programs',
    window: '/v1/epg/window',
    coverage: '/v1/epg/coverage',
    search: '/v1/epg/search',
} as const;

export const SERVER_EPG_LIMITS = {
    settingsUrls: 50,
    importedSources: 100,
    currentKeys: 500,
    metadataKeys: 500,
    windowKeys: 100,
    coverageKeys: 2000,
    channelPrograms: 500,
    searchLimit: 50,
    bodyBytes: 256 * 1024,
} as const;

export const SERVER_EPG_DEFAULT_REFRESH_TIME = '04:00';

export const SERVER_EPG_ERROR_CODES = {
    HttpStatus: 'epg_http_status',
    Network: 'epg_network',
    Timeout: 'epg_timeout',
    TooLarge: 'epg_too_large',
    ParseFailed: 'epg_parse_failed',
    Empty: 'epg_empty',
    TooManySources: 'epg_too_many_sources',
} as const;

export type ServerEpgErrorCode =
    | (typeof SERVER_EPG_ERROR_CODES)[keyof typeof SERVER_EPG_ERROR_CODES]
    | ElectronBridgeSecurityErrorCode;

export interface ServerEpgSettings {
    readonly urls: readonly string[];
    readonly refreshTime: string; // "HH:MM", 24 h, server time zone
}

export interface ServerEpgSettingsUpdate {
    readonly urls?: readonly string[];
    readonly refreshTime?: string;
}

export type ServerEpgSourceState = 'idle' | 'queued' | 'loading' | 'error';

export interface ServerEpgSourceStatus {
    readonly url: string;
    readonly owners: { readonly global: boolean; readonly playlists: number };
    readonly state: ServerEpgSourceState;
    readonly queuePosition?: number;
    readonly stats?: ElectronBridgeEpgProgressStats; // while loading
    readonly lastAttemptAt?: string;  // ISO
    readonly lastSuccessAt?: string;  // ISO
    readonly channels?: number;       // from the last success
    readonly programmes?: number;
    readonly errorCode?: ServerEpgErrorCode;
    readonly errorHost?: string;
}

export interface ServerEpgStatus {
    readonly revision: number;
    readonly refreshTime: string;
    readonly timeZone: string;        // IANA name the server schedules in
    readonly nextRunAt: string | null; // ISO
    readonly sources: readonly ServerEpgSourceStatus[];
    readonly totals: { readonly programmes: number; readonly databaseBytes: number };
}

export interface ServerEpgImportRequest {
    readonly urls?: readonly string[]; // omitted: every source
    readonly force?: boolean;
}

export interface ServerEpgClearRequest {
    readonly url?: string; // omitted: all data
}

export interface ServerEpgCurrentRequest {
    readonly channelIds: readonly string[];
    readonly sourceUrls?: readonly string[];
    readonly nowMs?: number;
}

export interface ServerEpgMetadataRequest {
    readonly channelIds: readonly string[];
    readonly sourceUrls?: readonly string[];
}

export interface ServerEpgChannelProgramsRequest {
    readonly channelId: string;
    readonly sourceUrls?: readonly string[];
}

export interface ServerEpgSearchRequest {
    readonly term: string;
    readonly limit?: number;
}
```

`POST /v1/epg/window` and `/coverage` take `ElectronBridgeEpgGuideWindow`.
Answers: `GET|PUT settings` → `ServerEpgSettings`; `status` and `import`
(`202`) → `ServerEpgStatus`; `clear` → `{ success: true }`; `current` →
`Record<string, EpgProgram | null>`; `metadata` →
`Record<string, EpgChannelMetadata | null>`; `channel-programs` →
`EpgProgram[]`; `window` → `Record<string, EpgProgram[]>`; `coverage` →
`string[]`; `search` → `ElectronBridgeEpgSearchProgram[]`. Every answer has
`Cache-Control: no-store`.

`server-storage.contract.ts` gains:

```ts
export interface ServerInstanceFeatures {
    readonly epg?: boolean;
}
// ServerInstanceInfo: readonly features?: ServerInstanceFeatures;
// ServerStorageStatusResponse: readonly epgDatabaseBytes?: number;
```

### D. Environment (3c)

| Variable | Values | Default |
| --- | --- | --- |
| `IPTVNATOR_EPG` | `on`, `off` | `off` in 3c, `on` from 3d; ignored without `IPTVNATOR_STORAGE=server` |
| `IPTVNATOR_EPG_ALLOW_PRIVATE_NETWORKS` | `1`/`true` | off; `IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS=1` implies it |
| `IPTVNATOR_EPG_MAX_MB` | positive integer | `1024` (decompressed per source) |
| `TZ` | IANA zone | container default (UTC); the schedule uses it |

## Product decisions from the plan review (2026-10-15)

- 3a shows Settings → EPG in the PWA with only the display settings (EPG
  time offset and view mode) when provider EPG is available; the XMLTV
  source part stays hidden without XMLTV capabilities.
- 3a checks Xtream catch-up (timeshift URL) in the browser players against
  a real provider; if it does not play, archive actions are hidden in the
  PWA until a separate task fixes them.
- 3a's loading skeleton follows the per-source EPG rule (no row jump).
- 3d saves the daily refresh time through the Settings Save bar together
  with the URL list (one `PUT /v1/epg/settings`).
- 3d shows a separate "On the server" list of every imported source
  (including playlist-owned ones) below the URL list; inline status chips
  on URL rows stay and use 24 h freshness in server mode.
- 3d's import progress panel shows only imports started on this device.
- 3d: "Clear EPG data" re-imports every source; playlist info accepts only
  http(s) EPG URLs in server mode; an offline start shows an empty list
  with the offline banner.

## Decisions to keep in mind

- Never add files to `tools/eslint/max-lines-baseline.mjs`. New production
  files stay under 300 lines; split oversized query services at the read boundary
  and remove their obsolete exceptions.
- Never log XMLTV URLs, query strings or fetched bodies; log error names,
  codes and hosts.
- Source URLs travel only in JSON bodies, never in query strings.
- Electron behavior does not change in 3b-1, 3b-2 or 3c. The full
  `electron-backend` suite and the Electron EPG E2E (`epg.e2e.ts`) are the
  regression signal.
- `apps/electron-backend/build-worker.js` keeps its own esbuild alias table:
  keep the store alias in sync with the public entry points.
- New i18n keys are translated in all locales; `pnpm run i18n:check` must
  pass (3a, 3d).

## 3e outline (plan written after 3d)

- Mappings stay in the profile catalogue (`epg_channel_mappings`). Supply
  `resolveMapping` to `EpgQueries` for one schedule. Resolve batch and
  guide keys in the host before querying the active guide.
- Routes: `GET|PUT|DELETE /v1/epg/mappings`, batch read, EPG channel search;
  the server backend gains the mapping methods, so `supportsEpgMapping`
  turns on by itself.
- Xtream and Stalker channels use XMLTV through their mapping keys
  (`xtream:{playlistId}:{id}`, `stalker:{playlistId}:{id}`).
- Deleting a playlist deletes its mappings.
