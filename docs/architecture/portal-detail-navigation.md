# Portal Detail Navigation

This document records the current navigation contract for Xtream and Stalker detail flows, especially for favorites, recently viewed, search, and category content.

Related:

- [Embedded Inline Playback](./embedded-inline-playback.md)

## Random episode

Xtream and Stalker share the season container's Shuffle button at the right
of the Episodes header: a 32px kit ghost icon action, centered beside the
grid/list control with an 8px gap. In detail panes up to 640px wide, the actions
form a second row aligned with the left edge of the heading when the grid/list
control is present. It appears when any episode is available or a lazy season
remains unloaded, independently of episode artwork and grid/list mode.
With all seasons loaded, it samples uniformly across all episodes. Each unloaded
Stalker season instead receives the average episode count of nonempty loaded
seasons as its weight, or weight 1 if none is loaded. This estimates unknown
sizes; it does not guarantee equal episode probabilities across unknown seasons.
A selected unloaded season loads first, then one of its episodes is sampled;
an empty response draws again from the remaining seasons. Selecting another
season, switching profiles or accepting a newer playback intent cancels a waiting
shuffle. A lookup started before Shuffle may finish without cancelling it. A lazy
hero Play yields to a Shuffle requested during its season load.
This action starts one episode through ordinary playback; it does not randomize
automatic Next.

## Detail Scroll and Focus

`PortalDetailShellComponent` is the single scroll owner for portal, collection,
M3U movie and offline detail surfaces. It is a named, focusable region with a
native scrollbar and stable gutter. Scrollbars follow the platform's visibility
policy; CSS must not hide them. Content that fits the pane needs no thumb.

On its first render, a browse shell takes focus only if it is still on the
page body or the enclosing workspace `main`; it does not steal focus from a
button, input, dialog or inert surface. Replacing a loading shell can hand off
page focus to the loaded shell, but metadata updates and browse/watch changes
do not refocus it. Initial watch playback keeps its existing focus behavior.
ArrowUp/Down, PageUp/Down, Home/End and Space on the shell scroll natively and
do not reach global player shortcuts. Descendant controls retain their native
keys and Tab order. Entering watch still scrolls to the top; Back and saved
catalog scroll positions retain the existing navigation contract below.

Xtream Movies catalog snapshots include the watch-status filter alongside
category, query, sort and minimum rating. Changing the status resets the render
window and scroll; a detail round trip restores only the matching snapshot,
after the current source's positions have loaded. The status survives technical
category changes when opening an item from All movies, and the Back action
continues to use browser history. Updated viewing history can remove a title
from the filtered list; restoration stays within the remaining scroll range.
The catalog saves the grid offset before routed detail navigation. While that
navigation is pending, the outgoing view keeps that snapshot during teardown.

The shell owns the page's Back action, but the workspace header renders it
(the general contract, other pages and the history fallback are in
[Header Back](./workspace-shell.md#header-back)). While `backAvailable()` is
true, the shell registers a target through `registerWorkspaceBack()`
(`@iptvnator/portal/shared/data-access`). It carries the host's `backLabel`
(else the translated "Back"), whether Escape currently runs it, and `run()`,
which emits `backClicked`. The newest registration wins and each release
removes only its own target, so a loading shell replaced by the loaded one
cannot clear its successor, whichever is destroyed first. The header shows the
target as an `arrow_back` icon button in its leading slot
(`data-test-id="workspace-header-back"`), to the right of the macOS traffic
lights. That is where desktop apps and Material's top app bar keep navigation.
The header never scrolls, so the control stays visible over long episode
lists, and nothing floats over the scroll owner: detail columns keep symmetric
insets and their full width. In browse its tooltip and `aria-keyshortcuts`
advertise Escape, and an Escape pressed on the focused button runs Back
itself, because the shell's browse Escape requires focus inside the page. At
≤640 px Back takes the context drawer toggle's slot (one navigation icon); the
list it returns to shows the toggle again, and there the history fallback
yields to it. This replaced #1763's 72 px lane reserved beside a sticky
in-page arrow, along with its phone bar. Electron E2E
`detail-header-back.e2e.ts` covers 1280, 780 and 375 px in browse and watch,
and the history fallback on the list Back returns to.

The header Back is route-level in both states: it emits `backClicked`
whether or not inline playback is active, so the arrow keeps one meaning and
the list is one click away while watching. The platform Back gestures (the
mouse Back button, Alt+← / Cmd+[, and Electron's `app-command` and trackpad
swipe; see "Platform gestures" in
[Header Back](./workspace-shell.md#header-back)) run the same target, so they
leave the page in watch too, except while the player is fullscreen, where
they do nothing. Only Escape unwinds one level: watch
emits `closePlayerRequested`, browse emits `backClicked`. Hosts retain their
existing route/inline/collection return behavior. The now-playing bar carries
no second arrow; its "Close player" button is the pointer counterpart of the
watch Escape (two arrows with different meanings, and two controls for one
action, were the pre-#1576 confusion this replaces). Browse Escape requires focus
inside this shell; watch keeps the existing global close shortcut, including
M3U playback started from its sidebar. Handled events, key repeats/modifiers,
editable fields, inert/hidden shells, fullscreen, dialogs and menus are ignored.
Escape bubbles through the shell before Material's body-level tooltip dispatcher,
so focused detail actions return with one press even while their tooltip is open.
The document listener remains the outside-shell watch fallback; `defaultPrevented`
prevents duplicate actions and preserves descendant handlers' priority.
After Escape closes a player, lost focus moves to the shell itself, without
scrolling or stealing existing focus, so the next Escape and the scroll keys
keep working on the page.

Hosts without browse navigation set `backAvailable=false`: M3U uses its channel
sidebar, and collection bootstrap placeholders have no return handler. They
register no header Back in either state and have no browse Escape action; their
watch exits are the bar's Close player button and Escape. The header may still
show the history fallback there (a generic Back to the previous page, without
Escape) when the page was reached by in-app navigation. Loading/error shells
with a return handler keep Back available. The downloads offline and recording
error states additionally keep a labelled "Back to Downloads" button beside
Retry or Remove: it is the error state's recovery action and runs the same
handler as the header Back.

## Summary

- Xtream category browsing uses a route-first detail model.
- Xtream movie/series detail Back uses `WorkspaceBackNavigationService.back()`.
  With no same-document predecessor (a direct link or renderer reload), it
  replaces the detail entry with its route's source, content section and
  category, preserving query parameters. Collection-owned details keep their
  history return behavior; the active source store does not choose the parent.
  On the SQLite runtime, the owning typed content row supplies the local
  category ID: a cross-portal link can carry a provider category ID that
  differs from, or collides with, a SQLite row ID. A category-qualified typed
  lookup first verifies the route's local category, preserving it when the
  same provider ID occurs in several categories. Only a missing membership
  triggers category recovery. An unavailable item lookup
  returns to the catalog section root instead of guessing the category.
- Stalker uses an inline/store-state detail model.
- Detail pages themselves are two-state (browse ↔ watch) inside
  `PortalDetailShellComponent`; entering/leaving watch is a layout state,
  not a navigation. Route-level back semantics are unchanged; the header's
  one Back arrow returns to the list from either state, while Escape and the
  now-playing bar's Close button close the inline player. See
  [Embedded Inline Playback](./embedded-inline-playback.md).
- Live collection playback resolves without awaiting EPG
  (`resolveLiveDetail(item, { includeEpg: false })`). Once that detail is
  mounted, `UnifiedLiveSelection` hydrates M3U or portal programmes separately;
  `loadEpgItems` never resolves or launches playback. A guide response must
  still own both a mounted-guide token and the exact mounted detail before
  it can update the panel. Pending playback selections use a separate generation:
  the retained stream can still receive its guide while a replacement resolves
  or fails. A successful replacement, close or destruction invalidates the
  mounted-guide token; guide failures leave playback running.
- Live preview results use `collectionEpgKey` in portal shared util.
  Xtream/Stalker results include source type, playlist ID and provider channel
  ID, independently of collection UIDs, names or `tvgId`. Resolver writes,
  favorites/recent rows and dashboard reads share that helper; XMLTV lookup
  and mapping keys remain separate from result identity.
- Favorites and recently viewed collections now use collection-owned inline detail
  for non-live Xtream and Stalker items.
- That inline detail shares the list's URL, so the router skips a click on the
  section's own rail link. The collection treats that skipped navigation as
  "back to the list" and closes the detail in place, handing a playing title
  to the mini player as the header Back does; skipped Back/Forward
  navigations stay with the history entry.
- Provider-scoped collection routes fall back to the matching global collection
  route when `All playlists` shows a non-live item from the other portal type,
  so the correct detail host still opens without switching playlist context.
- Dashboard `Global Favorites` and `Recently Watched` widgets hand off Xtream and
  Stalker movies/series into the matching global collection route with detail
  pre-opened. Unavailable favorites instead open the all-playlists collection
  filtered to that content type, with no detail handoff, so an active different
  playlist cannot hide the saved entry.
- The dashboard hero CTA and the Continue Watching cards' explicit "Resume
  episode" ⋮ action for Xtream and Stalker series carry a one-shot
  season/episode resume target. The collection-owned detail consumes it after
  its episode positions load and starts that exact episode; the cards' default
  click is detail-only (movie-like), as is opening the series from the
  collection grid itself. If the positions load fails, the target stays
  unconsumed and the handoff degrades to detail-only rather than starting the
  episode at offset zero. Xtream reads it from `XTREAM_SERIES_RESUME_TARGET`;
  Stalker from `STALKER_SERIES_RESUME_TARGET`, provided by
  `StalkerCollectionDetailComponent` and consumed by
  `StalkerSeriesViewComponent` (`stalker-series-resume.ts`), which first
  hydrates the lazy Ministra season the target lives in. The two Stalker
  shapes differ in the handoff state: a lazy `is_series` row carries
  `contentType: 'series'` (the flag is read by `extractStalkerItemType`) and
  `resolveStalkerCollectionDetailMode` sends it through the VOD detail flow
  without changing that type, while an embedded-VOD row — a `series[]`
  episode array and no flag — carries `contentType: 'movie'`, because the
  type resolver is deliberately blind to that array so the item keeps
  routing to the VOD catalog. Only the detail, reading the stored row, can
  tell the second shape from a real movie, so
  `getOpenCollectionDetailItemState` keeps a resume target for any non-live
  Stalker item, not only `contentType: 'series'`. Continue Watching cards also expose "Mark as Watched" (maxes out the
  tracked position row) and "Remove from history" in the same ⋮ menu.
- Ready Download Manager cards open one of the three focused
  `downloads/:downloadId` routes. These local details hide the workspace
  context panel, play only finalized local files, and show only locally
  available episodes for a series.
- `View in portal` is the explicit bridge from a focused offline detail to the
  source catalog. Xtream resolves a concrete category/item route; Stalker uses
  the best stored item shape or an identity/title-derived fallback. Both pass
  the one-shot `detailPresentation: 'provider-only'` navigation state. The
  destination keeps provider playback and whatever catalog the normal provider
  host can resolve, but hides Offline/local/download presentation.
- Inline collection details (global favorites/recent — which also receive the
  dashboard hero and Continue Watching handoffs — plus a portal's own
  favorites/recent tabs) expose the same bridge in the hero’s “…” menu.
  The shared `app-vod-more-menu` (`libs/ui/components`) adds a navigation group
  before the provider actions only when a host provides `VIEW_IN_PORTAL_HANDOFF`
  and the target is available. Its label includes the source name when known.
  The two collection-detail
  wrappers (`xtream-collection-detail.component.ts`,
  `stalker-collection-detail.component.ts`) are the only providers, so
  router-mounted category details never show the menu item. Targets come from
  `getUnifiedCollectionDetailNavigation()` (`libs/portal/shared/util`), which
  never degrades to a category- or section-only route: an Xtream item without a
  resolvable category and positive item id keeps the menu item hidden. Unlike the
  download handoff it does NOT pass `detailPresentation: 'provider-only'` — the
  item exists in the provider catalog and the full normal detail is desired.
  The Stalker handoff carries `stalkerReturnTo` so the portal detail's back
  affordance returns to the originating collection, plus
  `stalkerReturnByHistory` so that return is a single history step rather than
  a fresh `navigateByUrl()`. The collection's active tab, scope and open inline
  detail live in `window.history.state` (`collectionViewState` /
  `openCollectionDetailItem`); packaged renderer reload recovery carries only
  the validated tab/scope into the new document (see
  [Workspace Shell](./workspace-shell.md)).
  Re-navigating starts a stateless entry, which
  reopened the collection on its default `live` tab and left the portal page
  one browser Back away. The marker carries the handed-off item's identity
  rather than a bare `true`, because `openStalkerItem` is consumed on arrival
  while the return keys stay on the entry and a Stalker detail opens in place
  without pushing one: after Back + browser Forward the same entry can host a
  different title, and that title's back affordance must close it rather than
  exit to the collection. A marker that does not match the open item is stale
  and suppresses the whole return contract. Honouring it retires both return
  keys from the entry, so the handoff is genuinely one-shot: a browser Forward
  onto the same entry cannot replay it for a title reopened from the catalog.
  Leaving via the browser's own Back runs no affordance at all, so
  `CategoryContentViewComponent` retires the contract as well whenever it
  lands on the entry with no handoff item and no detail open — the handoff is
  over, and anything opened from the list afterwards is a fresh selection. It
  is gated on the marker's presence, so a plain `stalkerReturnTo` caller such
  as the dashboard handoff keeps its existing behaviour untouched.
  The identity is restricted to the fields `buildStalkerSelectedVodItem()`
  preserves (`id ?? stream_id`) — it drops `series_id`/`movie_id`, so binding
  to the wider `extractStalkerItemId()` set would compare against an identity
  the opened detail can no longer report and silently strand the affordance.
  A row identified only by those alternate fields would open with an empty
  identity, so the builder pins the resolved id onto the handoff state item
  and those rows keep the history return as well. Collection and Similar
  handoffs set the marker alongside `returnTo`. The dashboard handoff
  uses the ordinary `stalkerReturnTo` re-navigation.
- Live channels in the same collections (the unified live tab of global
  favorites/recent and a portal's own favorites/recent tabs) get the live
  counterpart of that bridge, "open in playlist". Targets come from
  `getLiveCollectionPlaylistNavigation()` (`libs/portal/shared/util`), which
  lands on the channel, never on the playlist root: Xtream reuses
  `buildXtreamNavigationTarget` and its `openXtreamLiveItemId` state, which
  `LiveStreamAutoOpenStateService` turns into a selected, playing channel.
  The layout reads that state once at mount and again on every
  `NavigationEnd`: arriving from another route, the Xtream shell mounts the
  layout only after its session bootstrap, i.e. after the arrival's
  `NavigationEnd`, which a subscription made in the layout can never observe
  (the handoff used to be silently lost for every cross-route arrival), while
  the event read still covers re-navigation to the same `/live` route with the
  component reused. The state also carries `openXtreamLivePlaylistId`: `NavigationEnd` fires
  before the route session resets the shared `XtreamStore`, so at capture
  time `liveStreams()` can still be the PREVIOUS playlist's catalog, and the
  live layout used to read "not in this list" as "channel gone" and drop the
  handoff (a jump from a collection or global search into another portal then
  landed on the live root with nothing selected). The layout now consults the
  catalog at all only once `currentPlaylist()` is the requested playlist —
  stream ids are provider-local, so a colliding id in the previous catalog
  would otherwise play the wrong channel — and treats a miss as final only
  once `isContentInitialized()` is true; until then it keeps waiting and the
  effect re-runs as the store switches and loads;
  M3U navigates to `/workspace/playlists/:id/all` with `openM3uChannelUrl`
  (`OPEN_M3U_CHANNEL_URL_STATE_KEY`), the same key global search writes and
  the M3U player selects by URL (the Sports lab hands over the channel's
  `id` instead, as `openM3uChannelId`, so no stream address crosses the
  worker boundary; `resolveOpenM3uChannelUrl` reads either key); Stalker navigates to `/workspace/stalker/:id/itv`
  with `openStalkerLiveItemId` + `openStalkerLivePlaylistId` (+ the row's
  genre as `openStalkerLiveCategoryId` when known) from
  `buildStalkerLiveNavigationTarget`, which `StalkerLiveAutoOpen`
  (`stalker-live-stream-layout/stalker-live-auto-open.ts`, the Stalker
  counterpart of the Xtream service + effect) consumes: it reads the state at
  construction and on every `NavigationEnd`, waits until `currentPlaylist` is
  the requested portal (channel ids are provider-local, so a colliding id in
  the previous portal's list must never match), then locates the channel in
  the full ITV channel list cache — `get_ordered_list` is server-paged, so
  the row may sit on any page of its genre — selects that genre (`'*'` for a
  channel without one), expands the rail and plays it. A saved channel in a
  hidden genre plays over the visible All list. The exact lookup checks parental
  locks again before deferred playback starts. While the list loads it waits (the cache turning ready re-runs the effect); a portal that cannot
  serve a full list (`itvFullListUnsupported`, the cache's reactive
  unsupported set), a load that fails transiently (the cache only arms a
  retry cooldown and changes no signal, so the flow awaits the preload
  promise and treats "settled, neither ready nor unsupported" as the same
  outcome) or a channel missing from the list (censored genres are excluded
  from `get_all_channels`) falls back to selecting the remembered genre, so
  the user still lands in the right list, and the handoff is consumed either
  way. That remembered genre is the stored row's `tv_genre_id` (an opaque
  portal id, numeric on most panels but not all); the row's `categoryId`
  counts only when it is not a section marker, because app-written
  favorites/recent rows carry `'itv'` there. Playback is deferred whenever
  selecting the genre changes the list scope (another genre, the All Items
  grid — `null`, a different row source from the `'*'` All list — or an
  active search): `playChannel` → `navigation.prepare` captures the
  displayed rows as the remote/numeric channel order, and the store serves a
  category a tick after `setSelectedCategory` — even from the full-list
  cache — so playing right away would capture the previous scope's queue.
  The store answers "whose channels are on screen?" with
  `itvChannelsCategory` (set wherever `itvChannels` is served, cleared by
  `setItvChannels`), which is what the deferred play waits for. Array
  identity cannot answer it: filtering by `'*'` hands back the cache by
  reference, and clearing a search replaces the rendered list without the
  source moving. Clearing the search IS synchronous, so a genre already on
  screen plays at once. A pending play is dropped when a newer handoff
  arrives, when the user switches portal, genre or section or starts a
  search, and when the layout is destroyed. Two things settle before any of
  that: `StalkerWorkspaceRouteSession.isReady` (its sync resets the selected
  category and item for the arrival, and the store keeps the previous
  portal's playlist and cache across a revisit, so the playlist check alone
  passes too early and the selection would be wiped a tick later), and the
  user — the handoff is abandoned when the genre or search changes away from
  what it captured once it became actionable, which is measured after the
  session's own resets so they never read as a user action. Readiness is
  published by the NEWEST sync only, and never before the store holds that
  portal's row: the session applies arrivals one at a time and claims the
  playlist id only after `setCurrentPlaylist()` resolves. The constructor
  starts a sync before the first `NavigationEnd` starts another, so two run
  at once — the second used to find the id already claimed, skip the
  bootstrap and report ready while the first was still awaiting that write,
  which let a revisited same-id portal whose endpoint or credentials had
  changed play against the PREVIOUS row. A failed bootstrap leaves readiness
  false rather than handing the arrival a stale row. Stalker radio stations resolve to `null`: they live in the separate
  `radio` section, whose station list is legacy-paged with no
  open-on-arrival contract, so the action stays hidden for them.
  Two surfaces render the one verdict: `app-open-in-playlist-chip`
  (`libs/portal/shared/ui`), projected into the EPG timeline / list-view
  toolbar through the panels' `[epgToolbarAction]` content slot beside the
  channel name (the "where is this from" answer sits on the now-playing
  surface and survives the collapsed state; it is absent for radio, which
  has no EPG panel, and without EPG support). The toolbar uses the kit's
  compact secondary button. Its visible label can end in an ellipsis while
  its accessible label and tooltip retain the full display label. The other
  surface is an "Open in <playlist>"
  entry in `app-global-favorites-list`'s row context menu
  (`openInPlaylistRequested`), which also covers radio rows and rows that
  are not playing. Both label with `playlistDisplayLabel` (a stored playlist
  name can be a URL carrying credentials) and reuse
  `PORTALS.VIEW_IN_PORTAL_TOOLTIP`; `UnifiedLiveTabComponent` performs the
  navigation. A row whose target does not resolve shows neither.
- Do not force both portals into the same browse/detail behavior unless the full
  portal detail architecture is being changed.

### Arrival and asynchronous ownership

The shared catalog view initializes the category and consumes its Stalker
handoff together, after the facade's optional `routeReady` signal allows it.
Stalker exposes the route session's readiness, withheld from NavigationStart
until the destination playlist and section are installed. Cancelled navigation
reconciles the current route. Reused category routes also reinitialize when
their playlist changes; readiness changes alone must not close an open detail
on query-only navigation.

Collection detail wrappers invalidate pending playlist loads before restoring
their store snapshot on destruction. Route sessions must compare the actual
store owner with the route, rather than trusting only their last initialized
playlist id. Xtream playlist reads likewise discard completions superseded by
a selection, metadata update, reset or newer read.

## Xtream

Xtream category and search details are represented by canonical routes.

Examples:

- `/xtreams/:id/vod/:categoryId/:vodId`
- `/xtreams/:id/series/:categoryId/:serialId`

Implication:

- Category browsing and search can still redirect to the original Xtream content
  route and item route.
- This keeps the URL, browser history, and detail rendering model aligned with
  normal Xtream browsing.

Current code paths:

- `libs/portal/xtream/feature/src/lib/xtream-collection-detail.component.ts` (favorites + recent)
- `libs/portal/xtream/feature/src/lib/search-results/search-results.component.ts`
- `libs/portal/catalog/feature/src/lib/category-content-view/category-content-view.component.ts`

Collection behavior to preserve:

- Selecting a non-live Xtream item from favorites/recent should keep the current
  collection route and open inline detail inside the collection pane when the
  current collection host is already Xtream-aware.
- If a Stalker or M3U collection route is showing `All playlists` and the user
  selects an Xtream movie/series item, route into `/workspace/global-favorites`
  or `/workspace/global-recent` with detail pre-opened instead of trying to
  render Xtream detail inside the wrong host.
- The current playlist context must stay unchanged even when the selected item
  belongs to a different Xtream source playlist.
- The workspace/sidebar category panel should stay hidden for these collection
  detail opens.
- Back from a collection-owned detail should restore the previous collection
  view state, including the active content tab and playlist/all-playlists
  scope.
- Live streams can still open through the player path rather than a detail
  route.

Dashboard behavior to preserve:

- A collection detail handoff shows the shared detail-shell skeleton while
  the collection validates the saved item, then keeps that layout while the
  provider detail module loads. Ordinary collection visits retain their list
  or grid skeletons. The pending presentation must not open provider detail
  before availability validation or bypass missing-favorite checks.
- Dashboard `Global Favorites` and `Recently Watched` widgets should route
  Xtream movie/series items into `/workspace/global-favorites` or
  `/workspace/global-recent` with collection detail pre-opened from navigation
  state.
- Global detail handoffs carry `All playlists` scope in collection view state.
  The active playlist stays unchanged, but availability is checked against
  the target favorite's current row even when it belongs to another source.
  Missing or removed favorites still cannot reopen through stale history.
- When a series recent (Xtream, or a Stalker row that
  `resolvePortalActivityWatchKind` answers `series` for) has a saved episode
  position, the dashboard hero and Continue Watching card should include that
  exact series/episode target in the navigation state. It is a one-shot playback request and must not leak into
  normal favorites, search, category, or collection-grid navigation. Only
  position rows that name their parent `seriesXtreamId` produce a target:
  episode-keyed recents make `item.xtream_id` an episode id, so legacy rows
  without the pointer stay detail-only instead of promoting the episode id to a
  series id.
- Back from the collection detail should return to the dashboard handoff state,
  not switch the active playlist.

Search behavior to preserve:

- Selecting an Xtream item from search should still navigate to the canonical
  Xtream content type/category/item route when the item is not a live stream.

Download handoff behavior:

- An Xtream movie handoff requires its exact VOD category and item route; a
  series handoff requires its exact series category and item route. The
  download snapshot's provider category is preferred, with the typed catalog
  used to recover it for legacy rows. The action stays unavailable rather than
  opening a bare collection route when the target cannot be resolved.
- Provider-only mode is read by the normal VOD/series detail components. It
  preserves provider Play/Resume and every provider episode, while suppressing
  the local Offline state and download controls. Reusing the route component
  for another item must clear the mode unless that navigation explicitly
  carries the marker.

## Stalker

A Stalker card in the "Similar" rail uses the same inline catalog handoff
as "View in portal". Its fragment distinguishes history entries even for
two titles in the same category. The browser history entry for the original
catalog or search view holds a one-shot snapshot of the open detail. Back
restores that title and its catalog or search context after rechecking the
category lock. Search keeps numeric category IDs as text in the snapshot
so the lock check can still identify the category. The latest return to a
catalog or search keeps its loaded pages in memory while the source, list
selection, and lock version still match. The catalog holds its saved offset
until the original detail closes, including returns within one category.
Collection origins use their existing history snapshots.

Stalker details are represented by store state and inline detail rendering on the current screen.

### Detail address from the local copy

A portal cannot be asked for one title by id, so a Stalker detail has no
route. Where the `stalkerCatalog` lab is on and the desktop app can read the
local copy, the category route names its open detail in the address instead:
`/workspace/stalker/:id/vod/:categoryId?item=<portal id>` (same for
`series`). `catalog-item-address.ts` in the catalog feature owns it, through
the optional `itemAddress` of `PortalCatalogFacade`.

- The parameter follows `selectedItem`. It is written onto the current
  history entry with `Location.replaceState`, not with a router navigation,
  so the entry keeps its state (return markers, the Similar origin) and its
  navigation id. Opening and closing a detail stays a change inside one
  entry. The router does not know the parameter, so the helper writes it
  again after every `NavigationEnd`.
- Only a source that has a copy of the open section gets the parameter
  (the sync snapshot lists that type). Reading does not wait for that
  snapshot, which may still be loading after a reload.
- A read that is still on its way is dropped when the view is destroyed:
  the facade outlives the view.
- A detail is opened from the address only when the user arrived at it: the
  first navigation of the app (reload, pasted address) or `popstate`. A
  navigation the app makes can carry the parameter along through
  `queryParamsHandling` and must not reopen a title.
- History state wins. The address is read only when the entry carries no
  detail of its own (`openStalkerItem`, a collection handoff, the Similar
  origin).
- The category lock is rechecked for the row before it opens. A title the
  copy does not hold, or one in a locked category, opens nothing and the
  parameter is removed.
- With the lab off, in the PWA, and on search, favorites and recent screens
  nothing changes: the detail is a selection in memory and the handoffs below
  carry the row in history state.

Examples:

- Category content sets `selectedItem` and renders details inline.
- Search sets `selectedItem` and stays on the search view.
- Favorites and recently viewed stay on their current collection screen and open
  inline detail when the current collection host is already Stalker-aware.

Implication:

- Favorites, recently viewed, and search should remain in the current Stalker view when opening VOD/series details.
- This keeps Stalker behavior aligned with its normal category-content and search flow.

Current code paths:

- `libs/portal/stalker/feature/src/lib/stalker-collection-route.component.ts` (favorites + recent via `mode` route data) -> `stalker-collection-detail.component.ts`
- `libs/portal/stalker/feature/src/lib/stalker-search/stalker-search.component.ts`
- `libs/portal/catalog/feature/src/lib/category-content-view/category-content-view.component.ts` (Stalker branch)

Behavior to preserve:

- Favorites/recent/search should not navigate away to a canonical Stalker detail route because Stalker does not currently use one.
- If an Xtream or M3U collection route is showing `All playlists` and the user
  selects a Stalker VOD/series item, route into `/workspace/global-favorites`
  or `/workspace/global-recent` with detail pre-opened so the Stalker inline
  detail host still renders on a compatible screen.
- ITV/live items can still trigger playback immediately.
- Stalker VOD items that are displayed as series because of `is_series=1`
  remain VOD-backed when opened from favorites/recent/global collections; the
  collection host must not convert them into regular `/series` detail mode.
- Dashboard `Global Favorites` and `Recently Watched` widgets should route
  Stalker movie/series items into `/workspace/global-favorites` or
  `/workspace/global-recent` with detail pre-opened inline, again without
  switching playlist context or showing the workspace category sidebar.
- Back from the collection-owned detail should restore the previous collection
  tab and scope instead of resetting the collection screen to its defaults.

Download handoff behavior:

- `View in portal` preserves Stalker's inline/store-state architecture. A
  type-compatible recently-viewed snapshot is carried as `openStalkerItem`
  into the normal category host, preserving regular series, embedded VOD
  `series[]`, or lazy Ministra VOD `is_series=1` shape. Candidate filtering
  rejects live items and the opposite movie/series namespace even when ids
  overlap. When the download snapshot carries an exact numeric provider
  category, that category wins over the recent record's virtual `vod` or
  `series` marker while the raw mode fields stay intact.
- When no compatible recent snapshot exists, only a movie download with an
  exact numeric provider category can form a metadata-only VOD target. A
  legacy movie without that category and every episode without a recoverable
  raw series mode leave `View in portal` unavailable instead of fabricating an
  unverified provider target.
- The provider-only marker is scoped to the resulting selected item. Its normal
  provider host supplies the seasons, episodes, and playback it can resolve,
  while the shared VOD or series UI suppresses local Offline and download
  controls. A later ordinary item open returns to normal provider presentation.

## Decision Rule For Future Changes

When deciding how a favorites/recent/search click should behave:

1. Follow the portal's canonical detail model.
2. Prefer local consistency within the portal over cross-portal sameness.
3. Only unify Xtream and Stalker behavior if the full detail architecture is being unified as well.

That means:

- Xtream browse/search: navigate to the canonical route.
- Xtream favorites/recent/global collection widgets: open collection-owned
  detail without switching playlist context. Use the current route when it can
  host Xtream detail, otherwise fall back to the matching global collection
  route.
- Stalker non-live items: open collection-owned detail without switching
  playlist context. Use the current route when it can host Stalker detail,
  otherwise fall back to the matching global collection route.

## Refactor Guidance

If a future change proposes that Stalker favorites/recent should deep-link into category routes:

- also update Stalker category-content and search behavior
- define a canonical Stalker detail route model first
- update architecture docs and portal skills together

If a future change proposes that Xtream favorites/recent should stay inline:

- keep the existing route-based detail pages reusable from the collection-owned
  detail host
- verify history/back behavior, playlist preservation, and dashboard handoff
  behavior still make sense

## Collection polling and nested playback

A refresh of the same Xtream favorite/recent item preserves its nested detail
injector, selected content and inline playback. The loaded source connection,
provider kind/ID and known content identity define that
lifetime; display-name and category hints do not reset it. A real source edit or
identity change still creates a fresh detail context. Pending source loads keep
the existing request-owner fence before applying any store changes.


## Global favorite channel folders

Folder metadata and assignments live in a versioned document owned by
`FavoriteChannelFoldersService`. Electron persists it through the existing
SQLite app-state bridge when available. Browser/PWA uses `USER_DATA_STORAGE`.
The connected profile has its own document, and folder organization is local to
the device. The existing provider membership stores, favorite ordering, and
optional favorite synchronization still own their respective data.
Browser writes serialize across tabs. On HTTP origins without Web Locks, a
dedicated IndexedDB connection holds exclusive ownership through the write.

The assignment key contains the source kind, playlist ID and channel identity.
For M3U, it stores a SHA-256 digest of the URL used to identify the favorite.
Xtream uses the provider stream ID. Stalker uses the provider ID and distinguishes
live and radio. Typed Stalker rows keep the same identity when another favorite
with the same provider ID is added or removed. An old standalone order entry for
the shared ID retains their group position and within-source order until the user
reorders the rows. Legacy Stalker favorites without provider IDs can be cleared by
matching their stored snapshots. A missing folder document is the existing flat
list. Creating a folder, moving saved channels, and deleting a folder write only
the folder document.
Deleting a folder clears all its assignments in the same write.

An M3U refresh that moves a household favorite to its channel's new address
([refresh merge](m3u-playlist-module.md)) calls `moveM3uChannels`, which moves
the assignment to the digest of the new address. It always writes the
household document, whichever profile is active, because the playlist
document's favorites are the household's. A channel already filed under its new
address keeps that folder.

Adding directly to a folder writes a pending marker before asking the provider
to save membership. The view publishes the folder change after both writes
succeed. A failed or interrupted final write leaves the favorite unfiled and a
retry checks membership before saving. A failed membership read stops the
operation before saving and leaves the dialog open for another attempt.
Folder choice and multi-select are independent of the playing channel. Reordering
a filtered folder places the reordered channels back into their slots in the
source scope’s full list. The collection header stays mounted above its content
when switching between Live TV, Movies and Series, so the content-type toggle
keeps its keyboard focus. On phones the channel list is capped to leave room
for the player.
Desktop drops highlight the destination and confirm the move with a brief CSS
effect that becomes a static highlight with reduced motion.

## Global favorite movie and series lists

`FavoriteVodListsService` keeps lists of favorite movies and series in its own
versioned document (`global-favorite-vod-lists-v1`, suffixed per household
profile), stored and locked like the folder document. Memberships map a title
key to list ids, because a title can be in several lists. The key is the source
kind, playlist ID, movie or series kind and the provider's own id (Stalker uses
`stalkerFavoriteReference` and adds the series mode when it is embedded or
lazy, since one id can serve several modes), with no credentials; M3U favorites are channels
and have no list key. Lists are a label over favorites: removing or clearing
favorites on the collection page forgets the removed titles' memberships, and
the Xtream and Stalker favorite stores report detail-page adds and removals
through `FavoriteChannelMembershipEvents` (title changes carry `contentType`;
the folder service ignores them), which forget them too. Deleting a list
clears it from every
membership in the same write. Empty memberships are not stored.
