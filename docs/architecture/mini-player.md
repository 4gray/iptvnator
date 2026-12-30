# Mini player

Settings → Playback → Mini player controls whether a playing channel,
movie or episode continues in a floating window when the user leaves its
page. It defaults to on. Settings load the former `labs.miniPlayer` before
normalizing Labs. An explicit `miniPlayerEnabled` takes precedence, including
`false`. The next save persists the new field.

## How it works: stream hand-over

Every page player is an `app-web-player-view` that lives and dies with its
page. The workspace shell reuses the running frame-copy MPV session or
reopens the resolved stream with the web engine that played it.

1. `createMiniPlayerSource()` (`mini-player-source.ts`) runs inside every
   `app-web-player-view` (`WebPlayerPlaybackEvents`). While the view has a
   stream it tells `MiniPlayerService` so (`pageStreamOpened` /
   `pageStreamClosed`). It keeps the last position and the time of the last
   _playing_ report. A new application token invalidates reports from
   the old player, even when the URL stays the same. The source keeps the
   working descriptor after format recovery, including HLS to MPEG-TS.
2. When the view is destroyed and a playing report is younger than four
   seconds, it offers `{ playback, isLive, position, player }`. `player` is
   the engine the page played it with (HTML5 for an M3U DASH channel while
   Video.js is saved, or a recovery's choice); the window mounts the same
   one, and with the volume the page player stored.
3. `MiniPlayerService` (root, `mini-player.service.ts`) takes the offer only
   while a router navigation is in flight and the setting is on. On
   `NavigationEnd` to a different page it publishes `session()`, unless a
   page player has a stream by then.
4. The shell (`workspace-shell.component.html`) renders `<app-mini-player>`
   in a `@defer` block while `session()` is set. The window mounts its own
   `app-web-player-view` with the handed-over `ResolvedPortalPlayback`; a
   movie or an episode starts at the handed-over second, a channel at the
   live edge. Web engines can briefly buffer while reopening.
5. When a page player gets a stream, including radio, the service closes the window:
   one stream plays at a time, which also keeps single-connection providers
   working.

A temporary Stalker link belongs to its first connection. The portal player
captures the resolved command and episode number on the original selection.
A web handover can request a fresh link and headers in one `create_link`
without reloading a catalog or writing recent history. Only the renderer
holds that callback. A single-use link without a resolver cannot minimize on
web engines. The running frame-copy session needs no new connection.

The window's player is marked with the `MINI_PLAYER_HOST` token, so it never
offers itself.

On Electron, each web player has its own request header owner token.
The outgoing window can finish closing after the page has requested the
same stream URL. Only the current owner can release those headers, so the
page can start playback as soon as Electron acknowledges its request.

## Embedded MPV: the running session moves

With the frame-copy engine nothing is opened again. A session lives in the
main process and its picture is attached to a canvas by id, so a player can
give it up without ending it. `EmbeddedMpvSessionHandover`
(`embedded-mpv-player/embedded-mpv-session-handover.ts`, root) is the
registry; `EmbeddedMpvSessionController.startSession` is its only user:

- Page to window. `MiniPlayerService` calls `expectTakeover(true)` on
  `NavigationStart`. A page controller torn down meanwhile detaches its frame
  view and, when its session is playing and not recording, parks it instead
  of disposing it. The window's controller starts the same `streamUrl`,
  `claim`s the parked session, attaches its own canvas and syncs bounds:
  no `createEmbeddedMpvSession`, no `loadEmbeddedMpvPlayback`.
- Window to page. The window's controller registers its session with
  `hold`. When a page player opens the stream the window plays
  (`pageStreamOpened(streamUrl)`), the service calls `keepHeldFor`, so the
  window's teardown parks the session for the page. A page controller that
  starts before the window is gone takes it directly: `claim` makes the
  window let go (`letGo`) first.
- Nobody comes. A parked session ends after `EMBEDDED_MPV_PARK_MS`, at once
  when the hand-over is declined (`settle` without a window, a profile
  switch, the parental lock), and when another stream is claimed or started
  by a frame-copy controller. Closing the window ends its session
  immediately: only `keepHeldFor` keeps it.

The session is matched by `streamUrl` alone. A page that resolves a fresh
URL on return (expiring links) does not match and opens the stream as
before. The adopting player ignores `startTime`: the session is already at
the right second. Only confirmed frame-copy support permits a floating
MPV session. A page hand-over checks for the matching parked session
after teardown, avoiding a second support probe and a fallback reload.
A preview without a page checks the bridge and declines on probe failure.
The canvas moves with the DOM, so frame-copy observes size and display
scale changes and skips scroll events and position polling. Native-view
still follows position changes.

## Started from a list

`MiniPlayerPreviewService` (`@iptvnator/ui/playback/mini-player-preview`)
plays a channel in the window while the list that names it stays on screen.
Sports uses it: Play tries a channel out, the next Play switches the window.

- `open(channel, target)` takes the playlist and the source's own channel id,
  never an address. `MiniPlayerChannelService` (loaded on the first request)
  finds the row, checks the parental lock and resolves the stream with
  `StreamResolverService`. For Xtream it reads one channel, not the source's
  catalog. For M3U it reads the stored playlist once; the resolver reads it
  again only when it cannot trust the found row
  ([M3U contracts](m3u-playlist-module.md#starting-an-m3u-channel-from-favorites-or-recently-viewed)).
- It answers `false` when the window cannot play the channel: MPV or VLC is
  the player, Embedded MPV draws in a native view, or the channel is gone.
  The caller then opens `target`, the channel's page. A request overtaken by
  a later one, a page player, a profile switch, a lock, closing the window or
  leaving the list is dropped without a fallback.
- `playing()` is the key of the channel in the window or on its way there;
  a list marks its rows with it. `stop()` closes the window.
- Preview works independently of the Playback switch. With the switch off,
  leaving the list closes the preview. With it on, the window stays.
- "Back to the page" and a click on the picture lead to `target`. The page's
  player then takes over as usual, seamlessly with frame-copy Embedded MPV.
- Trying a channel out does not record it as recently viewed. Its page does.

## What is not handed over

- A paused, stalled, failed or finished player, and one the user closed.
- Active recording, multiview, system picture-in-picture and radio.
- External players (MPV, VLC): they have their own dock in the shell footer.
- The native-view Embedded MPV engine. It draws in a platform window under
  the page and cannot follow a floating element; only the frame-copy engine
  floats (`MiniPlayerService.canFloat`).
- A navigation that stays on the same page (query or fragment change).

A page must not close its player before it navigates away, or there is
nothing left to hand over: the Back of the Xtream movie and series pages
keeps the player while the setting is on (`closeBeforeLeaving`) and lets the
route change remove it.

- Leaving the workspace shell (the window belongs to the shell).

A profile switch (`iptvnator-profile-switched`), the parental lock coming
back on (`ParentalLockService.active`) and disabling the setting end the
session and drop any pending hand-over or resume; it is not restored
when the setting is enabled again. Nothing is restored after a reload.

## The window

`mini-player.component.*`. It reuses the floating window of multiview
(`libs/ui/playback/src/lib/floating-window`): `FloatingWindowPosition` for
the geometry, `appFloatingWindowMove` / `appFloatingWindowResize` for the
pointer and the keyboard, and the `chrome` / `handle` / `resize-corner`
mixins. Position and width are kept in `localStorage`
(`mini-player:placement`) as a relative point, so the window stays in its
corner when the app window is resized. Resize handles are available at
both bottom corners and at the top left. The top-left handle fixes the
bottom-right corner and limits growth to the available space above and
to the left. All three accept arrow keys, Home and End.

The inner player is `inert` and takes no pointer events, and the engines'
own controls are hidden. Of a playback error it shows the title only: the
advice and its buttons are on the page. The window has its own controls, shown on hover and
focus: back to the page, close, pause and mute. Pause and mute act on the
`<video>` element of a web engine, or on the running Embedded MPV session
whose id the frame canvas carries (`setEmbeddedMpvPaused`,
`setEmbeddedMpvVolume`). A mute in the window is not stored: the page it
returns to plays at its own level again. A click on the picture
or Enter on the focused window goes back to the page. A movie or an episode
shows a progress line, and its position is saved with the same writer the
inline player uses (`createInlinePlaybackPositionWriter`), so "Continue
watching" stays correct.

## Going back

`miniPlayerReturnTarget()` (`mini-player-return.ts`) decides where "back"
leads:

| Stream                         | Target                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------- |
| Xtream channel                 | `buildXtreamNavigationTarget` (auto-open state: the channel plays in its category)      |
| Stalker channel                | `buildStalkerLiveNavigationTarget`                                                      |
| M3U entry or catch-up         | `/workspace/playlists/:id/all` with `openM3uChannelId`, falling back to the URL          |
| Portal movie or episode        | The left URL with that page's own history state; the page starts the title again itself |
| Anything else (e.g. favorites) | The left URL                                                                            |

The window keeps playing until the page's player has a stream, so a page
that cannot start the title leaves the user with the mini player rather than
with nothing.

A detail page calls `resumeFromMiniPlayer(ready, start)`. While a return is
pending, `ready(playing)` checks that the page can play the window's title.
Once the route matches, `start(playing, positionSeconds)` runs once for that
return with the position captured on expand. The window also flushes its
position before navigation. Xtream movies use the primary Play / Continue
action in `VodDetailsPlaybackService`. Xtream series use
`resumeEpisodeFromMiniPlayer` to start the playing episode, with the series'
Continue action as a fallback.

A Stalker detail has no URL of its own: the item lives in the store and the
catalog drops it when its page is left. `StalkerCatalogDetailComponent`
therefore offers the item as extra return state
(`returnStateForMiniPlayer`, read by the service on `NavigationStart`), under
`openStalkerItem`, the key every other hand-over into the catalog uses, so
`createStalkerCatalogHandoff` opens the item again on arrival. Favorites and
Recently viewed keep their open detail in their own history state already.
Stalker and Ministra titles can have text or composite IDs. A return from
the window uses its current position even when the title has no numeric
progress row. For a movie, `resumeStalkerVodFromMiniPlayer` matches the
playlist and full catalog ID, falling back to the numeric ID if the session
has no catalog identity. For a series, `injectStalkerSeriesResumeTarget`
carries the playlist and the episode's `activityIdentity`. The view matches
the full series ID, loads the season by its provider key if needed, and
selects the playing episode's season after the picker receives the list.
Closing the window or changing episodes while the list loads cancels that
return. A second click can retry a failed return. Dashboard resume still
waits for the series' stored positions.

### A title closed in place

Closing a Stalker detail with its Back while it stays on the same route (the
list of the same category), or a detail opened over Favorites and Recently
viewed, is not a navigation the service could watch. Those Backs call
`MiniPlayerService.closingInPlace()` before they remove the player. The
service notes the current URL and history state as the place to return to,
and the offer the dying player makes opens the window at once. It does so only when that state names the title (`openStalkerItem` or `openCollectionDetailItem`): a detail no page could open again, like the one over Stalker search, stops as before.

Going back from the window then finds the user on the very page it would
navigate to, which the router would skip. `expand()` publishes the state as
`reopenInPlace` instead, and the page that knows it takes it
(`takeReopenInPlace()`): `createStalkerCatalogHandoff` selects the item
again, `createCollectionDetailState` pushes the detail's history entry
again. The title then resumes exactly as after a navigation.

M3U keeps the selected row in memory. For identical ids it matches the
entry metadata first, then the stream URL, as in the guide. If a refresh
regenerated the ids, the window can match one unique address within the
same playlist once its rows finish loading. Favorites and Recent use the
running stream for this fallback. Only the id goes into browser history.
The page also consumes `reopenInPlace` when already on the same playlist.
For catch-up, the window keeps the programme and stream in memory. After
matching the playlist and channel, the page restores the archive override
and position. The archive address stays out of browser history.

An M3U movie keeps no position of its own. For it the service remembers the
second the window reached when the user goes back
(`MiniPlayerService.returnPosition(streamUrl)`), and the M3U page puts it
into its playback as `startTime`. It is plain data, kept until the user
leaves that page.

An MPV or VLC session started from any page (`PORTAL_EXTERNAL_PLAYBACK`)
closes the window too, like a page player's stream does.

## Next episode

The "Next episode" button works independently of `seriesAutoplay`.
At the end of an episode, the window advances if autoplay is enabled.
Otherwise, or after the last episode, the window closes.
`MiniPlayerService.advance()` asks the app for the stream through the
optional `loadNextEpisode` import and replaces the session's
playback, so the window's player starts over with a new key.

`MiniPlayerNextEpisodeService` (`mini-player-next-episode.service.ts`)
answers without any page: it rebuilds the series as a
`UnifiedCollectionItem` (Xtream from `seriesXtreamId`, Stalker from the
`openStalkerItem` row in the return state, a collection from its own
history state) and reads the episode list and the stream with
`SecondStreamVodService`, the lookup multiview uses. The service imports it on the first request, so
the data-access code does not load with the shell.

For Stalker episodes, the lookup matches the full portal identity when
available. When the series lacks a numeric ID, the window takes the next
episode's identity and coordinates from the list so a later return can
reopen it. These live in `returnInfo` for navigation and Next only. They
never supply a numeric key to the mini player's position writer. Older
Favorites rows use the collection item's Stalker ID for embedded seasons
when the saved row lacks its own `id`.

## Shortcut

The shared controls expose a Minimize button (`player-minimize`) when the
setting is on and the player is outside fullscreen. The workspace provides
`MINI_PLAYER_ACTION` so the button and key use the same navigation and
eligibility checks. The button stays disabled until one transferable page
stream is playing. The action rechecks freshness and eligibility on press.

`I` (`isMiniPlayerShortcut`, listed in the shortcuts dialog as
`toggle-mini-player`) is handled by `WorkspaceKeyboardShortcutsService`.
With the window open it asks the window to go back to the page
(`requestReturn()`; the window flushes its position first). On a page whose
player can minimize (`pagePlaying`) it runs the page's Back, which hands the
title over, or opens the dashboard when the page has no Back. M3U and
Xtream Live open the dashboard because Back can reuse the player across
tabs, categories or search queries. Stalker search has no return target
and cannot minimize, even on navigation away. Buffering disables
both the action and automatic handover. The shortcut does
nothing while typing, with the setting off, or while a dialog, a menu or a
fullscreen player is up.

## Bundle

`@iptvnator/ui/playback/mini-player` exports the service and
`resumeFromMiniPlayer` only; the shell and the detail pages import it
eagerly. The window and its player come from
`@iptvnator/ui/playback/mini-player-window` and load on first use.

## Tests

- `mini-player-preview.service.spec.ts`,
  `mini-player-channel.service.spec.ts`,
  `mini-player-channel-reads.spec.ts`: a channel started from a list; the
  whole way is in `apps/electron-backend-e2e/src/sports-lab.e2e.ts`.
- `mini-player.service.spec.ts`, `mini-player-source.spec.ts`,
  `mini-player-return.spec.ts`, `mini-player-placement.spec.ts`.
- `apps/web-e2e/src/mini-player.e2e.ts`: episode, movie, channel and M3U
  entry through hand-over and back; the header Back from a playing movie;
  next episode by button and at the end; the `I` key; close; paused player;
  setting off, web engine selection, top-left resize, radio and format recovery.
- `apps/web-e2e/src/mini-player-stalker.e2e.ts`: Stalker episode and movie
  from the catalog and an episode from Favorites through hand-over and back,
  closing a series over its list and advancing to the next episode. Ministra
  cases cover a lazy season with a composite series ID, a text series ID in
  Favorites and a movie with a text ID.
- `embedded-mpv-session-handover.spec.ts`,
  `embedded-mpv-session-controller.handover.spec.ts`: park, claim, hold.
- `apps/electron-backend-e2e/src/mini-player-mpv.e2e.ts`: one frame-copy
  session and one helper process through page, window (with pause and mute),
  page and close. It
  needs the real frame-copy runtime and skips without it.

## Planned

The phone layout, native-view MPV, radio, and options (channels only, titles
only, reset position).
