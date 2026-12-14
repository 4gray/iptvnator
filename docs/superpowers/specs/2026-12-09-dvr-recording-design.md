# DVR Live Recording & EPG Scheduling Design

**Date:** 2026-12-09  
**Status:** Ready for user approval (builder check resolved)  
**Target runtime:** Desktop (Electron)

## 1. Intent and Why

IPTVnator currently exposes live stream recording only inside the experimental **Embedded MPV** player (`mpv` `stream-record`), and stops recording automatically when switching channels or closing the player. The default **Video.js** player, **HTML5** player, and **ArtPlayer** have recording disabled (`recording: false` in `WebVideoControlsAdapter`), and there is no way to schedule future recordings from the EPG—even on providers that explicitly expose schedule-only EPG without catch-up playback.

The user wants to **keep everything else in the application unchanged** and add full Desktop **DVR recording**:
1. A working **Record** button directly on the shared player controls bar (`app-player-controls`) for **Video.js**, **HTML5**, and **ArtPlayer** (alongside existing Embedded MPV, which remains untouched).
2. **Background recording** that continues independently of the video element (surviving channel changes, player navigation, or window minimization) until explicitly stopped or a scheduled end time is reached, with a confirmation warning before closing/quitting Electron while recordings or schedules exist.
3. **EPG DVR scheduling** from the programme details dialog across M3U (Timeline, List, EPG Guide), Xtream (Timeline, List, EPG Guide), Stalker (Timeline, List), and Unified Favorites/Recent.
4. Management of scheduled, active, and completed recordings inside the existing **Downloads → Recordings** workspace.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Support immediate start/stop live recording from the default shared player controls bar (`app-player-controls`, `webPlayerSharedControls = true`) on **Video.js**, **HTML5**, and **ArtPlayer** in Electron.
- Support scheduling future (and immediate whole-programme) recordings from the EPG programme details dialog (`EpgItemDescriptionComponent`) across existing live surfaces: M3U (Timeline, List, and EPG Guide), Xtream (Timeline, List, and EPG Guide), Stalker (Timeline and List), and Unified Live Tab.
- Allow multiple channels to record concurrently in background; when a scheduled job fires on a channel that is actively recording manually (`dvr-manual`), cleanly stop the manual capture and start the scheduled recording so duplicate same-channel streams are avoided (per user decision).
- Warn and ask for confirmation before closing/quitting the desktop window when any recording is active or scheduled (without adding a system tray icon, per user decision; window minimization keeps background recording running).
- Capture HTTP(S) MPEG-TS and HLS (`.m3u8`, including multi-variant master playlists and AES-128 encrypted segments) purely in Node.js inside Electron's main process without requiring external tools (`ffmpeg` or `mpv`).
- Reuse the existing `recordings` SQLite table, `RecordingsService`, `Settings.recordingFolder`, and **Downloads → Recordings** manager UI.
- Preserve 100% of existing behavior for Embedded MPV recording, VOD/catch-up downloads, legacy non-shared player chrome (`webPlayerSharedControls = false`), player layouts, theme styling, settings UI, and PWA mode.

### Non-Goals
- **No Browser/PWA DVR:** Browser/PWA mode remains unchanged (`supportsRecordings` stays Electron-only).
- **No live timeshift ring buffer:** Pausing/rewinding a live broadcast buffer inside the player is out of scope.
- **No transcoding/re-encoding:** Streams are captured losslessly in their native broadcast container (`.ts`, or `.mp4` only when HLS uses fMP4 `#EXT-X-MAP`).
- **No UI redesign or new Stalker EPG grid:** Existing player controls layout, EPG timeline/list/guide chrome, Settings page, and Downloads layout remain untouched outside the additive DVR controls, scheduled list section, and quit/close confirmation modal. Stalker does not gain a new multi-channel grid guide.
- **No legacy vendor-chrome buttons (`webPlayerSharedControls = false`):** *(Minor design call)* Live DVR buttons are wired only through `app-player-controls` (`WebVideoControlsAdapter`), leaving legacy raw Video.js / HTML5 / ArtPlayer chrome untouched.
- **No changes to Embedded MPV `stream-record`:** *(Minor design call)* Embedded MPV continues using its existing `EmbeddedMpvNativeService` recording flow for inline player clicks without deferring to or altering `EmbeddedMpvControlsAdapter`; scheduled EPG jobs run independently in the background Node DVR engine.

### Anti-Goals
- Do not break or overwrite existing `recordings` rows during SQLite migration.
- Do not require users to install `ffmpeg` or compile native addons to record live TV.
- Do not persist or log user credentials, passwords, cookies, portal tokens, `Authorization` headers, or credential-bearing Xtream `/live/{username}/{password}` URLs into `recordings` SQLite columns (`stream_url`, `request_headers`, `dvr_source_json`, `error_message`), diagnostics, or renderer events.
- Do not add a persistent System Tray background daemon when the user confirmed keeping standard window close + confirmation prompt.
- Do not leak open file handles or background HTTP connections on stop, channel switch, or app quit.

## 3. Constraints

- **Module boundaries & file size (`AGENTS.md`):** Production TypeScript files stay under 300 lines (hard cap 400; tests 1200). Nx boundary tags (`scope:*`, `domain:*`, `type:*`) and scoped `@iptvnator/*` aliases must be respected without new circular dependencies.
- **Database upgrade safety:** Users may skip releases. `initDatabase()` must upgrade older `recordings` tables losslessly inside a transaction and be idempotent on repeated startup, tested on real SQLite fixtures.
- **Security & path safety:**
  - Remote URLs must pass `assertRemoteUrlAllowed(url, { allowPrivateNetworks: true })` and `requestWithValidatedRedirects`.
  - Recording files must reserve paths atomically (`openSync(..., 'wx')`), never overwrite existing files, and reject symlinks/traversal.
  - Preferred recording folder (`Minor design call` reconciling folder security and existing Settings): `Settings.recordingFolder` currently accepts free-form text input as well as native dialog selection via `selectRecordingFolder()`. To preserve existing Settings without forcing a Settings migration or re-picking folders, `dvr-file-reservation.ts` validates the resolved folder directly in Electron main:
    - When empty/unset, use `app.getPath('downloads')`.
    - When **non-empty**, require an absolute, non-root, non-symlink-escaping directory path with writable permissions and fail cleanly with `DVR_INVALID_RECORDING_FOLDER` if invalid or inaccessible—**never** silently falling back to OS Downloads when the user explicitly configured another path (e.g., an unplugged external drive).
    - Output filenames are generated exclusively inside Electron main (`<Channel>[- <Program>]-YYYYMMDD-HHMMSS.<ext>`) and `RECORDINGS_REVEAL_FILE` / `RECORDINGS_PLAY_FILE` remain gated by `isManagedRecordingFile()`.
- **Timestamp correctness:** EPG programme boundaries must apply `getProgramTimeMs(program.start, program.startTimestamp, offsetMinutes)` so `scheduledStart` and `scheduledStop` are stored as real wall-clock UTC ISO-8601 instants matching `Date.now()` in Electron main.

## 4. Approaches Considered

| Approach | How it works | Trade-offs | Decision |
| --- | --- | --- | --- |
| **A. Pure-Node HTTP(S) Stream Recorder (MPEG-TS + HLS `.m3u8`)** | Electron main process captures HTTP(S) TS byte streams and HLS playlists/segments (including AES-128 via `node:crypto`) using `requestWithValidatedRedirects` and allowlisted headers, writing directly to disk. | Zero external binaries required; works out of the box on Windows/macOS/Linux; shares IPTVnator's redirect/SSRF/header architecture. Does not support RTSP/RTMP or live DASH `.mpd` without an external muxer. | **Selected by user** |
| **B. External `ffmpeg` subprocess** | Electron spawns `ffmpeg` CLI per recording to capture and remux streams. | Supports RTSP/RTMP/DASH in addition to TS/HLS, but `ffmpeg` is not bundled in IPTVnator, fails on machines without `ffmpeg` on `PATH`, and complicates credential passing and process cleanup. | Rejected |

## 5. Architecture & Detailed Design

### 5.1 Database Schema & Migration (`libs/shared/database`)

Extend the existing `recordings` table in `libs/shared/database/src/lib/schema.ts` and `libs/shared/database/src/lib/connection.ts`:

- **Status enum (`RECORDING_STATUSES` in `recording-metadata.interface.ts`):**
  `'scheduled' | 'recording' | 'completed' | 'interrupted' | 'failed'`
- **New columns on `recordings`:**
  - `recorder_kind TEXT NOT NULL DEFAULT 'mpv' CHECK (recorder_kind IN ('mpv', 'dvr-manual', 'dvr-scheduled'))`
  - `stream_url TEXT` — captured HTTP(S) URL persisted **only** for direct M3U sources (`recorder_kind` in `dvr-*`); explicitly **`NULL` on all Xtream and Stalker rows** *(Minor design call matching Anti-Goals)* so Xtream `/live/{username}/{password}` URLs and short-lived Stalker tokens are never written to SQLite. Active manual captures keep resolved `streamUrl` and `fallbackStreamUrl` transiently in memory inside `ActiveDvrJob` only; scheduled Xtream/Stalker jobs always resolve URLs in memory at trigger time from `playlists` + `dvr_source_json`.
  - `request_headers TEXT` — JSON-encoded HTTP headers strictly filtered through `STORED_HEADER_ALLOWLIST = ['User-Agent', 'Origin', 'Referer']` (matching `download-request-headers.ts`); **`Cookie` and `Authorization` are never written to SQLite** *(Minor design call matching Anti-Goals)* and remain strictly in memory during active captures. Never exposed in `ElectronRecordingItem`.
  - `dvr_source_json TEXT` — JSON descriptor for URL resolution/identification without credentials: `{ sourceType: 'm3u' | 'xtream' | 'stalker', playlistId, channelId?, xtreamId?, streamFormat?, cmd?, useHttpTmpLink?, useLoadBalancing? }`. Xtream and Stalker credentials/identity (`serverUrl`, `username`, `password`, `portalUrl`, `macAddress`, `serialNumber`, `isFullStalkerPortal`, device IDs/signatures, `userAgent`, `origin`, `referrer`) are read from `playlists` (`payload`) at runtime.
  - `scheduled_start TEXT` — UTC ISO-8601 instant when a scheduled recording should start.
  - `scheduled_stop TEXT` — UTC ISO-8601 instant when a scheduled recording should auto-stop.
  - `recording_directory TEXT` — user-selected folder snapshot at creation/schedule time (empty/null means OS Downloads).
- **Indexes:** Keep existing indexes (`recordings_status_idx`, `recordings_file_path_idx`, `recordings_playlist_idx`) and add `recordings_scheduled_start_idx` on `(status, scheduled_start)` for fast scheduler queries.
- **Migration (`ensureRecordingsDvrSchema` in `libs/shared/database/src/lib/recording-schema.ts`):**
  - Modeled directly on `ensureDownloadsCatchupSchema` (`download-schema.ts`).
  - Checks `sqlite_master` for `recordings`. If its DDL already contains `'scheduled'` and `recorder_kind`, ensures indexes exist and returns immediately.
  - Otherwise runs inside `db.transaction(() => { ... })`: drops old recording indexes, renames `recordings` → `recordings_dvr_legacy`, creates the widened `recordings` table, copies all historical columns (`recorder_kind` defaults to `'mpv'`), drops legacy table, and recreates all indexes.
  - Existing `mpv` recording rows retain their exact `id`, `file_path`, timestamps, and metadata.

### 5.2 Shared Contracts & IPC (`libs/shared/interfaces`, `apps/electron-backend/src/app/api/main.preload.ts`)

- Extend `RecordingStatus` with `'scheduled'` and add `DvrRecorderKind = 'mpv' | 'dvr-manual' | 'dvr-scheduled'`.
- Extend `ElectronRecordingItem` with optional DVR fields (never exposing `streamUrl` credentials or `requestHeaders`):
  - `recorderKind?: DvrRecorderKind`
  - `scheduledStart?: string`
  - `scheduledStop?: string`
  - `sourceItemKey?: string` (or `dvrChannelKey` for matching the active channel's live status in the player bar without leaking URLs)
- Add `DvrStartRecordingPayload` and `DvrScheduleRecordingPayload`:
  - `DvrStartRecordingPayload`: `{ streamUrl, fallbackStreamUrl?, headers?, userAgent?, referer?, origin?, directory?, title, metadata?, sourceItemKey? }`
  - `DvrScheduleRecordingPayload`: `{ scheduledStart, scheduledStop, directory?, metadata, source: DvrScheduledSourceRef, headers?, userAgent?, referer?, origin? }`
    - `DvrScheduledSourceRef`: discriminated union for `'m3u' | 'xtream' | 'stalker'`:
      - `m3u`: `{ sourceType: 'm3u', playlistId, channelId?, streamUrl }`
      - `xtream`: `{ sourceType: 'xtream', playlistId, xtreamId, streamFormat }` (no URL with credentials persisted)
      - `stalker`: `{ sourceType: 'stalker', playlistId, channelId?, cmd, useHttpTmpLink?, useLoadBalancing? }`
- Add IPC handlers in `recordings.events.ts` & `ElectronBridgeApi`:
  - `RECORDINGS_START_DVR` (`recordingsStartDvr(payload)`) → `{ success, id?, filePath?, error? }`
  - `RECORDINGS_SCHEDULE_DVR` (`recordingsScheduleDvr(payload)`) → `{ success, id?, error?, reason?: 'already-scheduled' }`
  - Window-close confirmation bridge for active/scheduled DVR: `DVR_CLOSE_CONFIRM_REQUESTED` (main → renderer `{ requestId, activeCount, scheduledCount, intent }`) and `DVR_CLOSE_CONFIRM_RESPONSE` (renderer → main `{ requestId, confirmed }`).
  - Existing `RECORDINGS_STOP(recordingId)` handles:
    - `recorderKind === 'mpv'`: existing `embeddedMpvNativeService.stopRecording(row.sessionId)` (untouched).
    - `recorderKind === 'dvr-manual' | 'dvr-scheduled'` and `status === 'recording'`: stops the active `DvrService` capture cleanly, finalizes size & `completed` status, and broadcasts update.
    - `status === 'scheduled'`: cancels the scheduled job in `DvrSchedulerService`, removes the `'scheduled'` row from `recordings`, and broadcasts update.
  - Existing `RECORDINGS_REMOVE(recordingId)`: rejects `'recording'`, allows deleting `'scheduled'`, `'completed'`, `'interrupted'`, `'failed'` (with existing safe failed-file cleanup).
- Keep `RuntimeCapabilitiesService.supportsRecordings` working cleanly: expose `supportsDvrRecording` checking `hasElectronMethod('recordingsStartDvr') && hasElectronMethod('recordingsScheduleDvr')` alongside `supportsRecordings`.

### 5.3 Electron Main-Process DVR Recorder (`apps/electron-backend/src/app/services/`)

Split into small, focused modules (< 300 lines each):

1. **`dvr-file-reservation.ts`**
   - Resolves target directory (`directory?.trim() || app.getPath('downloads')`). If non-empty `directory` fails safety validation (relative path, filesystem root, null byte, traversal/symlink escape, or unwritable/non-directory target), throws `DVR_INVALID_RECORDING_FOLDER` immediately instead of silently writing to Downloads *(Minor design call)*. Otherwise ensures the validated directory exists (`mkdir(..., { recursive: true })`), sanitizes filename (`<ChannelName>[- <ProgramTitle>]-YYYYMMDD-HHMMSS.<ext>`), and reserves a unique file using `open(..., constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0))`.
   - Never overwrites an existing file. Returns descriptor-backed `WriteStream` + `targetPath`.
   - Note on fMP4 vs TS extension: `DvrStreamRecorder` probes the first response / HLS media playlist **before** reserving the target path so fMP4 (`#EXT-X-MAP`) streams reserve `.mp4` while MPEG-TS and TS-HLS streams reserve `.ts`. If reservation happens once format is known (or immediately on first byte/playlist response), zero empty extension-mismatched files are created! (Builder note: reserve before writing first byte, clean up if stream fails before first byte.)

2. **`dvr-hls-parser.ts`** (pure helper)
   - Parses `#EXTM3U` playlists:
     - **Master playlist:** extracts `#EXT-X-STREAM-INF` variants (`bandwidth`, `resolution`, `audio` group), resolves relative URLs against `baseUrl`, picks highest-bandwidth muxed variant (or highest-bandwidth variant overall if all declare `AUDIO`). Note: separate audio-only `#EXT-X-MEDIA` muxing is outside pure-Node capture; if selected variant has separate audio group only and fails or has no muxed variant, document limitation clearly — **my call:** pick highest-bandwidth variant without `AUDIO` attribute first, else highest-bandwidth variant, which handles standard IPTV HLS masters cleanly.
     - **Media playlist:** extracts `#EXT-X-TARGETDURATION`, `#EXT-X-MEDIA-SEQUENCE`, `#EXT-X-KEY` (supports `NONE` and `AES-128` with URI + optional `IV`), `#EXT-X-MAP` (init URI), `#EXT-X-ENDLIST`, and segment entries `{ uri, sequence, key, map }`.

3. **`dvr-stream-capture.ts`**
   - Accepts `{ streamUrl, fallbackStreamUrl?, headers, signal: AbortSignal, createOutput(ext), onBytes(totalBytes), onError }`:
   - Calls `assertRemoteUrlAllowed(streamUrl, { allowPrivateNetworks: true })` and requests via `requestWithValidatedRedirects` (allowlisted/runtime headers + `Accept-Encoding: identity` for TS).
   - **Xtream `streamFormat: 'auto'` fallback *(Minor design call)*:** If the initial HLS probe/manifest fetch on `streamUrl` (`.m3u8`) fails with HTTP `4xx`/`5xx` before any output file is reserved and a valid `mpegts` `fallbackStreamUrl` (`liveAutoTsUrl`) is provided, automatically falls back once to `fallbackStreamUrl` (mirroring `WebPlayerLiveAutoFormat`).
   - **Stream kind detection:** Inspects URL extension/query (`.m3u8`), response `content-type` (`mpegurl`), or initial bytes (`#EXTM3U`) to choose **HLS mode** or **Raw MPEG-TS mode**. Rejects non-HTTP(S) schemes or DASH `.mpd` manifests clearly (`DVR_UNSUPPORTED_STREAM_FORMAT`).
   - **Raw MPEG-TS mode:**
     - Pipes incoming stream through an `AbortController`-aware byte counter with a **30-second inactivity watchdog** (resets on chunk).
     - On network drop or unexpected stream EOF while not aborted: triggers bounded reconnect (delays `1s, 2s, 4s, 8s, 15s`, max 6 attempts without receiving ≥ 64 KiB of new bytes; budget resets after 30s of healthy streaming or ≥ 64 KiB new data). On reconnect, finds the first `0x47` MPEG-TS sync byte (verified at `+188` if enough bytes buffered) before appending so rejoined streams remain packet-aligned.
   - **HLS mode:**
     - Fetches playlist via `requestWithValidatedRedirects`, resolves variant if master, and loops polling every `clamp(targetDuration * 500, 1000, 5000)` ms while `!signal.aborted`.
     - Deduplicates segments by `(sequence, resolvedUri)` using a bounded recent-seen set.
     - Downloads each new segment sequentially, decrypts `AES-128-CBC` via `node:crypto` when `#EXT-X-KEY` specifies `METHOD=AES-128` (default IV = 16-byte big-endian `mediaSequence`), writes `#EXT-X-MAP` init segment once per unique map URI if present, and flushes to the output stream.
     - On `#EXT-X-ENDLIST`: stops cleanly as completed. On transient playlist/segment error: retries with bounded backoff (up to 6 consecutive failures without a newly written segment).
   - Ensures any error strings redact URLs and headers (`redactSensitiveData` / error code only).

4. **`dvr.service.ts` & `dvr-scheduler.service.ts` & Close Confirmation Coordinator**
   - `DvrService` owns `activeJobs: Map<number, ActiveDvrJob>` supporting **unlimited concurrent channels in parallel** (per user decision A2):
     - `startManualRecording(payload)`: inserts row (`status: 'recording'`, `recorderKind: 'dvr-manual'`, `ownerPid: process.pid`, `startedAt: now`, `streamUrl = sourceType === 'm3u' ? ... : null`, allowlisted `requestHeaders`), keeps full runtime `streamUrl` / `fallbackStreamUrl` / transient headers strictly in memory inside `ActiveDvrJob`, validates directory, launches `DvrStreamCapture`, broadcasts `RECORDINGS_UPDATE_EVENT`.
     - `stopRecording(recordingId)`: aborts active `AbortController`, awaits stream flush/close (with bounded timeout), stats file size, updates DB (`status: size > 0 ? 'completed' : 'failed'`, `endedAt: now`, `fileSizeBytes`), unlinks empty file if 0 bytes, broadcasts update.
     - `shutdown()`: on `will-quit` (`shutdownDeferredServices()`), aborts all active DVR jobs, waits for file streams to flush/close (bounded by `QUIT_TEARDOWN_TIMEOUT_MS`), and marks any flushed non-empty recordings `'interrupted'` (with `fileSizeBytes` and `endedAt`) so clean app quits produce valid completed/interrupted rows rather than leaving stale `'recording'` state.
   - `DvrSchedulerService`:
     - `scheduleRecording(payload)`:
       - Validates `scheduledStop > scheduledStart` and `scheduledStop > Date.now()`.
       - Checks for duplicate active/scheduled row matching `(playlistId, epgChannelId ?? channelName, scheduledStart)` — rejects duplicate with `already-scheduled`.
       - Inserts row with `status: 'scheduled'`, `recorderKind: 'dvr-scheduled'`, `scheduledStart`, `scheduledStop`, `filePath: ''`, `startedAt: scheduledStart`, allowlisted `requestHeaders`, and `dvrSourceJson` (plus `streamUrl` ONLY for `'m3u'`; `null` for `'xtream'` and `'stalker'`).
       - Broadcasts `RECORDINGS_UPDATE_EVENT` and arms the scheduler timer.
       - If `scheduledStart <= Date.now()` (recording an on-air programme from EPG dialog): launches immediately via the same due-job claim/handoff path (`startScheduledJob(row)`) with auto-stop timer set for `scheduledStop`!
     - `tick()` (runs on 15s interval + exact next-deadline `setTimeout` + startup reconciliation):
       - Queries `recordings WHERE status = 'scheduled'`.
       - Missed (`scheduledStop <= now`): marks `status = 'failed'`, `errorMessage = 'DVR_MISSED_SCHEDULE'`.
       - Due (`scheduledStart <= now < scheduledStop`):
         - **Same-channel handoff (per user decision A2):** Before claiming/launching, check `activeJobs` for any active `'dvr-manual'` job (or finishing prior `'dvr-scheduled'` job) matching the same normalized channel key (`playlistId` + `sourceItemKey`/`epgChannelId`/`channelName`). If one is active, cleanly stop and finalize it (`completed` if bytes > 0) so the scheduled job takes over smoothly without opening a second duplicate connection to the same channel!
         - Atomically claims row (`UPDATE ... SET status = 'recording', owner_pid = ?, started_at = ? WHERE id = ? AND status = 'scheduled'`), resolves fresh stream URL/headers in memory (`dvr-stalker-resolver.ts` for Stalker, `dvr-xtream-resolver.ts` for Xtream including `liveAutoTsUrl` fallback when `streamFormat === 'auto'`, or stored M3U `streamUrl` + allowlisted headers — marking `'failed'` with `DVR_PLAYLIST_NOT_FOUND` if an Xtream/Stalker playlist was deleted before trigger), starts `DvrStreamCapture`, and arms auto-stop timer at `scheduledStop`.
       - When `scheduledStop` fires on an active `dvr-scheduled` job: stops capture cleanly and finalizes as `'completed'` (if bytes > 0).
     - **Close/quit confirmation (`WindowCloseGuard` + root `DvrCloseGuardService`, per user decision A1):**
       - Do not add a System Tray icon; minimizing to the taskbar keeps recordings/timers alive on all OSes, and on macOS closing the window without quitting also keeps background DVR alive.
       - Whenever closing the window would terminate the Electron process (`process.platform !== 'darwin'` on `'close'`, or explicit `'quit'` on any platform) and `DvrService.hasActiveRecordings() || DvrSchedulerService.hasScheduledRecordings()` is true, `WindowCloseGuard` consults the renderer after any unsaved-Settings check completes via `DVR_CLOSE_CONFIRM_REQUESTED` (`{ requestId, activeCount, scheduledCount, intent }`).
       - A lightweight root `DvrCloseGuardService` in `apps/web` opens a localized confirmation dialog telling the user how many active recordings will be interrupted and how many scheduled timers will pause until relaunch; confirming replies `confirmed: true` to complete close/quit (running `DvrService.shutdown()`), while cancelling replies `confirmed: false` and leaves the app running.
     - **Startup recovery (`recording-recovery.ts`):**
       - Existing stale `'recording'` recovery works for both `mpv` and `dvr-*` rows (marking non-empty files `'interrupted'`, empty files `'failed'`), skipping `liveRowIds` from both `embeddedMpvRecordingTracker` and `dvrService.activeRowIds()`.
       - After recovery passes, `finishStartupAfterFirstLoad()` calls `dvrSchedulerService.start()` so pending schedules are evaluated immediately on launch.

### 5.4 Stalker & Xtream Scheduled Stream Resolution (`apps/electron-backend/src/app/services/`)

Because Xtream URLs carry credentials (which must not be stored in `recordings.stream_url`) and Stalker `create_link` URLs carry short-lived tokens:

1. **Xtream resolver (`dvr-xtream-resolver.ts`):**
   - Reads the `playlists` row by `playlistId` (`serverUrl`, `username`, `password`, `userAgent`, `origin`, `referrer`), builds `{ streamUrl, fallbackStreamUrl }` in memory from `{ xtreamId, streamFormat }` in `dvrSourceJson` (populating `fallbackStreamUrl` `.ts` alongside primary `.m3u8` when `streamFormat === 'auto'`), and merges playlist HTTP headers cleanly.
2. **Stalker resolver (`dvr-stalker-resolver.ts`, full playback parity *(Minor design call)*):**
   - Reads the `playlists` row from SQLite (`playlists` table by `playlistId`) and parses `payload` via `parseAppPlaylist(row)` (`@iptvnator/shared/database`) to obtain `portalUrl`, `macAddress`, `serialNumber`, `isFullStalkerPortal`, `stalkerDeviceId1`, `stalkerDeviceId2`, `stalkerSignature1`, `stalkerSignature2`, `userAgent`, `username`, and `password`.
   - Checks static `cmd` bypass semantics first using `{ cmd, useHttpTmpLink, useLoadBalancing }` from `dvrSourceJson` (mirroring `resolveStalkerStaticPlaybackUrl` in `stalker-link-semantics.utils.ts`): external static HTTP URLs bypass portal auth cleanly; portal-owned static URLs run session auth when `isFullStalkerPortal` is true.
   - Otherwise executes full Stalker auth parity using `@iptvnator/shared/interfaces` (`buildStalkerIdentityRequestContext`, `buildStalkerRequestUrl`) + `requestWithValidatedRedirects`: `stb handshake` → `get_profile` → (if `status === 2`, `do_auth` with `username`/`password`/device IDs → retry `get_profile` with `auth_second_step=1`) → `itv create_link`, strips leading `ffmpeg ` wrapper, and applies custom `playlist.userAgent` (falling back to `STALKER_MAG_USER_AGENT`) + `Origin`/`Referer`/`Cookie`/`Authorization` strictly in memory for `DvrStreamCapture`.

### 5.5 Frontend Playback Controls Integration (`libs/ui/playback`, `libs/services`)

1. **`RecordingsService` (`libs/services/src/lib/recordings.service.ts`):**
   - Add `supportsDvr = computed(() => this.runtime.supportsDvrRecording)`.
   - Expose `activeRecordings = computed(() => this.recordings().filter((r) => r.status === 'recording'))` alongside `activeRecording` (so parallel recordings across multiple channels are all tracked simultaneously without breaking existing consumers *(user decision A2)*).
   - Add `startDvrRecording(payload)` and `scheduleDvrRecording(payload)` calling the new Electron bridge methods and refreshing/handling errors consistently.
   - Add helper `findActiveRecordingForChannel({ playlistId, epgChannelId, sourceItemKey, channelName })` searching `activeRecordings()` so any player viewing a currently recording channel reflects active background recording state!
   - Keep a 1s elapsed-time UI tick in `WebVideoControlsAdapter` only while an active recording matches the current channel.

2. **`WebPlayerViewComponent` & Web Player Engines (`Video.js`, `HTML5`, `ArtPlayer`):**
   - Applies to the default shared `app-player-controls` bar (`Settings.webPlayerSharedControls = true`); legacy vendor controls (`webPlayerSharedControls = false`) remain intentionally untouched *(Minor design call)*.
   - `WebPlayerViewComponent` passes `[playback]="resolvedPlayback()"` and `[recordingFolder]="recordingFolder()"` and `[recordingMetadata]="recordingMetadata()"` (or one `recordingContext` signal input) down to `app-vjs-player`, `app-html-video-player`, and `app-art-player` (mirroring what `app-embedded-mpv-player` already receives).
   - When `playback.liveAutoTsUrl` is present (Xtream `'auto'`), passes `fallbackStreamUrl: playback.liveAutoTsUrl` inside `DvrStartRecordingPayload` so immediate DVR supports the same `.m3u8` → `.ts` fallback.
   - `WebVideoControlsAdapter` reads `RecordingsService` (injected optionally so pure unit tests without Electron stay green):
     - `capabilities().recording`: `true` when `isLive && recordingsService?.supportsDvr()`.
     - `state().recording`: matches `activeRecordingForCurrentChannel` (showing `active: true`, live `elapsedSeconds`, `transitionKey` scoped to channel/recording id so switching channels does not flash "Recording saved"!).
     - `commands.toggleRecording()`:
       - If an active recording exists for the current channel: calls `recordingsService.stopRecording(active.id)`. (Stop enrichment runs when `recordingStopped` / stop completes while still on the channel, OR the backend already persisted `currentProgram` at start!)
       - If not recording: calls `recordingsService.startDvrRecording(...)` with `playback.streamUrl`, `headers` / `userAgent` / `referer` / `origin`, `recordingFolder`, `title`, and `recordingMetadata`.
       - Displays inline error feedback if starting/stopping fails, using the existing `ControlsFeedback` / `PlayerTimelineComponent` status UI without changing any layout or button styling.
   - **Important distinction from Embedded MPV:** Switching channels in Video.js / HTML5 / ArtPlayer does **NOT** stop the backend DVR recording! The backend recording continues in the background, visible in **Downloads → Recordings** (`Recording now`), and returning to that channel shows the active `REC` button so the user can stop it from either the player or the Recordings manager.

### 5.6 EPG DVR Scheduling Integration (`libs/ui/epg`, `libs/portal/*`, `libs/playlist/m3u`)

1. **`EpgItemDescriptionComponent` (`libs/ui/epg/src/lib/epg-item-description/`):**
   - Extend `EpgItemDialogData` with optional DVR fields:
     - `dvrScheduleAvailable?: boolean` (true in Electron when the host can resolve channel stream info for `now` or `future` programmes)
     - `dvrScheduledRecordingId?: number | null` (set if this programme already has a `'scheduled'` or `'recording'` DVR entry!)
   - Extend `EpgItemDialogAction` with `'schedule-dvr' | 'cancel-dvr'`.
   - In the dialog tools/footer area (only rendered when `dvrScheduleAvailable` is true, keeping past/unavailable dialogs 100% identical):
     - If `dvrScheduledRecordingId` is set: render a **"Cancel scheduled recording"** / **"Stop recording"** secondary button (`mat-flat-button`, returning `'cancel-dvr'`).
     - Else if programme is `'now'` or `'future'`: render **"Record programme"** (for `'now'`) or **"Schedule recording"** (for `'future'`) button (`mat-flat-button`, icon `fiber_manual_record`, returning `'schedule-dvr'`).
2. **EPG Views (`EpgTimelineComponent`, `EpgListViewComponent`, `EpgGuideDialogController`):**
   - Accept optional `@Input`s / host capability: `dvrAvailable = input(false)` and `scheduledPrograms = input<readonly ScheduledDvrMarker[]>([])` (or query `RecordingsService` directly inside `EpgTimelineComponent` / `EpgListViewComponent` using `channelName` / `epgChannelId` / `playlistId`!).
   - **My call (design decision):** Let `EpgTimelineComponent` and `EpgListViewComponent` inject `RecordingsService` optionally to detect whether a clicked programme already has a matching active/scheduled DVR row (`dvrScheduledRecordingId`), and pass `dvrScheduleAvailable: this.dvrAvailable() && (block.when === 'now' || block.when === 'future')` into `programmeDialog.open(...)`. When the dialog closes with `'schedule-dvr'` or `'cancel-dvr'`, emit `programActivated` with `{ program, type: 'schedule-dvr' | 'cancel-dvr', recordingId? }`.
   - **Visual badge on EPG timeline blocks / list rows:** Optionally show a subtle small red/accent `fiber_manual_record` dot/chip ONLY on blocks/rows that actually have an active/scheduled DVR job—leaving all other blocks/rows visually 100% unchanged!
3. **Host Wiring (all 4 live layouts + existing M3U/Xtream EPG Guides):**
   - **Xtream (`LiveStreamLayoutComponent`):** When `onProgramActivated` receives `'schedule-dvr'`, builds `DvrScheduleRecordingPayload` with `source: { sourceType: 'xtream', playlistId, xtreamId, streamFormat }`, `epgOffsetMinutes()`, and non-secret allowlisted headers, and calls `RecordingsService.scheduleDvrRecording(...)` with snackbar confirmation (`NotificationService`). For `'cancel-dvr'`, calls `RecordingsService.stopRecording(recordingId)`.
   - **M3U (`VideoPlayerComponent`):** Builds `DvrScheduleRecordingPayload` with `source: { sourceType: 'm3u', playlistId, channelId, streamUrl }`, `epgParams`, non-secret allowlisted headers (`resolveExternalPlayerHttpHeaders` filtered), `activePlaylistMeta()`, and `epgOffsetMinutes()`.
   - **Stalker (`StalkerLiveStreamLayoutComponent`):** Builds `DvrScheduleRecordingPayload` with `source: { sourceType: 'stalker', playlistId, channelId, cmd: item.cmd, useHttpTmpLink: item.use_http_tmp_link, useLoadBalancing: item.use_load_balancing }` for Stalker's existing EPG Timeline and EPG List views (no multi-channel Stalker EPG grid guide exists or is added).
   - **Unified Favorites / Recent (`UnifiedLiveTabComponent`):** Dispatches according to `activeItem().sourceType` (`m3u` | `xtream` | `stalker`).
   - **Multi-channel EPG Guide (`EpgGuideSource` + `EpgGuideDialogController`):** Add optional `dvr?: EpgGuideDvr` interface on `EpgGuideSource` (`canSchedule(channel, program)`, `schedule(channel, program)`, `cancel(recordingId)`, `findRecordingId(channel, program)`) implemented by `M3uEpgGuideSourceService` and `XtreamEpgGuideSourceService` so scheduling works directly from the existing M3U and Xtream EPG guides.

### 5.7 Downloads → Recordings Manager UI (`libs/portal/downloads/feature`)

- **`RecordingManagerViewModel` (`recording-manager.viewmodel.ts`):**
  - Add `scheduled: readonly RecordingRowViewModel[]` sorted ascending by `scheduledStart` (soonest first).
  - Under `All` and `Recordings` filters, render `scheduled` in `RecordingQueueComponent` (e.g. "Scheduled recordings" heading with count badge) above or below "Recording now" (only shown when `scheduled.length > 0`).
  - Keep `In progress` filter and `activeCount` badge counting actively `'recording'` items + active downloads (so the header badge does not show "1 active" for a show scheduled 3 days from now).
- **`RecordingQueueComponent`:**
  - When `row.item.status === 'scheduled'`, display:
    - A scheduled chip (`schedule` icon + `Scheduled`) instead of the pulsing red `REC` chip.
    - Metadata: channel name + scheduled date/time range (`HH:mm – HH:mm`).
    - Primary action button: Cancel (`close` icon / `Cancel` tooltip) dispatching `'cancel'` / `'stop'`, plus overflow Remove action.
- **`RecordingDetailComponent`:**
  - Handle `status === 'scheduled'` cleanly: show scheduled start–stop time, channel/program details, and a **Cancel scheduled recording** button (hiding `Play` / `Show in folder` since no file exists yet).

## 6. Error Handling & Edge Cases

- **Unreachable stream / dead channel:** Bounded reconnects (TS) or poll retries (HLS). If ≥ 1 byte captured, finalize as `'interrupted'` (playable); if 0 bytes captured, delete empty reserved file and mark `'failed'` with a non-sensitive error code.
- **Invalid/missing recording folder:** If user-configured non-empty `recordingFolder` is invalid or inaccessible at start time, fail cleanly (`DVR_INVALID_RECORDING_FOLDER`) with error feedback and never silently write elsewhere; only fall back to OS Downloads when `recordingFolder` is empty/unset *(Minor design call)*.
- **Disk full / write failure:** Stream write error aborts capture immediately, closes file handle, retains partial bytes if > 0 as `'interrupted'` with error message, or unlinks 0-byte file as `'failed'`.
- **Duplicate manual recording / parallel recording / manual-to-scheduled handoff:** Multiple distinct channels record concurrently in parallel *(user decision A2)*. Clicking Record on a channel already being recorded by `DvrService` stops that recording (toggle behavior), never creating two concurrent manual recordings of the exact same channel. When a scheduled job triggers on a channel with an active `dvr-manual` recording, `DvrService` stops and finalizes the manual recording cleanly first and starts the scheduled recording so duplicate same-channel connections are avoided *(user decision A2)*.
- **Window close / quit with active or scheduled DVR:** Minimizing keeps background DVR running. Closing when process would exit (`Windows/Linux` window close or `Quit` on all OSes) intercepts via `WindowCloseGuard` and asks the user to confirm stopping active recordings / pausing scheduled jobs before closing *(user decision A1)*.
- **Deleted playlist before scheduled trigger:** Completed/interrupted/failed rows outlive playlist deletion as before; if a pending Xtream/Stalker scheduled job triggers after its playlist was deleted, mark `'failed'` cleanly with `DVR_PLAYLIST_NOT_FOUND`.
- **Multiple instances (`IPTVNATOR_ALLOW_MULTIPLE_INSTANCES`):** Existing `ownerPid` recovery rules apply seamlessly to `dvr-*` rows; `RECORDINGS_STOP` enforces `row.ownerPid === process.pid`.
- **EPG offset changes:** `scheduledStart` and `scheduledStop` are converted to real UTC epoch ms via `getProgramTimeMs(..., offsetMinutes)` at schedule time so wall-clock timers remain accurate.

## 7. Verification Strategy

- **Database tests:** Real SQLite upgrade tests from pre-DVR `recordings` schema (with existing `mpv` rows) to widened schema + repeated `initDatabase()` idempotency.
- **Backend unit tests:** `dvr-hls-parser.spec.ts` (master/media/AES-128/fMP4 + `streamFormat: 'auto'` fallback), `dvr-stream-capture.spec.ts` (local HTTP test server serving raw MPEG-TS, chunked TS with simulated drop/reconnect, HLS TS, HLS AES-128, URL safety rejection), `dvr.service.spec.ts`, `dvr-scheduler.service.spec.ts`, `dvr-stalker-resolver.spec.ts`, `dvr-xtream-resolver.spec.ts`, `window-close-guard.service.spec.ts` (DVR quit confirmation), `recording-recovery.spec.ts`, `recordings.events.spec.ts`.
- **Frontend unit tests:** `WebVideoControlsAdapter` recording capabilities/state/toggle, `WebPlayerViewComponent` wiring, `DvrCloseGuardService`, `EpgItemDescriptionComponent` schedule/cancel actions, `EpgTimelineComponent` / `EpgListViewComponent` / `EpgGuideDialogController` DVR emission, `RecordingManagerViewModel` scheduled partition, `RecordingQueueComponent` scheduled rows.
- **Validation scripts:** `pnpm run typecheck:ci`, `pnpm run i18n:validate`, `pnpm run styles:icon-ligatures:validate`, `pnpm run ui:states:validate`, targeted Nx lint & test projects, and Playwright Electron E2E test against mock server verifying immediate recording on Video.js + EPG scheduled recording + Recordings tab lifecycle.

## 8. Left to the Builder (Planning & Implementation Details)

- Exact file names and module splits under `apps/electron-backend/src/app/services/` and `libs/portal/downloads/feature/` (keeping every production TS file under 300 lines).
- Exact translation keys under `RECORDINGS.*` / `EPG.*` / `DOWNLOADS.*` across `apps/web/src/assets/i18n/*.json` (all locales synced per `i18n:validate`).
- Reuse of existing Material icons verified against `styles:icon-ligatures:validate` (`fiber_manual_record`, `stop`, `schedule`, `close`, etc.).
- Exact E2E mock server fixture routes for live MPEG-TS and HLS streams.
