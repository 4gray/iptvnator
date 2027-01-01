# Performance journeys and the CI ratchet

IPTVnator measures performance through a small set of everyday user journeys.
Each journey has deterministic counters that are asserted exactly, and
wall-clock timings that are recorded as evidence. Counters are ratcheted in CI:
a committed baseline may only be lowered, and only with the measured output as
evidence. This document is the contract for that loop. The journey harness lives in
`apps/electron-backend-e2e/src/journeys` and
`apps/electron-backend-e2e/src/performance/journey-*.ts`; the ratchet scripts
live in `tools/performance/`.

## Journeys

| Journey          | Start                                        | End                                                                           |
| ---------------- | -------------------------------------------- | ----------------------------------------------------------------------------- |
| J1 `launch`      | Electron process spawn                       | first playlist or portal card rendered on `/workspace`, inline splash removed |
| J2 `open-source` | click on the Xtream portal card              | category list and first page of the opened section painted                    |
| J3 `playback`    | click on a channel                           | HTML5 `playing` event                                                         |
| J4 `search`      | six-character query typed into global search | results list settled                                                          |
| J1 `launch-large` | Electron process spawn on the large-library profile (182 sources, 2.4M catalog rows) | the first card as J1, then every dashboard rail settled                 |

J1 is instrumented: `renderer.initialBytes` from the built output, and the
runtime counters of the launch benchmark below. J2, J3 and J4 are
instrumented by their own specs (below). Each thread names its journey and
counter in the PR description.

## Running the journeys

```bash
pnpm run perf:journeys
```

The script runs the Nx target `electron-backend-e2e:journeys`, which builds the
`electron-performance` configuration of the Electron app and the renderer
first, starts the Xtream mock server on the dedicated loopback port
`127.0.0.1:3231` (override with `IPTVNATOR_JOURNEY_XTREAM_MOCK_PORT`), and runs
`playwright.journeys.config.ts` with one worker. Each run writes one file:

```
dist/performance/journeys/<YYYYMMDDTHHMMSSZ>/summary.json
```

Every journey spec (`src/journeys/*.journey.ts`) adds its own
`journeys.<id>` entry to that file. The config starts a run only in the
Playwright runner (not in a worker, which has `TEST_WORKER_INDEX`): it sets
`IPTVNATOR_JOURNEY_RUN_STARTED_AT` and a random `IPTVNATOR_JOURNEY_RUN_ID`
before the worker forks, replacing any value left in the environment. All
specs of one invocation, including a restarted worker, therefore share the
directory and `harness.runId`. The first spec creates the file; a later one
merges into it only when `harness.runId` matches and the rest of the harness
is identical, through a temporary file and a rename. A journey that is
already present fails, so no measurement is ever overwritten; a second
invocation in the same second fails instead of merging into the first.
`IPTVNATOR_JOURNEY_MEASURED_ITERATIONS` lowers the five measured iterations
for a quick local check; the warm-up iteration always runs. Numbers from a
laptop are previews: the Linux CI runner is the canonical measurer for
baselines, as it is for `renderer.initialBytes`. `launch-large.journey.ts`
skips itself unless `IPTVNATOR_JOURNEY_LARGE_LIBRARY=1`; the
`journeys-large-library` target sets it and runs that spec alone (see
[J1 `launch-large`](#j1-launch-large-launch-to-usable-on-a-large-library)).

## J1 `launch`: launch to usable

The profile holds one M3U source and one Xtream portal, both served by the
Xtream mock (`/playlist.m3u` and `player_api.php` on the same origin). The
profile is seeded once per run through the app's own "Add playlist" dialogs,
then every iteration copies that seeded data directory into a fresh temporary
directory and spawns a fresh Electron process on it. One warm-up iteration is
recorded but excluded from the summary; five measured iterations follow. The
app lands on `/workspace/dashboard`, so the first card is a card of the
"Recent sources" rail; an `app-playlist-item` row on `/workspace/sources`
also ends the journey for profiles that disable the dashboard.

The journey ends at the first `MutationObserver` batch in which all of the
following hold: the location is below `/workspace`, `#initial-splash` is no
longer in the DOM, and a source card has a non-empty client rect. Counters are
frozen at that microtask checkpoint, so bridge calls and mutations issued
later in the same task are included and everything after it is not.

Three test-side pieces are injected. The app itself only contributes the
main-process counters below, which exist only with `IPTVNATOR_PERF_CAPTURE=1`:

- `journey-renderer-gate.cjs` is loaded into the main process with `-r`, the
  mechanism Playwright uses for its own loader. Playwright resolves
  `electron.launch()` while the app is already creating its window, and
  Electron reports no page until a navigation commits, so an init script
  registered afterwards would race the first document. The gate makes the
  first `loadFile` navigate to `about:blank` and holds the real load until
  the test releases it. A 15 s safety timeout releases it on its own and the
  iteration is then invalid. Electron emits `ready-to-show` for the first
  paint of a hidden window, and `about:blank` paints too, so the gate drops
  that event while the window shows `about:blank`; otherwise the app would
  show a blank window and freeze its `ready-to-show` counter before its own
  document exists. Electron emits the event again for the real document's
  first paint because the window is still hidden, which is the moment
  production sees. The app also shows its window at the main frame's
  `did-finish-load` when that comes first (see
  [When the window is shown](#when-the-window-is-shown)), so the gate keeps
  the `did-finish-load` listeners registered before the gated load (the
  app's) away from the `about:blank` load as well
  (`evidence.rendererGateDidFinishLoadHeldOnBlank`, 1 per launch); Electron's
  own listener that resolves `loadURL('about:blank')` is registered later
  and still runs. The gate also keeps the listener the app registers with
  `ipcMain.handle('performance:read-counters')`, so the test can call it from
  the main process.
- `journey-renderer-probe.ts` is registered with `addInitScript` on that
  `about:blank` page, so it runs at the start of the real document. It
  records that it ran while the document was still `loading` with zero
  scripts and emits one JSON blob under `window.__iptvnatorJourneyProbe`,
  complete once the [settle window](#settle-window) has closed.
- `journey-main-ipc-capture.ts` subscribes to the preload's renderer-API trace
  channel (`IPTVNATOR_DEBUG_TRACE_EVENT`, enabled with
  `IPTVNATOR_TRACE_IPC=1`) through `electronApp.evaluate`, also before the
  release. The record refuses an iteration whose gate timed out, saw a second
  load, or released before the probe was in place.

### Counters

| Counter                            | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer.ipcCallsToFirstCard`     | `start` trace events the preload emits for every bridge invocation (listener registrations `on*`/`remove*` excluded, as in `wrapElectronApi`). The renderer probe fires one sentinel `cancelSourceProbe('__iptvnator-journey-sentinel__')` at the terminal moment; renderer-to-main IPC is ordered, so events before the sentinel are the exact count. The preload traces the call before forwarding it, and `SOURCE_HEALTH_CANCEL` only looks the id up in an in-memory map, so the sentinel never reaches the database worker.                      |
| `renderer.ipcSerialDepthToFirstCard` | Length of the longest chain of bridge calls before the sentinel in which each call started after the previous one completed. Derived from the same trace channel; see [Serial IPC depth](#serial-ipc-depth). |
| `renderer.domMutationsToFirstCard` | `MutationRecord`s (not callback batches) from a `MutationObserver` on the document element with `childList`, `attributes`, `characterData` and `subtree`. When the init script runs before `<html>` exists the observer watches `document`, which the blob reports in `capabilities.observedTarget`.                                                                                                                                                                                                                                                  |
| `renderer.layoutShiftScore`        | Sum of `layout-shift` entries with `hadRecentInput === false`, rounded to three decimals (a shift of 0.0001 flips in and out of the cutoff between runs; the CLS "good" threshold is 0.1, so three decimals keep the counter exact without hiding anything a user could see). The cutoff is sampled in a timer queued from the first `requestAnimationFrame` after the terminal batch, that is after the frame that paints the card has been committed; entries delivered live after the terminal batch are buffered and filtered by the same cutoff. |
| `renderer.layoutShiftScoreSettled` | The same filter from navigation start until the settle point after the first card (see [Settle window](#settle-window)), rounded to three decimals. It catches shifts that land after the cutoff, such as skeletons that collapse once their data resolves.                                                                                                                                                                                                                                                                                           |
| `renderer.longTasks`               | `longtask` entries over 50 ms up to that same cutoff, which includes the task that rendered the card. The count depends on machine speed, so it is evidence until a run shows it is stable on the CI runner.                                                                                                                                                                                                                                                                                                                                          |
| `renderer.cdTicksToFirstCard`      | `ApplicationRef` ticks from document start until the terminal batch, read from the `electron-performance` build's tick counter (see [Change-detection ticks](#change-detection-ticks)). The tick that rendered the card runs before the observer's microtask, so it is included.                                                                                                                                                                                                                         |
| `renderer.cdTicksIdle30s`          | Ticks during the 30 s [idle window](#idle-window) that opens at the settle point, with nothing touching the page. The baseline for plan item C6 (zoneless change detection).                                                                                                                                                                                                                                                                                                                          |

#### Settle window

`renderer.layoutShiftScore` stops at the first-card cutoff, one frame after
the terminal batch. A shift that lands later is invisible to it: in #1738,
rail skeletons of rails that resolved empty collapsed about 15 ms after the
first card and pulled the rails below upwards, a shift of about 0.23 on every
relaunch with sources that the counter read as 0.
`renderer.layoutShiftScoreSettled` sums the same entries until the page has
settled. The first-card counter is unchanged, so its baselines and history
stay comparable.

The settle window opens at the first-card cutoff. A second
`MutationObserver` watches `main.workspace-content`, the workspace shell's
content pane (the document element if it is missing, reported in
`evidence.settle.observedTarget`). The window closes when nothing in that
subtree has mutated for 500 ms, or 3 s after the cutoff, whichever comes
first. The settle point is the deadline the firing timer was scheduled for
(the last mutation plus 500 ms, or the cutoff plus 3 s), or the moment it
ran if that is earlier, so a timer delayed by a busy main thread does not
let later shifts in. Every entry that starts at or before the settle point
counts, including entries still queued in the observer. Why this point:

- A DOM change in the content pane is what causes the shifts this counter
  is after (data resolving, skeletons swapped for content), so quiet in that
  subtree is a condition the page reaches, not a guess at a delay. The rail
  and header stay outside the watched subtree, so their own updates neither
  keep the window open nor hide a shift in the content, which still counts
  wherever it happens.
- 500 ms is many frames and well above the round trips to the local mock,
  so startup data that is already on its way lands inside the window. On the
  J1 profile the content pane goes quiet within about 110 ms of the first
  card, so the window closes about 520-610 ms after it.
- The 3 s cap bounds each iteration when something keeps mutating (an
  animation, a ticking label). A capped window can end in the middle of that
  activity, so `evidence.settle.reason` (`quiet` or `cap`) is recorded for
  every iteration, together with `firstCardToSettledMs` and the mutation
  records seen (`domMutations`). Iterations that close for different reasons
  point at a settle point that is not deterministic; compare them before
  trusting `stable`.

Entries with `hadRecentInput === true` are excluded, as for the first-card
counter; J1 has no input. The probe keeps its layout-shift observer open
only for this window: `final` still marks the first-card counters as
frozen, `settle.status` moves from `pending` to `quiet` or `cap`, and the
test waits for both. The record refuses an iteration whose window never
closed or closed before the cutoff. J2's probe has no settle window
(`settle.status` is `disabled`) and its counters are unchanged.

`evidence.settle.lateShifts` lists the counted shifts after the cutoff (at
most 20): the time after the first card, the value and, for each source the
browser attributes the shift to, the node (`tag.class[data-test-id]`; a
component host such as `lib-dashboard-rail` takes its first child's test id)
and its move (`deltaX`, `deltaY`, `deltaWidth`, `deltaHeight`). A late shift
can therefore be traced to its component from the summary alone.

First local measurement (macOS, 2026-09-29, `master` with #1738): all
windows closed on `quiet`, `renderer.layoutShiftScore` stayed 0, and
`renderer.layoutShiftScoreSettled` was 0.236 in 14 of 15 measured
iterations over three runs (`stable: false` in the first run with one 0,
stable in the other two). Every iteration shows the same two shifts of 0.118:
about 12 ms after the first card the `dashboard-recent-sources-rail`, which
holds the first card, moves up by 316 px, and 12-65 ms later it moves back
down. Something 316 px tall above it is removed and inserted again during
startup, a flicker #1738 did not cover.

On the Linux CI runner (`Performance journeys` job of #1756, run
36618062068) the same flicker is a race: the measured iterations read
`[0, 0, 0.235, 0, 0]` (`stable: false`, every window `quiet` about 540 ms
after the first card), and the one hit shows the same two 316 px moves of
the recent-sources rail.

The 316 px element was the dashboard hero. The J1 profile has no history
and no favorites; its only slide is an Xtream recently-added title, and that
query waits for the favorites. The hero dropped its skeleton as soon as the
history resolved empty and came back with that slide moments later. It now
keeps the skeleton until every source that can feature a title has loaded,
including a live candidate's first programme answer for at most 2 s
(`DashboardHeroSlidesPresenter.loading`), and
`DashboardDataService.xtreamRecentlyAddedLoading` no longer settles before
the playlist inventory has loaded. After the fix (macOS, 2026-09-30): both
counters were 0 in all 12 iterations of two runs, every window closed on
`quiet` and `lateShifts` was empty.

On the runner the flicker was only visible on J1's fast path: on the slow
path the window got its first frame only after the hero had already
changed, so the settle window opened after the shifts (see
[When the window is shown](#when-the-window-is-shown)). With both fixes,
all 18 iterations of three runner runs read 0 (`stable: true`).

#### Idle window

After the settle point J1 leaves the dashboard alone for
`JOURNEY_IDLE_WINDOW_MS` (30 s) and counts what it does anyway:
`renderer.cdTicksIdle30s` is the number of change-detection ticks in that
window, and `evidence.idle.domMutations` the mutation records in the whole
document. The [idle work audit](idle-work-audit-2026-09.md) found Eager
components re-rendering on every such tick in a dev build; this counter
measures the ticks in the optimized build, so plan item C6 can show what
zoneless change detection removes; its checklist is the
[zoneless migration](zoneless-migration.md).

The window opens when the settle window closes, so startup data still
landing is not idle work, and it is timed by a renderer `setTimeout`. The
record refuses an iteration whose window opened before the settle point or
more than 100 ms after it (`launch-journey-record-idle-start-late`), or
lasted less than 30 s, or more than 1 s longer
(`launch-journey-record-idle-window-late`). The window opens in the settle
timer's callback while the settle point is that timer's deadline, so a late
callback would leave ticks between the two outside both windows; either late
timer means the page was busy, not idle. Locally the window opened 1-4 ms
after the settle point. `evidence.idle` keeps the measured `durationMs` and
`settledToIdleStartMs`. The main-process counters and the IPC capture are
read after the window, which does not move them: they are frozen earlier.
J2's launches skip the window (`runLaunchJourney` with `idleWindowMs: null`),
so its click does not wait 30 s; a record without a finished window is
refused as a J1 measurement.

#### Change-detection ticks

`window.ng` and Angular's profiler hook (`ɵsetProfiler`) exist only in dev
mode, and the `electron-performance` build is optimized like production. So
that build alone installs its own counter: its `fileReplacements` entry
swaps `apps/web/src/environments/environment.ts` for
`environment.performance.ts`, which re-exports the production `AppConfig`
and calls `installChangeDetectionTickCounter()` from
`change-detection-tick-counter.ts` while `main.js` is evaluated, before
Angular bootstraps. The counter wraps the internal `ApplicationRef._tick`,
the method every tick runs through: the zoneless scheduler (and, before the
zoneless flip, the zone scheduler's `onMicrotaskEmpty`), `afterNextRender`
idle buckets and the public
`ApplicationRef.tick()` all call it, and it is where Angular emits the
profiler's `ChangeDetectionStart`. The count therefore equals the profiler's
tick count and stays comparable across the zoneless migration. The running
total is `window.__iptvnatorCdTicks.count`; the probe subtracts it at the
journey's boundaries (zero at document start for J1, the value in the
capture-phase click listener for J2). If a future Angular renames `_tick`,
the performance build throws at startup instead of reporting zero.

This is a fileReplacements swap rather than an environment flag checked in
`app.config.ts` on purpose: a flag, even one the optimizer folds, would put
an import and a branch into the production sources, while the swap leaves
every file the production and PWA builds compile unchanged. Their output is
byte-identical with and without the counter (every emitted file hashes the
same apart from the `ngsw.json` build timestamp), so
`renderer.initialBytes` cannot move. A build-config test fails if another
configuration references `environment.performance.ts`. The other benchmarks
built from `electron-performance` (M3U import, Xtream, cancellation) carry
the counter too; it adds one increment per tick.

A build without the counter reports
`capabilities.changeDetectionTicks: "unavailable-counter-missing"` and the
record refuses the iteration, so a zero is never a missing hook.

First local measurement (macOS, 2026-09-30, three `perf:journeys` runs,
18 iterations per journey including warm-ups):

| Counter                       | Run 1 | Run 2 | Run 3 |
| ----------------------------- | ----- | ----- | ----- |
| `renderer.cdTicksToFirstCard` | 20    | 20    | 21    |
| `renderer.cdTicksIdle30s`     | 3     | 3     | 3     |
| `renderer.cdTicksToFirstPage` | 22    | 22    | 22    |

Every run marked all three `stable: true`. `renderer.cdTicksIdle30s` and
`renderer.cdTicksToFirstPage` were identical in all 18 iterations, and every
idle window saw 90 mutation records. `renderer.cdTicksToFirstCard` read 20
in 13 iterations and 21 in the five measured iterations of the third run
(its warm-up read 20), with every other J1 counter unchanged
(`renderer.ipcCallsToFirstCard` 14, `renderer.domMutationsToFirstCard` 554).
With zone.js a tick follows every macrotask that ran in the Angular zone, so
two startup callbacks that land in one task on one launch and in two tasks
on another differ by one tick without any different work. Treat a one-tick
difference in J1 as that race, and confirm on the CI runner that the counter
is deterministic before it becomes a baseline.

Since the zoneless flip (plan item C6) the renderer has no zone.js: a tick
runs only when a signal, a `markForCheck`, an Angular event or an
`afterNextRender` hook schedules one, so the race above is gone. The first
local measurement after the flip (macOS, 2026-10-13, five iterations each)
read `renderer.cdTicksToFirstCard` 5, `renderer.cdTicksIdle30s` 3 and
`renderer.cdTicksToFirstPage` 9 in every iteration, `renderer.cdTicksToPlaying`
7 or 8 and J4 `renderer.cdTicksToResults` 11 or 12; the DOM mutation counts
were identical across iterations. The history of the migration and the
before/after tables are in [zoneless migration](zoneless-migration.md).

#### Main-process counters

With `IPTVNATOR_PERF_CAPTURE=1`, which the journey sets,
`apps/electron-backend/src/app/services/debug-trace.ts` keeps named counters
in the main process (`services/performance-counters.ts`) and `main.ts`
registers the `performance:read-counters` IPC handler. Without the flag
nothing is counted, no listener is attached and the handler does not exist;
the preload never exposes the channel. SQL statements are counted only with
`IPTVNATOR_PERF_COUNT_SQL=1` as well, because the hook wraps every statement
execution: the launch journey and J4, which reports
`renderer.sqlStatementsPerSearch`, set both (the flags are built in
`journey-launch-environment.ts`), while J2's and J3's launches and the M3U,
refresh and Xtream benchmarks do not set the SQL flag and keep measuring
unwrapped statements. A harness test fails if any other source sets the SQL
flag. After the renderer probe completes,
`journey-main-counters.ts` calls the handler through `electronApp.evaluate`
and the gate's tap.

| Counter                               | Source                                                                                                                                                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.modulesRegisteredBeforeWindow`  | `main.startupPhases`, one per `traceStartupPhase` call (the phases printed as `[startup]` trace lines), frozen right after the first main window is constructed.                                                                                                                         |
| `main.sqlStatementsBeforeReadyToShow` | `main.sqlStatements`, frozen at the first main window's `ready-to-show`. It counts the statements of the main-thread connection (`sql-main`, schema creation and migrations) and of the database worker, which posts its count over its message port ([DB worker](sqlite-db-worker.md)). |

Main-thread statements are counted synchronously. The worker flushes its
count before every other message it posts, so every worker statement whose
response the main process has handled is included. The worker count is
ordered against the worker's responses, not against wall-clock: statements
whose count is still in flight when `ready-to-show` is dispatched are not.
One call of `run`, `get`, `all`, `iterate` or `exec` that returns normally is
one statement; on the launch workloads this matches the number of SQL trace
lines exactly. An `exec` with several statements would count as one, so the
shared connection passes one statement per call, and its historical-upgrade
test fails on a batch.

`main.sqlStatementsBeforeReadyToShow` is not yet deterministic. The main
thread runs the shared connection's schema creation and migrations (about 90
statements on the J1 profile) in one synchronous block after the load event,
and `ready-to-show` is dispatched after it. The stale-download and
stale-recording recovery that follows (one statement each) races the event,
and so do the renderer's first reads since the database worker is started
ahead of them ([startup prewarm](sqlite-db-worker.md#startup-prewarm)): the
worker can answer before `ready-to-show` is dispatched. Iterations read 108
to 130 on the J1 profile (108 to 113 before the prewarm) and the summary
marks the counter `stable: false`.
Each frozen counter carries its epoch. The record refuses an iteration whose
window counter was frozen after the gate saw the first load, or whose
`ready-to-show` counter was frozen before the gate released the real
document. Running totals at read time are kept under
`evidence.mainCountersAtRead`, the freeze epochs under
`evidence.epochs.mainWindowCreated` and `evidence.epochs.mainReadyToShow`, and
the number of dropped blank `ready-to-show` events under
`evidence.rendererGateReadyToShowHeldOnBlank`.

Counters are exact: the summary carries the value shared by every measured
iteration. When iterations disagree, the summary reports the maximum and marks
the counter `stable: false` under `counterStability`; such a counter is not
promoted to a guardrail until it is deterministic.

No J1 counter from the plan is listed under `unavailable` any more; the
list stays in the record so a future gap is reported instead of faked.

#### Serial IPC depth

`renderer.ipcCallsToFirstCard` counts calls, but calls issued in parallel
cost one round trip, and #1716 showed that lowering the count did not move
wall-clock. `renderer.ipcSerialDepthToFirstCard` counts the round trips the
renderer made one after another instead.

The capture records every `start` and every completion (`success` or
`error`) the preload traces, in arrival order, from install until the
sentinel (`timeline` in the capture state). The preload traces a completion
inside the wrapper's `then`, before the caller's own continuation runs, and
renderer-to-main IPC is ordered, so a call the renderer issued because
another call resolved always arrives after that call's completion.
`computeJourneyIpcSerialDepth` (`src/performance/journey-ipc-serial-depth.ts`)
then defines:

- the depth of a call is 1 plus the largest depth of the calls that
  completed before it started (1 when none had);
- the counter is the largest depth of a call that completed before the
  sentinel. A call still in flight at the first card is excluded: the card
  did not wait for it. Every bridge call counts, including a synchronous one,
  as `renderer.ipcCallsToFirstCard` does.

Trace events carry no call id, so when several calls of one method are in
flight the capture cannot tell which one completed. The counter attributes
each completion to the deepest in-flight call of that method (an upper
bound); `evidence.ipcSerialDepth.depthLowerBound` attributes it to the
shallowest. The two differ only when concurrent calls of one method sit at
different depths. A completion with no matching start fails the iteration.

With a start marker (J2) the timeline starts mid-run, so the capture keeps
calls that started outside it (before the marker, and the markers
themselves) apart: their completions are left out. When a method has calls
in flight both inside and outside the timeline, a completion is attributed
outside, which leaves the timeline call in flight (excluded from the depth)
rather than ending it too early; `evidence.ipcTimelineAmbiguousCompletions`
counts these.

Per iteration, `evidence.ipcSerialDepth.chain` names the methods of one
longest chain, first call first (at each step the predecessor is the latest
completion at the largest depth), `inFlightAtEnd` counts the calls excluded
as in flight, and `evidence.ipcTimeline` is the whole ordered timeline
(`+method` start, `-method` completion). The CI job summary prints the chain
of the first measured iteration. The chain is ordering, not proven
causality: a call placed in it may have been triggered by a timer or signal
rather than by its predecessor. [Startup work before the first
card](#startup-work-before-the-first-card) records what the chain is on
`master`.

### Wall-clock

| Entry                             | Derivation                                                                                                                                                                                            |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spawnToDidFinishLoadMs.p50/.p90` | `performance.timeOrigin + loadEventEnd` of the navigation entry (the main frame's `load`, which is what `did-finish-load` reports) minus the test-side timestamp taken just before `electron.launch`. |
| `spawnToFirstCardMs.p50/.p90`     | Terminal epoch of the renderer probe minus the same spawn timestamp.                                                                                                                                  |

Percentiles use linear interpolation over the five measured iterations. The
spawn timestamp includes Playwright's own launch overhead and the gate's
`about:blank` detour: Playwright holds `app.whenReady()` until its CDP session
is attached, and the real document loads only after the probes are in place,
so absolute values are larger than a bare launch. They are comparable between runs of the same
harness, which is what the ratchet needs. The main process start
(`Date.now() - process.uptime()`) is recorded per iteration under
`evidence.epochs` for cross-checks.

### Startup work before the first card

`renderer.ipcCallsToFirstCard` counts what the renderer asks of the main
process before the first card.

- `PlaylistsService.getAllPlaylists()` shares its first SQLite read: at
  startup the playlist effect and the XMLTV source reconciliation both read
  the inventory, and the second caller joins the first read and receives a
  `structuredClone` of its result. Sharing ends when that read settles or a
  `PlaylistsService` write starts. It is limited to startup on purpose:
  other services write playlists too (the settings reset deletes them
  through `DatabaseService`), and while the startup screen is up no such
  action can run. `dbGetAppPlaylistMetas` before the first card: 2 → 1.
- `reconcileEpgSources` stays before the first card on purpose: its
  completion bumps `EpgSourceSettingsService.revision()`, the fence that
  keeps XMLTV lookups from returning data of a removed source.

- The main thread must stay free between the load and the first card. Every
  database request waits until the main process has handled the worker's
  `ready` message. Until #1784 the login-shell PATH lookup (`fix-path`) ran right
  after `bootstrap-events:done` and spawned `$SHELL -ilc env` synchronously:
  on a Mac with a typical zsh profile it held the main thread for about
  1-2 s, the first `dbGetAppState` resolved about 2.3 s after spawn, and
  everything after it (about 20 ms of IPC) waited. It now runs the shell
  asynchronously (`startup/login-shell-path.ts`). On Linux runners bash
  starts in tens of milliseconds, so the effect there is small.
- The database worker starts before the renderer asks for it. The renderer's
  first read used to create the worker, so it waited for the thread to start
  and evaluate its bundle on top of the query. `bootstrapDeferredEvents()`
  now starts the thread while the page loads
  ([startup prewarm](sqlite-db-worker.md#startup-prewarm), kill switch
  `IPTVNATOR_DISABLE_DB_WORKER_PREWARM`). No counter sees this, because the
  same calls run in the same order; the wall-clock entries are
  `loadToFirstDbResponseMs` on `launch-large` and the time from the load to
  the first card.
- The deferred bootstrap evaluates only what the window needs. It runs at
  the window's `did-start-loading`, and the page load waits for whatever the
  main thread does in that time: on the cloud VM each millisecond of module
  evaluation there moved the load event and the first paint by about as
  much. Three things left it:
    - axios is evaluated by the first request (`util/lazy-axios.ts`).
      Main-process code imports only types from `axios` and reaches the
      client through `loadAxios()`.
    - electron-updater is evaluated by the first update check.
      `AppUpdateService` creates and configures the updater then, and the
      startup check runs once the window has loaded. A build that updates
      itself therefore still pays for it on launch, after the load instead
      of during it.
    - `libs/shared/epg-parser` (`time.ts`) imports `date-fns/parseISO`
      instead of the package root, which evaluated all of date-fns for one
      function. The two modules that run before `ready`
      (`electron-profile-bootstrap.ts`, `store.service.ts`) import the path
      helpers from `@iptvnator/shared/database/path-utils` instead of the
      barrel, which evaluated drizzle-orm, better-sqlite3 and date-fns
      before the window existed.

  The kill switch `IPTVNATOR_DISABLE_LAZY_MAIN_MODULES`
  (`startup/lazy-main-modules.ts`) evaluates axios and electron-updater with
  the bootstrap again; the narrower imports have none. No counter sees this
  either: the wall-clock entry is `spawnToDidFinishLoadMs`.
- The main process reads its dependencies from its own two files. The
  build hook compiles the plain-JavaScript dependencies into `main.app.js`
  and `deferred-events.js`
  ([main-process ownership](../development/electron-debugging.md#main-process-ownership)).
  Before, a launch resolved and read 326 files of 60 packages from
  `node_modules`; now it reads 50 files of 18 packages (better-sqlite3, and
  shell-path with its helpers after the load). With the files in the page
  cache that moved the window by about 20 ms on the cloud VM (598 to 576 ms);
  with the page cache dropped before each launch the window was shown at
  1,360 against 1,714 ms and the first card at 1,788 against 2,150 ms
  (medians of 9 alternating launches, 2026-12-25). This is a build setting,
  so it has no kill switch.

Prewarm preview (Linux cloud VM, 4 vCPU, Xvfb, 2026-12-25, `master` at
`789c6f70` against the prewarm build as sibling performance builds, in
alternating rounds of one warm-up plus five measured iterations, load average
0.3-1.3 for `launch` and 0.4-2.3 for `launch-large`):

| P50 per round, ms                               | `master`      | prewarm       |
| ----------------------------------------------- | ------------- | ------------- |
| `launch-large` `loadToFirstDbResponseMs`        | 171 / 154     | 41 / 40       |
| `launch-large` `spawnToFirstCardMs`             | 1,237 / 1,105 | 1,105 / 1,051 |
| `launch-large` `spawnToRailsSettledMs`          | 1,766 / 1,586 | 1,620 / 1,530 |
| `launch` `spawnToFirstCardMs`                   | 1,117 / 1,146 | 994 / 1,067   |
| `launch` load to the first card, per iteration  | 443 / 433     | 312 / 342     |
| `launch` `spawnToDidFinishLoadMs`               | 674 / 691     | 687 / 737     |

The enforced counters did not move (`renderer.ipcCallsToFirstCard` 15 and
`renderer.domMutationsToFirstCard` 520 in every iteration of both builds).
The load event itself is not earlier, and in the harness it read 13-46 ms
later: the gate loads a blank document first, so the worker thread starts
exactly while the real document is released. A launch without the harness
on the same machine shows no shift of the load (15 alternating launches:
`DOMContentLoaded` at 637 against 632 ms) and the first card 125 ms earlier
(1,067 against 942 ms); pinned to two cores the load moves 35 ms later and
the first card 84 ms earlier. The gain is the worker's start time, so it is
smaller where a thread starts faster than on this VM.

Lazy modules preview (same VM and method, 2026-12-25, `master` at
`9f0db4f7` plus the prewarm against the lazy build, load average 0.4-2.9):

| P50 per round, ms                 | `master`      | lazy modules |
| --------------------------------- | ------------- | ------------ |
| `launch` `spawnToDidFinishLoadMs` | 762 / 770     | 644 / 623    |
| `launch` `spawnToFirstCardMs`     | 1,086 / 1,116 | 985 / 957    |

The enforced counters did not move (`renderer.ipcCallsToFirstCard` 15,
`renderer.domMutationsToFirstCard` 520 and
`main.modulesRegisteredBeforeWindow` 2 in every iteration of both builds). A
launch without the harness (15 alternating launches) reaches `ready` at 238
against 324 ms, shows the window at 587 against 702 ms and the first card at
927 against 1,028 ms; with the kill switch the window is shown at 647 ms.
The large profile (window 585 against 704 ms, first card 1,024 against
1,122 ms) and a run pinned to two cores (window 645 against 786 ms) move by
the same amount.

Validation (#1716, Principle 3): deferring the download list, update status
and dashboard recent/favorites reads until after the first render took the
counter from 12 to 7 on a Mac, but moved neither `spawnToFirstCardMs` nor
load→card beyond run-to-run drift on a quiet machine, and it grew
`renderer.initialBytes`, so it was dropped. Those calls were never on the
path the first card waits for. That path is a serial chain of round trips
(the migration reads, the inventory read and `reconcileEpgSources`), so a
serial-depth counter is a better guardrail candidate than a raw call count.

`renderer.ipcSerialDepthToFirstCard` is that counter. First measurement
(macOS, 2026-09-30, `master` at 525ca7bc4, six launches): 6 in every
iteration, upper and lower bound equal, with the same chain each time:

```
dbGetAppState → dbRecoverLegacyPlaylists → dbGetAppState
  → dbGetAppPlaylistMetas → reconcileEpgSources → setParentalLockState
```

The first level is three parallel `dbGetAppState` reads (with
`announcePlaylistOpenListener` and `getAppUpdateStatus`); the four calls
started after `setParentalLockState` resolved (`downloadsGetList`,
`dbGetRecentlyViewed`, `dbGetAllGlobalFavorites`, `xtreamRequest`) are
still in flight at the first card and excluded.

The chain is ordering, and its last link shows the limit of that: nothing
on the card's path awaits `setParentalLockState`. The parental lock
service fires it (without awaiting) once `SettingsStore.loadSettings()`
has resolved, which happens only after `reconcileEpgSources`, and it
completes before the card in every measured launch. The links the card
waits for are the first five: the route resolver
(`settingsReadyResolver`) and the startup overlay (`allPlaylistsLoaded`,
set by the `loadPlaylists$` effect) both wait for `loadSettings()`, which
waits for the playlist migrations, the inventory read and
`reconcileEpgSources`. No baseline yet: the counter is promoted only after a
PR that lowers it also lowers `spawnToFirstCardMs` (Principle 3).

### When the window is shown

J1 on the CI runner was bimodal from the first runner measurements (#1717)
until 2026-10-01: 6 of 14 `master` runs between 2026-09-30 and 2026-10-01
mixed two paths. On the slow path the first card came with 18 bridge
calls and 1,018 DOM mutations, about 940 ms after the load event. On the
fast path it came with 15 calls and 559 mutations, 280-500 ms after it.
The race also marked `renderer.ipcSerialDepthToFirstCard` (9 vs 6),
`renderer.cdTicksToFirstCard` (31 vs 21), `renderer.cdTicksIdle30s`,
`main.sqlStatementsBeforeReadyToShow` (119 vs 93) and
`renderer.layoutShiftScoreSettled` as `stable: false`.

The three extra calls (`downloadsGetDefaultFolder` and two
`dbGetGlobalRecentlyAdded`, after `dbGetAllGlobalFavorites`) were not what
the card waited for. They only had time to finish before the card. What
ordered the card was when the hidden window got a frame. In every one of
the 48 iterations of those eight runs (two of them #1782's), `ready-to-show`
came within 180 ms of the load event on the fast path (usually about 15 ms),
and 4-5 ms after the first card on the slow path. The app showed its window only on
`ready-to-show`, and `main.ts` removes the splash in a
`requestAnimationFrame`, which the journey's end condition waits for. On
the slow path the dashboard had rendered and its data had arrived, but the
window was still hidden, no frame came, and the splash stayed.

A minimal Electron 43.3.0 app under Xvfb in a Debian container reproduces
it deterministically. It has the same hidden window, splash and
`requestAnimationFrame` removal, plus a 3.5 MB module script before the
first frame. Its window got no frame for about a second after load, and the
`requestAnimationFrame` and `ready-to-show` both landed at about 1.25 s, in
5 of 5 launches. Without the large script, `ready-to-show` came at load. A
`backgroundColor` alone changed nothing. Showing the window at
`did-finish-load` made the `requestAnimationFrame` run on time in 5 of 5.
#1782's skeleton gates do not touch this ordering: its own run 36917107231
still had one fast iteration among slow ones.

The fix is in the app, so it applies to users and not only to the
journey. `apps/electron-backend/src/app/services/main-window-first-show.ts`
shows the window at `ready-to-show` or the main frame's `did-finish-load`,
whichever comes first. The window's `backgroundColor` is the splash colour,
so showing it before the first paint does not flash. `ready-to-show` still
fires after the early show (on the runner 10-190 ms after load), so
`main.sqlStatementsBeforeReadyToShow` keeps its meaning.

Validation (Principle 3, the same journey on the same runner): three
dispatched runs of the fix (36928706097, 36928716010, 36928725392) and the
run of the commit that added the baselines (36930457538) took the fast path
in all 24 iterations, with 15 calls and 559 mutations each.

| Runs                                                        | Slow iterations | `spawnToFirstCardMs.p50`  | load → card                   |
| ----------------------------------------------------------- | --------------- | ------------------------- | ----------------------------- |
| `master` and #1782, 2026-09-30 to 10-01 (8 runs, see above) | 29 of 40        | 1,478-1,613 ms (one 760)  | ~940 ms slow, 280-500 ms fast |
| this fix (4 runs)                                           | 0 of 20         | 988, 1,139, 923, 1,205 ms | 360-515 ms                    |

The eight earlier runs are `master` 36768881838, 36814964563, 36842198653,
36861129953, 36861409057 and 36915979562, and #1782's 36816552353 and
36917107231. The runner's own speed moves `spawnToDidFinishLoadMs.p50` between 430 and
710 ms from run to run, so compare load → card rather than absolute numbers.
The one fast master run (36915979562, P50 760 ms) had a fast runner and four
fast iterations.

The fix first merged (#1788) into #1782's branch after #1782 had already
reached `master`, so it landed again on its own. Measured again on `master`
at bc5a7fcbf, which by then carried the redesigned dashboard hero (#1792):
three dispatched runs (37192092882, 37192097790, 37192103151) took the fast
path in all 18 iterations, with 15 calls and 558 mutations each, 466-528 ms
from load to the first card and `spawnToFirstCardMs.p50` 1,149, 1,122 and
1,170 ms. `master` without the fix was still bimodal then: its last six push
runs before 2738bc28a had 30 of 36 iterations on the slow path (18 calls,
1,031-1,033 mutations, about 940 ms from load to the card).

### Summary schema

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-09-26T11:02:14.318Z",
  "harness": {
    "platform": "darwin",
    "electron": "43.3.0",
    "measuredIterations": 5,
    "runId": "0b6f7f1e-…",
    "warmupIterations": 1
  },
  "journeys": {
    "launch": {
      "counters": {
        "renderer.cdTicksIdle30s": 3,
        "renderer.cdTicksToFirstCard": 20,
        "renderer.ipcCallsToFirstCard": 12,
        "renderer.layoutShiftScoreSettled": 0.236
      },
      "counterStability": {
        "renderer.ipcCallsToFirstCard": {
          "stable": true,
          "values": [12, 12, 12, 12, 12]
        },
        "renderer.layoutShiftScoreSettled": {
          "stable": true,
          "values": [0.236, 0.236, 0.236, 0.236, 0.236]
        }
      },
      "wallClock": {
        "spawnToFirstCardMs.p50": 1234.5,
        "spawnToFirstCardMs.p90": 1300.1
      },
      "unavailable": {},
      "iterations": [
        {
          "index": 0,
          "warmup": true,
          "pid": 1,
          "counters": {},
          "wallClock": {},
          "evidence": {
            "settle": {
              "domMutations": 458,
              "firstCardToSettledMs": 536.6,
              "lateShifts": [
                {
                  "afterFirstCardMs": 12.4,
                  "sources": [
                    {
                      "deltaHeight": 0,
                      "deltaY": -316,
                      "node": "lib-dashboard-rail[data-test-id=\"dashboard-recent-sources-rail\"]"
                    }
                  ],
                  "value": 0.118
                }
              ],
              "observedTarget": "root",
              "reason": "quiet"
            }
          }
        }
      ]
    }
  }
}
```

`journeys.<id>.counters.<name>` and `journeys.<id>.wallClock.<name>` are plain
numbers so `tools/performance/check-journey-ratchet.mjs` can compare them with
`tools/performance/journey-baselines.json`. The summary writer checks only
that every measured iteration reports the same counter names with finite
values, so a new counter needs no schema change. A runtime baseline is added
once its counter is deterministic on the CI runner; the enforced ones and the
reasons for the others are under
[Enforced journey counters](#enforced-journey-counters).

J3 adds the `journeys.playback` entry with the same shape and no schema
version change: `counters` and `wallClock` hold only plain numbers, and its
iterations carry `evidence.media` (the video element at `playing`) and
`evidence.epochs.loadedMetadata` / `.playing`. The renderer probe blob gained
a `media` field (`null` for J1 and J2), which the probe's
`schemaVersion` 1 readers ignore.

J4 adds the `journeys.search` entry, again with the same shape. Its
iterations carry `evidence.perKeystroke` (one entry per typed key, see
[J4](#j4-search-type-a-query-until-the-results-settle)), which the CI job
summary prints as a table for the first measured iteration. J4 has its own
renderer probe (`search-journey-probe.ts`, `schemaVersion` 1); the shared
probe is unchanged.

## J1 `launch-large`: launch to usable on a large library

`launch-large.journey.ts` is J1 on a database the size of the one #1877 and
#1883 were found on: 182 sources and a few million catalog rows instead of
J1's one M3U source and one portal. Both regressions were invisible on the
J1 profile. `initDatabase()` took 5-8 s there because `deduplicateXtreamCache`
scanned the whole catalog on every launch, `getAppPlaylistMetas` took 1.5-2 s
because it walked 70 MB of M3U payloads stored before the EPG columns, and
the Continue Watching rail sat on its skeleton for 14 s warm and 97 s cold
behind 57 sequential playback-position reads and a TMDB title match. The
journey measures the same spawn-to-first-card path as J1 and then a
"dashboard rails settled" phase, so a regression of that class fails in the
lab before a user with a real library hits it.

### Profile

`src/performance/large-library-profile.ts` describes every row as a pure
function of `LARGE_LIBRARY_PROFILE_SPEC` and an index: no clock, no
randomness, no Faker, and no host that exists. Every URL (portal, playlist,
stream, logo, EPG source) points at `http://127.0.0.1:1`, the loopback
discard port, which refuses a connection at once, so a launch makes no
request whose timing depends on the machine's network. Timestamps are
derived from one fixed instant (`LARGE_LIBRARY_EPOCH_MS`, 2026-01-01); the
first Xtream portal has the newest `last_usage`, so it is J1's first card
too. A spec test scans the generator sources for `Date.now`, `new Date()`,
`Math.random`, Faker and any other host.

| Rows                 | Default spec                                                                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playlists`          | 182: 120 Xtream portals, 22 Stalker portals (three live favorites and one recent item each in the row's JSON columns), 40 M3U sources                                                   |
| M3U payloads         | 4 sources of 30,000 channels and 36 of 2,000 (192,000 channels, about 86 MB of JSON in `playlist_payloads`, where the desktop app keeps M3U documents); every third source has two favorite channels, so the dashboard parses its payload |
| `categories`         | 130 per portal (60 live, 40 movies, 30 series), 15,600 in all                                                                                                                           |
| `content`            | 20,000 per portal, split 20/60/20 live/movie/series over the type's categories: 2,400,000 rows, each through the title FTS triggers                                                     |
| `favorites`          | 300 durable favorites (live, movie, series in turn) with `content_id` resolved, over the portals                                                                                        |
| `recently_viewed`    | 132 history rows (movie, series, live in turn) over 60 portals                                                                                                                          |
| `playback_positions` | one per movie and series in the history (every fifth movie at 95 %, the rest at 35 %, so Continue Watching has unfinished and finished titles) plus 60 further episode rows, 148 in all |
| EPG                  | one XMLTV source on the first M3U playlist's `epg_urls`: 1,000 `epg_channels`, their `epg_channel_sources`, 48 half-hour `epg_programs` each (48,000)                                   |
| `app_state`          | the two playlist migration receipts and `xtream-import-status:<id>:<type>` = `completed` for every portal and type, as a profile the app imported holds                                 |

The generator (`large-library-profile-generator.ts`) writes the rows
through the app's own database code, never through hand-written DDL: it
runs under Electron as Node (`ELECTRON_RUN_AS_NODE=1 electron --import tsx`,
because better-sqlite3 is built for Electron's ABI, as
`libs/shared/database`'s upgrade tests do), calls `initDatabase()`, which
creates the schema and runs every migration exactly as a launch does, and
inserts through Drizzle with the schema's table objects, so a renamed column
fails the generation instead of producing a profile the app would not have
written. Rows go in 500 per statement inside per-portal transactions with
`synchronous = OFF`; durability is restored before the final
`wal_checkpoint(TRUNCATE)`, and the row counts of every table are checked
against the spec before the manifest is written. Nothing imports the
generator module: it loads the native module into its process.

### Cache and regeneration

```bash
pnpm nx run electron-backend-e2e:large-library-profile                    # find or build the profile, print its manifest
pnpm nx run electron-backend-e2e:large-library-profile --print-cache-key  # the key only (CI cache step)
IPTVNATOR_LARGE_LIBRARY_CONTENT_PER_PORTAL=2000 pnpm nx run electron-backend-e2e:journeys-large-library   # a smaller catalog for a local check
```

`large-library-profile-cache.ts` keeps one directory per content hash under
`node_modules/.cache/iptvnator/large-library-profile/<key>/` (override the
root with `IPTVNATOR_LARGE_LIBRARY_PROFILE_CACHE`). The key covers
everything the rows depend on: the profile version and spec (including the
`IPTVNATOR_LARGE_LIBRARY_CONTENT_PER_PORTAL` override), the two generator
sources, the database library's non-test sources (the schema and migrations
the profile is written through, so a schema change rebuilds the profile the
next time), and the Electron, better-sqlite3 and drizzle-orm versions. A run
on unchanged inputs reuses the directory; a generation writes to a staging
sibling and renames it into place only when it completed, so an interrupted
run never leaves a half-written profile under the key. There is nothing to
regenerate by hand: change the spec or the generator and the next run builds
the new key; delete the cache directory to force a rebuild. CI restores the
directory from `actions/cache` with the same key (`Restore the large-library
profile` in `.github/actions/performance-journeys`); GitHub evicts a cache
entry not read for seven days, so a weekly run may regenerate it.

Generation on a 10-core Mac (2026-10-15, load average 60-120 from other
work): 169 s, of which 157 s are the 2.4M catalog rows (about 15,000 rows/s
through the trigram FTS triggers); the database is 907 MB (865 MiB on disk),
about 190 MB of it the 2,400,000 content rows' title index. 600,000 rows
took 35 s and 323 MB on the same machine.

### Journey

The profile is never launched on directly: `seedLaunchLargeTemplate` copies
it, runs the app on the copy once until the recent-sources card and the
Continue Watching rail are visible, and closes it. That first session writes
what the app writes on a first launch (the renderer's own storage, the
migration receipts J1's seed gets from its dialogs), so every iteration then
copies that template and spawns a fresh process on it, as J1 does
(`runLaunchJourney` with `mainCounters: true`). The seed launch's own
spawn-to-first-card and spawn-to-rails times are kept under
`evidence.profile.seedLaunch` of the warm-up iteration, with the profile's
counts, size and generation time. One warm-up and five measured iterations;
the iteration timeout is 300 s, because a pre-fix profile took 97 s cold.

J1's instrumentation is reused unchanged (gate, renderer probe, IPC capture,
main-process counters) with two additions:

- **Phases.** `JourneyRendererProbePhaseOptions` on the renderer probe: after
  the terminal batch the probe keeps a `MutationObserver` on the document
  and stamps the first batch in which every `requiredSelectors` entry
  matches a visible element and nothing matches `absentSelectors`, sending
  the phase's own sentinel (`cancelSourceProbe('__iptvnator-journey-launch-large-rails-settled__')`)
  at that moment. A phase met in the terminal batch itself carries the
  terminal epoch. One not met within `timeoutMs` (240 s) is marked
  `timeout` with the selectors still unmet, and the record refuses the
  iteration. The large journey's phase, `dashboardRailsSettled`, requires a
  hero slide and a card in each of the continue-watching, live-favorites,
  recent-live, favorite-VOD, recent-sources and Xtream-recently-added rails,
  and no `*-rail-skeleton` or hero skeleton: every rail the profile feeds.
  The TMDB rails need the opt-in and stay off. `waitForJourneyRendererProbe`
  waits for every phase as it does for the settle and idle windows; J1's
  probe has no phases and reports `phases: {}`.
- **SQL at the sentinels.** `journey-sentinel-sql.ts` samples
  `main.sqlStatements` in the main process when the first-card sentinel and
  the rails sentinel arrive on the trace channel, the way J4 stamps its
  start and end (the gate's handler tap reads the registry synchronously,
  ordered against the database worker's responses). It is installed through
  `LaunchJourneyOptions.instrument`, after the IPC capture and before the
  gate releases the document.
- **IPC log.** The main IPC capture now keeps `log`: every bridge start and
  completion with its arrival epoch, from install until the capture is read,
  not bounded by the sentinel as `timeline` is (capped at 5,000 entries;
  `logDropped` fails the record). The record derives the startup reads from
  it: the first database response after the load event, the span of the
  `dbGetAppPlaylistMetas` call(s) and the span and count of the
  `dbGetAllPlaybackPositions` calls up to the rails phase, plus
  `evidence.databaseCalls` (calls and first-start/last-end after the load
  for every `db*` method).

The journey runs without J1's 30 s idle window (`idleWindowMs: null`,
`toLaunchIterationRecord` with `{ idleWindow: false }`, which refuses a probe
that ran one): the large profile measures startup, and the window is J1's
zoneless baseline. `renderer.cdTicksIdle30s` is listed under `unavailable`
with that reason, and so is `main.rowsScannedToFirstCard`: the SQL hook
counts statement executions, and rows scanned would need
`sqlite3_stmt_status` per statement, which the shared connection does not
read.

### Counters and wall-clock

J1's counters are reported under the same names (`renderer.ipcCallsToFirstCard`,
`renderer.ipcSerialDepthToFirstCard`, `renderer.domMutationsToFirstCard`,
`renderer.cdTicksToFirstCard`, `main.sqlStatementsBeforeReadyToShow`, the
layout-shift scores, long tasks) and these are added:

| Counter                                         | Source                                                                                                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.sqlStatementsToFirstCard`                 | `main.sqlStatements` sampled when the first-card sentinel arrives: schema creation, migrations and every worker statement whose response arrived before it. |
| `main.sqlStatementsToRailsSettled`              | The same total at the rails sentinel; the difference is the dashboard's data.                                                                             |
| `renderer.domMutationsToRailsSettled`           | `renderer.domMutationsToFirstCard` plus the mutation records from the terminal batch until the phase.                                                     |
| `renderer.playbackPositionCallsToRailsSettled`  | `dbGetAllPlaybackPositions` calls started before the rails phase: one per playlist in the history (34 on the default profile).                            |

| Entry                             | Derivation                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `spawnToFirstCardMs`, `spawnToDidFinishLoadMs` | As J1.                                                                                                                        |
| `firstCardToRailsSettledMs`       | Rails phase epoch minus the terminal epoch (renderer clock).                                                                               |
| `spawnToRailsSettledMs`           | Rails phase epoch minus the spawn timestamp.                                                                                               |
| `loadToFirstDbResponseMs`         | First `db*` completion in the IPC log minus the load event: the renderer's first read waits for the worker, which waits for `initDatabase()`. |
| `playlistMetasMs`                 | First `dbGetAppPlaylistMetas` start to its last completion: the #1883 payload walk.                                                        |
| `playbackPositionsSpanMs`         | First `dbGetAllPlaybackPositions` start to the last completion of the calls before the rails phase: the #1877 serial loop.                  |

The IPC log's epochs are main-process `Date.now()`, the load event and the
phase are renderer epochs; both read the same host clock, as J3's HTTP
boundary does.

### Measurements

Local, macOS (10 cores, 2026-10-15), the default profile, five measured
iterations, the parent of #1883 (`05fc8f9a2`, which also predates #1900)
against `master` (`aecb9acb8`), run back to back with a load average of
13-20 from other work (an earlier `master` run under a load average of
120-380 read 1,324 / 3,339 / 4,972 ms for the three spawn-relative P50s
below, so compare runs taken on a quiet machine only). The pre-fix build
was measured from a scratch export of that commit with this harness copied
in, its own `pnpm install` and performance build, and a profile generated
by its own schema code, which still creates `last_usage` after `payload`.

| P50 / P90, ms                        | parent of #1883 | `master`     |
| ------------------------------------ | --------------- | ------------ |
| `loadToFirstDbResponseMs`            | 797 / 1,210     | 107 / 131    |
| `playlistMetasMs`                    | 352 / 595       | 12 / 32      |
| `spawnToFirstCardMs`                 | 1,906 / 2,513   | 914 / 1,060  |
| `playbackPositionsSpanMs`            | 153 / 276       | 478 / 1,210  |
| `firstCardToRailsSettledMs`          | 651 / 724       | 1,398 / 1,550 |
| `spawnToRailsSettledMs`              | 2,644 / 3,074   | 2,369 / 2,580 |
| seed launch, spawn to the first card | 36.0 s          | 5.3 s        |

The first two rows are #1883: on the pre-fix build the renderer's first
database answer waits 0.8-1.2 s for `initDatabase()` (the duplicate scan
over 2.4M rows) and the metadata read walks 86 MB of payloads for 0.3-0.7 s;
on `master` both are tens of milliseconds, and the first card comes a
second earlier. The seed launch is the profile's first app session: on the
pre-#1900 build it rebuilds the title index for 2.4M rows on top of the
same two costs, and takes 36 s to the first card.

The rails rows are not the #1877 picture. Both builds load the 34
playlists' positions at once (`renderer.playbackPositionCallsToRailsSettled`
34, stable); #1877's sequential loop lies between this parent and #1877
itself, and the TMDB rails are off. `master` nevertheless settles its rails
0.7 s later after the first card, because the worker serves the 19
`dbGetAppPlaylist` reads the dashboard issues for the M3U sources' recent
and favorite items (each a full payload, 13 MB of JSON for the large ones)
ahead of `dbGetAllGlobalFavorites` and the positions:
`evidence.databaseCalls` shows those reads starting 314 ms after the load
and ending 1.6 s after it on `master`, with the favorites read (1.0 s) and
the positions (1.0 s span) queued behind them, against 0.2 s and 0.1 s on
the pre-fix build, where the same reads start later. The end of the journey
is still earlier on `master` (`spawnToRailsSettledMs`), so this is a
candidate thread the journey now exposes, not a regression it fails.

Counters on `master`: `renderer.ipcCallsToFirstCard` 16,
`renderer.ipcSerialDepthToFirstCard` 6, `renderer.domMutationsToFirstCard`
1,288, `main.sqlStatementsToFirstCard` 122 and
`renderer.playbackPositionCallsToRailsSettled` 34 were identical in all ten
measured iterations of the two runs; `main.sqlStatementsToRailsSettled`
(213-223) and `renderer.domMutationsToRailsSettled` (4,500-4,607) follow
the order in which the rails resolve and are evidence.
`renderer.layoutShiftScoreSettled` read 0.064 or 0.207 per iteration: a
rail inserted above visible content after the first card on this profile,
which J1's profile never showed and the settle window's `lateShifts` name.
The pre-fix build read 34 bridge calls and 20-23 ticks (zone.js) before the
first card. No baseline is added by this measurement: values come from the
runner, and the journey has to show stable runner numbers first.

Re-measured on 2026-12-10 (`master` at `869f29435`, the same Mac, load
average 2-7, five measured iterations), after #2454, #2476 and #2477:

| P50 / P90, ms               | 2026-10-15    | 2026-12-10 |
| --------------------------- | ------------- | ---------- |
| `loadToFirstDbResponseMs`   | 107 / 131     | 38 / 41    |
| `playlistMetasMs`           | 12 / 32       | 5 / 6      |
| `spawnToFirstCardMs`        | 914 / 1,060   | 536 / 546  |
| `playbackPositionsSpanMs`   | 478 / 1,210   | 14 / 16    |
| `firstCardToRailsSettledMs` | 1,398 / 1,550 | 161 / 166  |
| `spawnToRailsSettledMs`     | 2,369 / 2,580 | 703 / 706  |

The queue of full payload reads is gone: the M3U favorites come from 14
`dbGetAppPlaylistFavoriteChannels` calls (140 to 240 ms after the load),
`dbGetAppPlaylist` is called 23 times, of which the nine that overlap them
end by 275 ms, seven more take 1-3 ms each by 305 ms, and seven run one
every 200 ms afterwards at 1-2 ms each (small rows, not M3U documents).
`dbGetAllGlobalFavorites` ends 260 ms after the load instead of 1.0 s. The
candidate thread named above is closed on this profile; its largest M3U
document is 13 MB, so it says nothing about sources of 100,000 channels.

### CI cost

The journey runs weekly in `performance-ratchet.yml` (the composite action's
`large-library: 'true'` input, three independent runners, its numbers in each
job summary), not in the `Performance journeys` job of `ci.yml` on every pull
request. The cost on a GitHub `ubuntu-latest` runner, estimated from the
local numbers: the profile takes about 3 minutes to generate on a cache miss
(169 s on the 10-core Mac with the inserts single-threaded, 2.4M rows through
the trigram triggers; `actions/cache` restores it on a hit, but a 907 MB
entry read once a week sits at GitHub's seven-day eviction), each iteration
copies 907 MB, and seven launches with their copies add about 2-3 minutes.
That doubles a job that takes 6.5 minutes today, for a guard on a path
(`initDatabase`, the playlist metadata read, the dashboard's data reads)
that few pull requests touch, and whose regressions are measured in seconds:
a weekly run on `master` catches one within a week with the same evidence.
The catalog size follows the same budget: 2.4M rows (20,000 per portal) is
the largest profile that keeps generation and copying inside those minutes,
and the pre-fix table shows it reproduces both #1883 costs at a 7-30x
distance, so a regression of that class does not hide in run-to-run noise.
A pull request that touches that path can run the journey on its branch
with `gh workflow run performance-ratchet.yml --ref <branch>` (which
measures and opens no pull request) or locally with
`pnpm nx run electron-backend-e2e:journeys-large-library`.

## J2 `open-source`: open a source to a browsable list

`open-source.journey.ts` reuses the J1 profile and process pattern: the
profile is seeded once through the "Add playlist" dialogs, and every
iteration copies it and spawns a fresh process through `runLaunchJourney`,
which measures J1 as usual (gate, probe, IPC capture) and then hands the
running app to `measureOpenSourceJourney` in
`src/journeys/open-source-journey-app.ts`. The click therefore happens after
J1's terminal condition and its counters are final, and after J1's settle
window has closed, so the two journeys never overlap. One warm-up and five measured iterations, as for J1; the J1 numbers
of these launches are not reported again. J2 does not read J1's
main-process counters, so its launches run without `IPTVNATOR_PERF_CAPTURE`
and `IPTVNATOR_PERF_COUNT_SQL` (`runLaunchJourney` with
`mainCounters: false`). The click is not measured under the SQL hook that
wraps every statement.

**Start.** The click on the dashboard card of the Xtream portal
(`dashboard-recent-sources-rail-card` with the portal's name; the probe also
accepts an `app-playlist-item` row on `/workspace/sources`). Before the
click the test hovers the card and waits until the app has been quiet for
1 s: no DOM mutation, no new bridge call, no new request to the mock, and
neither a bridge call nor a mock request still in flight (30 s timeout, which
fails the iteration). Bridge calls in flight come from J1's IPC capture: it
was installed before the document loaded, and the preload follows every
traced `start` with exactly one `success` or `error`, so a call that is still
pending cannot resolve after the click and have its DOM changes or follow-up
calls counted as J2. After settling, J1's capture is detached
(`detachJourneyMainIpcCapture`), so its listener does not run for every
bridge call of the measured click. The settle is a snapshot, and Playwright's
actionability checks run between it and the click. The probe and the IPC
capture keep counting pre-click activity until the click event itself, and
the ledger splits at the click stamp. So the record rejects an iteration
whose DOM mutations, bridge calls or mock requests moved after the snapshot
(`open-source-journey-record-activity-before-click-*`). The settle wait and what happened during
it are kept under `evidence.settle`. The renderer probe is armed in the
loaded document with `page.evaluate` (the same self-contained script as J1,
with `startClick` set). It registers a capture-phase `click` listener on
`window`, which runs before every listener of the app. On the first click
inside the start selector it stamps the start at the event's timestamp (or
the listener's time if that is earlier) and sends the start sentinel
`cancelSourceProbe('__iptvnator-journey-open-source-start__')`, the same
no-op marker as J1's. Only then do
the counters start.

**End.** The first `MutationObserver` batch after the start in which the
path contains `/workspace/xtreams/`, an item of the first page is visible
(`app-grid-list mat-card, .content-card, [data-test-id="channel-item"]`;
skeleton cards do not match) and a category of the context panel is visible
(`app-workspace-context-panel .category-item`). The probe then sends the end
sentinel `cancelSourceProbe('__iptvnator-journey-open-source-end__')` and closes
the observers at the same post-paint cutoff as J1. A portal card opens the
source's default section, which is VOD (`getPlaylistLink` links to
`/workspace/xtreams/<id>/vod`): the category list is the movie category list
and the first page is the "All categories" grid. The plan's "live category list"
would need a second click and is not measured; the landed section is
recorded under `evidence.firstPage.section`.
The seeded portal is already imported, so the click only reads the saved
catalog and finishes well inside the shell's show delay for the import
overlay ([workspace shell](workspace-shell.md)): a J2 click must not mount
`app-workspace-shell-import-overlay`, and before that delay it flashed for
about two frames between the skeleton and the first page.

**HTTP requests to the mock.** The J2 profile is seeded with the origin of a
loopback proxy in the test process
(`src/performance/journey-mock-request-ledger.ts`) that forwards to the mock
and records every request, so requests from the main process (Xtream API,
M3U) and from the renderer (artwork served by the mock) are all counted. The
default fixture's posters point at `picsum.photos`, so they are neither
counted nor blocked: they load after the first page is painted, and on an
offline runner they fail instead. Blocking them with `page.route` would put
request interception on every renderer request, including the lazy chunks
the journey loads. The mock's own
`/__control/state` ledger is not used: it exists only in performance-control
mode, which disables `/playlist.m3u` and tracks only the 100k scenario, and a
Playwright request listener would see renderer traffic only. The ledger stores
the method, the path and, for `player_api.php`, the `action` parameter; query
strings and stream paths carry credentials and are never stored.

### Counters

| Counter                            | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer.ipcCallsToFirstPage`     | Bridge `start` trace events between the start and end sentinels, counted by a second `journey-main-ipc-capture.ts` instance installed with `startSentinelId`. Calls before the start marker are tallied separately (`callsBeforeStart`); a start marker that is missing, repeated or received after the end sentinel fails the iteration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `renderer.domMutationsToFirstPage` | `MutationRecord`s from the click until the terminal batch. Records produced before the click (hover, settling) are taken from the observer at the start and counted under `evidence.settle` instead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `renderer.cdTicksToFirstPage`      | `ApplicationRef` ticks from the click until the terminal batch: the counter's running total read in the capture-phase click listener, before the app handles the click, subtracted from its value at the terminal batch (see [Change-detection ticks](#change-detection-ticks)). |
| `renderer.layoutShiftScore`        | Sum of all `layout-shift` entries from the click until the post-paint cutoff, rounded to three decimals. Unlike J1 it includes entries with `hadRecentInput === true`: the journey is a response to the click and runs inside the 500 ms input window, so the CLS filter would always read 0. The split is under `evidence.layoutShift`, and `evidence.layoutShift.shifts` lists the first 20 counted shifts (`shiftCount` is the total) with their value, `hadRecentInput`, time since the click and the nodes that moved (`tag.class[data-test-id]` and their `deltaX`, `deltaY`, `deltaWidth` and `deltaHeight`, as J1's late shifts).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `renderer.longTasks`               | `longtask` entries over 50 ms whose time range overlaps the window from the click to the cutoff. The task that dispatches the click began before the event's timestamp and still counts; buffered J1 tasks that ended before the click are dropped. Evidence until it is shown to be stable on the CI runner, as for J1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `main.mockHttpRequestsToSettled`   | Requests the proxy received from the click until, after the terminal batch, no new request had arrived for 1 s and none was in flight (a response slower than that, and what it triggers, stays inside the window). The window ends at the ledger position read by that accepted quiet sample; a request arriving after it was never seen in flight, so it goes to `evidence.httpRequestsAfterSettledByRoute` instead of the counter. The ledger is read 1 s after that sample, so that late traffic is actually observed. The window starts at the renderer's click stamp, the same boundary as every other J2 counter, not when Playwright began its actionability checks; the proxy stamps requests with the test process's wall clock, and both processes read the same host clock. Bounding by the terminal would compare the test process's clock with the renderer's, so the count up to the terminal epoch is evidence only (`evidence.httpRequestsToFirstPage`); `evidence.httpRequestsByRoute` names the requests. |

One counter is listed under `unavailable`.
`main.sqlStatementsToFirstPage` is missing because the running
`main.sqlStatements` total that J1 freezes at `ready-to-show` can only be
read from the test process through the journey gate. It therefore cannot be
sampled at the click or at the first-page batch, and the worker's count is
ordered against its responses, not against the renderer. Reading it after
the app has settled before the click and again after the first page would
give a click-to-settled count; that is left to a follow-up.

### Wall-clock

| Entry                              | Derivation                                                                                                                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `clickToFirstPageMs.p50/.p90`      | Terminal epoch minus start epoch: the click until the batch that made the category list and first page visible, the same boundary J1's `spawnToFirstCardMs` uses.                                                              |
| `clickToFirstPagePaintMs.p50/.p90` | Post-paint cutoff minus start epoch: the click until the frame that paints the first page has been committed (the timer queued from the next `requestAnimationFrame`). This is the "painted" figure of the journey definition. |

All epochs are taken in the renderer, so neither entry crosses a process clock.

## J3 `playback`: start playback to the first frame

`playback.journey.ts` follows J2: the profile is seeded once through the
"Add playlist" dialogs (`seedLaunchJourneyProfile` with
`PLAYBACK_JOURNEY_SEED`), every iteration copies it, spawns a fresh process
through `runLaunchJourney` without main-process counters, and hands the
running app to `measurePlaybackJourney` in
`src/journeys/playback-journey-app.ts`. One warm-up and five measured
iterations.

**Profile.** J2's M3U source plus an Xtream portal ("Journey live portal") on
the mock's `live-fallback:live-fallback` account, behind the same request
ledger proxy. Seeding also selects **Settings > Playback > Video player >
HTML5 video player** and **Stream format > ts** through the settings page
(`configureLiveFormat`), so live URLs end in `.ts`. Embedded MPV and external
players are out of scope.

**Stream.** `/live/live-fallback/live-fallback/10000.ts` returns
`apps/xtream-mock-server/src/fixtures/live.mpegts` from disk: six seconds of
160x90 H.264 baseline video and AAC audio in MPEG-TS, about 300 KB. The HTML5
player plays `.ts` through mpegts.js, which transmuxes to fragmented MP4 for
Media Source Extensions; H.264 and AAC are among the codecs Electron's
Chromium decodes on every platform, including the Linux runner, and the
Electron E2E for the live-format fallback already plays this fixture there.
Two other choices were rejected: the `marketing` and `marketing2` accounts
serve live URLs from local bytes, but those bytes are zero-filled (a fixture
for download screenshots, not media), so no player ever fires `playing`; every
other account redirects streams to a public HLS test stream. The record
fails an iteration whose click-to-`playing` window has no `.ts` request for
a live stream, so a player that played something else is never measured.

**No request leaves the machine.** The generated live catalog's channel and
category logos point at `picsum.photos`. Before navigating, the journey
registers `session.defaultSession.webRequest.onBeforeRequest` for
`*://picsum.photos/*` from the test side and cancels those requests (the app
registers no `onBeforeRequest` listener of its own, so none is replaced). A
logo therefore never loads, or fails, at a moment that depends on the
runner's network; the number cancelled is kept as
`evidence.externalArtworkCancelled`. Every other request goes to the mock
through the ledger.

**Start.** After J1 has ended, the test clicks the portal's dashboard card,
the **Live TV** link, waits for the Live TV route and clicks the mock's live
category by ID so it cannot use a stale VOD row (not measured), then installs the
IPC capture with a start sentinel, arms the probe, hovers the first
`app-live-stream-layout [data-test-id="channel-item"]` and waits for the same
1 s quiet as J2 (`src/performance/journey-click-settle.ts`, shared with J2).
J1's capture is detached and the channel is clicked. The probe's capture-phase
`click` listener stamps the start and sends
`cancelSourceProbe('__iptvnator-journey-playback-start__')`. The record
rejects activity between the settle snapshot and the click exactly as J2
does.

**End.** The probe runs with `media: { endEvent: 'playing', phaseEvents:
['loadedmetadata'] }`. Media events do not bubble, but a capture-phase
listener on `window` sees them before any listener of the app. The first
`playing` event after the start on an element matching
`app-web-player-view video` ends the journey: pending mutation records are
taken synchronously, the end sentinel
`cancelSourceProbe('__iptvnator-journey-playback-end__')` is sent, and the
element's state is recorded (`evidence.media`: `readyState`, `paused`,
`currentTime`, intrinsic size, and `currentSrcScheme`, which is `blob` for
Media Source playback). The first `loadedmetadata` on such an element after
the start is recorded as a phase. A visible video element does not end the
journey, and media events before the click or on other elements are
ignored.

### Counters

| Counter                          | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer.ipcCallsToPlaying`     | Bridge `start` trace events between the start and end sentinels, as `renderer.ipcCallsToFirstPage` in J2.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `renderer.ipcSerialDepthToPlaying` | `computeJourneyIpcSerialDepth` over the capture's timeline between the start and end sentinels, as `renderer.ipcSerialDepthToResults` in J4 (see [Serial IPC depth](#serial-ipc-depth)). `evidence.ipcSerialDepth.chain` and `evidence.ipcTimeline` show the calls; `evidence.ipcTimelineAmbiguousCompletions` counts completions the start marker left ambiguous. |
| `renderer.httpRequestsToPlaying` | Requests the ledger proxy received from the click stamp until the `playing` stamp, from either process (the stream request comes from the renderer, Xtream API calls from the main process). Both stamps are `performance.timeOrigin + performance.now()` of processes on the same host clock, as in J2. Unlike J2's counter the window ends at the terminal, not at a quiet mock: a live stream has no quiet end. Later requests are kept as `evidence.httpRequestsAfterPlayingByRoute`, the ones in the window as `evidence.httpRequestsByRoute`. |
| `renderer.domMutationsToPlaying` | `MutationRecord`s from the click until the `playing` event, including records still queued when it fires.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `renderer.cdTicksToPlaying`      | `ApplicationRef` ticks from the click until the `playing` event, read like `renderer.cdTicksToFirstPage` in J2 (see [Change-detection ticks](#change-detection-ticks)). Shipped after J3's first measurements; the runner reads 15 to 19, varying within a run. |
| `renderer.layoutShiftScore`      | All `layout-shift` entries from the click until the `playing` event, including `hadRecentInput` ones (as J2), rounded to three decimals. Entries delivered up to the post-paint cutoff are read, but only those that started by the event count.                                                                                                                                                                                                                                                                                                    |
| `renderer.longTasks`             | `longtask` entries over 50 ms whose time range overlaps the window from the click to the `playing` event, so the task that dispatched the event counts. Evidence until shown to be stable on the runner.                                                                                                                                                                                                                                                                                                                                            |

`renderer.httpRequestsToPlaying` compares the ledger's arrival stamps
(test process) with the renderer's click and `playing` stamps. Both are
`performance.timeOrigin + performance.now()` on the same host clock, but the
two processes' time origins can differ by a fraction of a millisecond, so
every iteration records `evidence.httpBoundaryMarginsMs`: the distance of
the nearest request on either side of the click and of `playing`. A margin
of a few milliseconds means a clock difference could move that request
across the boundary. Locally the first request after the click arrives 3-6
ms after its stamp (the click causes it, so it cannot precede the click) and
the nearest request to `playing` is more than 170 ms away; both are well
above a sub-millisecond origin difference. `evidence.httpRequestsAfterPlayingByRoute` covers a fixed
window of 1 s after `playing` (the test waits that long before reading the
ledger), not a quiet mock as in J2: a live stream has no quiet end.

No counter is listed under `unavailable`.
`main.sqlStatementsToPlaying` is not measured for the same reason as J2's
SQL counter.

### Wall-clock

| Entry                              | Derivation                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `clickToPlayingMs.p50/.p90`        | `playing` epoch minus start epoch.                                                                                      |
| `clickToLoadedMetadataMs.p50/.p90` | First `loadedmetadata` epoch minus start epoch: player setup, the stream request and the first transmuxed init segment. |

The difference of the two is stream start: buffering until the element can
play. All epochs are taken in the renderer.

### First measurement

Local, macOS, 2026-09-30 (two `perf:journeys` runs, five measured iterations
each): every counter identical in all ten, `renderer.ipcCallsToPlaying` 4
(`getEpgMapping`, `xtreamRequest`, `updateRemoteControlStatus`,
`setUserAgent`), `renderer.httpRequestsToPlaying` 2 (the `.ts` stream and
`get_simple_data_table`), `renderer.domMutationsToPlaying` 6,188,
`renderer.layoutShiftScore` 0.001, `renderer.longTasks` 0; P50
click→`loadedmetadata` 92-94 ms and click→`playing` 239-257 ms. The warm-up
iteration of the first run took the cold path (888 ms to `playing`, one more
`updateRemoteControlStatus` call); warm-ups are excluded. About 6,000 of the
mutations come from the EPG timeline rendering about 240 programme blocks
from the `get_simple_data_table` response before the first frame. Whether
that response and its render land before `playing` is a race on a slower
machine, so check the runner's `counterStability` before trusting the
mutation and request counts. On the runner `renderer.httpRequestsToPlaying`
and `renderer.layoutShiftScore` are enforced as guards; see
[Enforced journey counters](#enforced-journey-counters).

#1817 (6c8f5028c, 2026-10-07) made the EPG timeline render only the
programmes near the visible range. On the runner
`renderer.domMutationsToPlaying` fell from 6,182 to 731 and
`renderer.longTasks` from 1 to 0 in every measured iteration. The ten
`master` runs from #1817 to 5c7a8a572 read 0 long tasks and either 731 or
734 mutations per run, except one iteration with a fifth bridge call and
748 mutations.

The Xtream multi-channel guide adds actions to Live TV and its EPG panel.
The single-channel ribbon writes each programme card's position and width
together in one style update to keep J3 within the existing mutation budget.

`renderer.ipcSerialDepthToPlaying` came later. One local macOS
`perf:journeys` run on 2026-10-10 read 3 in all six iterations, warm-up
included, with `depthLowerBound` 3, no ambiguous completion and no call in
flight at `playing`. The chain was `getEpgMapping` → `xtreamRequest` →
`updateRemoteControlStatus`; the last is the second of two
`updateRemoteControlStatus` calls in the window (five calls in all). The
runner reads 4: #1862's CI run (38027151670) measured it in all six
iterations, with four calls in the window and the chain `getEpgMapping` →
`xtreamRequest` → `updateRemoteControlStatus` → `setUserAgent`.

## J4 `search`: type a query until the results settle

`search.journey.ts` follows J3: the profile is seeded once through the "Add
playlist" dialogs (`seedLaunchJourneyProfile` with `SEARCH_JOURNEY_SEED`),
every iteration copies it, spawns a fresh process through `runLaunchJourney`
and hands the running app to `measureSearchJourney` in
`src/journeys/search-journey-app.ts`. One warm-up and five measured
iterations. Unlike J2 and J3 the launch runs with the main-process counters
(`mainCounters: true`, so `IPTVNATOR_PERF_CAPTURE` and
`IPTVNATOR_PERF_COUNT_SQL`), because SQL statements are a J4 counter; every
statement then runs through the counting hook.

**Profile.** J1's M3U source plus an Xtream portal ("Journey search portal")
on the mock's existing `large:large` scenario: 60 categories of 200 items,
so 4,000 live channels, 4,000 movies and 4,000 series. No fixture was added
for the journey. The query is `system`, which matches 170 series titles of
that deterministic catalog: more than global search's first page of 100, so
the page is full and more results are available. Six characters take the
title FTS path of `globalSearch`
(`apps/electron-backend/src/app/database/operations/content.operations.ts`);
the M3U arm runs as well, because live content is included, but none of the
four fixture channels matches. Poster artwork points at `picsum.photos` and
is cancelled in the main process as in J3
(`src/performance/journey-external-artwork.ts`, shared by both journeys);
the count is kept as `evidence.externalArtworkCancelled`. This profile uses
only the local database because it has M3U and Xtream sources. It runs without
the mock request ledger.

**What typing does.** The header search box
(`app-workspace-shell-header .search-field input[type="search"]`) applies
its term after `SEARCH_INPUT_DEBOUNCE_MS` (300 ms,
`WorkspaceShellSearchSyncService`) and writes it to the URL as `q`. On
`/workspace/search` (`app.routes.ts`, Electron only) `SearchResultsComponent`
runs `executeSearch` as soon as the applied term reaches the store, with no
debounce of its own, which calls the `dbGlobalSearch` bridge method once
with a limit of 101. A newer term supersedes a query still in flight: its
result is dropped by request version.

**Start.** After J1 has ended, the test clicks the rail's **Global search**
link and focuses the header search box (not measured), installs the IPC
capture with a start sentinel, arms the probe
(`src/performance/search-journey-probe.ts`) and waits until the app has
been quiet for 1 s: no DOM mutation, no new or pending bridge call, and an
unchanged `main.sqlStatements` total (30 s timeout, which fails the
iteration). J1's capture is detached. The test then types the query with one
`keyboard.type` call per character on a fixed schedule, 100 ms apart from
the first key (well below the 300 ms debounce, as steady typing would be),
and samples the main process just before each key. The probe's
capture-phase `keydown` listener on `window` stamps every key in the search
box before the app sees it; the first one starts the journey and sends
`cancelSourceProbe('__iptvnator-journey-search-start__')`. The record
rejects an iteration whose DOM mutations, bridge calls or SQL statements
moved between the quiet snapshot and the first key.

**End.** "No DOM mutation for 200 ms after the last keystroke" alone would
end inside the 300 ms of debounce, before any query ran: nothing in the DOM
changes while the term waits. So after the sixth key the probe waits for
the results of the final term to be shown (the path ends with
`/workspace/search`, the URL `q` is the query, no `.loading-state` is
rendered and an `app-content-card` in the results container is visible). The
mutation batch that first meets that condition opens a 200 ms quiet window,
and every later batch restarts it. When the window elapses the journey has
settled: the settled moment is the last mutation batch, the counters stop at
the confirmation, and the probe sends
`cancelSourceProbe('__iptvnator-journey-search-end__')`. Without a settle
within 15 s of the last key the probe marks the iteration invalid
(`settle-timeout`).

The DOM alone cannot tell the final term's results from an earlier term's
that are still shown while the final term debounces, so the main process
also checks. A listener on the renderer-API trace channel stamps every
`dbGlobalSearch` event on arrival, with the term and result length that the
preload's summaries carry. The record requires that the last query started
between the start and end sentinels is for the final term and completed
before the end sentinel (`final-query-not-run`, `final-query-incomplete`).
The final query's start shows the loading state, which keeps the quiet
window closed until its results replace the old ones.
`evidence.finalQuery` keeps its term, result length and duration. The
record also rejects an iteration in which two keydowns were more than
250 ms apart (`typing-cadence`; the gaps are `evidence.keyIntervalsMs`).
At that point a late key on a busy machine could let the 300 ms debounce
apply an intermediate term, which steady typing does not.

A settle that times out fails the iteration with what the probe and the
main process saw: the URL `q`, the input's value, the results view, the
bridge calls, renderer console errors, the SQL totals before each key, and
the traced `dbGlobalSearch` calls with their terms and result lengths.

### Counters

| Counter                            | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer.ipcCallsPerSearch`       | Bridge `start` trace events between the start and end sentinels, as `renderer.ipcCallsToFirstPage` in J2. `evidence.ipcCallsByMethod` names them.                                                                                                                                                                                                                                                                                                                                              |
| `renderer.sqlStatementsPerSearch`  | `main.sqlStatements` (main thread and database worker, see [Main-process counters](#main-process-counters)) read in the main process when the start sentinel and the end sentinel arrive (a listener on the trace channel calls the counters handler through the gate, which reads the registry synchronously), so the count covers exactly the IPC capture's window and never work just before the first key or after the settle. The worker reports its count before the response it belongs to, so the statements of a query are counted before its results reach the renderer. The two values are `evidence.sqlAtSentinels`; statements from the end sentinel until 500 ms after the test read the summary are kept as `evidence.sqlStatementsAfterSettled`. |
| `renderer.ipcSerialDepthToResults` | `computeJourneyIpcSerialDepth` over the capture's timeline between the sentinels (see [Serial IPC depth](#serial-ipc-depth)); `evidence.ipcSerialDepth.chain` and `evidence.ipcTimeline` show the calls.                                                                                                                                                                                                                                                                                       |
| `renderer.domMutationsToResults`   | `MutationRecord`s from the first keydown until the quiet window was confirmed (by definition none arrive inside it).                                                                                                                                                                                                                                                                                                                                                                           |
| `renderer.cdTicksToResults`        | `ApplicationRef` ticks from the first keydown (read in the capture-phase listener, before the app handles the key) until the confirmation (see [Change-detection ticks](#change-detection-ticks)).                                                                                                                                                                                                                                                                                             |
| `renderer.layoutShiftScore`        | All `layout-shift` entries from the first keydown until the confirmation, including `hadRecentInput` ones (typing is input, as in J2 and J3), rounded to three decimals; the split is under `evidence.layoutShift`.                                                                                                                                                                                                                                                                            |
| `renderer.longTasks`               | `longtask` entries over 50 ms whose time range overlaps the window from the first keydown to the confirmation. Evidence until shown to be stable on the runner.                                                                                                                                                                                                                                                                                                                                |

`evidence.perKeystroke` breaks the journey down by key: for each typed
character, what happened from that key until the next one (the last entry:
until the settle). `domMutations` and `cdTicks` are split at the renderer's
keydown stamps. `ipcCalls`, `queryCalls` (`dbGlobalSearch` calls) and
`sqlStatements` are differences of the main-process samples taken just
before each key, so their boundaries sit a few milliseconds before the
renderer's. A search with working debounce shows zeros for the first five
keys and one query after the last; a search that queried on every key from
the second character on would show a `dbGlobalSearch` call and its
statements in each of those entries, even when a later key superseded the
result.

No counter is listed under `unavailable`. J4 measures the local catalog path
with its M3U and Xtream fixture. A desktop profile with Stalker portals also
searches those portals when the applied query and filters qualify.

### Wall-clock

| Entry                                    | Derivation                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `firstKeystrokeToFirstResultMs.p50/.p90` | First mutation batch with a visible result card (for any term) minus the first keydown.                                                  |
| `lastKeystrokeToSettledMs.p50/.p90`      | Settled moment (the last mutation batch before the 200 ms quiet window) minus the last keydown. The quiet window itself is not included. |

Both are taken in the renderer. Both include the 300 ms the term waits in
the shell; the first also includes the 500 ms of typing. Until the single
debounce below, the wait was 650 ms (350 ms in the shell, then 300 ms in the
results component).

### First measurement

Local, macOS, 2026-10-04, three full `perf:journeys` runs plus repeated J4
runs. In the runs where J4 completed (the first and third full runs), every
counter was identical in all ten measured iterations except one:
`renderer.ipcCallsPerSearch` 1 (`dbGlobalSearch`),
`renderer.sqlStatementsPerSearch` 2, `renderer.ipcSerialDepthToResults` 1,
`renderer.domMutationsToResults` 402 (100 cards on the first page),
`renderer.layoutShiftScore` 0 and `renderer.longTasks` 0.
`renderer.cdTicksToResults` read 14 in all five iterations of the third run
and 13, 18, 13, 15, 13 in the first, so check the runner's
`counterStability` before trusting it. P50/P90
`lastKeystrokeToSettledMs` 686/692 ms and `firstKeystrokeToFirstResultMs`
1,178/1,184 ms in the third run (699/720 and 1,193/1,210 in the first).

Per keystroke, the first five keys caused one change-detection tick each
and nothing else: no bridge call, no SQL statement and no DOM mutation.
All of the work followed the sixth key. Search therefore does not run a
query per keystroke. The debounce does dominate the wall clock: about
650 ms of the 686 ms from the last key to settled is the two stacked
debounces (350 ms in the shell, then 300 ms in the results component). The
query itself, from the bridge call to the rendered first page, takes the
remaining 30-40 ms.

### One debounce

The results component's own 300 ms timer is gone: the shell debounce is
now the only one, and global search runs as soon as the shell applies the
term. `SEARCH_INPUT_DEBOUNCE_MS` went from 350 to 300 ms. It has to stay
above the gap between keys of steady typing, or a word typed in one go
queries once per key; 300 ms covers an average typist (about 200-250 ms
between keys) with some margin, while the query and first page take only
30-40 ms of the remaining time. The route sync in the component reads the
store term untracked, so a term the shell applied before it writes `q` is
no longer pushed back to the previous `q` and queried again.

Local, macOS, 2026-10-11, three J4 runs per build (five measured
iterations each), the same machine, master `633fde3e0` against this
change:

| Measurement                          | Two debounces        | One debounce         |
| ------------------------------------ | -------------------- | -------------------- |
| `lastKeystrokeToSettledMs` P50 / P90 | 692-695 / 695-697 ms | 336-337 / 337-339 ms |
| `firstKeystrokeToFirstResultMs` P50  | 1,190 ms             | 832-834 ms           |
| `renderer.ipcCallsPerSearch`         | 1                    | 1                    |
| `renderer.sqlStatementsPerSearch`    | 2                    | 2                    |
| `renderer.domMutationsToResults`     | 402                  | 392                  |

Per keystroke (query calls / SQL / DOM mutations / CD ticks) at 100 ms per
key, keys 1-5 are unchanged at `0/0/0/1`; key 6 is `1/2/402/9` before and
`1/2/392/7` after.

Slower typing was measured with a scratch change to the journey (key
interval and cadence guard raised, quiet window 1 s; not committed). At
400 ms per key both builds run one query per key from the second
character, five in all with 2 statements each: the shell debounce already
expired between keys before this change, and the results timer only
delayed each query. Before, the queries trail the keys by 650 ms (keys
`y s t e m` read `0 1 1 1 2`); after, each follows its own key. At 325 ms
per key the two builds differ: before, one query in 17 of 20 iterations
(two or four when a gap stretched past 350 ms); after, five. Typing with
gaps between 300 and 350 ms is the only range where this change adds
queries; each is a 2-statement query whose stale result is dropped.

About one launch in sixty showed the empty-results view: the single
`dbGlobalSearch` call went out with the same arguments (`system`, all three
types, hidden categories included, limit 101) and the main process answered
with an empty array in about 20 ms, with no renderer error. The database
was unchanged from passing launches (the same 119 statements before the
first key, the usual 2 for the query, none afterwards), and every failure
traced was the first launch after seeding. The journey fails such an
iteration instead of measuring it, so a full run occasionally fails J4.

The cause was the seed, not the query. The portal's import starts only
after its account check answers, and a freshly started mock generates the
`large` catalog on that first request (up to about 10 s on a busy machine).
`waitForXtreamImportToFinish` gave the loading overlay 5 s to appear and
then accepted "no overlay" as finished, so the seed closed the app while
the series import was still running. The template then held 4,000 live
channels and 4,000 movies but no series, and `system` matches only series.
A run stops at its first failed iteration, which is why the failure always
showed at the first launch after seeding. The wait now also requires the
catalog to be complete the way the app judges it on its next start
(`apps/electron-backend-e2e/src/xtream-import-wait.ts`): every type's
persisted status (`xtream-import-status:<id>:<type>`) reads `completed` and
the type has rows, unless the portal has no categories of that type. Rows
are required because a refresh deletes the catalog without resetting the
status. `xtream-import-wait.e2e.ts` holds the account check past the overlay
window and fails without it. Tests reopening a persisted source from outside
the Xtream workspace can use `waitForXtreamCatalog(page, { cached: true })`.
That path checks SQLite, waits for the renderer's catalog initialization
to finish, and waits for any overlay to clear. Two J4 counters are enforced
since #1899 (see [Enforced journey counters](#enforced-journey-counters)).

## `renderer.initialBytes`

The bytes a browser fetches before Angular can bootstrap, read from the built
`dist/apps/web/index.html`:

- `index.html` itself,
- every same-origin `<script src>`, including `assets/app-config.js`,
- every `<link rel="stylesheet">`,
- every `<link rel="modulepreload">` chunk,
- every chunk those scripts import statically, transitively.

The last item matters because Angular's builder emits at most ten
`modulepreload` hints (`MODULE_PRELOAD_MAX`). A startup graph with more
chunks than that leaves the rest for the browser to discover from `main.js`'s
own `import` statements; it still fetches and parses them before bootstrap.
Until #1939 the script counted only what `index.html` names, so once the
graph passed ten chunks the counter silently stopped growing: an eager
`MatSnackBar` import added on `master` brought Material's snack-bar and
button back (about 95 KB) without the ratchet noticing. The script parses
each module (TypeScript's parser), so only real `import`/`export … from`
declarations count, never text in a string or comment; dynamic `import()`
targets are lazy and never count; imports count once per request URL, as the
`index.html` references do; and a statically imported file the build did not
emit is an error, like a missing `index.html` reference.

Manifest, icons, external URLs, commented-out tags and lazy chunks are not
counted, so the value is the same for every language: a non-English launch
additionally fetches that language's Angular locale chunk (about 2 KB), which
belongs to the per-profile J1 benchmark rather than to this counter. A file
that `index.html` references but the build did not emit is an error, never
zero bytes. The value is raw (uncompressed) size, which is what the renderer
parses. It is Angular's "Initial total" plus `index.html` and
`assets/app-config.js` (about 4 KB together), so it sits slightly above the
rounded figure the build prints; never copy that figure into a baseline, use
the script's output. The bundle embeds only the app version from
`package.json` (a named import, which esbuild tree-shakes), not the whole
file, so editing scripts or dependencies does not move the counter.

```bash
pnpm nx build web                                # production configuration
pnpm run perf:initial-bytes                      # human-readable breakdown
pnpm --silent run perf:initial-bytes -- --json   # machine-readable; --silent keeps pnpm's headers out of stdout
node tools/performance/measure-initial-bytes.mjs --summary dist/performance/journey-summary.json
```

Development-only code must stay out of the counter by construction, not by a
runtime flag: `if (!AppConfig.production)` keeps the imported module in
`main.js` because the optimizer does not fold the property read. The NgRx
store devtools therefore come from
`apps/web/src/environments/store-devtools.providers.ts`, an empty list in
every build, which only the `development` and `electron-e2e` configurations
replace with
`store-devtools.providers.dev.ts`; a build-config test in
`performance-build-config.spec.ts` keeps it that way. Removing the static
import lowered the counter by 12,565 bytes.

The Video.js vendor skin travels in the lazy player JavaScript. Angular's
text loader inlines the vendor CSS, and the first Video.js instance installs
it synchronously before player initialization. The app does not fetch a
separate stylesheet when a stream starts.

Browser-only Xtream proxy handling lives in
`apps/web/src/app/services/pwa-xtream-request.ts`, loaded on demand by
`PwaService`. Its HTTP cancellation, error normalization, response handling and
silent-action policy stay outside the initial Electron payload; renderer-local
abort signals are
never serialized across IPC. Keep that boundary when adding browser transport
behavior rather than increasing the initial-byte baseline.

The renderer loads the accent color calculations on demand when a custom
accent is active or Appearance renders its swatches. The About page's
release-version check belongs to the lazy settings route.

Playlist history transformations and Xtream recent-item operations likewise load
on first history access or action. Keep their data writes inside the existing
playlist queue and capture source/profile ownership before loading write helpers.
Full M3U/Stalker source reads and inventories with history await the archive
helper; Xtream initialization awaits its recent-item helper before exposing the
source. A loaded view must retain first-write/clear/remove behavior if the UI
host goes offline without a service worker.

The global notification panel uses the same `shouldEnableServiceWorker()`
contract as registration to load the PWA card. Its coordinator, translation
rendering and Material button stay in that deferred browser chunk; Electron
does not load them at boot. Recovery controls persist independently of temporary snack-bars.

The bundler keeps each module in one chunk, so one eager import of any
export carries the module's whole code: providing
`MAT_FORM_FIELD_DEFAULT_OPTIONS` in `app.config.ts` alone put the 54 KB
form-field chunk on the initial path, although every form field renders in a
lazy route or dialog. Angular Material therefore stays off the startup path by
construction, with the rules and guards in the
[UI guidelines](iptvnator-ui-guidelines.md#material-off-the-startup-path):
form-field defaults are provided per component (#1928), services created with
the app resolve `MatDialog` through `LazyMatDialog` and open toasts through
`LazySnackBar`, the panels the shell mounts on every launch defer their
Material views, the theme emits tokens only for imported components, and the
app does not provide the animations module, which nothing used (Material 22
animates with CSS). Together these lowered the counter from 1,596,201 to
1,344,067 bytes (-252,134, 15.8%) on a local production build at the branch
point (#1931); the baseline follows the measurement of the branch merged with
`master`, 1,345,807. The snack-bar followed in #1939: with the last seven
eager `MatSnackBar` injections moved to `LazySnackBar` and the startup
status deferring its Retry button, the snack-bar, Material's button, the icon
button chunk, ripple and the CDK a11y module left the initial bundle,
1,349,048 to 1,237,440 bytes (-111,608, 8.3%) on a local build, and no
Material module remains in it; merged with #1938 (the radio play control
no longer a fab, so its theme tokens left the stylesheet), #1936 (one
global kit layer replacing per-component overrides), #1929 (zoneless
renderer, no zone.js polyfill), #1903 (self-hosted server storage, which
raised master's baseline by 7,245 bytes) and #1934, whose Xtream favorites
toasts now also go through `LazySnackBar`, the branch measures 1,196,205
with the static-import rule below, which the baseline follows; the counter
without that rule read 1,098,535 for the same build. Of the CDK, the overlay, scrolling and
portal chunks (about 78 KB) stay through the `FullscreenOverlayContainer`
provider in `app.config.ts`, whose token lives in the overlay chunk.

Household profiles phase 2 (#2224) raised the baseline to 1,201,583 bytes.
`master` had reached 1,200,298, 3 bytes under its limit, and phase 2 adds
1,285 bytes of startup code that cannot wait for a lazy chunk: the picker
guard's start preference and kids-profile flag, the parental lock held on for
a kids profile before the first catalog read, and the active personal scope
that every store reads. The rest loads on demand: the rail's profile switcher
is a small stand-in at startup and loads with the server connection, and the
picker, PIN prompts and the switch itself load when used.

The Xtream store left the initial bundle in December 2026, 1,205,656 to
1,129,101 bytes (-76,555) on a local production build of `master` aaf3b8ef,
and the baseline follows that measurement. Startup imported the
`@iptvnator/portal/xtream/data-access` barrel from `app.config.ts`, the
activity-sync providers and the playback-position service, and the barrel
re-exports `XtreamStore`, whose top-level `signalStore()` call esbuild cannot
drop; the parental-lock enforcement service also injected the store. Startup
now imports the data source providers through
`@iptvnator/portal/xtream/data-access/data-sources`, and each `XtreamStore`
registers itself with `ParentalLockXtreamCatalogs`, which the enforcement
service reads instead. This is a loading-boundary change with no new
user-facing behavior.

The OS file-open listener also stays eager so startup files cannot be lost,
but it imports the file-import adapter only after receiving a valid request.
`PlaylistFileImportService` is shared with the lazy picker and drop zone;
resolving it eagerly from the listener otherwise pulls file parsing and
import dispatch code into `main.js` even on launches without a file. The
listener's tests preserve immediate acknowledgment, sequential imports and
retry after a failed chunk load. This is a loading-boundary change with no
new user-facing behavior; no feature flag or baseline increase is needed.

EPG read helpers also load on demand: source importing and settings hydration
do not need the programme-scope and channel-metadata lookup implementations.
The first subscribed lookup loads their shared module; concurrent calls share
it, failed chunk loads can retry, and source-revision guards retire requests
before they can use a late module. The public Observable APIs and source
priority rules stay the same. This loading boundary needs no feature flag or
baseline increase.

The app shell keeps the EPG progress listener on the startup path through a
dedicated entry point. The XMLTV fetch and lookup service loads on demand from
startup imports and M3U effects. M3U imports carry the source revision across
that load so removed XMLTV sources stay retired.

### Side-effect-free libraries

`libs/package.json` and the package manifests below it declare
`"sideEffects": false`. Without it the bundler must assume that every module
a library's `index.ts` re-exports does something when it loads, so one import
from `@iptvnator/ui/components` kept every component of that library in the
importing chunk. With it, a library module is bundled only where one of its
bindings is used. On the commit that added the flag this removed 24,350 bytes
from this counter and about 643 KB of JavaScript from the lazy shell and
dashboard chunks, which the counter does not see but the browser fetches
before the first card.

The flag is a promise that no library module is needed for its import-time
effect alone. `pnpm run libs:side-effects:validate` (CI) keeps it: it rejects
a manifest under `libs/` without the flag, a bare import of a workspace
module, and a statement that runs at import time in a runtime library source.
Put such an effect in an exported function that the consumer calls.
The check is syntactic and does not look into initializers: a top-level
`const registration = register()` or a static class field passes it, and the
bundler drops that module with its registration when none of its exports is
used. A declaration whose initializer changes shared state needs the same
exported function.

### Click-only code off the first screen

The renderer counter does not see the lazy shell and dashboard chunks, but
the browser fetches them before the first dashboard card. Code that only a
click, a key or a later route needs stays out of them: dialogs open through
a local function that imports the component (`openPlaylistInfoDialog()`, the
shortcuts dialog), and shell regions that are empty on the dashboard sit in
`@defer` blocks (the source switcher list, the import overlay, the external
playback dock). The context sidebar is the exception: its `<aside>` renders
with the route, so the layout width is there in the first frame, and only
the panel inside it is deferred. Deferring the whole sidebar shifted the
sources page when the chunk arrived (`layoutShiftScore` 0.657 in the
open-source journey). The route context panel of the portal routes is not a
`@defer` block either: a deferred block renders one async turn after it is
created, which added a change-detection tick to the open-source journey.
The Xtream and Stalker routes await `WorkspaceContextPanelLoader` and the
chunk of their store (`WorkspacePortalStoresService.preloadXtream()` /
`preloadStalker()`) next to their own chunk (`withPortalShell()` in the web
app routes), and the sidebar renders the panel through `NgComponentOutlet`,
so both are there before the portal route renders and it paints in one pass.
The store is created only during that pass: creating it while the route was
still resolving set a signal the shell reads and cost one more tick, and
loading it after the route context resolved cost the same tick and about
80 ms to the first page.

Two traps undo that. A component or pipe used only inside `@defer` is loaded
through a dynamic import of its import path: from a library barrel that pulls
the whole library into one chunk, from a package such as `@ngx-translate/core`
it keeps the whole package in the initial files. Import such a component
through a file-level entry (`@iptvnator/ui/components/external-playback-dock`)
and use such a pipe outside the block. And `prefetch on idle` fires before the
first card, so it does not keep anything off the first screen.

`--summary` writes the journey summary shape (`journeys.<journey>.counters`)
that the ratchet checker consumes. `--dist <dir>` points the script at another
build output, for example the `electron-performance` configuration.

The measurement script is `tools/performance/measure-initial-bytes.mjs`; its
Node tests run with `pnpm nx test performance-tools` (Tier B in the coverage
policy) and lint with `pnpm nx lint performance-tools`.

## Ratchet

`tools/performance/journey-baselines.json` holds one entry per journey and
counter:

```json
{
  "journeys": {
    "launch": {
      "renderer.initialBytes": {
        "value": 2739510,
        "unit": "bytes",
        "slack": 4096,
        "updatedAt": "2026-09-26",
        "evidencePr": 1693,
        "measuredWith": "pnpm nx build web && pnpm run perf:initial-bytes"
      }
    }
  }
}
```

`tools/performance/check-journey-ratchet.mjs` compares a journey summary with
that file:

- a counter above `value + slack` fails; counters are exact, and `slack`
  (default 0, in the entry's unit) is the only allowance, printed as "uses N
  of S slack" whenever a measurement is above `value`;
- a wall-clock entry carries `toleranceRatio` and fails above
  `value × toleranceRatio`;
- a baseline with no measurement in the summary fails, so dropping a
  measurement cannot disable the ratchet; a counter is read only from
  `journeys.<journey>.counters` and a wall-clock entry (one with
  `toleranceRatio`) only from `journeys.<journey>.wallClock`, so a value in
  the wrong section also counts as missing;
- a measurement below its baseline passes and prints a "tighten" hint,
  except for an entry with `"autoTighten": false`, whose band one low run
  does not move;
- a measured counter without a baseline is noted, not failed;
- checking nothing fails: an empty baselines file, or `--only` naming an
  entry that does not exist, cannot exit 0;
- an optional `note` (a string) is printed with the entry's failure; journey
  entries use it to mark a guard that is not validated against wall-clock
  (see [Enforced journey counters](#enforced-journey-counters)).

`--only <journey>/<counter>` (repeatable) restricts the check to the named
baselines. A script that measures one counter writes its own summary file
and checks only its counter, so it neither overwrites another measurement's
summary nor fails the other baselines as unmeasured.

```bash
pnpm run perf:initial-bytes:check   # measure dist/apps/web into dist/performance/initial-bytes.summary.json, check only that counter
pnpm run perf:ratchet:check         # check every baseline against dist/performance/journey-summary.json
```

CI runs `perf:initial-bytes:check` in the `Initial bytes ratchet` job of
`.github/workflows/ci.yml` after a production build of `apps/web`, and uploads
`dist/performance/` as the `performance-journey-summary` artifact. Like the
rest of that workflow it runs for pull requests that target `master` and for
pushes to `master`; a stacked PR that targets another branch gets no run until
it is retargeted, so dispatch one with `gh workflow run ci.yml --ref <branch>`
when you need the number. A PR that grows the counter fails that job.

The same job uploads the production renderer output to Codecov Bundle Analysis
as `iptvnator-renderer`, using the pinned standalone analyzer CLI and
`tools/performance/codecov-bundle.json`. It runs after the existing build,
before the ratchet, so a size regression still produces a bundle report.
The analyzer measures all emitted assets, including lazy chunks, by raw size
and estimates gzip size for compressible formats; source maps are excluded.
It does not report the modules inside
each chunk and its total is not the `renderer.initialBytes` startup counter.
This is informational reporting; upload failures do not fail CI and the
existing ratchet remains the merge gate. Uploads authenticate through GitHub
OIDC and run on master, manual dispatches and same-repository PRs; fork and
Dependabot PRs skip the upload.
The CLI is installed on demand in that Linux job because its package supports
only Linux and macOS; it is not a workspace dependency. For a local report
without uploading, run after a production build:

```bash
pnpm dlx @codecov/bundle-analyzer@2.0.1 dist/apps/web --config-file=tools/performance/codecov-bundle.json --dry-run
```

That runner is the canonical measurer: take baseline values from its output,
not from a local build. A local macOS build of the code before #1695 is 2
bytes smaller in `main.js` (the eager locale imports); since #1695 the two
have been byte-identical. (An apparent 556-byte platform difference during
the first measurements was otherwise `package.json` text embedded in
`main.js`, which moved with every script edit; #1692 fixed that by importing
only the version.)

Two effects make the exact counter move for reasons outside a PR's own diff.
A baseline lowered on a branch that predates a concurrent `master` merge can
sit below what the merged code measures: #1712 lowered it on a branch without
#1714, so `master` measured 108 bytes over and every later PR failed the job
until a follow-up moved lazy-only modules out of `main.js`. Re-run the job on
an up-to-date branch before merging a baseline change. And the bundler's
chunk-level identifier renaming shifts when a module enters or leaves
`main.js`: moving one service out once renamed an imported identifier at 162
call sites, eating about 320 of the bytes saved. Judge a small change by the
`--stats-json` input sizes, not only by the counter.

Both effects are why `renderer.initialBytes` carries `"slack": 4096`. With a
zero allowance the +108 above failed every PR for hours on 2026-09-27, and
PRs growing the counter by 243 and 302 bytes, each through one service
change, had no way to pass. The
slack is fixed, not a ratio, and sits on top of `value`, which still only
moves down: growth accumulates at most 4 KiB past the last lowered baseline
before the job fails again, while a regression such as #1601's +35,435 bytes
fails as before. Lower `value` to the measured number as usual; the slack
stays and is not part of the evidence.

The job also refuses a weakened baselines file:
`tools/performance/check-baseline-direction.mjs` compares
`journey-baselines.json` with the revision the change is measured against
(the first parent of the tested PR merge commit, the previous head of a
`master` push, or `master` for a manual dispatch) and fails when any
entry's enforced limit (`value × toleranceRatio` or `value + slack`) went up,
a tolerance or slack widened or an entry disappeared, so a PR cannot grow the
payload and raise the baseline to match. A counter's `value` may not go up
either, even when narrower slack lowers its limit, and switching an entry
between counter and wall-clock (adding or removing `toleranceRatio`) counts
as a weakening too. Changing an existing entry's effective `autoTighten`
policy also requires the `perf-baseline-increase` label, even if its limit
is lowered at the same time: adding `false` disables future tightening,
while removing it or setting `true` can erode an intentionally preserved
band. Omitted and `true` are equivalent. Lowered limits with unchanged
policy and new entries pass.

Baselines only move down. Lower `value` in the same PR as the change that
earned it, set `updatedAt` and `evidencePr`, and paste the measurement output
into the PR. Never raise a value to make a PR pass: if growth is a deliberate
trade-off (a framework upgrade, a feature that must be on the initial path),
raise `value` to the runner's measurement in the PR, make the case with the
per-file breakdown, and ask a maintainer to add the `perf-baseline-increase`
label. With the label the direction check prints the weakened entries as
`ALLOWED` and passes; the job reads labels from the API when it runs, so
re-run the job after the label is added. For a `master` push the label is
read from the pull request merged as the pushed commit, and only when the
push added exactly one first-parent commit: a squash or merge of a labelled
PR passes, while a direct push, or a push of several commits (which the check
compares as a whole), that raises a baseline still fails.
Only people with triage access can set labels, so the label is the
maintainer decision.

A PR merged while this job is red makes every later PR fail it with the same
numbers until `master` is fixed: #1601 merged at +35,435 bytes and failed
the job for every PR until #1734. Treat the job as blocking before merging;
making it a required check is a maintainer decision.

The runtime counters come from the `Performance journeys` job of the same
workflow, on `ubuntu-latest` only. Through the
`.github/actions/performance-journeys` composite action it runs
`pnpm run perf:journeys` under
`xvfb-run` (the Nx target builds `electron-backend:build-performance`, the
Playwright config starts the Xtream mock), writes the measurements to the job
summary and uploads `dist/performance/journeys/` as the `performance-journeys`
artifact. The `Performance journeys scope` job skips it only for pull
requests that change nothing but Markdown, `docs/**`, `.plans/**`,
`.agents/**`, `.codex/**`, `.claude/**`, `.changes/**` or `apps/website/**`.
It compares the merge tree with its first parent and treats moves as a
deletion and an addition. An unavailable diff or any other changed path,
including root build inputs such as `.nvmrc`, `nx.json` or `tsconfig.base.json`,
runs the journeys. Pushes to `master` and manual dispatches always run them. The job was introduced
as warn-only (`continue-on-error: true`) in #1717. PR #1926 (plan item B3)
removes that setting, so a regression fails the workflow. On `master`, the
blocking policy takes effect when #1926 is merged, not on its commit or
review date. The switch is backed by a replay: all 71 `master` runs from
2026-10-06 to 2026-10-12 passed the
counter check with the baselines of their own commit, and none of the
enforced counters differed between the measured iterations of a run. Against
the baselines of 2026-10-13 the older runs fail only where a later PR lowered
a value on purpose (J2 `renderer.layoutShiftScore` 0.233 → 0 in #1895) or
where J4 was not measured yet. `master` has no branch protection, so the job
is not a required status check: like the `Initial bytes ratchet` job, it
blocks by failing the `CI` workflow, and a maintainer decides whether to
merge past it.

After the `Run the performance journeys` step, the job runs
`check-journey-ratchet.mjs --only …` on the summary that step wrote, for the
journey entries of `journey-baselines.json` (every entry except
`renderer.initialBytes`, which the `Initial bytes ratchet` job checks). A
`performance-tools` test keeps that `--only` list equal to those entries, so
a baseline cannot be added without being enforced. The step is in the job,
not in the composite action, so the weekly tightening still measures a run
that would fail it. A regression fails the job and the workflow.

#### Enforced journey counters

Two J1 entries are validated (Principle 3) and carry no note:
`launch/renderer.ipcCallsToFirstCard` 15 and
`launch/renderer.domMutationsToFirstCard` 558 (#1828, `evidenceRun`
37192092882). #1828 removed the launch race (the window shown at
`did-finish-load`, see [When the window is shown](#when-the-window-is-shown)):
three dispatched runs on `master` read 15 / 558 in all 18 iterations, and
load to the first card went from about 940 ms to 466-528 ms. Slow-path
summaries (18 / 1,018 or more) fail the check.

A counter is enforced once it was identical in every measured iteration of
every recent `master` run. The other entries were identical in all 55
measured iterations of the 11 `master` runs from 2026-10-03 08:25 to
2026-10-04 06:55 (CI runs 37109621784 to 37184230956), with `slack` 0:

| Entry                                        | Value | Week (69 runs since 2026-09-27)                                           |
| -------------------------------------------- | ----- | ------------------------------------------------------------------------- |
| `launch/main.modulesRegisteredBeforeWindow`  | 2     | identical                                                                 |
| `launch/renderer.layoutShiftScore`           | 0     | identical                                                                 |
| `launch/renderer.layoutShiftScoreSettled`    | 0     | 0.235 in some iterations of 8 runs up to 2026-10-02 (hero flicker, #1782) |
| `open-source/main.mockHttpRequestsToSettled` | 1     | identical                                                                 |
| `open-source/renderer.ipcCallsToFirstPage`   | 17    | identical                                                                 |
| `open-source/renderer.layoutShiftScore`      | 0     | 0.221, then 0.222; 0.233 since #1814; 0 since #1895 (see below)           |
| `playback/renderer.httpRequestsToPlaying`    | 2     | identical                                                                 |
| `playback/renderer.layoutShiftScore`         | 0.001 | identical                                                                 |

`open-source/renderer.layoutShiftScore` read 0.222 in that window and 0.233
in every iteration of every `master` run from 84aef83a6 (#1814, page Back
buttons moved into the header) on, so its value was 0.233 with `evidenceRun`
37372780064 (b78224376). Since #1895 it is 0 (`evidenceRun` 38147072417:
all 5 measured iterations on the runner read 0 with no shift recorded).

Where the 0.233 came from (`evidence.layoutShift.shifts`, a 1280×720 window;
the score of a shift is the area of every node that moved times the largest
distance any of them moved, as a fraction of the viewport):

| Shift, ms after the click | Nodes that moved                                           | Score  |
| ------------------------- | ---------------------------------------------------------- | ------ |
| ~40 (page swap)           | `main.workspace-content` x 60 → 383, width −323            | 0.222  |
|                           | switcher, `label.search-field`, `div.header-actions` x +44 | 0.011  |
| ~50-70 (categories)       | `div.context-header__actions` x −60, width +60             | 0.0001 |

The first two are one frame: the frame that replaces the dashboard with the
portal page also inserts the 323 px context panel the dashboard has no room
for, and the history Back that #1814 shows once an in-app previous entry
exists. The header items move only 44 px, but a shift is scored with the
largest distance in it, the content pane's 323 px, which is why Back added
0.011 rather than about 0.0015. The third is the category search and sort
buttons appearing when the categories arrive. The skeletons of the category
list and the grid are replaced by content without any shift. Nothing was
hidden behind the startup overlay: the "Syncing playlist" overlay of the
cached catalog load flashed for about two frames after the shift and covered
no further one. It no longer mounts on a J2 click (see the J2 section).

The content frame and the header controls now slide into place instead of
jumping ([Layout slides](./workspace-shell.md#layout-slides)): the new layout
applies in the same frame and only a transform animates, which Chromium does
not record as a layout shift. The category search and sort buttons render
disabled while the categories load. Locally (macOS, 2026-10-11) and on the runner
J2 then read 0 in every iteration with no shift recorded, J1 0 / 0, J3 0.001
and J4 0;
`renderer.domMutationsToFirstPage` rose by 22 (the slide's class and style
changes) and the wall-clock entries did not move. Under
`prefers-reduced-motion` there is no slide, so a user with that preference
still sees the jump that the journey no longer measures.

`playback/renderer.domMutationsToPlaying` 733 is validated by #1817 and is
enforced with slack. #1817 windowed the EPG
timeline: on the runner the counter fell from 6,182 to 731, `renderer.longTasks`
from 1 to 0, and the click→`playing` P50 from 221-341 ms (four `master` runs)
to 196-215 ms (three dispatched runs of the branch). It is not identical: the
usual value is 731 to 736, and it moves between runs of the same commit (733
and 736 for a8505e0f9). An iteration where a fifth bridge call
(`updateRemoteControlStatus`) lands before `playing` adds exactly 17
(731→748, 733→750). `slack` 20 covers the top of that band, 736 + 17 = 753;
the regression it guards, the timeline rendering the whole schedule again, is
about 5,000 mutations above it. `evidenceRun` 38311314484 (f60d79701) read
733 in every iteration.

The entry carries `"autoTighten": false`, so the weekly tightening leaves it
alone: three runs that all read 731 would lower `value` to 731 and the limit
to 751, below the 753 of a normal fifth-call iteration on a 736 run. Lower it
by hand, and only with runs showing the top of the band fell too (a
fifth-call iteration at or below the new `value` + `slack`). Remove the slack
and the flag once the fifth call's race is gone and `master` runs agree.

The two J4 entries, `search/renderer.ipcCallsPerSearch` 1 and
`search/renderer.sqlStatementsPerSearch` 2 (#1899, `evidenceRun`
38165392046), were identical in all 816 J4 iterations of the 136 CI journey
jobs since #1816 and in all 18 iterations of three runs of #1899. They guard
the debounce: a search that queried per keystroke, or ran a second query for
the same term, raises them. Like the entries in the table they carry the
guard-only note: #1899 halved the J4 wall clock without moving either.

Being deterministic is not the same as being validated. Principle 3 of the
plan promotes a counter to a guardrail once a PR has shown that lowering it
lowered the journey's wall-clock. None of these counters has that evidence
yet: `main.modulesRegisteredBeforeWindow` waits for the deferred IPC
registration (plan item C4), the layout-shift scores measure visual
stability rather than time, and no PR has moved a J2 counter. Each
of these entries therefore carries
`"note": "guard only, not validated: …"`. A guard stops a regression of a
deterministic number, and the checker prints the note with a failure; it
says nothing about whether lowering that number makes the journey faster.
When a PR shows that link, it drops the note and names the evidence in
`evidencePr`. `renderer.initialBytes` predates the note and carries none;
this document records no wall-clock change for it either.

Not enforced, with the reason:

- J1 `renderer.ipcSerialDepthToFirstCard` (6): bimodal on `master` until
  #1828 (9 or 6) and identical in its three dispatched runs; a candidate
  once `master` runs agree.
- J1 `main.sqlStatementsBeforeReadyToShow`: 93 or 95 even without the launch
  race, because the download and recording recovery races `ready-to-show`
  (plan item A2).
- Every `renderer.longTasks` (J1 2 or 1, J2 0 with one 1 earlier in the
  week, J3 1 or 2 until #1817 and 0 since): a long task is a task over
  50 ms, so the count follows runner speed, not work.
- J3 `renderer.cdTicksToPlaying` (7 or 8) and J4
  `renderer.cdTicksToResults` (10 or 11): not identical even zoneless; the
  player's and the search debounce's events land in one or two ticks. J1
  `renderer.cdTicksIdle30s` (3) and J2 `renderer.cdTicksToFirstPage` (9) are
  enforced exactly since the zoneless flip (#1929), identical in all 15
  iterations of its three dispatched runs. J1 `renderer.cdTicksToFirstCard`
  read 5 in those 15 too, but after #1931 moved Angular Material off the
  startup path one iteration in six read 6: the lazy chunk resolves on either
  side of a render. On 2026-12-26 it read 6 in 292 of 293 iterations of 59 CI
  runs (5 in the other one), and a run of #2826 read 7 once. It is enforced at
  6 with `slack: 1`.
- J2 `renderer.domMutationsToFirstPage`: 1,602 or 1,603 between runs of
  recent commits.
- J3 `renderer.ipcCallsToPlaying` (4 or 5): not identical. (J3
  `renderer.domMutationsToPlaying` is enforced with slack, see above.)
- J3 `renderer.ipcSerialDepthToPlaying` (4 on the runner, 3 on a Mac):
  added after these runs and measured in one runner run so far; a
  candidate once `master` runs agree.
- J4 `renderer.domMutationsToResults` (402 on `master`, 392 since #1899),
  `renderer.ipcSerialDepthToResults` (1) and `renderer.layoutShiftScore`
  (0): identical in the three #1899 runs; candidates once `master` runs
  agree.
- J4 `renderer.cdTicksToResults` (11 to 13) and `renderer.longTasks`: see
  the general reasons above.

Runner counters differ from a Mac (the Linux-only `getWindowState` call, for
one), so take every journey baseline value from the runner only.

### Weekly tightening

`.github/workflows/performance-ratchet.yml` lowers baselines without waiting
for someone to act on a "tighten" hint. Every Monday, and on
`workflow_dispatch`, three `ubuntu-latest` jobs measure the same commit
independently: the production `apps/web` build with
`measure-initial-bytes.mjs --summary`, then the journeys through the
`.github/actions/performance-journeys` composite action, which the
`Performance journeys` job above uses too. A failed journey run does not stop
its job; its entries are then unmeasured in that run. A final job runs
`tools/performance/tighten-baselines.mjs` on the three runs:

- an entry is lowered only when every run measured it and every measurement
  is strictly below `value`; the new `value` is the largest of the three (for
  a wall-clock entry the largest per-run summary value, which is the largest
  P50 for a `.p50` entry);
- a counter marked `counterStability.<name>.stable: false` in any run is
  kept, and the report says which run and which iterations disagreed;
- an entry with `"autoTighten": false` is kept: its slack covers a band of
  normal values, and the largest of three runs can be the bottom of that band
  (see `playback/renderer.domMutationsToPlaying` above);
- `value` never goes up, `slack` and `toleranceRatio` never change, and no
  entry is added or removed: the result must pass
  `check-baseline-direction.mjs` without `--allow-increase`, which both the
  script and the job check;
- a lowered entry gets `updatedAt`, `measuredWith` and `evidenceRun` (the
  workflow run URL); `evidencePr` is set to the tightening PR once it exists;
  every other field, including a `note`, is kept, so a guard stays marked as
  not validated after it is lowered;
- a counter already at 0 is never lowered; a layout-shift score is lowered
  to the three-decimal value the summary reports.

When the file changed and the run is on `master`, the job pushes
`automation/performance-ratchet` and opens (or updates) a pull request with
the per-run table, the diff and the run URL, labelled `no-release-note`. It
pushes with the existing `PAT` secret, as the Windows MPV pin refresh does,
because a pull request pushed with `GITHUB_TOKEN` starts no CI. Each run
replaces the branch with one fresh commit, except when the open tightening
pull request carries a commit the workflow did not make (a review edit, an
"Update branch" merge): then it leaves the branch alone with a warning, and
the numbers stay in the job summary. When no
baseline was below its value in all three runs, the workflow ends without a
pull request. A dispatch on another branch measures and prints the diff but
never opens one, so `gh workflow run performance-ratchet.yml --ref <branch>`
validates a change to the workflow once the file is on `master`. GitHub only
dispatches workflows that exist on the default branch, so before the first
merge of a new or renamed workflow add a temporary `push` trigger for the
branch and drop it before review, as #1760 did. Review the pull request like a manual
tightening: if `master` moved since the measured commit, the
`Initial bytes ratchet` job (for `renderer.initialBytes`) and the
`Performance journeys` job (for the journey counters) on the pull request
are what show that the new values still hold (the concurrent-merge effect
above).

## Charset parse benchmark

V8 stores a string as two-byte UTF-16 once one character falls outside
Latin-1, and substrings of such a string stay two-byte, even ASCII-only URL
lines. `src/performance/charset-parse.benchmark.ts` checks whether that slows
playlist and EPG parsing. It is a Node benchmark, not a journey, and is not
ratcheted:

```bash
pnpm nx run electron-backend-e2e:benchmark-charset-parse --iterations=5
```

It parses 50,000 M3U channels (`iptv-playlist-parser`, then
`createPlaylistObject`, the main-process `PARSE_M3U` and `NORMALIZE` phases)
and 50,000 XMLTV programmes (`StreamingEpgParser`, the EPG worker's parser).
Each workload runs on three inputs: `latin1` and `cyrillic` from the
synthetic generators (`charset` option of `synthetic-m3u.ts` and
`synthetic-xmltv.ts`, identical layout apart from titles), and `latin1-bom`,
the latin1 bytes behind a UTF-8 byte-order mark. The BOM forces two-byte
storage without changing content, which separates the encoding cost from
the effect that non-ASCII titles have on ASCII-only regexes. The XMLTV
parser receives 64 Ki-character slices of one decoded string rather than
per-chunk decoded buffers: slices keep the input's representation (a
per-chunk decode would make the BOM control one-byte after its first
chunk), and no multi-byte character is split. Before timing, an untimed
pass checks that the parsed titles match the fixture.

The report gives P50 wall-clock and CPU time after one warm-up, plus
CPU-profile sample counts and top self frames from a separate profiled pass.
Inputs alternate within each round and the starting input rotates between
rounds. Prefer CPU time and samples on a busy machine.

The 2026-09-27 measurement (plan item D1) found every workload under the 1.5x
threshold on Node 22 and inside Electron 43, so D2 regex prefilters were not
applied. Rerun the benchmark after changing either parser or when a user
reports slow imports of non-Latin playlists.

## Compositing budget

Chromium rasterizes every composited layer into tiles and gives a desktop
renderer 512 MB of tile memory (1 GB on a display at least 3500 device pixels
wide). Tiles needed for the visible frame that do not fit log
`cc/tiles/tile_manager.cc: WARNING: tile memory limits exceeded, some content
may not draw` and leave blank tiles while scrolling. On a 2x display a layer
the size of the content area costs about 24 MB, so a dozen full-size layers
spend the budget. The expensive layers are rarely the obvious ones: a
`border-radius` on a scroller makes Blink clip every composited effect inside
it (`backdrop-filter`, `filter` with a render surface, a running transform or
opacity animation, `isolation: isolate`, `will-change`) through a mask layer
synthesized per effect, each the size of the whole clipped area, because its
shader path for rounded clips needs four equal radii on macOS and a
translation-only transform between the clip and the effect
(`PropertyTreeManager::ShaderBasedRRect`). The workspace shell therefore
paints its content corner instead of clipping it
([workspace shell](workspace-shell.md#content-surface-corner)).

Two instruments share `src/performance/compositing-probe.ts`, which reads
the layer tree over the Chrome DevTools Protocol (`LayerTree`: bounds in
device pixels, compositing reasons and owner nodes, available only after
Blink's first layerization with the domain enabled) and the renderer's
`cc/tile_memory` from a memory-infra dump (`Tracing.requestMemoryDump`). A
synthesized clip mask is a drawing layer with no owner node and no
compositing reason; a content layer always carries a reason, and may lack an
owner node when its first paint chunk belongs to an anonymous box.

- `src/compositing.e2e.ts` is the deterministic guard, run with the Electron
  E2E suite on every platform: on Live TV, a movie detail, a series detail
  and the dashboard no synthesized mask may span half the content area, and
  the backdrop-filtered controls must really be composited layers, so the
  check cannot pass on a page with nothing to clip. Blink synthesizes the
  masks before any GPU work; under `--disable-gpu` (the Linux CI launch) the
  old scroller radius still produced seven.
- `pnpm run perf:compositing` (`electron-backend-e2e:compositing-report`,
  `playwright.compositing.config.ts`, Xtream mock on `127.0.0.1:3233`,
  override with `IPTVNATOR_COMPOSITING_XTREAM_MOCK_PORT`) measures. One fresh
  profile is seeded through the app's dialogs with a live, a movie and a
  series favourite, artwork is served from memory, and the window is 1600x1000
  CSS pixels. For Live TV, the movie and series details, the dashboard (idle,
  during a crossfade, scrolled) and settings it records tile and image
  memory, composited layer counts, the eight largest layers with their
  owners and reasons, synthesized masks and the `tile memory limits
  exceeded` lines on stderr, into
  `dist/performance/compositing/<YYYYMMDDTHHMMSSZ>/summary.json` and a table on
  the console. The pool keeps freed tiles for a few seconds, so each reading
  waits `TILE_POOL_SETTLE_MS` after its route settles.

Megabytes depend on the window size, the device scale factor and the GPU
path, so they are evidence for a PR, not a ratchet: the Linux runner at 1x
cannot reproduce a 2x laptop. Layer and mask counts on the fixed mock are
comparable across machines; wiring them into the [ratchet](#ratchet) needs a
baseline measured on the canonical runner first. A PR that adds or changes
`backdrop-filter`, `filter`, `will-change`, `isolation`, a transform or
opacity animation, a `mask` or `clip-path`, or a `border-radius` on an
element with `overflow`, runs the report before and after and quotes the
affected routes. Reference, 2026-10-09 on a 16" MacBook Pro at 2x before and
after the painted corner: dashboard idle 537 to 242 MB, during a slide switch
598 to 303 MB, scrolled 655 to 165 MB; movie detail 110 to 89 MB; series
detail 187 to 143 MB.

## Working a performance thread

A performance thread is one agent session, one journey and one counter.
Performance work outside the journeys follows its own section of this
document ([Compositing budget](#compositing-budget),
[Charset parse benchmark](#charset-parse-benchmark)); the loop below still
applies, with that section's measurement in place of the journey counter.
The standing instruction for an agent on a journey thread:

> Your job is to improve the measured journeys in this document. Every thread
> targets one journey and one counter. Before changing code, reproduce the
> slowness with the journey benchmark and record the baseline. Land small
> PRs; put anything user-visible behind a kill switch; lower
> `tools/performance/journey-baselines.json` only with the benchmark output
> as evidence, and take a deliberate increase through the labelled exception
> in [Ratchet](#ratchet). When a counter stops moving, say so and propose the
> next bottleneck instead of padding the current thread.

### The loop

1. **Identify.** A thread opens with a slow journey segment, a counter that
   looks too high, or a finding from the [idle work audit](#idle-work).
2. **Reproduce.** Run the journey (`pnpm run perf:journeys`) and find the
   counter or wall-clock phase that shows the problem. If none does, add the
   counter first ([Adding a counter](#adding-a-counter)); a thread does not
   optimize what it cannot measure.
3. **Change.** One PR per cause, sized for review. User-visible changes go
   behind a kill switch: an environment variable such as
   `IPTVNATOR_DISABLE_EPG_READ_WORKER`, or a settings-store key. The switch is
   removed within two releases; note the removal date in the PR.
4. **Validate.** Measure master and the branch side by side: sibling builds
   launched in alternating rounds of one warm-up plus five measured
   iterations, on a quiet machine, with the load average stated in the PR.
   A laptop number is a preview; the Linux CI runner's `Performance journeys`
   job is the canonical measurer.
5. **Consolidate.** If the counter dropped and wall-clock followed, lower the
   baseline in the same PR with the runner's output as evidence ([Ratchet](#ratchet)).
   A counter that moved without moving wall-clock is not promoted; say so
   (#1716 is the model). If nothing moved, drop the change rather than land
   it on a hunch.
6. **Continue.** Report what the counter now waits on and open the next
   thread from there. A finding outside the thread's journey becomes a new
   thread, not a scope extension.

### Evidence in the PR

The PR description carries: the journey and counter, the before/after table
(counters exact, wall-clock P50 per round), the machine and load during the
measurement, the Electron and renderer build used, and every reviewer finding
that was declined with its one-line reason. Numbers in prose are not
evidence; the table is.

### What stays with the maintainer

- Which journey or surface is next, and when a thread has reached diminishing
  returns.
- UX trade-offs: a skeleton now or after a delay, an animation against its
  frame budget, content that fills in after the first frame. Attach a
  before/after recording or screenshots and ask; do not decide alone.
- Ratchet tolerances, `slack` values and the labelled override for a
  legitimate regression.
- Branch protection and which CI job is required.

### Scheduled work

The weekly `performance-ratchet.yml` run measures `master` three times and
opens the tightening PR ([Weekly tightening](#weekly-tightening)). The idle
audit is repeated after any change that adds a timer, an animation or a
periodic sync; its findings are threads, not fixes in the auditing PR.

## J2 on a large library (opt-in)

`pnpm run check:local -- pnpm nx run electron-backend-e2e:journeys-open-source-large`
runs `open-source-large`: J2's click, probe and record
(`measureOpenSourceJourney`, `toOpenSourceIterationRecord`) on the
large-library profile of `launch-large`, whose first Xtream portal holds
20,000 saved items (4,000 live, 12,000 movies, 4,000 series). J2's own
profile holds a few hundred, so it cannot see what reading the saved
catalog costs.

The profile's portals refuse every connection, which would open the
cached-offline view and hydrate only the open section. Before the
iterations `open-source-large-seed.ts` (under Electron as Node, like the
profile generator) points the first portal's `serverUrl` at the mock
request ledger, so the account check answers "active" and the click takes
the path of a working account: one `get_account_info` request, then the
saved catalog from SQLite.

The numbers to read are `clickToFirstPageMs` and
`renderer.ipcCallsToFirstPage`. The journey is skipped by the default
`journeys` target unless `IPTVNATOR_JOURNEY_OPEN_SOURCE_LARGE=1`; it is not
in PR CI or the ratchet.

Local measurement, 2026-12-15 (same Mac, one warm-up and five measured
iterations per build, load average 4 to 10), `master ca2847e1e` against the
branch that reads the open section's type first:

| Journey             | Metric                         | `master`      | Open section first |
| ------------------- | ------------------------------ | ------------- | ------------------ |
| `open-source-large` | `clickToFirstPageMs` P50 / P90 | 450.1 / 457.1 | 410.3 / 415.8      |
| `open-source-large` | `renderer.ipcCallsToFirstPage` | 17            | 14                 |
| `open-source`       | `clickToFirstPageMs` P50 / P90 | 82.7 / 88.7   | 75.2 / 77.2        |
| `open-source`       | `renderer.ipcCallsToFirstPage` | 17            | 14                 |

What the click still waits on, from the bridge timeline of one large
iteration: about 60 ms until the account check and the three category
reads are back, then the movie read (`dbGetContent`, 12,000 rows) for
about 310 ms. The first page shows 50 cards, so that read is the next
bottleneck (a paged first read, stage 3c of the roadmap).

Source-first catalog read, 2026-12-24 (4-vCPU Linux cloud VM, Electron
43.10.1, three alternating rounds of `master 5d66e911` and the branch, one
warm-up and five measured iterations each, load average 1.4 to 2.5):

| Round | `master` `clickToFirstPageMs` P50 / P90 | Source-first read P50 / P90 |
| ----- | --------------------------------------- | --------------------------- |
| 1     | 1529.4 / 1763.6                         | 737.0 / 804.5               |
| 2     | 1506.4 / 1563.3                         | 525.5 / 580.3               |
| 3     | 1313.7 / 1382.6                         | 636.6 / 662.4               |

`renderer.ipcCallsToFirstPage` stays 14. The movie read is the same call and
returns the same 12,000 rows; it no longer walks the 1,440,000 movie rows of
the other 119 portals to find them
([database worker](sqlite-db-worker.md#content)). The journey launches the
app with a runtime-only environment, so
`IPTVNATOR_DISABLE_SOURCE_FIRST_CATALOG_READ` does not reach it: compare two
builds. The first page still shows 50 cards of those 12,000, so the paged
first read stays the next step.

### Account-check latency (stage 3a)

The loopback mock answers the account check in about a millisecond, so the
journey above cannot show what a portal's latency costs.
`IPTVNATOR_JOURNEY_ACCOUNT_CHECK_DELAY_MS=<ms>` makes the mock request
ledger hold back `get_account_info` (and only it) by that long.

Local measurement, 2026-12-22 (same Mac, one warm-up and five measured
iterations per run, load average 4 to 7), `master b3a21a741` against the
branch that starts reading the saved catalog ahead of the account check
(`clickToFirstPageMs` P50 / P90):

| Account-check delay | `master`      | Saved catalog first |
| ------------------- | ------------- | ------------------- |
| 0 ms                | 457.8 / 461.4 | 418.1 / 431.3       |
| 150 ms              | 569.3 / 572.6 | 417.2 / 436.1       |
| 400 ms              | 840.2 / 843.8 | 405.4 / 409.4       |

`renderer.ipcCallsToFirstPage` stays 14 (13 when the account answer, and
its timezone write, land after the first page). On `master` every
millisecond of portal latency is added to the click; on the branch the
first page costs the same at any latency. Two more `master` runs at 0 ms
gave 426 and 433 ms, so the 0 ms row is within noise. What remains, about
410 ms, is the local read of 12,000 movies for 50 cards: stage 3c.

First page before the list, 2026-12-25 (4-vCPU Linux cloud VM, Electron
43.10.1, three alternating rounds of the commit before the change and the
branch, one warm-up and five measured iterations each, load average 1.9 to
2.7):

| Round | Before `clickToFirstPageMs` P50 / P90 | First page first P50 / P90 |
| ----- | ------------------------------------- | -------------------------- |
| 1     | 598.6 / 622.7                         | 326.3 / 333.5              |
| 2     | 537.5 / 611.2                         | 355.4 / 387.3              |
| 3     | 566.7 / 586.4                         | 382.8 / 423.1              |

| Counter, every iteration of every round | Before | First page first |
| --------------------------------------- | ------ | ---------------- |
| `renderer.ipcCallsToFirstPage`          | 14     | 11               |
| `renderer.domMutationsToFirstPage`      | 2,340  | 2,123            |
| `renderer.cdTicksToFirstPage`           | 9      | 9                |
| `renderer.layoutShiftScore`             | 0.001  | 0.001            |
| `main.mockHttpRequestsToSettled`        | 1      | 1                |

The click no longer waits for the movie list: the store shows the 50 rows of
`dbGetContentHead` and reads the list behind them
([first page before the list](xtream-portal-compatibility.md#store-composition-and-catalog-windowing)).
`dbGetContent`, two `dbGetAppState` and one `dbSetAppState` leave the path to
the first page and `dbGetContentHead` joins it. One round of `open-source`,
whose source holds a few hundred items, gave 318.7 / 360.6 ms before and
293.5 / 352.9 ms after on the same VM, with the same change of the call
counter (14 to 11), `renderer.cdTicksToFirstPage` 8 and
`renderer.layoutShiftScore` 0 in both: a source of 12,000 movies now opens
within about 60 ms of a small one. What both still wait on is not a database
read: the account request, the route change and the first render of the
cards (in the large profile two renderer long tasks of about 110 and 70 ms
on this VM). The page
query still sorts the source's rows of the type in SQLite, 31 ms for 60,000
movies ([database worker](sqlite-db-worker.md#content)), so a source column
with an index on `content` is the step after this one only if that sort
shows in a profile.

## J4 on a large library (opt-in)

`pnpm run check:local -- pnpm nx run electron-backend-e2e:journeys-search-large`
runs `search-large`: J4's typed search and record
(`measureSearchJourney`, `toSearchIterationRecord`) on the large-library
profile of `launch-large`, whose 40 M3U playlists hold 192,000 channels.
J4's own profile has four M3U channels, so it cannot see the M3U arm of
global search. The query is `29999`: it matches one channel in each of the
four 30,000-channel playlists and no Xtream title, so the scan cannot stop
early at the 5,000-match limit.

Before the iterations `search-large-index-seed.ts` builds the profile's
M3U search index with the app's own builder (under Electron as Node, like
the profile generator): the app builds it in the background two seconds
after the first search, which an iteration never reaches. With
`IPTVNATOR_DISABLE_M3U_SEARCH_INDEX=1` the step is skipped and the run
measures the document scan. `evidence.searchIndex` of every iteration says
which (`{ disabled: true }` or the built playlists and channels).

The number to read is `evidence.finalQuery.durationMs`, the
`dbGlobalSearch` call of the final term; `lastKeystrokeToSettledMs`
contains it plus the 300 ms debounce. Both are wall-clock: the scan's work
is parsing in the worker, which no deterministic counter of the harness
sees (`renderer.sqlStatementsPerSearch` is the same either way). The
journey is skipped by the default `journeys` target unless
`IPTVNATOR_JOURNEY_SEARCH_LARGE=1`; it is not in PR CI or the ratchet.
Results: [M3U channel search index](m3u-playlist-module.md#m3u-channel-search-index-electron).

## M3U favorite mutation baseline (opt-in)

`pnpm run check:local -- pnpm nx run electron-backend-e2e:journeys-m3u-favorites`
runs `m3u-favorite-mutation-<size>-<add|remove>` for 1k, 10k, 50k and
100k channels. It uses the existing synthetic M3U generator (1k is the
first 1,000 entries of its 10k fixture), native import, an isolated profile,
and the performance build. One neighboring favorite is seeded through the
UI; its write acknowledgement and idle are awaited before opening the diagnostic
connection. Each iteration starts a fresh process and profile copy, opens the source,
adds the first channel, removes it, checks SQLite through a separate
connection, then restarts to verify durability. Default: one warm-up and
five measured iterations per size. `IPTVNATOR_M3U_FAVORITES_SIZE=1000` and
`IPTVNATOR_JOURNEY_MEASURED_ITERATIONS=1` select a smoke run; its results are
not the full baseline.
`IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE=1` runs the same build with M3U
documents kept in the playlists row; each iteration records it as
`evidence.payloadTableKillSwitch`.

The principal counter, `renderer.fullPlaylistTransfersPerMutation`, counts
complete playlist envelopes crossing the renderer/main boundary in either
direction. `renderer.fullPlaylistItemsTransferred` counts their items.
A playlist read in two parts
([M3U contract](m3u-playlist-module.md#m3u-document-read-in-two-parts-electron))
or saved as text
([M3U contract](m3u-playlist-module.md#m3u-document-save-as-text-electron))
is one envelope with the channel count it carries.
The test-only preload observes public `ipcMain.handle` registrations; it
never serializes catalogs to measure size. It also observes the existing
redacted renderer API success trace. No application handlers are replaced
with synthetic results. There is no production instrumentation change.

The probe's calls into the main process (`control`,
`m3u-favorites-probe.ts`) answer from a task of their own
(`setImmediate`). `electronApplication.evaluate` of a function that returns
a plain value fails with "Resulting promise was garbage collected" when the
main process runs a major collection between the call and its report, and
after a 100,000-channel import the first idle poll arrives at about that
moment.

The observation starts before the click after 500 ms without database
activity and no database request in flight. Calls before the renderer click
invalidate the record. It ends after write acknowledgement and another
500 ms database quiet period, so follow-up reads are included. These
synthetic channels have no artwork or EPG. The test records the actual DOM
click timestamp, icon DOM update, successful write-handler return (commit
acknowledgement), and receipt of the renderer's successful write trace in
main. The latter is an upper bound on renderer acknowledgement, not its
exact timestamp. `clickToDatabaseWorkEndMs` uses the last observed DB-handler
return, excluding the trailing quiet wait. Icon DOM update does not establish that a frame was painted.
Missing, rejected, unfinished or ambiguous writes fail the run; an optimistic
icon alone is insufficient. Payload item hashes, favorite membership/order
and history are checked outside timing in a disposable diagnostic worker;
its exit is awaited so parsing does not pollute the measured main V8 heap. The summary retains raw iterations;
use median and range, not a five-sample percentile as tail-latency evidence.

CPU is the Electron main **process** CPU delta from arming to write return
(including worker threads). Main RSS is sampled every 10 ms until the success
trace arrives; it is not an exact peak. Main/renderer timer delays are
responsiveness proxies, not frame times. Renderer delay sampling ends when
the test observes the acknowledgement. Worker queue time and renderer peak
RSS are explicitly unavailable. Trace, timers and test-driver overhead are
present in every run; comparisons must use the identical harness/settings.

Normal-app WAL file allocation is retained as diagnostic evidence, not disk
bytes written. Separately, after timing, an online backup is opened with
`journal_mode=WAL`, `wal_autocheckpoint=0`, and `wal_checkpoint(TRUNCATE)`
before each operation. That probe updates only the existing `favorites`
column: add, equal-length replacement, then remove. It tests SQLite record
rewrite cost for a narrow update; it does **not** measure the application's
end-to-end mutation latency. Neither diagnostic
alters the measured application's PRAGMAs.

This journey is skipped by the default `journeys` target unless
`IPTVNATOR_JOURNEY_M3U_FAVORITES=1`. The dedicated target sets the flag;
no full benchmark is added to PR CI or the ratchet. The extraction and
failure-mode specs run in `electron-backend-e2e:test-performance-harness`;
run that target and `typecheck:spec electron-backend-e2e` when changing the
probe. A local macOS baseline is evidence only; it cannot change the Linux
ratchet thresholds. Baseline instrumentation and the first optimization can
share a PR with separate commits and a before/after table.

For a paired comparison, set `IPTVNATOR_M3U_FAVORITES_BASE_MAIN` to the
absolute `dist/apps/electron-backend/main.js` path of a separately installed
and built baseline checkout. The candidate target builds its own version;
both use the same probe and seed profile. Each warm-up/measured round launches
both builds in alternating order; summary IDs gain `-base` / `-candidate` and
include the main artifact hash/path. The probe recognizes either the legacy
upsert acknowledgement or `DB_MUTATE_M3U_FAVORITES` plus its matching renderer
success trace. Transfer counting and the click/quiet boundaries are unchanged.
The ordinary one-build run can also exercise the kill switch by passing
`IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES=1`.


### Local compact-favorites comparison (2026-12-09)

Paired run `20261209T090444Z`, baseline `c8ec1a102`, candidate `aa6b5966d`,
common master `b9a051433`. Apple M5 Pro (15 logical CPUs, 48 GiB), Darwin 27
arm64, Electron 43.9.1, SQLite 3.54.1. One warm-up and five measured iterations
per build/size, alternating build order, identical synthetic profiles/probes.
The counter `renderer.fullPlaylistTransfersPerMutation` was **2 → 0** in all
40 measured mutations per build; transferred catalog items were **2 × N → 0**.
DB calls were **9 → 8**. Wall-clock medians below are local evidence, not CI limits.

| Channels | Add: baseline → compact, ms | Remove: baseline → compact, ms |
| ---: | ---: | ---: |
| 1,000 | 23.6 → 8.9 | 24.4 → 10.8 |
| 10,000 | 147.1 → 23.6 | 143.4 → 27.0 |
| 50,000 | 772.9 → 87.5 | 755.6 → 84.1 |
| 100,000 | 1697.2 → 164.6 | 1645.6 → 165.4 |

These times are click to successful write-handler return, not physical fsync.
At 100k, median renderer timer delay fell from 447.9/452.5 ms (add/remove)
to 1.0/1.1 ms. Main-process CPU to commit fell from 978.3/927.5 ms to
173.7/164.0 ms; sampled main RSS is diagnostic, not an exact application peak.
Three favorite-channel projections still read/parse the catalog. Total DB work
ends at 309.3/298.1 ms for compact add/remove; it remains size-dependent.
The isolated favorites-only UPDATE still produces 50,016,832 WAL bytes at
100k for add/remove (4,152 for equal-length replacement). Storage is unchanged.

An earlier paired attempt stopped during baseline 100k seed preparation with
a native SQLite SIGBUS in WAL/mmap work, before that size's measurements.
Seed diagnostics now wait for successful write acknowledgement and idle;
the complete paired series was rerun. The precise native crash cause remains
unconfirmed. Timed probes and counter extraction were not changed by this repair.

## Adding a counter

1. Produce the value from the built output or from a deterministic probe, not
   from source heuristics. Missing inputs must fail the measurement.
2. Emit it under `journeys.<journey>.counters.<name>` in the summary JSON.
3. Cover the extraction and the failure modes with `node --test` and register
   the test file in `tools/performance/project.json`.
4. Validate the counter before it becomes a guardrail: one PR must show that
   lowering it moved wall-clock in the same journey. A counter that is
   deterministic but not validated may be enforced as a guard: its baseline
   entry carries a `note` saying so (see
   [Enforced journey counters](#enforced-journey-counters)).
5. A journey counter's baseline is enforced only when it is also in the
   `--only` list of the `Performance journeys` job in `ci.yml`; the
   `performance-tools` tests fail when the two differ.

## Adding a journey

1. Add `apps/electron-backend-e2e/src/journeys/<journey>.journey.ts`. Seed the
   profile through the app's dialogs, spawn a fresh process per iteration
   with `measureLaunchJourney` as the model, and drive the journey's start
   action with Playwright. A journey that starts inside the running app
   continues from J1 with `runLaunchJourney` and lets the app settle first,
   as `open-source-journey-app.ts` does.
2. Give the journey its own probe options (`cardSelector`,
   `companionSelectors`, `routeFragment`, `startClick` for a click start,
   `media` for a media-event end such as J3's `playing`) or extend
   `journey-renderer-probe.ts` when the end condition is neither. A journey
   whose start or end does not fit that probe gets a probe of its own, as
   J4's typed start and quiet-window end do (`search-journey-probe.ts`). Use
   a state key and sentinel ids of its own. Keep the probe self-contained: Playwright
   serializes it with `toString()`. A click-started journey settles with
   `waitForJourneyClickQuiet` from `journey-click-settle.ts`.
3. Map the measurement to a `JourneyIterationRecord` in a
   `<journey>-journey-record.ts` under `src/performance/`; name counters
   `renderer.*` or `main.*`, and list counters you cannot measure under
   `unavailable` with the reason.
4. Add the journey under `journeys.<id>` in the run's summary with
   `writeJourneyRunEntry` (`src/journeys/journey-run.ts`), which calls
   `summarizeJourneyIterations` and merges the entry; the schema needs no
   change.
5. Cover the probe with jsdom fixtures and the record and summary code with
   `node:test` (`pnpm nx run electron-backend-e2e:test-performance-harness`).
   `tsx` runs those specs without type checking, so also run
   `pnpm run typecheck:spec electron-backend-e2e`. Its
   `apps/electron-backend-e2e/tsconfig.spec.json` includes every TypeScript
   file in the project, so a new journey file needs no `include` change.
6. Validate a counter before it becomes a guardrail: one PR must show that
   lowering it moved wall-clock in the same journey.

## Idle work

The [idle work audit](idle-work-audit-2026-09.md) records what the app does
while the user does nothing, measured on the dashboard with the window visible
and minimized. Its **own thread** rows are candidate performance threads.
