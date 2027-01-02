# Embedded Inline Playback

This document records the current contract for embedded playback in portal detail views.

## Summary

- Embedded web players are `videojs`, `html5`, and `artplayer`.
- `embedded-mpv` exists as a hidden desktop experimental harness backed by a native MPV addon. macOS and Windows use in-process `libmpv`; Linux uses an X11/Xwayland child window with an out-of-process `mpv --wid` backend.
- Controlled external players are `mpv` and `vlc`.
- macOS `.app` bundle paths are resolved only for real MPV/VLC apps. IINA may
  launch through the MPV path field when the user supplies an executable path
  such as `/Applications/IINA.app/Contents/MacOS/iina-cli`, but IPTVnator
  controls, position polling, and instance reuse are not guaranteed for IINA.
- Flatpak launches external players on the host via `flatpak-spawn --host`.
- Live playback stays inline in dedicated live layouts.
- VOD and series detail playback stays inline on canonical detail, collection,
  favorites, recent, and search surfaces.
- Xtream and Stalker series detail heroes expose a quick-start CTA driven by
  saved episode playback positions.
- Embedded playback UI is always hosted by the current view. `PlayerService`
  launches MPV/VLC only and does not open an embedded-player dialog.
- Browser-player failures are diagnosed client-side and produce ranked,
  user-triggered recovery actions without changing the saved player setting.

## Scope

Inline embedded playback is required for these VOD/series entry points:

- Xtream VOD detail route
- Xtream series detail route
- Stalker VOD detail view
- Stalker series detail view
- unified favorites collection details
- unified recently viewed collection details
- Stalker advanced search result details

Collection/search VOD surfaces that expose embedded playback must host
`ResolvedPortalPlayback` inline state locally. They must not call
`PlayerService.openPlayer(...)` or `PlayerService.openResolvedPlayback(...)` to
create embedded UI.

## Logical Playback Identity

Every inline playback host owns a required, URL-independent
`playbackSessionKey`. Live hosts derive it from the playlist/source and the
current channel identity; an M3U session uses `Channel.id` rather than a mutable
stream or catch-up URL. VOD and series hosts use the route or catalog
content identity, with series episode coordinates. Stalker episode identity
also includes the explicit series mode, normalized parent, exact season key,
season number, and episode number; synthesized episode hashes are not identity.
Mapped episodes retain the original provider command or episode ID for playback
resolution. Recovery ownership never serializes that value into the session
key or retained recovery state; its recovery-ownership use is limited to a
short-lived exact pending-request snapshot/guard that locates the selected
episode and rejects stale or out-of-order completion. This keeps token refreshes
in one logical session while ensuring colliding tracking hashes cannot select a
sibling episode.
After a Stalker episode mounts, the host retains only a frozen structural
identity (source, normalized parent, series mode, exact season key, season and
episode coordinates, and the credential-free session key). Each metadata,
navigation, or autoplay read resolves those coordinates against the current
`mappedSeasons()` value. Same-owner provider or TMDB refreshes therefore update
the mounted episode without changing its session key; if the episode disappears,
or if multiple episodes claim the same structural coordinates, the mounted
commands fail closed. The command/ID-bearing identity never outlives the pending
playback request.
Shared wrappers (`VodDetailsComponent` and `PortalInlinePlayerComponent`) pass
the key unchanged to `WebPlayerViewComponent`.

Hosts invalidate both committed playback and pending resolution when the
canonical owner changes (playlist/source, content, and mode where applicable).
Refreshing data for the same canonical owner preserves the mounted player.
Collection UIDs remain a separate persistence concern; legacy M3U collection
UIDs continue to use stream URLs so saved favorites ordering remains compatible.

Temporary portal URLs, catch-up URLs, headers, DRM data, and alternative source
payloads are transport details and must not change this logical identity. A
content or episode change must produce a different key. The serialized key is
created with `createPlaybackSessionKey()` from `@iptvnator/playback/util` so
delimiter-bearing provider IDs remain unambiguous.

The key is host-owned and stable only for the logical selection represented by
that mounted host. In particular, M3U identity uses the current playlist/source
identity and `Channel.id`; it does not claim durability across a refresh that
replaces either identity. Recovery state contains this credential-free key,
target IDs, generation counters, and a finite VOD resume position. It never
uses a playback URL, headers, DRM configuration, or credentials as identity.

Inline hosts capture this identity before asynchronous playback resolution. A
completion may mount only while the same owner is current; stale completions
and embedded starts without a complete canonical identity are ignored without
replacing an already committed session.

## Embedded MPV Harness

The repository now contains a first-pass native embedded MPV harness for Electron:

- shared setting id: `embedded-mpv`
- native addon owner: `/Users/4gray/Code/iptvnator/apps/electron-backend/src/app/services/embedded-mpv-native.service.ts`
- IPC bridge: `/Users/4gray/Code/iptvnator/apps/electron-backend/src/app/events/embedded-mpv.events.ts`
- renderer host: `/Users/4gray/Code/iptvnator/libs/ui/playback/src/lib/embedded-mpv-player/embedded-mpv-player.component.ts`
- native architecture and release-readiness details: `/Users/4gray/Code/iptvnator/docs/architecture/embedded-mpv-native.md`

Current contract:

- desktop only: macOS, Windows x64, and Linux x64 under X11/Xwayland
- experimental opt-in
- enabled in local development only when `IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT=1`
- Linux Wayland sessions must start Electron through Xwayland, for example with `pnpm nx run electron-backend:serve-electron --args=--ozone-platform=x11` during local development or `iptvnator --ozone-platform=x11` for a packaged app
- enabled in packaged desktop builds only when the bundled native addon/runtime prerequisites are present; Linux additionally requires an `mpv` executable on `PATH`
- uses IPTVnator-owned controls and `ResolvedPortalPlayback` payloads
- uses the libmpv render API on macOS and renders through an IPTVnator-owned native `NSView`
- uses mpv `wid` embedding on Windows and Linux through IPTVnator-owned native child windows
- Linux starts `mpv --wid=<x11-window>` out of process so MPV does not share Electron's FFmpeg or graphics symbols
- Linux controls that out-of-process MPV instance through a private JSON IPC socket so duration, position, pause, volume, and seek state come from MPV instead of renderer guesses
- Linux starts that MPV process with `WAYLAND_DISPLAY` removed, `XDG_SESSION_TYPE=x11`, and X11 video output options; otherwise MPV can pick Wayland inside a Wayland desktop session, ignore `--wid`, and open a separate window instead of embedding
- macOS/Windows default to libmpv's OpenGL render backend with `hwdec=auto-safe`
- Linux passes `--hwdec=auto-safe` to its out-of-process MPV (it runs with `--no-config`, so `mpv.conf` is not read); a `hwdec` line in "Extra embedded MPV options" overrides it
- keeps the previous software renderer as a debug fallback via `IPTVNATOR_EMBEDDED_MPV_RENDERER=sw`
- emits lightweight native diagnostics when `IPTVNATOR_TRACE_EMBEDDED_MPV=1` is set; Linux also writes MPV's own trace log to `/tmp/iptvnator-embedded-mpv.log`
- exposes an IPTVnator-owned fullscreen button that uses the renderer fullscreen API and resyncs the native MPV view bounds after fullscreen transitions
- auto-hides IPTVnator-owned controls while playback is active and restores them on pointer/focus interaction
- exposes audio-track metadata from MPV and switches tracks through the `aid` property without reloading the stream
- passes VOD/episode resume offsets to MPV through the `loadfile` options map; live catchup URLs are treated as already-positioned streams
- applies the initial volume during session creation and uses async libmpv control calls after startup where the in-process libmpv backend is active
- VLC remains external-only

Current limitation:

- the current feasibility harness is still experimental and platform-specific
- the original macOS `wid` embedding path produced audio with a black video surface inside Electron, so the harness now avoids foreign-window embedding on macOS
- Windows and Linux use the mpv `wid` path and still need OS-native packaged smoke coverage before public exposure
- Linux native Wayland is not supported in this implementation; the Electron process must have `DISPLAY` through X11/Xwayland and a real X11 window handle
- the OpenGL render path avoids the old per-frame `CGImage` copy path, but it still needs broader interaction, resize, and packaging coverage
- startup deadlocks seen during early macOS playback bring-up are mitigated, but the feature is still kept behind the explicit experiment flag until more interaction and packaging coverage is proven
- because of that, the setting is auto-sanitized back to the default inline player unless support detection reports that the experimental runtime is available
- this follows the rollout gate: keep the native work in-tree, but do not leave it user-facing until playback, resize, focus, and packaging are stable

## Android TV Native Playback Pilot

The Android shell can opt into a separate fullscreen Media3 activity. The web
player unmounts its engine for the handoff and accepts the native activity's
watch time and VOD position only while the originating playback owner is current.
Returning to the web player cancels a pending Media3 launch before remounting,
including while the local Activity Sync write is still pending.
If Activity Sync is recording the start of a VOD session, the Media3 handoff
waits for that local write so a reloaded WebView can recover the position.
A handoff keeps the saved offset while the web engine is seeking to it. On
return from Media3, early web ticks cannot update local or shared progress.
Time spent playing still counts toward watch history while the seek is unsettled.
Turning the pilot off also remounts the web player with this guard.
The final native position settles the resume guard and persists immediately,
including when the viewer seeks and leaves before the watch-history threshold
or Media3 cannot determine the VOD duration.
Media3 applies a saved offset after the stream is ready and starts at the
default position if the stream is shorter than that offset. A source that
cannot seek keeps its previous resume point on Back or Home and still reports
watch time. Natural VOD completion reports the terminal position, using the
final playhead as the duration when the stream supplies none. It closes the
native activity and reaches the same series autoplay handler as the web player
after the WebView's foreground playback guard clears. The app translates both
handoff actions using its selected language. Exiting releases the Android media
session before the WebView can launch the next stream.
Rotation updates the viewport in place so the original WebView still receives
the result.
When native playback ends, Android writes the position to app-private
storage before returning to the web player. It retains the position until
the WebView acknowledges it, including after Home or a failed web write. The checkpoint
listener loads only with the Android bridge. If its module fails to load, startup
continues and Android keeps the pending checkpoint for a later page load.
The listener saves through the portal resume
store for the original WebView origin and source profile. A page in another
profile leaves the checkpoint pending. The shell advertises
`iptvnatorAndroidScopedCheckpoints` with playback availability. Native handoff for
a named profile requires that capability; older APKs keep playback in the web
engine so their checkpoint allowlist cannot silently assign it to Default. A profile switch retires the web session
and closes a dispatched native launch with `finishNative`, retaining its launch
scope and checkpoint. The shell finishes the matching child through its final
snapshot path, so a seek just before a profile switch does not fall back to the
previous timer sample. A deferred launch is cancelled before posting. Older shells
that do not advertise scoped checkpoints receive `stopNative` instead, so outgoing
Default playback also stops on a profile switch. Named profiles use the web engine
on those older shells.
While Android can replay an older
position, a reset or backup restore records its time with the position change.
Older checkpoints cannot undo that change. Android reports when the durable
queue and active launch are empty. The WebView then removes the reset markers
and skips new markers until the next native launch.
While a reset is pending, Android retains the checkpoint so
recovery can retry if the reset fails. An older Android checkpoint cannot
replace a newer local position staged for retry. Bulk resets record the exact
episode IDs from the reset request, including episodes with no saved position.
Adjacent IDs share a compact range in storage. Checkpoints for other episodes
stay eligible for recovery even if their season changed. Retries retain the original
playback time when comparing positions for recovery.
Deleting a playlist or restoring all of its positions replaces its individual
reset markers with a single playlist-wide marker in the same storage write.
Activity Sync uses server timestamps to order acknowledged positions across
devices. Mirroring acknowledged positions into local storage keeps the server
timestamp for recovery after opt-out.
While a VOD plays, Android keeps an in-memory checkpoint so a launcher relaunch
can recover progress even if it clears the player before the pause callback.
Autoplay and watch-history confirmation require the original screen.
The web engine can resume explicitly from that position. The
[Android shell guide](../../tv-shell/README.md#trying-the-built-in-player)
documents eligible streams, the bridge's header policy and device validation.
The pilot is unavailable when parental controls are enabled. Android can
handoff temporary live Stalker and Ministra links when the host supplies a
fresh-link resolver. The player invokes it after releasing the web engine and
discards the result if the original playback owner changed. A saved web engine
change loads the target engine before asking for the fresh link, then mounts
the engine with the result. A preference change during renewal takes effect
after the current request settles. A retry queued
during tuning runs if the original channel remains selected. If a link request
is canceled for that channel without a newer tune, the player offers another
web recovery attempt. Enabling parental controls cancels the Media3 handoff.
Web recovery follows the portal's parental access checks and renews the link
for a channel that remains available. If Android recreates Media3 during a
temporary live session, the activity returns to the WebView with its playback
result so a subsequent handoff can request a new link.

### Inline Media3 stand (experimental)

A debuggable shell build can keep Media3 inside the main window instead of
opening the player screen. `InlinePlayerLayer` adds a `PlayerView` next to the
WebView and places it at the rectangle the page reports. The switch is an
intent extra, `--es inlinePlayback over|under|off` on `MainActivity`, which
only a debuggable build or one with WebView debugging listens to. The shell
advertises the mode as `window.iptvnatorAndroidInlinePlayback`.

- `over` draws the video above the WebView. The page reserves the strip of
  its Android actions and parks the video while a menu or dialog is open,
  as the desktop native-view engine does.
- `under` draws the video below a transparent WebView. The page clears the
  backgrounds between its root and the player, and the shell paints the page
  color behind it, so web controls can sit on the picture.

The launch stays the `playNative` handoff with an `inline` rectangle added.
`AndroidInlineSurface` measures the player every animation frame and posts
`nativeBounds`; `nativeFullscreen` stretches the layer over the window, and
Back returns it to the rectangle. The result, checkpoint and ownership rules
of the player screen apply unchanged. Temporary portal links still open the
player screen, because the layer has no lease handling. The stand has no
track menus, and leaving fullscreen does not tell the page where to put focus.

## Two-State Detail Layout (Browse ↔ Watch)

Portal VOD/series detail pages are hosted by the shared
`PortalDetailShellComponent`
(`libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.ts`),
which owns the page scroll container and two layout states:

- **Browse** (`playbackActive=false`): the hero (`ContentHeroComponent`,
  now a natural-height, non-scrolling block) renders poster, title, chips,
  description, credits, and actions. Episodes render below.
- **Watch** (`playbackActive=true`, bound by hosts to
  `inlinePlayback() !== null`): the hero collapses (~300ms CSS morph,
  disabled under `prefers-reduced-motion`), the host-projected
  `[detail-player]` slot renders the inline player at full content width,
  and the shell renders an About block (`ContentAboutComponent`) below the
  `[detail-episodes]` slot so the hero metadata stays reachable.

Contracts:

- Hosts provide hero chips/meta/actions as `*appDetailTags` / `*appDetailMeta` /
  `*appDetailActions` templates; the shell stamps them into the hero and again
  into the About block. Degradation stays "missing → not rendered".
- Provider stand-ins count as missing: `N/A` (any case), a lone `-`, and a
  `0` IMDb/Kinopoisk score are dropped where provider rows are mapped, by
  `readProviderText` / `readProviderRating`
  (`libs/shared/interfaces/src/lib/provider-metadata.util.ts`) — in
  `createStalkerInfo()`, the `vod-details-adapters.ts` normalizers and the
  Xtream store's detail selection. Templates keep plain `@if` guards; do not
  teach them the placeholder list. Widen the list only with evidence of a
  provider sending the new stand-in.
- The shell never wraps the `[detail-player]` slot in a conditional; the
  host's `@if (inlinePlayback())` is the only creator/destroyer of the
  player subtree, so shell state changes cannot recreate the `<video>`.
- **External MPV/VLC sessions do not flip the layout to watch** — browse
  layout stays, and the primary CTA keeps its "Stop <player>" behavior.
- The shell's Back, rendered by the workspace header, emits the host-owned
  `backClicked` in browse and watch alike (unless `backAvailable=false`, when
  the shell registers none):
  hosts wire it to their route-level `goBack()`, straight back to the list —
  everything browse offers is also visible in watch, so a two-step unwind
  would be ceremony. Escape alone unwinds one level: in watch it emits
  `closePlayerRequested`, which hosts wire to `closeInlinePlayer()`; in browse
  it emits `backClicked`. Escape respects fullscreen, menus/dialogs, editable
  fields and hidden/inert surfaces, and consumes a handled key so one press
  performs only one action. See
  [Portal Detail Navigation](./portal-detail-navigation.md).
- The now-playing bar has one exit of its own: the "Close player" button
  emits `closed` and returns to browse without navigating. It carries no back
  arrow — a second arrow beside the header's, with a different meaning,
  was the duplicate this contract removes.
- Entering watch scrolls the shell to the top; leaving keeps the scroll
  position.

### Inline player stage (theater + ambient fill)

`PortalInlinePlayerComponent`
(`libs/ui/playback/src/lib/portal-inline-player/`) wraps the projected
`WebPlayerViewComponent` in a `.player-shell__viewport` "theater stage".
The stage spans the full width of the detail pane, starts at its top edge
(no card, padding or radius around it) and is capped at
`min(76vh, 960px)`; on wide-short windows it becomes wider than 16:9. The
player is sized as the largest 16:9 box that fits the stage height and is
centered, so the leftover is always the stage's own black background — never
a stray strip of app surface. This is the YouTube-style letterbox and is the
default behavior for every inline engine.

The title and the actions (sources, start over, copy stream URL, close) are one
`.player-shell__header` with two placements, chosen by `overlayChrome()`:

- Web players with shared controls (HTML5, Video.js, ArtPlayer): the header
  lies on the picture's top edge inside `.player-shell__screen`, the 16:9 box
  that wraps `WebPlayerViewComponent`. It has no wiring to the controls: CSS
  shows it while `.player-controls__bottom-scrim--visible` is present, while
  one of its buttons is hovered or keyboard-focused, and whenever the player
  has no controls mounted (loading, playback error), so closing is always
  reachable. Close sits in the corner; the controls' Stream info button is
  moved one slot left inline (not in fullscreen, where the header is not
  shown and the controls render their own title).
- Embedded MPV and the native web controls: a single 48 px bar above the
  stage on the widget surface, always visible, with a labelled Close player
  button. Below 600 px of panel width its actions move below the title.

The title is a single ellipsized line and stays the page's `h1` in both
placements. The detail shell separates the stage from the episode section by
24 px (16 px below 800 px of pane width); the sections below keep the page's
side padding.

The optional `playerAmbientMode` setting (Settings → Playback, default off,
shown only for the built-in web players) renders a blurred, dimmed copy of the
poster (`ResolvedPortalPlayback.thumbnail`) behind the player via the
`--ambient-image` custom property, turning the letterbox margins into
atmosphere (YouTube "Ambient mode" / Netflix backdrops). The component also
enforces the web-player scope at runtime (HTML5, Video.js, ArtPlayer): with
Embedded MPV selected, a persisted `playerAmbientMode=true` never renders the
layer, keeping extra DOM out of the native-video compositing path. Live
channels are excluded (their `thumbnail` is a logo), and only
`http(s):`/`data:` poster URLs are accepted to avoid CSS `url()` breakout.

### Up Next side rail (series)

For inline **series** playback the stage can trade its centered letterbox for
a Netflix/Plex-style layout: the player docks left and the leftover column
becomes an "Up Next" episode rail (`app-up-next-rail`,
`libs/ui/playback/src/lib/portal-inline-player/up-next-rail.component.ts`).
The rail lists the currently playing episode (highlighted, click-inert)
followed by the rest of its season and a spillover into the following
seasons, with per-episode watch-progress bars from playback positions,
drawn in the player's `--pc-progress` like the dock's Up next card.

- Data flow: the hosts (Xtream `SerialDetailsComponent`, Stalker
  `StalkerSeriesViewComponent`) build the entries with
  `buildUpNextRailItems()` (`up-next-rail.util.ts`) from their
  season→episodes map, the inline episode state, and the playback-position
  map, and pass them into `PortalInlinePlayerComponent` via the
  `upNextEpisodes` input. Selection comes back through
  `upNextEpisodeSelected`, carrying the host's raw episode object, and is
  routed into the host's existing episode-play flow — the same path the
  season container uses.
- Width gating: a ResizeObserver on `.player-shell__viewport` feeds the
  component's `stageSize` with the stage's **border-box** size, and the gate
  computes the width the rail would actually receive — stage minus the docked
  layout's padding, minus the 16:9 player sized to the remaining height, minus
  the flex gap (`RAIL_STAGE_PADDING` / `RAIL_STAGE_GAP`, kept in sync with the
  stylesheet). The rail docks in only when that is ≥ 320px
  (`UP_NEXT_RAIL_MIN_WIDTH`). Measuring the border box matters: the docked
  modifier adds padding to the same element being observed, so a content-box
  measurement would change the input the moment the rail appears and could
  oscillate around the threshold. On near-16:9 or taller windows the rail
  auto-hides and the centered theater/ambient behavior above remains.
- Lazy Stalker seasons: Ministra VOD-series seasons carry no episodes until
  their tab is opened, so `StalkerSeriesViewComponent` prefetches the season
  after the playing one while inline playback is active — otherwise the rail's
  next-season spillover would silently stop at the current season's end. The
  prefetch is claimed synchronously and answered seasons (including genuinely
  empty ones) are never re-requested: a failed request leaves `episodes` empty
  with `isLoading` back to false, which would otherwise re-run the effect that
  issued it and loop. A _failed_ request releases the claim but is pinned to
  the episode that triggered it, so a transient portal error retries on the
  next playback change instead of either looping or giving up permanently.
- Gating mirrors ambient mode: the `playerUpNextRail` setting (Settings →
  Playback, **default on**, shown only for the built-in web players) plus a
  runtime web-engine check; the rail also requires
  `contentInfo.contentType === 'episode'` and non-live playback, so movies
  and live channels always keep the centered stage.
- Layering: the rail is an opaque panel rendered on top of the stage, so the
  ambient fill stays behind it and shows in the flexible gap between the
  docked player and the rail on very wide stages.
- Fullscreen: the rail cannot show over a fullscreen video, so the same
  host offers the whole series — season tabs plus the selected season's
  episodes — as the slide-in side panel of the player's fullscreen surface.
  `PortalInlinePlayerComponent` provides `FULLSCREEN_CHANNEL_PANEL` for the
  nested view from the hosts' `seriesEpisodes` / `episodePlaybackPositions` /
  `seasonLoadStates` inputs, an episode picked there travels the same
  `upNextEpisodeSelected` output as a rail click, and a season tab picked
  there travels `episodePanelSeasonSelected` into the host's
  `onSeasonSelected`. Contract: "Fullscreen episode panel" in
  `docs/architecture/player-controls-contract.md`.

Season navigation inside `SeasonContainerComponent` uses season tabs
(`SeasonTabsComponent`; a dropdown beyond 6 seasons) instead of the old
seasons-grid + "Back to seasons" level. The picker opens the inline-playing
episode's season first. If the latest activity is an unfinished episode, the
picker opens its season, including after a short launch. It then tries the most
recent in-progress episode's season, followed by the first season with an
unwatched episode or pending list after the last watched episode. The picker
and quick start both use natural season order,
including named seasons such as Season 2 and Season 10. The picker falls back
to the earliest unwatched season or the latest non-empty season when the
series is watched. With pending regular seasons and
no next season derived from progress, Stalker opens the first season still to
load or holding episodes. A manual pick or local watched toggle holds the
selection while progress arrives for the current series. Extras (season 0)
stay outside auto-selection while regular seasons have episodes or are still
pending. The currently playing episode can still open its Extras season.
Auto-selection emits `seasonSelected`,
so host lazy-load/enrichment hooks (Stalker VOD-series episode fetch,
TMDB season fetch, Xtream `enrichSelectedSerialSeason`) fire on open
without a click. Switching tabs never stops playback; a "back to playing
episode" chip appears when the playing episode is outside the opened
season. Season descriptions come from `get_series_info` seasons (Xtream)
or `TmdbEnrichmentService.getSeason` (Stalker).

The season picker carries no artwork: chips up to four seasons, a menu
button with "N episodes · M watched" rows from five. The selected season's
synopsis sits under the header, offset to the episode number column, only
when it is non-empty and does not repeat the series description. The season
posters (`seasonPosters` input, keyed like `seasonDescriptions`; TMDB season
poster first, provider `seasons[].cover_big` next — see "Season/Episode
Enrichment" in `tmdb-metadata-enrichment.md`) are not drawn on the detail
page; the container only uses them to recognise an episode still that is the
season cover again. The hero poster never follows the season.
The fullscreen episode panel shows the same poster as a compact season
strip (poster, season name, episode count — `PORTALS.EPISODE_COUNT_ONE` /
`PORTALS.EPISODE_COUNT_OTHER`) above its season tabs, under the
same gates, from `PortalInlinePlayerComponent.seasonPosters` through
`buildFullscreenEpisodePanelSeasons`.

`SeasonTabsComponent` draws both forms of the picker, on the detail page and
in the fullscreen episode panel. Up to four seasons the tabs are the kit's
segmented control (`role="tablist"` on the track only; the "back to playing
episode" chip sits beside it). From five, the kit's toolbar picker (a small
secondary button with a chevron) opens a `mat-menu` of radio rows. Neither
form draws season artwork.

### Manual watched toggle for movies

Movies carry the same manual "watched" affordance as episodes, in the
detail action row of both portals: Xtream renders an icon square after
Favorite (`vod-details-watched.service.ts`), Stalker a labelled button
inside the shared `app-vod-details` component, wired by the routed
catalog detail and by the collection inline detail (Favorites / Recent).
Both hosts delegate to `createVodWatchedToggle()` in
`@iptvnator/portal/shared/util`:

- **Marking** writes a full-progress `vod` position row — the same shape
  playback leaves behind, so catalog badges, the dashboard and the
  Play/Resume rule need no new state. The duration is the stored row's
  (real), else the provider's `duration_secs` (Xtream), else 1 s: Stalker
  VOD details state no runtime, and "position === duration" is what
  "watched" means, whatever the number.
- **Unmarking** deletes the row, which also forgets the resume point —
  the trade the episode toggle already makes.
- Both writes use the rejecting `savePlaybackPositionOrThrow` /
  `clearPlaybackPositionOrThrow` boundary: the row on screen changes only
  after a confirmed write, and a refused write reports instead of showing
  the movie as (un)watched.
- The toggle is **disabled while the movie plays** (inline player mounted,
  external session live or launching for this content): the player
  persists its position every ~15 s and would overwrite a just-written
  row, silently flipping the movie back.
- It acts on the **route copy's row only**. Positions are keyed by
  (playlist, stream), so a pinned multi-source alternative keeps its own
  state, exactly as playback would leave it.
- A completion that lands **after navigation** (`stillCurrent`) still
  refreshes the playlist's catalog positions (the write did land), but
  neither patches the new page's row nor shows its snackbar.
- A watched copy shows **Play**, never "Resume 1:32:00" from its final
  seconds — `app-vod-details` folds `isWatched` into `hasPlaybackPosition`,
  which Xtream's route already did through its 90% rule.

Catalog cards derive their corner badge from one shared `PortalWatchState`
(`unwatched` / `in-progress` / `watched`, `portal-watch-state.ts`): both
facades map a movie's position through `watchStateFromProgressPercent` /
`resolvePortalWatchState` (`PORTAL_WATCHED_PROGRESS_PERCENT`, 90%, shared
with the Resume rule and the dashboard's Continue Watching rail),
and a series through `resolvePortalSeriesWatchState`, which reports at
most `in-progress` — the list payload never carries the episode total, so
"every episode watched" is not decidable there.

The season header carries a season-level watched toggle next to
"Download season" (`season-watch-toggle.util.ts` builds the request:
marking touches only unwatched episodes so real durations survive;
a fully watched season flips the action to unwatch-all). The container
emits one `seasonPlaybackToggleRequested` and the host persists it:
Xtream through `SerialDetailsSeasonWatchService` and the batch IPC
(`DB_SAVE_PLAYBACK_POSITIONS_BATCH` / `DB_CLEAR_PLAYBACK_POSITIONS_BATCH`,
one SQLite transaction; the PWA data source rewrites its localStorage
blob once), Stalker as synchronous per-episode enqueues through the
existing position-mutation queue so legacy-row reconciliation still runs
and the queue coalesces to a single reload; partial failures surface a
direction-specific "{{count}} marked/unmarked · {{failed}} failed"
snackbar. A stale batch completion is discarded on the Xtream side: the
host captures the playlist/series identity before awaiting and, when
navigation changed it, skips both the rendered-state mutation and the
feedback snackbar (episode ids collide across playlists and the
contextless message would read as being about the new page; the DB write
itself carries its own playlistId). Stalker gates its snackbars on the
same captured playlist/series identity. After any Xtream toggle
(single or batch) the host refreshes `XtreamStore.loadAllPositions` —
the catalog reads series-progress badges from the store, which otherwise
loads positions once per playlist — unless the playlist changed
meanwhile. The host reports busy-state back through the
`seasonWatchBatchRunning` input.

A series-level counterpart lives in a `⋮` menu at the end of the same
header row (`SeasonWatchPresenter` in `libs/ui/components` owns the state
math for both scopes, which keeps the container component under the
max-lines cap).
`buildSeriesWatchToggleRequest` flattens every LOADED season with the same
mark/unmark semantics, and the direction is always the one the label
advertised (`markWatched: !seriesFullyWatched()`), never re-inferred from
data at persist time. Hosts route the request through the same machinery
as the season toggle — Xtream via the scope-parameterized
`SerialDetailsSeasonWatchService.handle(..., scope)`, Stalker via
`StalkerSeriesWatchToggleService` and its `runStalkerWatchToggleBatch`
core — sharing the busy flag, the ownership guards, and the catalog-badge
refresh. Stalker lazy-VOD is the
special case: unopened seasons have empty episode lists, so the container
reports them through the `hasUnloadedSeasons` input (blocks the
"fully watched" verdict and switches the label to its countless variant),
and may emit an EMPTY mark request when every loaded episode is watched.
The Stalker host then hydrates the missing seasons sequentially through
`loadEpisodesForSeason` (aborting silently on navigation, and aborting
with zero writes plus the series failure snackbar if any season fails to
load). A season the portal ANSWERS for with zero episodes becomes
loaded-and-empty (`VodSeriesSeasonVm.episodesLoaded`), not pending —
`episodes.length === 0` alone would keep it counted as unloaded forever,
locking the label countless and re-fetching it on every series toggle.
Only a well-formed empty array earns that trust: `fetchVodSeriesEpisodes`
rejects a malformed envelope or an answer whose rows contain no
recognizable episode, so those fail the load instead of masquerading as
an empty season. `loadEpisodesForSeason` is single-flight per season — a
tab click, the spillover prefetch, the quick-start recursion, and the
series-toggle hydration join one in-flight request instead of
duplicating it (a second request's failure could abort a toggle whose
original request succeeded).
The host synchronously re-runs the position reconcile
(`StalkerSeriesPositionsService.applyReconciledSeriesPositions` — the
effect-fed maps only update on
the next change-detection tick, and enqueuing against stale maps would
miss the hydrated episodes' legacy rows), rebuilds the request from the
now-complete seasons keeping the captured direction, and reports an
honest count-0 success if hydration reveals nothing left to mark.

## Components

Shared detail layout shell:

- `/Users/4gray/Code/iptvnator/libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.ts`

Shared inline player shell:

- `/Users/4gray/Code/iptvnator/libs/ui/playback/src/lib/portal-inline-player/portal-inline-player.component.ts`

Xtream detail hosts:

- `/Users/4gray/Code/iptvnator/libs/portal/xtream/feature/src/lib/vod-details/vod-details-route.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/xtream/feature/src/lib/serial-details/serial-details.component.ts`

Stalker detail hosts:

- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-catalog-detail/stalker-catalog-detail.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-series-view/stalker-series-view.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-collection-detail.component.ts`
- `/Users/4gray/Code/iptvnator/libs/portal/stalker/feature/src/lib/stalker-search/stalker-search.component.ts`

Embedded playback does not have a fallback dialog path.
`PlayerService.openResolvedPlayback(...)` remains the MPV/VLC external launch
entry point; for embedded players it returns without creating UI.

Diagnostics, recovery policy, and recovery UI:

- `/Users/4gray/Code/iptvnator/libs/playback/util/src/index.ts`
- `/Users/4gray/Code/iptvnator/libs/ui/playback/src/lib/web-player-view/web-player-view.component.ts`

## Playback Decision Rule

When a detail view starts playback:

1. Resolve or construct a typed playback payload.
2. Check the active player setting.
3. If the player is embedded, render the inline player inside the current detail view.
4. If the player is external, hand the same payload to `PlayerService` for MPV/VLC playback.

The detail or collection/search host owns inline state. `PlayerService` is not
an owner of embedded UI playback state.

After a successful external episode launch, the detail host immediately
persists that episode as the latest playback-position entry, preserving an
existing resume offset or using zero for a newly opened episode. MPV/VLC
position telemetry overwrites this launch marker when available. This keeps the
last-watched season and episode correct even when an external player's progress
interface is unavailable; exact external timestamps remain best-effort.

## Forced External Launches From Detail Pages

The detail "…" menu's "Open in external player" sends the title to MPV/VLC
through `PortalPlayer.openExternalPlayback(playback, player)` whatever the
configured player is. The launch IPC cannot be cancelled, and until it
resolves the session is at most `launching` and may not have a closer yet.
Every detail host therefore keeps these rules:

- **One external player per owner.** Before launching, the host closes the
  external session the page owns: the session of the same title on the
  Stalker pages and the Xtream series page; the session it launched, else the
  one matching its movie, on the Xtream movie page. Sessions the page does not
  own are left alone. With instance reuse off, a second detached player would
  otherwise start beside the first. Stalker hosts use
  `replaceOwnedExternalSession` from
  `@iptvnator/portal/shared/util`; the Xtream pages use
  `closeRunningExternalSession` with the same outcome rules.
- **Unconfirmed teardown cancels the launch.** A live session without a
  closer, or a close that rejects, leaves the running player in place and
  nothing new launches.
- **Ownership is rechecked after every await.** Stream resolution, the close
  and the launch IPC can each outlive the page or be superseded by a newer
  start. A stale step stops without reporting, and a launch that resolves
  stale closes the session it just opened.
- **No second player while a launch settles.** A repeat of the same launch is
  ignored, or its control stays disabled. Movie pages refuse or disable every
  other start of that title until the launch settles. Series pages hold the
  latest episode choice and, once the launch settled, replace the player it
  opened, only while that series is still on screen.
- **Pending starts are owner-scoped.** A start still resolving holds the
  actions of its own title only: another title shown by the reused page is
  not blocked by it. Movie hosts track starts with
  `createPendingPlaybackStart` (`@iptvnator/portal/shared/util`): only the
  latest start may clear the flag, and `isPendingFor(owner)` answers for one
  owner. The Stalker movie hosts, whose starts wait on a portal round trip,
  also `retire(owner)` when the selection leaves it, so a start that never
  settles does not keep the flag set on a return to the same title. A movie's
  "Reset progress" is scoped the same way.
- **Two gates are page-wide.** The Xtream movie page refuses Play, Start
  over, source switches and the menu launch while an external launch it made
  has not settled. A series page runs one watched or reset batch at a time,
  whichever series is shown; the Stalker page also holds episode starts until
  that batch settles.

Owner keys and queueing are provider contracts:

| Host | Contract |
| --- | --- |
| Xtream series | [Forced external launches from detail pages](./xtream-portal-compatibility.md#forced-external-launches-from-detail-pages) |
| Xtream movie | [Menu launch and reset follow the primary button](./vod-multi-source.md#menu-launch-and-reset-follow-the-primary-button) |
| Stalker series and movies | [Forced External Launches](./stalker-portal.md#forced-external-launches) |

## Series Quick Start CTA

Xtream and Stalker series detail views share the quick-start decision helper in
`libs/portal/shared/util/src/lib/series-quick-start.ts`, built on
`getSeriesNextUp` (`series-next-up.ts`), which the dashboard's Continue
Watching rail also follows. The helper flattens the loaded season/episode map,
sorts seasons and episodes in natural order, and returns the hero CTA state.

Current contract:

- the CTA shows the action label plus a compact episode target such as
  `S01E02 · Episode title`
- if the newest activity is an episode left unfinished, resume it with its
  saved offset (recency reads SQLite `updated_at`, UTC without a zone, as UTC;
  both hosts date the rows they write themselves with
  `stampPlaybackPositionNow`, so the episode just played ranks newest)
- if the newest episode entry is a successful external-player launch marker
  with no meaningful progress yet, target it with `Play episode N` instead of
  falling back to the first episode
- otherwise play the first unwatched episode after the episode watched last,
  as Plex's On Deck and Jellyfin's Next Up do: an earlier episode skipped or
  left unfinished is passed over, and a next episode started before resumes
- extras (season 0) stand apart when the series has other seasons: they never
  come next, are never resumed from here (not even one left unfinished) and
  never keep the series from completing; after only extras were played the
  CTA plays the first episode of the run. A series filed under season 0 alone
  has them as its run
- if watched episodes end at a season boundary, play the first episode of the
  next loaded season
- when no unwatched episode follows the one watched last, offer the first one
  skipped before it (never an extra); with none left, render a disabled
  completed state
- with nothing played yet, play the first episode of the run in season order

The click path must continue through each detail host's normal episode playback
method so recent-item updates, inline/external player selection, resume offsets,
and playback-position saving keep the same behavior as manual episode clicks.

## Series Inline Episode Continuation

Xtream and Stalker series detail views own current-episode state and pass a
`SeriesPlaybackNavigation` payload through `PortalInlinePlayerComponent` and
`WebPlayerViewComponent` to the active embedded player.

Current contract:

- Video.js, HTML5, ArtPlayer, and embedded MPV emit `playbackEnded` only for
  real media EOF/`ended` events.
- Teardown, replacement, manual close, player reload, idle state, and playback
  errors must not emit `playbackEnded`.
- Series previous/next controls render only when the series navigation payload is
  present. Movies, live streams, radio streams, and non-series VOD must not show
  those buttons.
- The shared navigation payload contains `canPrevious`, `canNext`, and
  `autoplayEnabled`. Player controls disable previous on the first episode and
  next on the last episode of the current season.
- Settings → Playback → Automatically play the next episode controls inline
  series autoplay for Xtream and Stalker. The setting defaults to on for new
  and existing profiles. On `playbackEnded`, the portal detail host advances
  when autoplay is enabled and `canNext` is true for the current season.
  The manual Previous and Next actions are available with either setting.
- Autoplay and Next never cross season boundaries or lazy-load another season.
  Quick start remains the flow that may choose an episode from another loaded or
  newly loaded season before playback begins.
- Previous switches directly to the previous episode in the current season. It
  does not implement a restart-threshold behavior.

## Codec And Container Diagnostics

The shared `WebPlayerViewComponent` is the central browser-player viewport for
M3U, Xtream, and Stalker inline playback, including live streams opened from
favorites and recently viewed collections.

The mounted engine resolves in a fixed order: temporary recovery override →
the silent-audio notice's per-video Embedded MPV choice → host
`playerOverride` input → the saved player read from the live
`SettingsStore` signal (Video.js as the last-resort default). The saved player
is deliberately NOT a mount-time storage snapshot: persisting a different
player — from the settings page or the command palette — re-applies to every
mounted `WebPlayerViewComponent` in place as a new playback application, and a
first mount reads the already-loaded store value so the default engine never
flashes before the saved one. Hosts that pass no `playerOverride` (the Xtream
and Stalker live layouts, the portal inline detail player) rely on this live
tracking. A saved switch to managed MPV/VLC is the one exception
(`resolveRenderableWebPlayer`): the viewport can neither render nor launch an
external player, so the mounted engine is retained and the external choice
applies when the host starts the next playback.

Video.js, HTML5, and ArtPlayer
report native media errors, hls.js errors, Video.js/VHS errors, Shaka errors,
mpegts.js errors, and HLS manifest codec metadata into the DOM-free classifiers
exported by `@iptvnator/playback/util`.

The canonical recovery flow is:

```text
engine public error
  -> sanitized PlaybackDiagnostic (@iptvnator/playback/util)
  -> recommendPlaybackRecovery(context)
  -> ranked maximum-three action model
  -> WebPlayerView session-local user action
```

Engine adapters own public-event collection and sanitation. The playback
utility owns diagnostic contracts, evidence classification, source/engine
mapping, capability contracts, and the pure recommendation policy.
`WebPlayerViewComponent` owns only the current session state and execution of a
user-selected action. Diagnostic producers do not decide which player to show,
and the recommendation policy does not inspect Angular, the DOM, settings,
storage, or Electron globals.

The diagnostics remain client-only:

- no ffprobe or server-side probing
- no extra manifest fetch beyond the active player
- no automatic failover to an external player
- no embedded MPV diagnostics

Supported diagnostic codes are:

- `unsupported-container`
- `unsupported-codec`
- `media-decode-error`
- `network-error`
- `browser-access-error`
- `drm-or-encryption`
- `unknown-playback-error`

Native `MediaError` code 4 alone is not codec evidence. A source with a known
browser-incompatible container remains `unsupported-container`; otherwise, a
code 4 error without stronger evidence is `unknown-playback-error`. An explicit
Video.js HTTP error is `network-error` and shows its status. Because an HTTP
status is server/network evidence rather than decoding evidence, external
decoding is not presented as a likely fix.

Video.js `8.24.0`, the default web player, runs HTTP streaming through bundled
VHS `3.17.5`. Its terminal `Player#error` crosses a separate allowlisted
boundary built only from the public Video.js `MediaError` code/status,
`metadata.errorType`, and the documented `player.tech().vhs` runtime property.
The engine type must exactly match an installed `videojs.Error` value;
unrecognized values remain unknown. Exact network identifiers, HTTP 4xx/5xx
status, and standard network code 2 produce `network-error`; exact
`streamingfailedtodecryptsegment` or standard encrypted code 5 produce
`drm-or-encryption`. A generic VHS code 3 remains
`unknown-playback-error` because VHS also assigns code 3 to terminal internal
objects and strings that do not establish a decode cause. Non-VHS native code
3 keeps its standard media-decode meaning.

VHS stage evidence is derived only where the public engine identifier names
the operation: HLS playlist parsing is `playlist`, DASH manifest parsing is
`manifest`, and select/decrypt/transmux/append segment errors are `segment`;
everything else is `unknown`. In particular, IPTVnator does not read internal
`requestType` values to guess manifest, playlist, segment, or key stages. VHS
handles retries, rendition exclusions/re-inclusions, segment timeout recovery,
and request aborts before a final player error; IPTVnator observes only the
public terminal event and does not subscribe to undocumented recovery events
or private loaders.

Video.js/VHS error messages, request or response URLs, headers, xhr objects,
response text/bodies, credentials, request types, and arbitrary metadata are
neither retained nor rendered. Technical details contain only the sanitized
stage, exact/unknown engine type, standard/unknown media error code, terminal
disposition, and validated HTTP status. The active playback URL remains
available only through the pre-existing playback metadata used by Retry, Copy
URL, and explicit external-player actions; it is never copied from VHS error
metadata.

HLS.js errors cross the `@iptvnator/playback/util/hls-diagnostics` entry point
before HTML5 or ArtPlayer can emit a diagnostic. The shared playback utility
stays independent of the hls.js runtime. The sanitizer retains only allowlisted
engine `type` and `details` identifiers, the final fatal/recoverable disposition,
a stage derived from exact details (`manifest`, `level`, `segment`, `key`, `media`, or
`unknown`), a structured failure kind, and a validated `response.code`.
Recoverable events return no terminal diagnostic. Exact codec, decrypt/key
system, network/timeout/HTTP, and media/mux evidence select the corresponding
diagnostic; insufficient evidence stays `unknown-playback-error`.

HLS.js does not expose a reliable structured CORS, mixed-content, CSP, or
private-network-access cause. Status zero and generic fetch failures therefore
remain network/unknown evidence instead of becoming browser-access guesses.
Error URLs, request context and headers, loader/network objects, response
URL/text/body, error messages, reasons, and arbitrary provider payloads are
neither retained nor rendered. Technical details show only the sanitized stage,
failure, engine type/details, disposition, and HTTP status. The active playback
URL remains available to the pre-existing retry, copy, and explicit
external-player workflows; it is not copied from the HLS error payload into
the evidence or technical details. HLS startup development logs are event-only:
they do not include provider-supplied channel names or source URLs.

Shaka Player `5.3.8` errors cross a separate structured boundary before the
HTML5 or ArtPlayer DASH session emits a diagnostic. Version-locked tests assert
the installed Shaka version plus the public `Severity`, `Category`, and selected
online-playback `Code` values used by the boundary. Evidence retains only
validated severity/category/code, the lifecycle disposition, an exact
code-derived stage and failure kind, and a validated HTTP status. A direct
`Network.BAD_HTTP_STATUS` may expose `data[1]` as the status; the same status is
accepted from the documented nested networking error for
`Drm.LICENSE_REQUEST_FAILED` and
`Drm.SERVER_CERTIFICATE_REQUEST_FAILED`. For direct network errors, the
public request type also identifies the stage: `BAD_HTTP_STATUS.data[4]`,
`HTTP_ERROR.data[2]`, or `TIMEOUT.data[1]`. Only MANIFEST, SEGMENT and LICENSE
are mapped, with their numeric values checked against the installed Shaka
contract. Other types and malformed slots remain unknown; request URLs, bodies
and headers are never inspected to guess the stage.

A recoverable Shaka `error` event does not become a terminal playback
diagnostic because the engine continues its retry/recovery lifecycle. A
critical event is terminal. A rejected `Player.load()` is also terminal even
when its last networking error still carries recoverable severity, because the
load lifecycle has ended; the structured evidence preserves both facts as
`severity=recoverable` and `disposition=terminal`. Unknown event severity does
not prove terminal failure and is ignored. Exact public code/category pairs may
classify network, DRM/encryption, manifest/parsing, or media/decode failures.
Ambiguous evidence stays `unknown-playback-error`: in particular, the Manifest
category alone is not container incompatibility, and Shaka messages never infer
CORS, codec, DRM, container, or stage. The public critical
`STREAMING_ENGINE_STARTUP_INVALID_STATE` code remains exact evidence while its
stage and failure stay unknown because the code does not identify a user-facing
media cause. Public DASH text-parser codes are also retained exactly; their
`TEXT` category proves the parser subsystem, but not a safe manifest, segment,
or media cause, so stage and failure remain unknown.

A failed public `Player.isBrowserSupported()` preflight is not a Shaka error
and therefore retains fully unknown technical evidence instead of being
mislabelled as an unsupported container. The app adds only the exact,
enumerated `PlaybackRuntimeSupport.ShakaBrowserUnsupported` marker to that
otherwise unknown diagnostic. This Shaka/DASH runtime-preflight marker is the
sole unknown-code exception that can rank configured MPV/VLC actions, and only
for clear, externally transferable DASH in a managed-external runtime. Generic
unknown diagnostics remain Retry/alternative-source only. PWA capability and
KODIPROP DRM suppress the external actions because those players are absent or
the launch contract cannot transfer the key configuration.

Shaka messages, URLs, headers, request/response bodies, credentials,
license/key payloads, and arbitrary `error.data` objects are neither retained
nor rendered. Structured error details show only sanitized stage, failure, severity,
category, code, disposition, and optional HTTP status. Unsupported playlist
DRM uses a fixed safe description rather than echoing provider license
configuration. A recognized configured license type can add only its
allowlisted display name.

`network-error` is reserved for provider/network loading failures. Engines that expose concrete browser security evidence, such as CORS, mixed content, Content Security Policy, or private-network-access blocks, use `browser-access-error` so the UI can explain that the browser player was blocked before playback reached decoding.

mpegts.js `1.8.2` errors cross one shared structured boundary before the HTML5,
Video.js, or ArtPlayer owner emits a diagnostic. Version-locked tests compare
the installed public `ErrorTypes` and `ErrorDetails` exports with the accepted
contract. Evidence retains only an exact type/detail pair, terminal
disposition, a pair-derived stage and failure, and a validated HTTP 4xx/5xx
status from the top-level `info.code` slot of
`NetworkError + HttpStatusCodeInvalid`.

Exact public pairs classify HTTP/timeout/exception as network failures,
`FormatUnsupported` as an unsupported container, `CodecUnsupported` as an
unsupported codec, and `FormatError`/`MediaMSEError` as media failures.
`UnrecoverableEarlyEof` remains a `media-decode-error` that may rank a distinct
engine or external player:
mpegts.js has already exhausted its internal finite-source early-EOF recovery,
and another demuxer may tolerate the truncated transport stream. Mismatched or
unknown pairs fail closed to `unknown-playback-error`.

Arbitrary `info`, messages, URLs, headers, bodies, credentials, and provider
objects are neither retained nor rendered. A generic `Exception` does not
prove CORS, mixed content, CSP, or private-network access, so mpegts.js no
longer creates `browser-access-error` from message text. HTTP and other network
failures do not claim an external decoder will fix the provider response;
container, codec, truncated-stream, format, and MediaSource failures retain
evidence that can rank an explicit MPV/VLC action when the payload and runtime
permit it.

The diagnostic surface covers the inline player viewport when playback fails,
with a compact warning badge, one primary recommendation, at most two secondary
recommendations, and always-available Copy URL and Technical details utilities.
An alternative-source recommendation consumes one of those three slots even
when its bounded source list renders several rows. Technical details contain
the diagnostic code, reporting player/source, detected container/MIME,
video/audio codecs, native browser error fields, and sanitized structured
Video.js/VHS, HLS, Shaka, and mpegts.js evidence. HLS manifest codec metadata
also drives a concise browser-support hint for codecs that Chromium/Electron
commonly cannot decode inline, such as HEVC, AC-3, E-AC-3, DTS, and MPEG-2
video.

The panel's host is a size container over the player, so its spacing, its
narrow-width rules and a compact layout for players up to 560px tall all
follow the player box rather than the window. The M3U inline player above its
EPG panel is about 400px tall in a 720px window; there the whole surface fits,
including each card's hint and status lines and the utilities. A shorter
player scrolls the surface from its top. Card labels wrap instead of being
ellipsized, because translated actions are wider than a card column.
`apps/electron-backend-e2e/src/playback-diagnostic-layout.e2e.ts` writes every
locale's card labels and status line into the cards and fails on any
truncated label or clipped content.

URL extension metadata is filtered before diagnostics and player selection use it. Web script extensions such as `.php` are not shown as stream containers; explicit media query metadata such as `extension=ts` or `format=m3u8` is preferred when present.

The HTML5 player and ArtPlayer choose their source engine from one URL rule,
`resolvePlaybackUrlSourceKind()` in `@iptvnator/playback/util`, which maps the
normalized media extension to `dash` (`mpd`), `hls` (`m3u8`/`m3u`), `mpegts`
(`ts`, `m2ts`, and extension-less proxy/script URLs) or `native` (every other
container: `mkv`, `webm`, `mp4`, `avi`, `mov`, `m4v`, audio files). hls.js
therefore only ever receives HLS manifests; it used to be handed every
unlisted container and raised a manifest error over media Chromium plays by
itself. ArtPlayer serves the `native` kind through a single
`ART_PLAYER_NATIVE_SOURCE_TYPE` custom type so `ArtPlayerSourceSession` keeps
owning engine teardown and controls binding; the HTML5 player appends one
`<source>` whose `video/mp4` MIME hint is set only for MP4-family files, since
a hint the browser's `canPlayType()` rejects makes it skip the source
(`resolveNativeSourceMimeType()`).

MKV sources are attempted through Chromium's native Matroska path. Video.js
receives `video/matroska` for `.mkv` URLs and explicit query metadata such as
`extension=mkv` or `container=mkv`. This is container support rather than a
universal codec guarantee: native source or decode failures still produce a
diagnostic whose ranked actions may include MPV/VLC.

Portal VOD and episode payloads with `contentInfo` are treated as non-live by the inline players unless `isLive` is explicitly set. If Chromium leaves the underlying MediaSource duration at `Infinity` for a finite TS VOD, the Video.js wrapper normalizes its UI duration from the finite `seekable` or `buffered` range. Embedded MPV uses the same live decision rule and shows an unknown duration placeholder for VOD/episode snapshots until MPV reports a finite duration. This removes the misleading `LIVE` control state without changing stream decoding, diagnostics, or external fallback behavior.

### Source metadata in diagnostics

The existing technical-details list has localized failure-stage and declared-DRM
rows. Unknown stages are omitted from the dedicated row and remain visible as
`unknown` in raw structured details. These rows do not change the original
failure classification or recovery ranking.

`ShakaManifestMetadata` observes the active Shaka networking engine's existing
MANIFEST responses through a public response filter. It reads only DASH
`AdaptationSet`/`Representation` codec attributes and `ContentProtection`
scheme IDs, before licensing can fail. Inspection is bounded to 2 MiB and
bounded element/codec counts. Non-DASH, malformed, DTD-bearing and oversized
XML is ignored; the response is never changed, and an inspection failure never
fails playback. No internal Shaka manifest API or extra fetch is used.

Only known Widevine, PlayReady, ClearKey and FairPlay identifiers are retained.
Generic CENC/common PSSH does not prove a particular DRM system. Configuration
may also supply a known system name, including ClearKey; these are source facts,
not proof that EME initialized or that a license is usable. No manifest body,
key ID, key, license URL, header or arbitrary provider string enters the added
metadata. Each observer belongs to one engine, unregisters on teardown and
ignores late callbacks; switching channels cannot reuse the previous evidence.

Fatal HLS errors retain the current hls.js level codec metadata, Video.js reads
its current VHS representations, and MPEG-TS errors read the current engine's
`mediaInfo`. DASH lists the advertised manifest codecs, which may include
alternative renditions, rather than claiming they were successfully decoded.
All added codec values pass a bounded identifier allowlist. An unrecognized or
unavailable codec is omitted. Metadata does not itself trigger a failure or
prove that a browser supports a codec.

### Evidence-backed summaries and support reports

The shared diagnostic panel refines its description only from owned evidence:
`drm-configuration-unsupported` marks an app-rejected DRM configuration; Shaka
6001 means the requested DRM configuration is unavailable (including denied
permission or unsupported features, not proof that a particular CDM is absent).
Shaka 6007, 6008 and 6012 distinguish license acquisition failure, a rejected
license response and missing license-server configuration. An owned license
network request also identifies acquisition failure. Confirmed segment requests
with HTTP 401/403 report access refusal, without asserting token expiry. Source
DRM names and arbitrary messages never select these explanations. Existing
classification, recovery ranking and generic descriptions remain the fallback.

**Copy diagnostics** writes a versioned JSON report to the local clipboard on
explicit activation. The report allowlists app version, coarse OS/runtime,
player/engine, diagnostic and numeric error codes, stage, HTTP status, container,
codec identifiers and declared DRM names. Unknown values are omitted or marked
unknown. It never serializes the diagnostic object, raw user agent, URL, title,
provider message, headers, credentials, key IDs or licenses. It issues no network
request and sends nothing to support automatically. The independent **Copy URL**
action still copies the original stream URL and may include access credentials.
Copy success/failure is announced accessibly; changing diagnostics refreshes the
report and clears the prior result. The report contains source facts, not proof
that a license, codec or stream is playable.

### Silent audio notice

Chromium has no AC-3, E-AC-3 or DTS decoder, and for native files (MKV, MP4)
it drops such a track without an error: the picture plays and the sound is
missing. That is not a terminal failure, so it gets no diagnostic and no
overlay. `AudioDecodeNoticeDirective` (`appAudioDecodeNotice` on the Video.js,
HTML5 and ArtPlayer engines in `WebPlayerViewComponent`) samples the engine's
`<video>` once a second through `AudioDecodeWatch` and reads Chromium's
`webkitAudioDecodedByteCount` / `webkitVideoDecodedByteCount`. The pure
`evaluateAudioDecode()` in `@iptvnator/playback/util` reports missing audio
after four seconds of advancing playback (paused time and seek jumps do not
count) in which video bytes were decoded and not a single audio byte was.

- One verdict per source: `currentSrc` identifies it, so a channel change on
  the same element starts over, and a decoded audio byte settles it silently.
- The counters keep counting on a muted element or at volume zero, so the
  check reports decoding, not audibility; it never reads the volume.
- A source with no audio track at all is indistinguishable from an
  undecodable one. The message is therefore conditional ("if this video
  should have sound").
- Browsers without the counters (Firefox, Safari) stop the watch on the first
  sample. Embedded MPV, external players and the Android TV native path are
  not watched.

The notice is an info toast from `NotificationService`. It is sticky and
offers **Switch to Embedded MPV** only when three things hold:
`RuntimeCapabilitiesService.supportsEmbeddedMpv`, a `supported` answer from
`getEmbeddedMpvSupport()`, and `WebPlayerEmbeddedMpvMove.canMove()` for the
view's playback. The last one fails for DASH and DRM sources, which hosts keep
on Shaka engines, and while a host's `playerOverride` pins a player other
than the saved one.
The action switches this video only and leaves the saved `player` setting
untouched: `WebPlayerEmbeddedMpvMove.selected` names Embedded MPV, which the
view's engine choice reads ahead of the host `playerOverride`, until the
playback session key changes (the next video, or a return to this one later)
or the user saves a different player. In the same turn it clears a recovery
switch's temporary player, so the mounted view swaps straight to Embedded
MPV. A VOD continues from the engine's current time: the move hands that
position to Embedded MPV as the `startTime` of this exact playback object,
for the one Embedded MPV run the move starts. A later source never inherits
it, and once the view has left Embedded MPV again a return through the
settings starts like any other run; live playback starts at the live edge.
Otherwise the toast suggests MPV or VLC and has no action; it shows in
fullscreen too, since the app's `FullscreenOverlayContainer` hosts overlays.
The toast is tied to its source through the `signal` notification option: a
source change on the element or the engine's teardown aborts it, which
dismisses the toast and disarms its action, so a later channel never shows a
stale notice. The signal is checked again after the snack-bar chunk loads, so
a notice aborted during that load never opens.
`apps/web-e2e/src/web-player-audio-decode.e2e.ts` plays VP9 fixtures with
E-AC-3 and with Opus audio and checks that only the first raises the notice.

## HEVC In HLS Segments

VHS repackages MPEG-TS segments with mux.js, which knows only H.264 video. It
drops an HEVC track without an error, so Video.js would play the sound under a
black picture (#2601). hls.js and mpegts.js repackage HEVC, and VHS plays it
from fMP4 segments, so only HLS with MPEG-TS segments in Video.js is affected.

`watchVjsHevcSegments` reads the program map of the segments VHS downloads
(`readMpegTsVideoCodec`, no extra request) and stops at the first one that
names a video codec. For HEVC without H.264, `WebPlayerRecoveryActions.switchToHlsJs`
continues the playback in the HTML5 player as a recovery switch does: the
saved player stays, the switch ends with the playback session key, and a
single-use link is renewed first. Video.js counts as attempted, so a later
hls.js failure does not offer it back, and once HTML5 has been attempted there
is no further automatic switch. On a machine without an HEVC decoder hls.js
fails and the diagnostic panel replaces the black picture. Segments encrypted
as a whole (AES-128) cannot be read this way and keep the old behavior.
`apps/web-e2e/src/videojs-hevc-hls.e2e.ts` covers the switch.

## Recovery Recommendation Policy

Recommendations change playback paths only when structured evidence supports
that conclusion. A different skin over the same engine family is not a distinct
recovery target.

| Source path                              | Active engine family            | Distinct built-in recommendation |
| ---------------------------------------- | ------------------------------- | -------------------------------- |
| HLS in Video.js                          | Video.js/VHS                    | HTML5 through hls.js             |
| HLS in HTML5 or ArtPlayer                | hls.js                          | Video.js/VHS                     |
| MPEG-TS in any web player                | shared mpegts.js                | None                             |
| DASH in HTML5 or ArtPlayer               | Shaka                           | None                             |
| DASH in Video.js                         | unsupported recommendation path | None                             |
| Native media/container in any web player | browser native-media            | None                             |

HTML5 is the canonical hls.js alternative to Video.js/VHS; ArtPlayer is not a
second independent hls.js choice. MPEG-TS, DASH/Shaka, and native media never
offer a same-family built-in alternative. Unknown source or engine-family facts
also suppress built-in recommendations.

The pure policy builds the following order, filters the current, unavailable,
incompatible, and already attempted inline targets, and then returns at most
three actions. It projects attempted inline target IDs through the validated
canonical source/target capability matrix and filters every engine family that
has already been attempted. HTML5 and ArtPlayer therefore cannot be offered as
separate hls.js recovery attempts. External MPV/VLC attempts remain eligible;
the view reranks them by per-target attempt count instead of removing them. The
first surviving action is primary and later actions are secondary.

| Sanitized evidence                        | Candidate order                                              |
| ----------------------------------------- | ------------------------------------------------------------ |
| HTTP, timeout, or generic network failure | Retry -> Alternative source                                  |
| Generic unknown playback error            | Retry -> Alternative source                                  |
| Exact Shaka browser-unsupported preflight | MPV -> VLC -> Alternative source                             |
| Browser access/CORS/CSP-class failure     | MPV -> VLC -> Alternative source                             |
| Unsupported codec or container            | MPV -> VLC -> Alternative source                             |
| Media/decode/engine processing failure    | Distinct built-in family -> MPV -> VLC -> Alternative source |
| DRM/encryption failure                    | Compatible built-in path -> Alternative source -> MPV -> VLC |

Network and generic unknown evidence fail closed: they never claim that
changing a decoder will repair the provider response. The exact app-owned
Shaka browser-unsupported runtime-preflight marker above is the only
unknown-code exception. Contradictory or incomplete capability facts fail
closed to Retry and an available alternative source.
External targets require both managed external-player support and a transferable
payload. PWA builds therefore never rank MPV/VLC. Any ClearKey/KODIPROP DRM
payload is non-transferable and suppresses both external targets; the policy
does not infer transferability from a message or URL. Eligible Electron portal
fallback requests keep using the original `ResolvedPortalPlayback`, so the
existing host path can forward its required headers and playback metadata.

## Cross-Origin Retry For Redirected Movies

Some providers answer every request for a movie with a redirect to a different
delivery host. A renderer loaded from `file://` sends each new byte range to
the provider again, and Chromium does not join ranges from two origins in a
media element without CORS: a seek, a resume or the next range ends in
`MediaError` code 2, or code 4 before the first frame. With
`crossorigin="anonymous"` Chromium stays on the first delivery host.

`WebPlayerCrossOriginRetry` therefore restarts a failed movie or episode once
with that attribute, in the same engine and from the failed position, before
any diagnostic is shown. The first attempt never uses it, because a host
without CORS headers would stop playing. The retry runs after engine sniffing
and applies per playback session, stream URL and engine. It covers native
containers only and skips live streams, DRM, single-use links, decode errors
and HTTP errors. It needs the Electron request scope, which adds a missing CORS
header to the selected URL and its redirects (see
[Electron security](electron-security.md#playback-cors-compatibility)); the PWA
keeps its previous behavior. A delivery host that sends no CORS header of its
own can still fail on later ranges, and then the diagnostic appears.

**Start over** in the player header restarts a movie or episode from zero, also
from the error screen. Web engines are remounted with a zero resume point.
Embedded MPV seeks while it plays or is paused and reloads the file from zero
otherwise, because a failed session cannot seek. The first played position
after a restart is sent as a `checkpoint`, so progress writers still waiting for
the old resume point save it.

## Recovery Session Lifecycle And Privacy

Each mounted `WebPlayerViewComponent` owns one in-memory recovery session for
its required `playbackSessionKey`. Retry and an alternative source for the same
logical content keep the key and attempted-target set. A different channel,
movie, or exact episode changes the key and synchronously clears the diagnostic,
attempts, temporary player override, and handoff position. Destroying the
component also ends the session; the same key in a later component is a new
session. Applying a different source under the same key, including another
catch-up programme, clears only the VOD handoff position; attempts and the
temporary player override remain available for the recovery session.

The HTML5 player can receive a native `playing` event before Chromium
decodes any video (#1959). When a video has dimensions, time is zero and
the browser reports zero frames, the player keeps the one-time format
retry available until it sees a frame or progress. A decode error before
then can still trigger the existing response check, for example when a
`.htm` URL serves HLS. Audio-only streams and MediaSource playback keep
their existing start signal.

On a terminal failure, the current binding is accepted only when both its
generation and inline target still match. The current target becomes attempted,
the sanitized diagnostic is stored, and recommendations are reranked. The
`PlaybackBinding` contains exactly `{ generation, target }`. Changes to the
playback URL, headers, DRM, live/VOD mode, target, or reload generation are
instead correlated with a fieldless opaque `Symbol` application token. Source
applications also advance a second fieldless source-revision `Symbol` that
resets the VOD handoff position; target-only switches and Retry leave that
revision stable. None of these ownership objects embed source material, and
recovery ownership state never stores URLs, headers, DRM keys, error payloads,
or credentials. Each rendered web or Embedded MPV application captures the
nullable binding, both opaque tokens, and its live/VOD flag. A time update can
change the resume position only while that exact capture still owns the current
application, so a replaced source cannot repopulate cleared handoff state.

A separate fieldless intent token invalidates on each new source, target, or
reload intent. The application effect synchronizes the content session before
tracking that intent, so clearing a temporary player override is incorporated
into one application instead of scheduling a duplicate Electron header handoff.
Each application start clears both the diagnostic owner and backing signal,
making the prior diagnostic neither retained nor actionable before asynchronous
header setup completes. False or rejected current handoffs leave it clear, and
a stale success, false result, or rejection cannot erase a newer owned
diagnostic or mutate the newer application state.

Selecting a built-in recommendation records the target, immediately detaches
the diagnostic, and installs a temporary local override ahead of the host
override and saved player setting. The new engine receives the latest finite
VOD position as a best-effort resume point; live playback starts at the live
edge. Retry reloads the active target without clearing attempts. Selecting MPV
or VLC records the external target before emitting the existing fallback
request. Both external actions remain mounted while their per-target state
moves through `launching`, `started`, `playing`, or `error`; an attempted idle
target becomes an explicit reopen action and a failed target becomes Try again.
Only an exact correlated Electron `playing` session update earns the Playing
label. A single external launch handshake owns the session: duplicate actions
are ignored, other external actions wait, and an existing live external session
must close before a different player can start. Play, Restart, and secondary
provider launch actions all observe the same local guard before Electron has
returned a session. Xtream VOD also records the diagnostic fallback's
route-scoped destination and pending generation before invoking MPV/VLC, so a
subsequent route cannot start a second detached player while the first launch
is being correlated. The source-owning host binds
its returned launch promise to the fieldless current intent, so only that exact
result supplies the initial session ID; a late result from a timed-out attempt
cannot take over a retry. Later global updates must match the exact ID. A
replacement does not launch until teardown of the exact spawned process is
confirmed, and the old target is settled synchronously before the new launch so
coalesced signal effects cannot preserve stale feedback. Teardown waits through
bounded graceful and forced-exit windows, and reusable MPV also bounds its IPC
quit command before entering those windows. If any stage cannot confirm exit,
close rejects and keeps the exact session live so a replacement cannot overlap
it. A process-wide teardown gate starts before any potentially slow teardown
preparation, including VLC position flush and a reused player's MPV IPC or VLC
RC quit command, and rejects both player launches until that exact child
reports exit; `ChildProcess.killed` is never treated as proof. Reuse connections
check the gate again before dispatching content commands.
If the gate vetoes the first MPV `loadfile`, the launch stops the exact idle
child before reporting the rejection and does not retry with a positional URL.
If an unrelated child is stopping, a rejected reuse restores its still-playing
owner in the dock.
If bounded teardown fails while a fresh launch IPC is pending, the IPC rejects and
the exact session becomes a closable error instead of remaining in Opening.
If a pre-content reuse failure has no still-live displaced session to restore,
the replacement error keeps its attached closer so Stop can retry teardown of
the orphaned reusable child. A terminal error without a closer is never
restorable.
A rejected close promise is cached only while that attempt is pending, so the
dock's Stop action can retry teardown of the same exact child after an
unconfirmed bounded attempt. Reusable children are mapped to the current
content session; a stale older closer becomes a no-op after MPV `loadfile` or
the VLC enqueue handoff remaps the process. Closing an already terminal session
is also idempotent: it returns the closed snapshot without invoking the saved
closer, and a later process error cannot revive it as a visible failure. Reused
MPV commands use the socket captured for their exact child, so a delayed close
cannot send `quit` to a replacement process through a newer global socket.
Every reused MPV command carries a `request_id` and waits, within the same 2 s
IPC bound, for mpv's matching newline-delimited reply; event lines and replies
to other requests on that connection are skipped. An error reply or a missing
reply fails the handoff exactly like a socket error: the reused child is torn
down and a fresh launch follows. `loadfile` marks the content as possibly
changed and moves ownership of the child to the attempted session from the
moment it is written, whatever mpv replies, and stops the previous session's
position poll there, including a read already awaiting mpv, so an exit or a
stale Stop for the previous session during
the reply wait settles the right session and no poll can save the new stream's
position under the old content; a child that exited while its reply was in
flight is returned as the session its exit handler settled, never reported as
opened and never replaced by a fresh launch under that terminal session.
A reused MPV `loadfile` carries the stream's start offset, title and optional
HTTP values as a native JSON options object after insertion index `-1`. MPV
does not copy these options into entries expanded from a plain M3U. The app
also applies each stream's HTTP options to the process for the duration of
the tune, before first loading the input over IPC. When a reuse needs different
HTTP values, the app stops the previous input and waits for MPV to go idle
before changing them. The Stop write transfers session ownership like a
`loadfile` write. The app reads the original value of each option before its
first override and restores that value when a new stream omits the option.
A positional fallback with HTTP flags is replaced on the next tune because
those original values are unavailable. The header list keeps MPV stringlist
comma escaping, and the options object preserves punctuation in titles.
MPV launches run one at a time. A reused launch waits for mpv's replies and a
failed one for its teardown and fallback spawn, so a launch that arrives
meanwhile, such as a quick channel switch, starts only once the previous one
has settled and acts on the player that one left behind; two launches never
act on the same child. Each launch begins its session at once, so the newest
launch is the active session; the renderer lets a `launching` update take the
dock only when that launch did not start before the current one, by the
session's `launchOrder` (which separates launches in the same millisecond) or
else its `startedAt`, so an older launch still settling cannot pull the dock
back. Only the newest queued launch
runs: an older
one that comes up while a newer one waits behind it settles closed without
reaching mpv or taking the dock. Stop on a launch still waiting in the queue
cancels it and every launch queued before it; on the newest queued launch it
also closes, through their own closers, the in-flight launch and the session
owning the stored player at that moment (read from the per-child mapping, which
a failed attempt hands back to the previous owner during its teardown), so
their exact-child, retry and settle rules apply. Because launches run one at a
time, nothing else acts on a reused child while an attempt is in flight, so
that attempt's own Stop always reaches its child until the attempt settles,
whatever the per-child mapping names (the previous owner before `loadfile` or
during a failed attempt's teardown, possibly closed already); after it settles,
ownership decides as before, except that a Stop of that attempt which could
not confirm the exit keeps the right to retry that exact child. These rules apply
and nothing starts playing after Stop. Those targets are fixed at the first
Stop, so a retried Stop never reaches a player started later, and a late Stop
for an older queued launch cancels only that launch. The cancelled launch
settles only once its own Stop has: if the exit cannot be confirmed it stays a
closable error, so Stop can be retried. App shutdown cancels the whole queue.
An MPV child launched separately from the app is stopped on shutdown if its
first media command has not been sent. A pending fallback also cancels on
shutdown, even if it was already waiting for the old child to exit. A detached
child already playing remains open. After a session receives Stop, late MPV
media events cannot confirm it.
The playback dock signals explicit Stop before native teardown so Xtream can
cancel renderer-side tunes waiting for that player. A detached player's Stop
does not cancel an inline tune. Automatic handoff closes do not send this signal.
Parental relock uses an exact session close. When the session is queued, this
cancels only that launch. The allowed in-flight launch can finish, and the
newest remaining queued tune can run. After
the queued launch starts, an exact close waits for its own closer instead of
invoking the queued Stop handler on another player. Cancelling the active
queue entry republishes the surviving session so the dock can still stop it.
An exact close before the first content command preserves the reused child's
previous owner and republishes it when it can still be stopped.
If fallback teardown has already started, the exact close waits for that same
child to exit before settling, even if no content command was sent.
Once a reused process accepts a replacement content command, its previous
session retires; the replacement alone reports the child's eventual exit.
Overlapping VLC replacements reserve their order at the first RC write, so an
older replacement stops sending commands and cannot restart the child on an
RC error, even if it still owns the child. With private control, the previous
session still owns the child while the app waits briefly for VLC to confirm it
stopped with no input. A refused or unverified clear falls back only after that
child exits. If the replacement is cancelled after sending clear, the previous
session stays closable and must verify its input again before reporting playback.
Legacy TCP control retires the previous owner at the first write.
If another child takes the reuse slot, the session that owns the first child
continues reading playback state from its RC port and can stop it by session
ID.
If the old child exits before that write and no newer launch took ownership,
the replacement starts a fresh child.
VLC's fallback launch without RC applies only while the original session
still owns that child. The fallback starts with no observed playback state.
A queued launch that finds the teardown gate closed, because the launch before
it could not confirm its child's exit, restores the session that still owns
that child, preferring the last launch that started (with reuse off its
detached child is not stored anywhere else); if that is not possible, it stays
a closable error so Stop can still tear the child down. Stopping the stored player, when reuse is disabled or
the app quits, cancels an in-flight reuse attempt: it dispatches no further
commands, never falls back to a fresh reusable player, also after waiting for
a failed child's exit, and settles its own session as closed once the child's
exit is confirmed, or as a closable error when it is not. No `seek` follows
`loadfile`: mpv rejects a seek before the file is loaded, so the resume offset
travels as the per-file `start` option. The `loadfile` reply only acknowledges
the command; a stream that later fails to open is reported through the reused
child's output and exit, not through the reply. Xtream guide requests observe
the corresponding MPV playlist entry for media load confirmation separately.
For streams without saved position metadata, MPV's socket and VLC's RC
connection report when playback becomes idle or stopped. The exact session
remains closable. Polling continues for the exact session so resuming in the
player updates the guide. VLC's greeting prompt is not a status reply; the
monitor reads both Lua RC and legacy Windows RC states.
If Stop is observed before a pending MPV content command or VLC enqueue command
is dispatched, that command is skipped. A source handoff also fails closed
while a live session has no closer (`canClose: false`); renderer Dismiss is not
accepted as process-teardown confirmation. That denial advances neither the
multi-source switch token nor the playback generation, so it cannot cancel the
sole launch already in flight.
VLC rechecks that gate immediately around every concrete spawn after
asynchronous port allocation or reuse fallback work. If a post-start VLC
fallback is blocked by the gate, the already-opened session transitions to
error instead of continuing to claim that the player started. If RC-port
allocation fails, reuse ownership is never claimed: the spawned VLC child
keeps its exact one-shot session closer so Stop still confirms its teardown.
During reusable-player handoff, a failure before the content command restores
the globally displaced renderer session—not the reusable process's prior
owner—through an exact `restoredFromSessionId` transition, but only while that
displaced replacement is still the active session.
After MPV `loadfile` or VLC `clear` has been dispatched, the attempted session
owns the possibly changed process and stays a closable error instead of
restoring stale content metadata. Such an error still participates in every
replacement close. Stop during an in-flight MPV or VLC reuse command, including
the teardown wait after a failed command and VLC's subsequent fallback
port-allocation wait, settles that exact close and cancels the fallback spawn.
If a partially applied reuse command is recovered by a fresh spawn, the
replacement owns the old child until teardown is confirmed. That child's
exit does not close the replacement session while recovery is in progress. A
during-start Stop also settles VLC's launch IPC when a spawn error reports
`close` without `exit`. The dock keeps Stop as the only global teardown action
while that exact closer remains live; safe Dismiss is available only after an
error becomes terminal and has no closer. If diagnostic ownership changes during close, the
unlaunched intent is cancelled without a false launch error; an exact stale
launch whose close fails keeps its credential-free owner for the next close
attempt. Route Play/Resume cancels older source resolution immediately but
captures the initiating playlist/VOD route before awaiting teardown; navigation
cancels that start. Accepting a diagnostic fallback cancels the same older
source resolution before opening MPV/VLC, and a fallback resolving on the new
route closes its exact returned session. The route commits its source badge and playback
evidence only after start succeeds. If the local
handshake timeout fires after Electron has supplied an exact session ID, the ID
stays correlated so a later `opened`, `playing`, or `error` update can reconcile
the action with the global dock.

The global external-playback dock uses the same Electron session status. It
shows Opening player with progress during launch, Player started for `opened`,
and Playing only for `playing`. An error with a live closer remains visible with
Stop until teardown is confirmed; an unclosable terminal error remains visible
until dismissed. The dock deliberately has no retry because it does not own the
original headers or credentials required to reconstruct a safe launch request.

No recommendation mutates `Settings.player` or another persisted setting.
Recovery recommendations never auto-switch a player or source and do not
replace the separate source-owner auto-failover feature. The narrow Xtream
live Auto format contract is separate: a source owner may supply one advertised
TS transport to the same web player on an initial terminal HTTP failure. It
never chooses another engine, and its pending callback waits for the old
transport's render teardown. See [Initial Auto HLS failure](./xtream-portal-compatibility.md#initial-auto-hls-failure)
for eligibility, session ownership and the external/Embedded MPV/VHS limits. Attempts, overrides,
resume handoff, and diagnostics are session-local: there is no persistent
history, cross-session learning, correlation, or telemetry.

Only allowlisted public engine evidence crosses the structured sanitizers.
Provider/engine messages, request and response objects, arbitrary `error.data`
or `info`, bodies, URLs copied from error payloads, headers, DRM material, and
credentials do not enter recommendation evidence or recovery ownership state.
The active playback URL remains available only through the pre-existing
playback metadata needed by Retry, Copy URL, and eligible explicit
external-player actions.

`PortalPlayer.openExternalPlayback(playback, player)` remains the forced
external launch API. It sends the resolved playback payload to MPV or VLC
regardless of the current saved player setting, so a recommendation never
mutates preferences.

## External Player Arguments

Electron settings expose optional MPV and VLC command-line argument fields only
when the corresponding external player is selected. The executable path remains a
path-only setting; extra flags are stored separately as `mpvPlayerArguments` and
`vlcPlayerArguments`.

Argument fields are line-oriented: one non-empty trimmed line becomes one argv
entry. IPTVnator prepends those custom entries before its stream-specific runtime
arguments. This avoids shell parsing, keeps paths with spaces safe, and preserves
existing settings for users who never configured extra arguments.

The arguments apply only when IPTVnator spawns a new external player process. If
MPV or VLC instance reuse is active and an existing process is reused, subsequent
streams are loaded through MPV IPC or VLC RC commands and new process arguments
are not re-applied until a fresh process starts.

A fresh MPV process also gets `--hwdec=auto-safe` (`external-mpv-hwdec.ts`),
because mpv's own default `hwdec=no` decodes in software: 100–330 mW more CPU
per HD stream on Apple Silicon. The user's choice wins, since the command line
would override the config file. IPTVnator adds nothing when:

- the custom arguments carry `--hwdec`, `--hwdec=…` or `--no-hwdec`;
- the `mpv.conf` mpv will read has a `hwdec`, `hwdec=…` or `no-hwdec` line.
  That is the one in the `--config-dir=…` directory when the arguments give
  one. Otherwise it is any of mpv's config locations: `MPV_HOME`,
  `XDG_CONFIG_HOME/mpv` or `~/.config/mpv`, `~/.mpv`, `/etc/mpv`; on Windows,
  `portable_config` beside `mpv.exe` and `%APPDATA%\mpv`;
- the config cannot be read: under Flatpak, where mpv runs with the host's
  config, or on Windows when a bare `mpv` is not found on `PATH`.

`--no-config` reads no `mpv.conf`, so the default applies. Any `hwdec` line
counts, a profile's included; `include`d files and configs under mpv's install
prefix are not read. Kill switch: `IPTVNATOR_DISABLE_EXTERNAL_MPV_HWDEC=1` keeps
mpv's default; remove it by 2027-03.

If a private VLC RC command would exceed the `oldrc` input buffer, IPTVnator
skips the queue commands and waits for the old process to exit before launching
the full input in a new process.

VLC enables its TCP RC interface when content metadata requires progress
tracking or instance reuse is enabled. On Windows, these managed RC launches
also append `--rc-quiet` after custom arguments to suppress VLC's DOS console
while retaining TCP control. macOS/Linux and launches without an allocated RC
port receive no automatic quiet flag. Both launch-error and exit-code-1 retries
remove the app-generated RC flags, including `--rc-quiet`; custom arguments
continue to be prepended unchanged.

## Electron External Player Ownership

External MPV/VLC integration is split across focused main-process modules:

- `apps/electron-backend/src/app/events/player.events.ts` registers IPC handlers
  and settings updates only.
- `apps/electron-backend/src/app/events/external-player-launch-context.ts`
  resolves Flatpak spawning, default executable paths, macOS `.app` bundles,
  custom argv merging, spawn specs, and reuse decisions.
- `apps/electron-backend/src/app/events/external-player-playback-request.ts`
  builds the effective playback request, including Stalker direct-stream fallback
  metadata and external-player request headers.
- `apps/electron-backend/src/app/events/external-player-runtime.ts` owns shared
  session tracking, trace logging, renderer notifications, playback-position
  forwarding, and user-facing start errors.
- `apps/electron-backend/src/app/events/mpv-session.service.ts` owns fresh MPV
  launches; `mpv-position-polling.ts` owns progress polling over the IPC socket
  and `mpv-output-errors.ts` the child's stdout/stderr error reporting;
  `mpv-reusable-process.ts` owns the tracked
  child, captured socket, remapping, retryable close, and reuse handoff;
  `mpv-ipc-command.ts` owns the bounded request/reply IPC command the reuse
  handoff and its quit use; `mpv-launch-queue.ts` runs MPV launches one at a
  time and owns queued-launch cancellation and Stop.
- `apps/electron-backend/src/app/events/vlc-session.service.ts` owns fresh VLC
  launches and progress polling; `vlc-reusable-process.ts` owns the tracked
  child, RC-port remapping, retryable close, and reuse handoff, while
  `vlc-rc.ts` owns bounded RC commands, parsing, and playback snapshots.

Keep player-specific reusable-process state in the focused MPV/VLC managers.
Shared spawn, request-header, session-registry, and notification helpers belong
in the `external-player-*` modules so IPC registration stays small and
reviewable.

MPV and VLC progress polling belong to the current playback session. Delayed exit or
error events from an older child stop only that child's polling; an in-flight
poll also checks its generation before cleanup so it cannot stop its replacement.
VLC checks ownership after both the snapshot and stopped-state RC reads, before
updating the cached snapshot, forwarding progress, or closing the session.
Obsolete replies and failures cannot cancel the replacement's delayed start.

## Flatpak External Players

Flatpak cannot execute host-installed `mpv` or `vlc` binaries directly from the sandbox.

Current contract:

- Flatpak launches external players through `flatpak-spawn --host`.
- AppImage, deb/rpm, snap, macOS, and Windows keep the existing direct process spawn flow.
- VLC keeps the current external-session flow in Flatpak, including the RC port used for progress polling.
- MPV is intentionally reduced in Flatpak: the app does not reuse an existing MPV instance there and does not open the Unix socket bridge used for non-Flatpak progress polling.
- VLC instance reuse is also gated off in Flatpak. Outside Flatpak, "Reuse VLC
  instance" keeps a single tracked process. When it can use the existing control
  endpoint, the app switches media through RC. Xtream Live TV requires a private
  Unix endpoint for RC; when unavailable, the app waits for the previous process
  to exit before starting another. After a failed reuse attempt, a pending tune
  checks whether another tune has already installed a reusable child. Turning
  reuse off while a replacement is waiting for the previous child to exit
  cancels the replacement.
  It also stops the retained process when changing
  control modes, even if VLC already marked its media session closed. Raw output
  from Xtream Live TV launches is discarded because it can contain stream URLs.

Flatpak can open host-installed players without app-managed instance reuse.

## Typed Playback Payload

Shared playback payloads live in:

- `/Users/4gray/Code/iptvnator/libs/shared/interfaces/src/lib/portal-playback.interface.ts`

Types introduced:

- `PlayerContentInfo`
- `ResolvedPortalPlayback`

These provide a single shape for:

- `streamUrl`
- `title`
- optional thumbnail and resume start time
- playback-position metadata
- optional external-player headers and request metadata

## Xtream Behavior

Xtream detail views already own canonical routes, so they construct playback locally and decide inline vs external locally.

Behavior to preserve:

- resume/playback position continues saving from `timeUpdate`
- back navigation clears inline playback with the route
- favorites, recent, and search still route into canonical Xtream detail screens before playback

## Stalker Behavior

Stalker previously resolved playback and opened UI in the same method.

Current contract:

- `resolveVodPlayback(...)` returns a `ResolvedPortalPlayback`
- `createLinkToPlayVod(...)` remains as a compatibility API but collection,
  search, and canonical detail views use the resolver directly
- Stalker detail, collection, and search views decide inline vs external locally

This keeps:

- inline/store-state detail navigation intact
- series and VOD-as-series support intact
- external MPV/VLC launches unchanged

## Recently Viewed Confirmation

Selecting or resolving an item is not watching it. A channel, movie or series
becomes a recently viewed item — and with it the dashboard hero — only once
its stream has really played, so a stream that fails straight away never
reaches history.

- Writers do not persist on selection. They hand the write to
  `PlaybackHistoryGate` (`@iptvnator/playback/data-access`) with
  `defer(target, commit)`, where the target is what the playback will be
  known by: the host's `playbackSessionKey` (M3U) and/or stream URLs. The Stalker resolver defers
  by the resolved (possibly temporary) link; the persisted row still stores
  the portal `cmd`, never that link. Writers capture the item and its
  playlist when they defer, so navigating meanwhile cannot misfile it; an
  Xtream write confirmed after a switch to another playlist (only a slow
  MPV/VLC launch can) is saved to its own playlist without reloading the
  store's recent list, which belongs to the other playlist by then.
- Matching: a write deferred with a session key is confirmed only by that
  same key — the same URL in two playlists must not let playback in one
  (inline, or in MPV/VLC) record a failed attempt in the other. Writes
  without one (portal resolvers) match any confirmation of their stream URL.
  The global live tab defers with its own playlist-scoped session key, which
  also survives a switch to catch-up, when the row plays inline; a row that
  goes to MPV/VLC defers by URL, the only thing that launch confirms.
- `WebPlayerViewComponent` confirms its `playbackSessionKey`, `streamUrl`
  and `playback.streamUrl` once the owned engine's reported position has
  advanced by 2 seconds while playing (`PlaybackProgressConfirmation`).
  Engines report `playing` (not paused, not seeking) with each time update,
  so seeks of paused media do not count; neither do steps above 3 seconds
  (seeks, a resume jump, live-edge catch-up), stalls or backwards jumps. A
  report of a new stream never adds to the progress of the previous one; an
  engine or format swap of the same stream keeps its progress. The radio
  `AudioPlayerComponent` confirms the same way (with the host's session key
  when given).
- The gate subscribes to Electron external-player session updates and confirms
  the launch ID, where the caller has one, or the `streamUrl` of an `opened`
  or `playing` session once it verifies the
  requested media. Players without readiness support confirm on opening. A
  launch that ends before confirmation is not recorded. VLC reports an
  unobservable fallback only after its replacement process spawns. (Subscribing
  in the gate, which the first deferred write creates, keeps it off the initial bundle.) That
  confirmation carries no session key, so an "Open in MPV/VLC" recovery
  launch is also confirmed by the `WebPlayerViewComponent` that requested
  it, under its own session key, once the launch has opened. M3U keeps
  recording on selection when MPV/VLC is the configured player.
- A confirmation commits every write matching it, once. Unconfirmed writes
  are bounded (oldest dropped) and simply never commit. The global live tab
  moves a confirmed row to the top of an open Recently Viewed list even if
  another row was selected meanwhile.
- A committed write updates the source while the item keeps playing. Hosts
  must not hand the player a new but identical playback for it: the M3U
  host's `embeddedPlayback` also reads the playlist meta, so it is compared
  by value — a new object would remount the engine and restart the stream.

## Playback Position Saving

The old dialog path saved playback positions from inside the removed Xtream
player dialog.

The new contract is:

- inline detail hosts listen to `timeUpdate`
- every inline host (Xtream VOD and series, the Stalker catalog detail,
  `StalkerVodPlaybackController` and series view, second-stream slots) saves
  through the shared `createInlinePlaybackPositionWriter`
  (`@iptvnator/portal/shared/util`), which persists via existing
  playback-position infrastructure
- the writer throttles timeupdate writes to one per 15 s but never drops the
  newest position: it writes at once on a `playing: false` report (pause,
  seek), on `reset()` (the player closes or a new playback supersedes it) and
  on `pagehide`. A held position is written under its own media key; its
  `onSaved` local resume state follows a successful asynchronous save and is
  skipped after a profile change, a new playback or a different `ownerKey`.
  Identical paused reports share the pending save until acknowledgement, without
  advancing its publication sequence; a failed save can retry. A changed position,
  duration, playback or profile still receives its own save.
  A refused save is handled without publishing Resume; closing the same playback
  can still publish its acknowledged final row. Nothing is written before the resume latch reaches
  `startTime`. On app quit the `pagehide` write is best effort: nothing in
  the main process waits for it

This avoids coupling inline UI state to a global dialog.

## Future Migration Rule

If a non-detail surface needs embedded playback:

- give that surface a canonical inline host
- switch it to `ResolvedPortalPlayback`
- do not move portal-specific navigation into `PlayerService`

The preferred direction is view-owned inline playback, not a larger dialog manager.
