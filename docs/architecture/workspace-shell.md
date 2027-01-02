# Workspace Shell

## Startup recovery and desktop menus

Source inventory readiness gates library views, but never sign-in or any
`/workspace/settings` section. A failed source read offers Retry, Open settings
and, when the update bridge is present, Check for updates. The richer recovery
controls and installed version/channel information load only on failure; native
fallback Retry and Open settings buttons remain usable if that chunk cannot load.
Recovery actions and their native fallback follow the shared application button kit.

Desktop Settings (`Cmd/Ctrl+,`) registers its router action immediately; it
also works when the richer recovery chunk cannot load. The desktop menu loads
the renderer maintenance service only for Check for Updates; recovery controls
load it with their deferred UI. A manual update check opens About, which already
renders checking, no-update, error, download and install states. Router
navigation preserves the unsaved-settings guard; checks use the saved update
channel. Repeating the command on About checks again; a download in progress or
ready to install is preserved and shown instead of starting another check.
Route navigation and native close requests share the settings confirmation
through the save or discard, so competing exits produce one dialog and one
decision.
macOS places commands in the application menu; Windows/Linux place
Settings in Edit and update checking in Help. Their frameless title bar has an
Open menu button beside the window controls that opens the native menu as a
popup; installing an application menu alone does not make it visible there.
Native custom labels use the OS
locale's bundled translations, falling back to English.
The View menu omits native reload commands so Cmd/Ctrl+R continues to open
Recent instead of reloading the renderer and interrupting playback.

Settings remain browsable while sources are pending or unavailable. A notice
offers a retry; backup, parental-lock and XMLTV source actions that require the
library are disabled. Ordinary preferences and update controls stay available,
subject to their existing runtime capabilities. `startup-recovery.e2e.ts`
exercises screen and native-menu recovery through a real Electron source-read
failure, including light/dark rendering.

This document records the current workspace-first shell contract. It is the
stable replacement for the older UI refactor summary.

Related:

- [Workspace Dashboard](./workspace-dashboard.md)

## Summary

- `/workspace` is the primary app surface.
- `WorkspaceShellComponent` owns the persistent frame: rail, header, optional
  context panel, content outlet, and external playback footer.
- Descendant workspace pages inherit `layout = 'workspace'` from the
  `/workspace` root route.
- Provider route trees now bootstrap through route-scoped session providers
  instead of nested provider shell components.

Core implementation:

1. `apps/web/src/app/app.routes.ts`
2. `libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.ts`
3. `libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.html`
4. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell.facade.ts`
5. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-route-state.service.ts`
6. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-search.service.ts`
7. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-search-sync.service.ts`
8. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-header.service.ts`
9. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-command-palette.service.ts`
10. `libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-xtream-import.service.ts`
11. `libs/portal/shared/util/src/lib/navigation/portal-route.utils.ts`
12. `libs/portal/shared/util/src/lib/navigation/portal-rail-links.ts`

## Route Contract

Current workspace routes:

1. `/` -> `/workspace`
2. `/workspace` -> functional redirect `workspaceEntryRedirect`
   (`WorkspaceStartupPreferencesService.resolveInitialWorkspacePath()`;
   `/workspace/dashboard` by default, `/workspace/sources` when the dashboard
   is disabled, or the last restorable route under
   `StartupBehavior.RestoreLastView` — `dashboard` itself is guarded by
   `dashboardAccessGuard`)
3. `/workspace/dashboard`
4. `/workspace/sources`, and `/workspace/sources/:sourceId/channels` for the
   [channel editor](channel-visibility.md), a focused page without context
   panel or header search
5. `/workspace/playlists/:id/:view` (plus `favorites` and `recent` siblings)
6. `/workspace/global-favorites`
7. `/workspace/global-recent`
8. `/workspace/search`
9. `/workspace/downloads`
10. `/workspace/settings/:section` (`/workspace/settings` redirects to
    `general`; the settings context panel links each section page; sections:
    `general`, `playback`, `epg`, `dashboard`, `remote-control`, `tmdb`,
    `parental` — see [parental lock](parental-lock.md) — `backup`, `reset`,
    `about`)
11. `/workspace/xtreams/:id/...`
12. `/workspace/stalker/:id/...`

Compatibility redirect:

1. `/settings` -> `/workspace/settings`

Provider route integration:

1. Every routed view renders inside the workspace shell (the only top-level
   paths outside `/workspace` are redirects), so views keep no standalone
   layout branches: the shell header owns search, Back and the playlist
   switcher.
2. Xtream and Stalker parent routes attach route-scoped session providers that
   bootstrap the active playlist, sync provider section state, and clean up
   provider-local state when the route is destroyed.
3. Xtream route bootstrap is DB-first for already imported Electron playlists:
   if the requested section has persisted categories and content, the route
   hydrates from SQLite even when the portal status probe reports unavailable,
   expired, or inactive. Fresh/no-cache Xtream routes still use the status probe
   to block remote imports before the loading overlay starts.
4. Workspace routes no longer rely on nested provider shell components for
   hidden local chrome.

### Watched history

The global Recently Viewed page opens on All sources by default. Its source
switcher scopes both history and Watched. Watched is a fourth content tab beside
Live TV, Movies and Series; it replaces the list inside the existing collection
frame instead of inserting a rail above it. The header and source switcher stay
visible. Live TV retains its full-height channel sidebar.

Selecting Watched uses `view=watched` on the same route; existing links still
open this tab. The tab mixes completed movies and series and opens their existing
detail views. Returning from a detail preserves the selected tab, source scope,
search and scroll position. Selecting another content tab returns to history.
The projection reads retained history and saved playback positions only while
Watched is selected. A series qualifies when a complete provider episode list
confirms its run is finished; skipped episodes or an empty main season keep
completion unknown without hiding a known next episode. Empty extras do not
block completion. Legacy Xtream episode-keyed history resolves to its parent
series, with matching parent progress taking precedence over colliding IDs.

The history reads positions in bulk for the relevant playlists and shares the
dashboard's [series list cache](workspace-dashboard.md#data-flow). Lazy Stalker
parents with saved episodes additionally use the existing reset-aware series
read, so a synced reset takes precedence over a legacy watched alias. Reset
barriers remain available for reconciliation but do not count as played activity.
The tab checks series in batches of twenty. Unknown progress or episode lists
stay out of Watched. Search filters candidates before the lookup budget is
applied. Sibling Stalker catalogs needed to resolve ambiguous progress come from
scoped history and count toward that budget even when their titles do not match
or their own progress is still unfinished.
Profile switches clear the projection and reject late progress reads from the
previous profile. List offsets are restored after loading; a new search or user
interaction cancels a pending restoration.
Existing provider progress IDs and backup formats remain unchanged.

## Shell Structure

The shell is intentionally split into four persistent regions:

1. Left rail:
    The desktop rail is 60 px wide (56 px at intermediate widths). Below
    640 px it becomes a 52 px horizontal row with contained scrolling.
    Navigation uses icons with localized tooltips and accessible names;
    visible captions are omitted to keep long translations from crowding it.

    1. Static workspace links for dashboard, sources, global search, global
       favorites, and recently viewed. Global search reads the SQLite worker
       bridge on desktop and searches the portals itself in a browser.
    2. Provider-aware context links derived from the active or current playlist.
    3. Settings remains a persistent footer shortcut in the rail. In
       [server storage mode](pwa-self-hosted.md#server-storage-mode) a server
       status shortcut sits above it: its dot shows online, offline or
       sign-in needed, and it opens Settings → Server. With household
       profiles on, a profile switcher button (the active profile's avatar;
       a `mat-menu` with the active profile checked, the others and "Manage
       profiles") sits between the two. The menu opens beside the rail, or
       below the phone's top bar, with an arrow to the avatar; the app provides it through `PROFILE_SWITCHER`, and other hosts
       render nothing.
    4. No brand mark: it only repeated the first workspace link (Dashboard,
       or Sources when the dashboard is off).
2. Top header:
    1. Leading Back slot: the current page's registered Back, else browser
       history while an in-app previous page exists, else nothing. The mouse
       Back button, Alt+← / Cmd+[ and the Electron window gestures run it.
       See [Header Back](#header-back).
    2. Playlist switcher.
    3. Route-aware search input and command palette trigger. Where search
       cannot run the field is left out, never shown disabled, and a
       standalone palette button keeps the pointer way into the palette.
    4. Contextual actions: the route's layout action (such as the guide),
       the live rail toggle and the parental lock.
    5. Global actions: Add source, the Downloads shortcut in Electron and
       the "More actions" overflow menu. A divider separates them from the
       contextual group and disappears when that group is empty.

    Keyboard shortcuts have no header button: the `?` key, the command
    palette entry and Settings → General → Help open the dialog of the
    shell-provided `WorkspaceKeyboardShortcutsService`. Settings reaches it
    with a dynamic import of the already-loaded shell chunk: a root service
    shared by the two lazy chunks would land in the startup bundle
    (`renderer.initialBytes`).

    When the header runs short of room, actions move into "More actions"
    (priority+). `workspace-shell-header-overflow.ts` holds the rules. The
    hide order is layout, rail toggle, parental lock, then Add source. Back,
    the switcher, search and downloads never move. The menu never holds a
    single action: one action and the menu trigger take the same room, so
    below two the action stays inline. A `ResizeObserver` on the header and
    its regions measures the room, so this works in any container, not only
    at a viewport breakpoint. The search field counts at a usable width:
    220px, or 120px in a header of 640px or less. Rows keep their icon,
    label, disabled state and checked state.
3. Main body:
    1. Optional left context panel.
    2. Main router outlet content. In server storage mode an offline banner
       with Retry takes the first row of `.workspace-content-frame`, above
       the scroller, so full-height pages keep their height.
4. Optional footer:
    1. External playback session bar when a docked session is visible.

The app-wide source connection warning has its own row outside the shell.
Electron places it below the workspace to clear the window controls, and the
workspace fills the remaining height so both navigation footers stay visible.
The browser places the warning above its route. In Settings, section groups
scroll independently above the pinned About link.

### Content surface corner

`main.workspace-content` (the scroller) sits in `.workspace-content-frame`.
The frame carries the surface's 16px top-left radius and its shadow and never
clips; the scroller clips to a rectangle and is a stacking context; a 16px
corner piece on the frame paints the notch in the body colour. The radius used
to sit on the scroller, which made Blink clip every composited effect inside it
(the rail chevrons' and hero controls' `backdrop-filter`, running transform
animations, isolated groups) through a mask layer synthesized per effect: its
shader path for rounded clips needs four equal radii on macOS and a
translation-only transform between the clip and the effect, and the fallback
mask is the size of the whole clipped area, about 24 MB of tile memory at 2x
on a 16" display. A dozen of them took the dashboard past Chromium's 512 MB
tile budget (`tile memory limits exceeded`, blank tiles while scrolling).
`apps/electron-backend-e2e/src/compositing.e2e.ts` guards it: no
drawing layer without an owner node and without a compositing reason (a
synthesized mask, unlike any content layer) may span half the content area,
and the backdrop-filtered controls must really be composited, so the check
cannot pass on a page with nothing to clip.

### Layout slides

When a route change adds or removes the context panel, the content frame
moves by the panel's width (323 px on desktop), and when Back or the phone
drawer toggle appears or leaves, the header controls after it move by the
slot's width (44 px). Both happen in the frame that swaps the page, so they
used to be one jump: a layout shift of 0.233 in the open-source journey,
0.222 of it the content frame (see
[performance journeys](./performance-journeys.md#j2-open-source-open-a-source-to-a-browsable-list)).

`LayoutSlideDirective` (`workspace-shell/layout-slide.directive.ts`) turns
these jumps into a 180 ms slide, the duration of the context panel's own
width transition. The new layout applies at once; each target starts
translated back to the position it had and animates its transform to none
(FLIP), so nothing waits for the animation and Chromium records no layout
shift for a transform. The shell's `.workspace-body` slides
`.workspace-content-frame` when `showContextPanel` changes; the header slides
the drawer toggle, switcher, search and action groups when its leading
navigation (Back, drawer toggle) changes.

1. **Previous positions.** `offsetLeft` values, which ignore transforms, are
   recorded after every render in which the slide key or the record key
   changed (the header's record key covers the other inputs that move its
   controls: settings route, no playlists, parental lock, shortcuts,
   overflowed actions, search visibility) and
   when the host or a target resizes (window resize, a context panel folding
   or being dragged wider). A slide therefore starts where the target was
   last laid out, and a target that has no recorded position or did not move
   is left alone.
2. **The uncovered strip.** The frame is narrower beside the panel than
   without it, so the side it moves away from would show the body colour
   during the slide. While a slide runs the target carries
   `layout-slide-active` and the uncovered widths as `--layout-slide-start`
   and `--layout-slide-end`; the frame's stylesheet extends the content
   surface over that strip with an `::after` below the scroller.
3. **Back fades in** over the same 180 ms, so the switcher still sliding away
   from its slot does not draw over the arrow.
4. **Reduced motion.** Under `prefers-reduced-motion` there is no animation:
   the jump (and its layout shift) remains.
5. **Compositing.** While it runs, each slid target is its own composited
   layer (`ActiveTransformAnimation`): the frame at its width plus the
   covered strip (1220×664 CSS pixels at 1280×720), the header controls a
   few small ones. No synthesized clip mask appears, because no ancestor of
   the frame clips with a radius ([content surface
   corner](#content-surface-corner)), and the layers go away when the slide
   ends: `perf:compositing` reads the same layer and mask counts on every
   route as before the slides (#1895).
6. **Not covered.** A slide does not change what the route renders. Going
   back from a portal to the dashboard used to lay the new dashboard out
   below the old page before the old page left, a shift a slide cannot
   hide. That was the route swap, fixed at its cause (see
   [Route swaps](#route-swaps)).

`WorkspaceShellComponent` binds only to `WorkspaceShellFacade`. The facade is
kept as a thin template-facing API and delegates ownership to component-scoped
services:

1. `WorkspaceShellRouteStateService` owns current route parsing, rail links,
   context-panel state, dashboard startup preference, and playlist source
   signals.
2. `WorkspaceShellSearchService` owns the route-aware header search capability
   and public search actions.
3. `WorkspaceShellSearchSyncService` owns the search query signals, debounced
   application, provider-store synchronization, and query-param sync.
   Query-only replacements preserve the current entry's validated
   `collectionViewState` (content tab and playlist scope), so Back/Forward
   retain the collection view. Router bookkeeping and one-shot detail
   handoffs are not copied into the replacement.
4. `WorkspaceShellHeaderService` owns playlist title/subtitle, account/info
   actions, and refresh action state. It has no clear action: clearing
   recently viewed or favorites belongs to the collection page.
5. `WorkspaceShellCommandPaletteService` owns command-palette dialog lifecycle
   and recent-command recording.
6. `WorkspaceShellXtreamImportService` owns Xtream import/refresh overlay
   state and labels. Remote import phases and refresh preparation of the
   shown playlist (of any playlist on the dashboard) show the overlay at
   once. A session that has only read the saved catalog (`loading-cached`,
   `isImporting` still false) shows it only after
   `XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS` (300 ms), so a warm open goes from
   the skeleton to the page without flashing the overlay, while a slow or
   stuck cache read still blocks and stays cancellable.

When adding shell behavior, prefer placing it in the service that owns the
nearest existing state. Keep `WorkspaceShellFacade` as a stable re-export layer
for the template unless the template contract itself intentionally changes.

### Route swaps

The router's activation runs in one task, outside change detection:
deactivation destroys the old routed view, then activation creates the new
one and inserts its host element into `main.workspace-content` at once.
`WorkspaceShellRouteStateService.currentUrl` is set on `NavigationEnd`, which
the router emits synchronously after activation, so the shell's state does
not lag the outlet. The shell re-renders (the context panel leaves, the
content frame slides) in the next change detection. With event coalescing
that runs in the next `requestAnimationFrame`, before that frame paints.

The app does not provide `provideAnimations()`. Nothing uses
`@angular/animations` triggers (Material animates with CSS), and that
package's renderer queues every DOM removal until the end of the next change
detection, while insertions apply at once. Leaving a portal section for the
dashboard therefore inserted the dashboard below the still-present portal
page, and the old page left only in the coalesced tick. In between, Chromium
laid out the document with both pages, the dashboard at y=720 in a 720 px
window, and scored the swap as one layout shift: 0.337 at 1280 px, 0.394 at
900 px, 0.723 at 420 px (measured with a `layout-shift` observer in the
`electron-performance` build). With the default DOM renderer the old page is
removed in the same microtask, before the new one is inserted, and the swap
records no shift. `app.config.spec.ts` keeps the animations renderer out, and
`workspace-route-swap.e2e.ts` asserts that no mutation checkpoint holds both
pages and that neither the dashboard nor the content pane shifts.

Destroy hooks therefore run with the view's DOM already detached; the
[UI guidelines](./iptvnator-ui-guidelines.md) ("No animations module") say
how hooks record geometry and focus instead.

Do not add `provideAnimations()` or `provideAnimationsAsync()` back; animate
with CSS. A leave animation (`animate.leave` included) delays its element's
removal in the same way, so a routed page must not carry one.

## Header Back

The header's leading slot is the workspace's one page-level Back. Pages do not
render an arrow of their own: they register a `WorkspaceBackTarget`
(`@iptvnator/portal/shared/util`) with `WorkspaceBackNavigationService`
(`@iptvnator/portal/shared/data-access`), normally through
`registerWorkspaceBack()`, which registers for the calling component's
lifetime while its optional `available` predicate holds. The newest
registration wins, and each release removes only its own target. The button
(`data-test-id="workspace-header-back"`) sits beside the macOS traffic lights,
never scrolls, and has Electron `no-drag` hit testing. A target supplies its
label (else the translated "Back"), whether Escape on the page runs it, and
`run()`.

| Page | Registered by | Back runs | ≤640 px |
| --- | --- | --- | --- |
| Portal, collection, offline and recording details | `PortalDetailShellComponent` while `backAvailable()` | the host's `backClicked` | replaces the drawer toggle |
| Watched history | `GlobalCollectionRouteComponent` while the Watched grid is open | history Back, with Recently Viewed as the parent | replaces the drawer toggle |
| Xtream and Stalker Discover and actor pages | `DiscoverViewComponent`, `ActorViewComponent` | the route's history Back; parent: the catalog section Discover lists (`vod` for movies, `series` for TV), the portal's default section for actor | (no drawer) |
| In-portal search, Xtream and Stalker | `SearchLayoutComponent` while `backAvailable()` and no inline detail replaces the results | history Back; parent: the portal's default section | (no drawer) |
| Settings | `WorkspaceSettingsContextPanelComponent`, which exists exactly while the settings route shows | history Back; parent: the first workspace view (`WorkspaceStartupPreferencesService.resolveDashboardPath()`: the dashboard, or sources when it is hidden) | beside the drawer toggle |

Detail-page semantics (Escape, browse and watch) are in
[Portal Detail Navigation](./portal-detail-navigation.md#detail-scroll-and-focus).

**History fallback.** Without a registration, the header shows Back while the
previous history entry is an in-app one, and runs `Location.back()`. The
service reads that from the Navigation API: the previous entry must be
same-document (`NavigationHistoryEntry.sameDocument`), so the router pushed it
after this document loaded. Entries from before a reload or from another page
of the origin never count, and the fallback can neither leave nor reload the
app. `currententrychange` keeps it current through pushes, replacements,
traversals and guard-cancelled Back navigations that the router rewrites.
Without the Navigation API (older Safari and Firefox, jsdom) there is no
fallback; registered pages are unaffected. The fallback reads "Back" and
advertises no Escape, because no page handles one for it. Pages that set
`backAvailable=false`, such as M3U details, therefore show it too when they
were reached by navigation.

**Parent fallback.** "Parent" in the table above: a registered page whose
Back is history Back calls `WorkspaceBackNavigationService.back(resolveParent)`
instead of `Location.back()`. It runs `Location.back()` while the previous
entry is an in-app one, by the same Navigation API test as the history
fallback. Without the API (older Safari and Firefox) the router's history
depth decides (`trackRouterHistoryDepth`): the document's first navigation is
depth 0, a push adds one, a replacement keeps it and a traversal restores the
depth recorded for its entry. The lazy workspace shell creates the service
after the first navigation began, so the tracker adopts the router's current
or last navigation: a first one is depth 0, a later one leaves the depth
unknown. A traversal to an entry from before a reload
leaves the depth unknown and keeps `Location.back()`, which then has a
previous entry. Otherwise the page opened
the session (a deep link, a reload or a restored view), where
`Location.back()` does nothing in Electron and leaves the app in a browser.
The service then navigates to the page's parent with `replaceUrl`, so history
Back cannot return to the page just left; with nothing in-app before it, the
parent shows no history fallback. The resolver returns a URL or router commands, may be asynchronous, and
returns null when the page knows no parent, which keeps `Location.back()`.
Starting another navigation while the parent resolves discards that pending
Back action, so a delayed lookup cannot replace the newer page.
Portal pages build their parent with `workspacePortalCommands()`
(`@iptvnator/portal/shared/util`) from the route's `:id`; without a section,
the portal route's `redirectTo` picks the default section within the same
navigation, so the replacement still applies. Detail pages keep their own
return logic (`backClicked`).

When there is nowhere to go, the slot is empty rather than a disabled arrow.
Sessions often start on a page that never navigates (an M3U playlist or live
TV), where a disabled arrow would stay for the whole session. When Back first
appears or leaves, which happens only at the start of the history and together
with a route change, the switcher and search slide by the slot's width instead
of jumping (see [Layout slides](#layout-slides)).
There is no Forward button: Stalker inline details are store state, not
history entries, so Forward would skip them.

**Platform gestures.** The mouse Back button, Alt+← (Cmd+[ on macOS) and, in
Electron, the window's `app-command` `browser-backward` (Windows and Linux:
mouse Back buttons and the Browser Back key) and trackpad `swipe` left (macOS)
run the same action as the header button, through
`WorkspaceBackGesturesService` (shell-provided). Each gesture has one of
three results (`WorkspaceBackGestureResult`):

- `back`: the header has a target and nothing sits above the page, so
  `WorkspaceBackNavigationService.goBack()` runs. "Above the page" is document
  fullscreen (a fullscreen player), an open phone context drawer, a showing
  CDK backdrop, or a visible `[role="dialog"]`, `[role="alertdialog"]` or
  `[role="menu"]` outside hidden, `inert` or `aria-hidden` subtrees.
- `blocked`: something sits above the page. Nothing navigates, and the
  gesture is still swallowed, because browser Back would navigate under the
  dialog (which then closes) or out of the fullscreen player.
- `none`: the header has no Back. The gesture stays the browser's: in the PWA
  it may leave the app, as browser Back does.

Unless the result is `none`, the browser's default is prevented (the mouse
press on `mouseup` and `auxclick`, listened to in the capture phase), so the
browser cannot take a second history step. In Electron the mouse Back button
is prevented even then: Electron's Chromium steps through history on an
unprevented press itself, also to entries from before a reload, which reloads
the app.

- **Chord.** `navigate-back` in `keyboard-shortcut-definitions.ts` lists it in
  the shortcuts dialog; `isWorkspaceBackShortcut()` matches it, on macOS also
  by the `BracketLeft` key position for layouts that type `[` with Option.
  `WorkspaceKeyboardShortcutsService` handles it in a capture-phase document
  listener and stops a chord that runs Back there, so a focused carousel, tab
  list, guide or player does not also read it as a plain arrow; a blocked
  chord is prevented but still reaches the dialog or menu. It is ignored
  while typing (Alt and Option arrows edit text). A held chord runs Back
  once: its repeats follow its first press until a key is released, so after
  a press that ran Back they are swallowed even when the page it reached has
  no Back left, and the browser cannot step on them.
- **Electron.** `attachWindowBackGestures()`
  (`apps/electron-backend/src/app/services/window-back-gestures.ts`) forwards
  the two window events over the main → renderer push channel
  `WINDOW:BACK_REQUESTED` with the source (`app-command` or `swipe`); the
  preload's `onWindowBackRequested` passes only those two values on. The
  renderer subscribes only when
  `RuntimeCapabilitiesService.supportsWindowBackGestures` reports the
  subscription, so an older preload forwards nothing. `browser-forward` and
  `swipe` right are not forwarded. `swipe` needs macOS's "Swipe between
  pages" set to two or three fingers. On Linux Electron raises `app-command`
  for the keydown and the keyup of the Browser Back key alike, so the main
  process takes that key in `before-input-event` instead (Back once per
  press, the key never reaches the page) and leaves `app-command` to mouse
  Back buttons.
- **One press, two events.** In Electron on Windows and Linux a mouse Back
  press also reaches the window as `app-command`: with the release on
  Windows, on press on Linux, and before or after the renderer sees the
  button. Whichever half comes first runs Back and the other is consumed. A
  command that arrives while the button is down belongs to that press however
  long it is held; otherwise a command and a press (or a press and a command)
  within `BACK_PRESS_TWIN_MS` (500 ms) of each other pair. Each press pairs
  once, so two quick presses still go back twice, and the chord and the swipe
  never pair.

Electron E2E `back-gestures.e2e.ts` drives each gesture (the mouse through
CDP's `back` button, the window events emitted on the `BrowserWindow`) and
checks that each goes back one history entry, a paired press goes back once
(also when held), Forward does nothing, and the gestures wait while typing
(the chord) or with a dialog open. Web E2E `workspace-header-back.e2e.ts`
checks that the mouse Back button and the chord step once in the browser.

**Phone width.** `phoneDrawerToggle` sets how Back shares the leading slot with
the context drawer toggle. `replace` (the default) takes the toggle's slot: a
detail page's drawer belongs to the list that Back returns to. `beside` keeps
both: the settings drawer holds the page's own sections. `yield` hides Back
while the toggle shows: the history fallback must not cost a category list its
only way into the drawer, and two navigation icons do not fit beside the
switcher. The platform gestures above and browser Back still work there.

**Left in place.** These controls stay inside their surface on purpose:

1. Downloads offline and recording detail error states keep their labelled
   "Back to Downloads" button beside Retry or Remove. It is the error state's
   recovery action, not page chrome; the header shows the same Back.
2. Back controls internal to a surface, which leave a panel rather than the
   page: the Embedded MPV dock panel.
3. The M3U player sidebar's Home button, which renders only outside the
   workspace shell.

## Context Panel Rules

The root drawer service keeps shared open and closed state. The lazy workspace
shell owns the navigation and viewport listeners and detaches them when it
is destroyed. On compact Android, entering Settings opens the section index.
The initial redirect to General belongs to that same navigation. Choosing
General from the index shows the section even when the URL is unchanged.
Explicit section links and settings searches open the requested detail.

The shell decides which secondary panel to show from the current route:

1. `/workspace/sources`
    1. `WorkspaceSourcesFiltersPanelComponent`
2. Xtream category sections (`live`, `vod`, `series`)
    1. `WorkspaceContextPanelComponent`
3. Stalker category sections (`itv`, `radio`, `vod`, `series`)
    1. `WorkspaceContextPanelComponent`
4. `/workspace/settings/:section`
    1. `WorkspaceSettingsContextPanelComponent`
5. Downloads sections
    1. `WorkspaceCollectionContextPanelComponent`
6. `/workspace/global-favorites` on Live TV, once a folder exists, and on
   Movies or Series, once a list exists
    1. `WorkspaceFavoriteFoldersPanelComponent`

Favorite channel folders use the same context drawer on phones. The first folder
action lives above the flat channel list and moves to the folder panel when it
opens. All channels and Without folder use the same source and search filters
as the list. The folder filter changes the rows available for browsing without
changing the mounted player or its selection. Returning to Live TV restores its
folder within the page.

Movies and Series use the same panel for lists of favorite titles
(`kind: 'lists'`). A title can be in several lists, so the panel filters the
grid and never moves a title: All movies or All series, Not in a list, then the
user's lists, with counts for the tab on screen. The grid's bookmark button
opens a menu of checkboxes that save on click, plus New list. The view belongs
to the grid tab and clears only its own kind of panel state, so the Live TV
folders and the lists never remove each other's panel. Both kinds share the
panel's fold state.

Right-clicking a user-created folder opens its rename and delete actions. The
menu targets that folder without selecting it. If a deleted folder was active,
the list switches to Without folder, or returns to the flat list if it was the
last folder. The deleted folder's channels stay in Favorites.

The global Favorites header sits above the content and keeps its title,
actions, and content tabs in place when switching tabs or folding the
channel list. The desktop filters align to the right and use the viewport
width for their row layout, irrespective of the folders panel's width.
The header carries the list's restore button. Channel rows
stack the favorite and overflow actions. The list's overflow menu enters
bulk selection, and finishing selection restores focus to that menu.
On entry, Favorites defaults to "All sources" if the current source is
empty and another has saved items. Explicit scope links, history and manual
choices take precedence. Returning to "This source" or removing the last
item leaves it selected. The heart mascot and saving hint fill the content
pane below the header. The channel list, its toggle and its keyboard
shortcut stay inactive until the list returns. The header keeps the source
switch and folder controls. When another source has favorites, the hint
offers "All sources" instead. A failed check leaves the saving hint in place.
Recently viewed always offers "All sources" in an empty source. Short panes
scroll to keep actions reachable.
On desktop, the folders header has the same hide chevron as a portal's
category panel. The show-folders chevron is at the start of the collection
header, even while the channel list is folded. The two states are saved
independently, and the phone drawer can open regardless of the desktop state.
A newly created first folder opens the folder rail.
The desktop folder rail uses the shared edge resize handle and remembers its
own width. Its responsive cap leaves room for the channels and player while
preserving the preferred width for larger windows.

The context panel is part of the shell contract. New workspace-level routes
should explicitly decide whether they need one rather than adding local
sidebars inside feature pages.

Xtream and Stalker category panels preserve provider/server category order by
default. The panel header exposes a sort menu next to category search with
`Server sorting`, `A-Z`, and `Z-A`; when alphabetical sorting is active,
synthetic "all categories" entries stay pinned before sorted provider
categories. Search and sort render disabled while the categories load (beside
the disabled Manage categories button), so the header row has its final width
under the skeleton instead of growing by two buttons when the list arrives;
they are hidden only once a load ended with no categories.

On live sections the category panel can be folded away independently of the
channels list; the folded panel is reachable as a popover from the channels
header through the `LIVE_CATEGORIES_POPOVER` token the shell provides. The
three nested levels, their affordances and persistence are specified in
`iptvnator-ui-guidelines.md` ("Collapsible Live Sidebar").

A category click in a LIVE section (Xtream `live`, Stalker `itv` and `radio`)
changes only the selected category: the live layouts keep playback separate
from the browsed category, so the handler must not clear it — the channel the user
is watching keeps playing while the sidebar re-filters (Xtream: #936; Stalker:
`onStalkerCategoryClicked` returns before `clearSelectedItem()`). VOD and
series category clicks do drop the open detail (`setSelectedItem(null)` /
`clearSelectedItem()`) because they navigate to a list route.

Xtream `/live` and `/live/:categoryId` share one URL-matched route definition.
Changing or clearing a category from a deep link (including Recently Added)
keeps the live layout and embedded player mounted, rather than reopening the
channel. The matcher retains `categoryId` for existing consumers; the parental
guard checks category changes and allows the category-less root without a PIN.
Shell category-route detection reads consumed URL segments and parameters,
not a literal route configuration path.

The channel header offers **Show playing channel** when browsing excludes the
active channel. It returns to that category and focuses the row without
restarting playback; remote commands retain captured playback order. See the
[queue and reveal contract](./remote-control.md#live-channel-return-and-playback-order).

## Search And Navigation Rules

Search is shell-owned and route-aware:

1. On settings routes, searches the settings themselves (see
   [Settings search](#settings-search)).
1. On the dashboard, an active Xtream source keeps its advanced search
   (Enter opens that source's search page). Otherwise the desktop app makes
   the field a launcher for global search ("Search all playlists...", Enter
   opens `/workspace/search?q=`). Without a searchable source the field is
   left out; a browser counts Xtream and Stalker sources only, because M3U
   channels are searched through the desktop index.
2. Enabled on sources routes.
3. Enabled for `/workspace/search`, the routed global-search view, in
   every runtime. `Ctrl/Cmd+F` opens this route in Electron only (a browser
   keeps its own find) and focuses/selects the header search input instead
   of opening a fullscreen dialog. In a browser the page itself searches
   the Xtream sources (`PwaXtreamGlobalSearchService`): the source whose
   catalog is in memory is searched at once, every other source waits for
   the "Search the remaining sources" button, because it has to download
   its whole catalog first. Two sources load at a time, each source shows
   at most 20 matches per kind with a link to its own search, and catalogs
   the search loaded are released again past a budget of 300,000 rows. The
   phone tab bar keeps the link in More: the header field already opens
   it.
4. Enabled for supported Xtream and Stalker content/search views.
5. Placeholder text and search handling vary by provider and section.
6. Input changes are debounced before route/store updates are applied.
7. Global search uses the header input as its primary input and writes the
   search phrase to the `q` query parameter, so history/back-forward behavior
   matches the rest of the workspace. Applying the query after the debounce
   or with Enter searches the local Xtream and M3U catalogs. A query of at
   least two characters also searches configured Stalker portals for the
   selected Movies and Series filters. Local results appear without waiting
   for Stalker, and all results use the same cards and **Group results by
   playlist** setting. An inline status shows pending searches, and a failed
   portal offers Retry. Stalker contributes the first page from each catalog
   and links to the full portal search when more results may be available.
   Opening a result keeps the global query in its Back target.
8. The URL is authoritative for the search box only when it carries search
   intent. `WorkspaceShellSearchSyncService` re-reads `q` on every
   `NavigationEnd`, but an **app-initiated** navigation that stays on the same
   page and carries the term already applied is always ignored — whether or
   not a debounce is still pending. Otherwise a page writing an unrelated
   query param (a downloads filter chip, a refresh bump) or the router echoing
   back our own trimmed `q` would reset the box to the applied term, eating
   everything typed since: the whole word while the first keystroke is still
   debouncing, or a just-typed trailing space once the debounce has fired
   ("Bein " would snap to "Bein" and typing on would yield "BeinSports").
   Applied terms are always stored trimmed (`applySearchQuery` and
   `setSearchState` both trim), so the echoed `q` compares directly; the box
   keeps exactly what the user typed. Pages are free to write their own query
   params while the user types; they must not assume the shell will re-apply
   the search afterwards.
9. Browser history overrides that guard. The exemption is keyed on
   `Navigation.trigger === 'imperative'`, so back/forward always re-applies
   what the history entry carries, even mid-typing.
10. Applying a term explicitly supersedes a queued one. `applySearchQuery()`
    cancels any pending debounce, so the Enter key committing a trimmed term
    cannot be overwritten a moment later by the untrimmed keystroke still
    waiting behind it.
11. Xtream and Stalker category scopes can be cleared by clicking anywhere on
    the header scope chip or by clicking the selected sidebar category again.
    Both actions merge the current input into the destination URL, including
    text still waiting for the search debounce, and return to all items in the
    current section. Scope-only navigation uses transient router `info` to keep
    raw whitespace, newer keystrokes and the pending debounce. URL writes wait
    for that navigation to settle so a debounce cannot supersede it. Debounce
    completion also reconciles `q` when the input returns to the already applied
    term; `q` stays trimmed and history remains authoritative. During live playback the
    all-channel sidebar stays available after clearing an empty search, without
    remounting the player.
    Clearing an empty input removes `q` while preserving other
    query parameters. The clear control and action are limited to Xtream
    `live`/`vod`/`series` and Stalker `itv`/`radio`/`vod`/`series`; retained
    category state must not make collection or advanced-search scopes
    dismissible. Both entry points share the provider-state reset and
    navigation action. Live playback remains selected; VOD and series details
    close when returning to the list. The category name and close icon form
    one button with a neutral hover and keyboard-focus highlight that remains
    visible in both themes; hovering the search field does not highlight it.
    The all-items scope stays non-interactive.

Rail navigation is also shell-owned:

1. Workspace-global entries are static.
2. Provider entries come from `buildPortalRailLinks(...)`.
3. On dashboard, sources, settings, global search, global favorites, and global
   recent, the shell falls back to the currently selected playlist so provider
   navigation remains available even outside a provider route.

Command palette behavior is shell-owned but view-extensible:

1. The shell resolves commands into groups in fixed order: current view,
   this playlist, global, then settings. The settings group appears only for a
   non-empty query and holds at most six settings matches (see
   [Settings search](#settings-search)).
2. Shell-owned commands are derived from route context and current playlist
   state; empty groups are omitted instead of rendering disabled placeholders.
3. Workspace features contribute current-view commands through
   `WorkspaceViewCommandService`.
4. Header shortcut actions can opt into palette exposure by attaching palette
   metadata through `WorkspaceHeaderContextService`.
5. Filtering matches command labels, descriptions, and keywords, and keyboard
   selection always lands on the first enabled command.
6. A "Recently used" section is rendered above the standard groups when the
   query is empty and at least one stored id resolves to a visible+enabled
   command; ids are persisted via `RecentCommandsService` (capped at 5,
   stored at `STORE_KEY.RecentCommands`). Storage is **not** pruned by route
   visibility — a navigation command like `Open sources` is invisible while
   the user is on `/workspace/sources` but the id stays in storage so it
   reappears in the recent section after navigating away.
7. Six "Switch player to X" commands are registered globally by
   `WorkspacePlayerCommandsContributor` (VideoJS, HTML5, ArtPlayer, Embedded
   MPV, MPV, VLC). Each command carries a `requires` flag gating its
   visibility: the MPV/VLC ("managed-external") entries are visible only when
   `RuntimeCapabilitiesService.supportsManagedExternalPlayers` is true, and the
   Embedded MPV ("embedded-mpv") entry is visible only after the command
   palette lazily preloads an async `window.electron.getEmbeddedMpvSupport()`
   check and it resolves to `supported` (mirroring the Settings dropdown gate).
   Do not run this Embedded MPV support check from workspace shell bootstrap:
   supported desktop builds may load the native addon while resolving
   capabilities. The entry matching the current `SettingsStore.player()` value
   is disabled. The new player setting applies to the next playback session; an
   existing stream is not re-mounted.

### Settings search

Settings rows are searchable from the header search on `/workspace/settings`
and from the command palette. Both use the same index and ranking.

1. The index is `SETTINGS_SEARCH_ENTRIES` in
   `libs/workspace/shell/util/src/lib/settings-search/`, published through the
   `@iptvnator/workspace/shell/util/settings-search` sub-entrypoint. Eager
   code imports the main shell util barrel, so the index stays out of it and
   ships only in lazy chunks (the initial-bytes ratchet enforces this).
2. Each entry names its section, title and description translation keys,
   untranslated synonyms (`keywords`), runtime `requires`, and an optional
   `fallbackId`. Section definitions (`SETTINGS_SECTION_DEFINITIONS`) are the
   single source for the settings navigation too.
3. Every titled `.setting-item` in the section templates carries
   `data-setting-id`. `settings-search-registry.spec.ts` fails when a row, id,
   title key or description key drifts from the index, so a new settings row
   must be added to the index in the same change.
4. `SettingsSearchService.search()` matches the translated title and
   description of the current language plus the keywords; every query token
   must match (AND), and a label prefix outranks a word start, which outranks
   an inner match. Rows whose `requires` the runtime lacks are never returned.
   Embedded MPV rows depend on a lazy support probe
   (`ensureEmbeddedMpvSupportLoaded()`), run when the settings page or the
   command palette opens, never from shell bootstrap; frame copy also needs
   `frameCopyAvailable`, matching the settings page gate.
5. Settings routes use `local-filter` search mode, so the term lives in `q`.
   While `q` is set, the settings page shows ranked results in place of the
   section page and the settings context panel shows per-section match
   counts, muting sections without matches. The search box is shown on
   settings even when no playlist exists.
6. Choosing a result, pressing `Enter` in the header search (best match), or
   picking a settings command in the palette calls `reveal()`: it navigates
   to the section page without `q` (which clears the box) and the page
   scrolls to, focuses, and briefly highlights the row once the form is
   hydrated. A row hidden by the current form state falls back to its
   `fallbackId`, the control that makes it appear. A reveal must win over the
   typed term: `WorkspaceShellSearchSyncService` drops a keystroke still
   waiting for its debounce through `onReveal()`, and Enter does not apply
   the term first, because either `q` sync navigation would supersede the
   reveal navigation. Keyboard users keep a `:focus-visible` ring on the row
   after the highlight fades.
7. `Ctrl/Cmd+F` on settings focuses the header search instead of opening
   global search.

Keyboard shortcut help is shell-owned:

1. `WorkspaceKeyboardShortcutsService` is provided by `WorkspaceShellComponent`.
   It owns the workspace-scoped `document:keydown` listener for `?` /
   `Shift+/`, and a capture-phase one for the Back chord (see
   [Header Back](#header-back)).
2. The listener ignores events from inputs, textareas, selects, and
   content-editable elements via `isTypingInInput(...)`.
3. `libs/portal/shared/util/src/lib/keyboard-shortcut-definitions.ts` is the
   metadata registry for shortcuts shown in the help dialog and documented in
   README. `keyboard-shortcuts.ts` owns the display transformation and help
   trigger detection.
   Shortcuts that only work through the Electron bridge, such as embedded MPV
   controls, must set `electronOnly: true` so the PWA dialog does not advertise
   unavailable commands.
4. New custom shortcuts should be added to that registry when the handler is
   added. Do not include native browser/editor behavior such as `Tab` or
   platform text editing shortcuts.

## Window Chrome And Custom Title Bar

The Electron window hides the native title bar on all desktop platforms
(`titleBarStyle: 'hidden'` in `apps/electron-backend/src/app/app.ts`):

1. macOS keeps the native traffic lights (`titleBarOverlay: true`,
   `trafficLightPosition` from `MACOS_TRAFFIC_LIGHTS_POSITION` in
   `@iptvnator/shared/interfaces`); the renderer draws no window buttons.
   The lights sit in the header band (`--workspace-header-band`, 56 px) over
   the rail and the header's leading padding. The macOS rail
   (`.app-rail.is-macos`) starts its first link below the band: level with
   the content area and the dashboard hero, with its hover surface clear of
   the lights. The header's content starts 84 window pixels from the
   window's left edge (60 px rail plus 24 px padding). macOS 26 ends the
   lights at 76 (earlier releases at 68), which is where Back's left edge
   sits at 100 % because of its 8 px pull-in.

   App zoom (see "Zoom level") scales CSS pixels but not the lights. On
   macOS, `TrafficLightsClearanceDirective` on `.workspace-shell` reads the
   page zoom factor (`outerWidth / innerWidth`, refreshed on `resize`) and
   publishes the clearance in CSS pixels as `--traffic-lights-clear-x` (84
   window pixels) and `--traffic-lights-clear-y` (48: the lights' bottom
   plus a gap). Zoomed out, the band grows to the vertical clearance, so the
   lights never overlap the content area. The header's leading padding grows
   to the horizontal clearance, less the rail column
   (`--workspace-header-lights-inset`). At 100 % both match the default
   layout. Off macOS nothing is published and the defaults apply. The phone
   layout, which puts the rail in a row above the header, ignores the
   inset. `window-controls.e2e.ts` ("macOS traffic lights") checks the rail
   alignment, the first header control (the switcher on the first page,
   which has no history fallback yet, then a detail page's Back) and the
   content top at default and minimum zoom.
2. Windows and Linux use renderer-drawn window controls
   (`app-window-controls`, `libs/ui/components/src/lib/window-controls/`).
   `frame` is intentionally left untouched so native resize borders and
   window snapping keep working.

On Windows and Linux, **Settings → General → Hide window controls** hides
the whole strip, including Open menu. It defaults to off. Saving the setting
mounts or removes the controls and toggles the `frameless-platform` spacing
without a restart. The rail's Settings link stays available to restore them.
The setting and its search entry both require `usesCustomWindowControls`.
At startup the strip mounts with the first render. CSS hides it until
the first settings read completes. A synchronous settings watcher applies
the body class without scheduling another Angular render for the default.
A failed read leaves the buttons visible. Neither source loading nor EPG
reconciliation delays them.

The controls are mounted in `app-root` (not inside the workspace
header) as a `position: fixed` top-right overlay so they stay clickable
above full-window content such as Material dialog backdrops — the same behavior as the macOS traffic lights. Because
CDK overlays render as popovers in the browser top layer (above any
z-index), the component host is itself a `popover="manual"` element: it
enters the top layer on init and re-enters it (hide + show) whenever
another popover opens, so the controls always paint last. The
`z-index: 10000` remains only as a fallback when the popover API is
unavailable. They render only when
`RuntimeCapabilitiesService.usesCustomWindowControls` is true (Windows/Linux
Electron with the window-control bridge methods available); the PWA and
macOS never mount them.

IPC contract (constants in `libs/shared/interfaces/src/lib/ipc-commands.ts`,
handlers in `apps/electron-backend/src/app/events/window.events.ts`):

1. `WINDOW:MINIMIZE`, `WINDOW:TOGGLE_MAXIMIZE`, `WINDOW:CLOSE`,
   `WINDOW:GET_STATE` are `ipcMain.handle` channels resolved from the sender
   WebContents. Close goes through `win.close()` so the existing
   window-bounds persistence in `app.ts` still runs.
2. `WINDOW:STATE_CHANGED` is pushed main → renderer on
   maximize/unmaximize and on the fullscreen events —
   `enter/leave-full-screen` plus the `enter/leave-html-full-screen`
   variants emitted for HTML-element fullscreen (video player
   fullscreen) — so the maximize/restore glyph stays correct for
   externally triggered changes (double-click on a drag region, OS
   snap, F11). The controls hide themselves while the window is
   fullscreen. It is pushed on macOS too, which has no such controls:
   the player's Fill window ends when app-window fullscreen does.

    Window state is **never re-read at event time**. `attachWindowStateEvents`
    seeds `{ isMaximized, isFullScreen }` once at window creation and each
    event patches only the flag it names; every push carries a copy of that
    tracked state. On Windows both getters can still report the
    pre-transition value while the matching event fires — `isFullScreen()`
    stays `true` during an HTML fullscreen exit, and `isMaximized()` reads
    `false` while the window is fullscreen. Because the renderer replaces
    both flags on every push and no later event corrects a stale one,
    polling left the controls hidden forever after leaving fullscreen and
    stuck the maximize/restore glyph on the wrong icon. Regression coverage:
    `app-window-state.spec.ts` and `window-controls.e2e.ts`.

    The pushed `isFullScreen` is the OR of two flags tracked apart: native
    (OS-level, fed by `enter/leave-full-screen`) and HTML-element (fed by
    the `*-html-*` pair). Electron remembers when the window was already
    natively fullscreen before the player entered HTML fullscreen and then
    leaves ONLY the HTML state on exit — no `leave-full-screen` fires and the
    window stays fullscreen — so a single flag cleared by
    `leave-html-full-screen` would un-hide the controls over a window that
    is still fullscreen. A fullscreen launch (below) or F11 followed by the
    player's `F` → `Esc` makes that path routine on Windows/Linux.

3. `WINDOW:TOGGLE_FULLSCREEN` toggles OS-level fullscreen (`setFullScreen`)
   and, like the maximize toggle, reports the requested state and leaves
   the `WINDOW:STATE_CHANGED` push authoritative. Because the transition is
   asynchronous — `isFullScreen()` reports the old value until it lands,
   and on Windows even while the matching event fires — a toggle must
   never be decided against the getter. Every native fullscreen request
   goes through the tracker in
   `apps/electron-backend/src/app/services/native-fullscreen-transitions.ts`
   (the F11 toggle AND the startup fallback below). Like the state pushes
   above it keeps its own per-window fullscreen state, seeded from the
   getter once at window creation (`trackNativeFullScreen` in
   `initMainWindow`, while no transition can be in flight) and fed
   afterwards only by the `enter`/`leave-full-screen` events, which also
   cover transitions the app did not request. A toggle is decided against
   the pending target while a transition is in flight, else against that
   tracked state: two quick presses are an enter-then-exit, not two enters,
   and F11 during the startup animation leaves fullscreen instead of asking
   for it again. The tracker observes and never issues a request on its
   own. The pending record is the LATEST requested target: an event landing
   on it clears it, an event landing on the other state (an earlier request
   of a burst landed first; ours is still queued) leaves it in place so the
   next press still follows the user's latest intent, and a record older
   than `FULLSCREEN_TRANSITION_TIMEOUT_MS` (2 s) is ignored. Events cannot
   say which request they belong to, so any automatic "repeat the target"
   on a mismatch is indistinguishable from reversing the user's own
   green-button/Ctrl+Cmd+F action and is deliberately not done: should a
   platform ever drop a queued request (Electron queues them on macOS and
   applies them synchronously elsewhere), the record expires, the event-fed
   state takes over and the next press corrects the window. The renderer
   binds it to
   **F11** in `WorkspaceKeyboardShortcutsService` (deliberately not gated
   by `isTypingInInput` — it must work from any focus, because it is the
   only exit from a fullscreen launch on Windows/Linux, where the title bar
   is hidden and the controls hide themselves) and skips the key while
   `document.fullscreenElement` is set, since the player's own `F` / `Esc`
   own HTML fullscreen and F11 must not yank OS fullscreen out from under
   it. The native View menu keeps its fullscreen action, but does not register
   its F11 accelerator on Windows/Linux; the renderer owns that guarded key.
   Without a bridge (PWA) F11 is left to the browser.

Startup window mode (`Settings.startupWindowMode`, issue #1455):

1. `normal` (default) / `maximized` / `fullscreen`, chosen in Settings →
   General ("Window on startup"). Electron only — the select renders only
   when `RuntimeCapabilitiesService.supportsStartupWindowMode` sees both
   `updateSettings` and `toggleFullScreenWindow` on the bridge, so the mode
   is never offered without its F11 exit.
2. Settings live in the renderer's IndexedDB, which the main process cannot
   read at window creation, so the `SETTINGS_UPDATE` handler mirrors the
   value into electron-conf (`STARTUP_WINDOW_MODE`, the same pattern as the
   frame-copy flag) and `initMainWindow` reads it synchronously. A change
   therefore applies on the next launch. Both sides normalize through
   `normalizeStartupWindowMode`, so junk never reaches the config file or
   the window options.
3. `fullscreen` is the `BrowserWindow` constructor option: on Windows/Linux
   the window is created hidden and enters fullscreen before its first
   paint. macOS ignores the option while the window is hidden (an NSWindow
   only toggles fullscreen once it is on screen), so the first show repeats
   the request with `setFullScreen(true)` right after `show()` wherever
   `isFullScreen()` is still false — never unconditionally, or the
   platforms that honoured the option would animate a second toggle. The
   saved normal bounds are restored when the top edge is inside a connected
   display's work area and the bounds overlap that area by at least 100 px in
   each dimension. Otherwise the window starts centered on the primary display.
   The close handler persists `getNormalBounds()`. `maximized` calls
   `maximize()` right before the
   first `show()`, never earlier: `maximize()` on a hidden window shows it,
   and a blank window would flash. That first show happens at
   `ready-to-show` or the main frame's `did-finish-load`, whichever comes
   first (`services/main-window-first-show.ts`): on Linux a hidden window
   whose startup scripts ran before its first frame gets the next one about
   a second later, so `ready-to-show` alone left the window off screen and
   the splash's animation frame waiting. At `did-finish-load` the inline
   splash is parsed, and the window's `backgroundColor` is the splash colour
   (`MAIN_WINDOW_BACKGROUND_COLOR`, keep it in sync with `#initial-splash`
   in `apps/web/src/index.html`), so showing before the first paint does
   not flash.
4. `iptvnator --fullscreen` (read via `app.commandLine.hasSwitch`, so it can
   sit anywhere in argv; the playlist-path extractor already skips every
   `-`-prefixed argument) forces `fullscreen` for that launch only and is
   never persisted. Resolution lives in
   `apps/electron-backend/src/app/services/startup-window-mode.ts`. The
   switch is consumed by the first window (`launchFullscreenSwitchConsumed`
   in `App`): on macOS the process outlives its last window and the Dock
   re-creates it through the same `initMainWindow`, which must then follow
   the stored setting only. A second-instance launch carrying the switch is
   ignored — the window already exists.
5. Deliberately not offered: kiosk mode (removes the exit path) and
   "remember last state" (bounds persistence stores normal bounds only; an
   explicit choice is clearer). Regression coverage: `app.spec.ts`
   ("startup window mode"), `settings.events.spec.ts`,
   `window.events.spec.ts`, and the startup-window-mode cases in
   `settings.e2e.ts`.

Zoom level (Cmd/Ctrl and +/−/0, issue #1109):

1. The packaged renderer runs under `file://` with path routing. Chromium
   keys per-host zoom by the FULL URL when a URL has no host, so every
   `pushState` to another section owns a separate zoom entry: after a route
   change `webContents.getZoomLevel()` already reports that entry (usually
   0) and the next visual-properties sync — a window resize, a display
   change — snaps the renderer back to it. Chromium persists those per-URL
   entries in `Preferences` on its own, which is why the level used to
   "appear briefly" on `index.html` at startup and then reset. Dev mode
   (`http://localhost:4200`) is per-host and never shows this, so only a
   packaged or `ELECTRON_IS_DEV=0` run can verify zoom behaviour.
2. Restore therefore happens in the preload, not the main process:
   `applyPersistedZoomLevel` (`api/preload-zoom-level.ts`) asks for the
   stored level over the synchronous `WINDOW:GET_ZOOM_LEVEL` IPC at preload
   start and applies it with `webFrame.setZoomLevel`, which installs a
   TEMPORARY, frame-bound zoom level. It survives in-page navigation and
   resizes, the zoom shortcuts (point 4) step it through the same call, and
   `getZoomLevel()` reports it regardless of the route.
   `webContents.setZoomLevel` from the main process would write the per-URL
   entry and re-create the bug. When nothing is stored the preload re-applies
   the current level for the same reason: entering temporary mode makes the
   first zoom shortcut URL-independent too. A failed request is swallowed
   and only costs this load its restore.
   The apply is deferred to `DOMContentLoaded` — never at preload start and
   never from a `setTimeout`: on Linux and Windows a `webFrame.setZoomLevel`
   that early leaves the hidden window without a first frame, `ready-to-show`
   never fires, `show()` never runs, and the renderer gets no animation
   frames (the splash `main.ts` removes in a `requestAnimationFrame` stays).
   macOS is unaffected and CDP-driven tests force frames, so only the
   packaged Linux/Windows E2E asserting the splash is gone caught it
   (`legacy-playlist-migration.e2e.ts`, defer-epg). After the parser
   finishes the call is harmless and still lands before the first Angular
   paint. The preload then sends `WINDOW:ZOOM_LEVEL_APPLIED`.
3. Chromium never persists temporary zoom, so `services/window-zoom-level.ts`
   owns the electron-conf key `ZOOM_LEVEL`: the applied acknowledgement (not
   the request — between the two the sender's `getZoomLevel()` is still the
   per-URL default) marks the sender
   as owning the level, `persistZoomLevel` writes it back from the window
   `close` and app `before-quit` handlers (the bounds-only saves of before,
   folded into `persistWindowState`), and `attachZoomLevelPersistence` also
   writes it on every main-frame cross-document `did-start-navigation` —
   a reload drops the temporary level, and by `did-finish-load` the new
   document's preload has already read whatever was stored. That
   navigation also releases ownership until the next preload answers, so a
   close mid-reload cannot save the per-URL default over the user's level.
4. The shortcuts are a renderer key binding, not a native menu: the
   Windows/Linux window calls `setMenu(null)`, so no accelerator could reach
   it there. `WorkspaceKeyboardShortcutsService` (`libs/workspace/shell`)
   listens on the document like it does for F11 and resolves the chord with
   `resolveZoomShortcutAction` (`libs/portal/shared/util`): Cmd on macOS,
   Ctrl elsewhere, never Alt; `+`/`=` (so `Ctrl+=` and `Ctrl+Shift+=` both
   zoom in), `-`/`_`, `0`, and the numpad `+`/`-`/`0` (by `code`, since a
   NumLock-off `0` reports `Insert`). Keys are matched by `event.key`, so
   non-US layouts zoom with their own `+`/`-` keys. Like F11 it is not gated
   by the typing-target check — browsers zoom from any focus — and a key
   another handler already `preventDefault`ed is left alone. The binding
   calls the synchronous, preload-local `window.electron.adjustZoomLevel`
   (`adjustFrameZoomLevel` in `api/preload-zoom-level.ts`), which steps the
   frame's temporary level through the same `webFrame.setZoomLevel` as the
   restore and returns the level applied — never a main-process
   `webContents.setZoomLevel`, which would re-create the per-URL bug. The
   step and limits live in `libs/shared/interfaces/src/lib/zoom-level.util.ts`
   (`stepZoomLevel`): 0.5 per press, Electron's own `zoomIn`/`zoomOut` role
   step (≈10 %), clamped to levels −4…6 (≈48 %…299 %, inside Chromium's
   25–500 %), off-grid levels snapping to the next grid point in the pressed
   direction; `Ctrl/Cmd+0` returns to level 0. A stored level already
   outside the limits (the macOS menu roles never clamped) is never moved
   against the request: a press further out leaves it, a press back in
   lands on the limit. Persistence needs nothing
   extra: the main process reads the live level back (point 3). On macOS the
   default application menu still carries the `zoomIn`/`zoomOut`/`resetZoom`
   roles, but Chromium hands a key equivalent to the web contents first and
   Electron performs the menu equivalent only in
   `WebContents::PlatformHandleKeyboardEvent`
   (`shell/browser/api/electron_api_web_contents_mac.mm`, Electron 43.3.0),
   the unhandled-keyboard-event hook — a `preventDefault`ed keydown never
   gets there, so the binding keeps one press at one step. CDP-dispatched
   keys (the E2E) never reach the menu at all.
   Without a bridge (PWA) the browser keeps its own zoom, and the help
   dialog lists the chords as Electron-only. Regression coverage:
   `window-zoom-level.e2e.ts` presses the real shortcuts (in, out, numpad,
   reset) and measures the rendered factor (content width ÷
   `window.innerWidth`) across a section change, a resize, a reload and a
   restart; key resolution and the bridge step are unit-tested in
   `keyboard-shortcuts.spec.ts`, `workspace-keyboard-shortcuts.service.spec.ts`
   and `preload-zoom-level.spec.ts`.

Reloading the renderer on an in-app route:

1. The packaged renderer is `dist/apps/web/index.html` over `file://` and
   Angular routes by path (no hash strategy), so once the user is on a
   section the document URL is `file:///…/web/workspace/sources` — a path
   with no file behind it. A reload of that URL fails with
   `ERR_FILE_NOT_FOUND` (-6) or is cancelled outright, depending on who
   starts it. Two user-reachable triggers: the macOS default application
   menu (nothing calls `Menu.setApplicationMenu`, so View › Reload / Force
   Reload are live; Windows/Linux drop the menu bar via `setMenu(null)`),
   and the settings unsaved-changes guard, which calls
   `window.location.reload()` after the user confirms a reload intent on
   `/workspace/settings/<section>`. Dev mode (`http://localhost:4200`) never
   shows either — the dev server serves the index for every path.
2. Both legs live in `services/renderer-reload-fallback.ts` and end in the
   same `restoreRendererRoute`: load the packaged index with the routed
   URL's route — its path relative to the renderer root plus query and
   fragment (`resolveRoutedRendererUrl`) — in the `restoreRoute` query
   parameter.
    - A main-process reload (`webContents.reload()`, the menu role,
      DevTools) fires no `will-navigate`, so it cannot be redirected up
      front: it fails, Chromium commits `chrome-error://chromewebdata/`
      and `app-root` stays empty until the app restarts.
      `attachRendererReloadFallback` recovers it after the fact from the
      main-frame `did-fail-load` with `ERR_FILE_NOT_FOUND`
      (`resolveReloadedRendererRoute`); other error codes, subframes and
      non-`file:` URLs are left alone. The recovery load is deferred to
      the error page's `dom-ready` and never issued from inside
      `did-fail-load`: a `loadFile` started while Chromium is still
      committing the error page yields a document that never receives
      animation frames — the splash stays, nothing paints, while
      `document.visibilityState` still says `visible` — and the same load
      after `dom-ready` paints normally (Electron emits `did-fail-load`
      before that `dom-ready`). A cross-document navigation starting in
      between withdraws the pending recovery, so a stale `dom-ready` can
      never re-load the index over a newer navigation.
    - A renderer-initiated reload (`location.reload()`, the settings
      guard) does fire `will-navigate`, where the routed URL is not the
      trusted index and `handleRendererNavigation` would cancel it —
      silently, so the confirmed reload simply never happened. The handler
      now recognizes a routed renderer URL and sends it straight to the
      index with its route, with no failed load in between; every other
      untrusted navigation is still blocked (external URLs still open in
      the browser).
   A failed `index.html` itself is never re-requested (it would loop):
   `resolveRoutedRendererUrl` rejects the index, and the recovery load
   carries `index.html` as its path, so a second failure cannot recurse.
3. The renderer consumes the parameter before Angular bootstraps:
   `apps/web/src/main.ts` calls `resolveRestoredRendererRoute`
   (`libs/shared/interfaces/src/lib/renderer-reload-route.util.ts`, which
   also owns the parameter name) and installs the result with
   `history.replaceState`, so the router's initial navigation lands on the
   route the user was on. The route is resolved against `document.baseURI`
   (the packaged `<base href="./">`, i.e. the renderer directory — the same
   prefix Angular strips from `location.pathname`), and anything that would
   leave that directory (an absolute URL, another scheme, a `..` escape)
   is dropped with only the parameter removed, so the app boots at its
   default route instead of following an arbitrary target.
   The lazy collection's `setupCollectionViewStateSync` saves tab/scope on
   `pagehide` in a single session-storage handoff containing the exact current
   URL and validated `collectionViewState` fields. Its listener is removed
   when the collection unmounts. Only an actual restore request loads
   `prepareRendererReload` (`apps/web/src/renderer-reload.ts`), awaited before
   Angular bootstraps; ordinary startup never loads collection recovery or
   its portal dependencies. Bootstrap consumes the handoff once, only
   for a matching recovered `file://` URL, and validates the fields again.
   It never restores Router bookkeeping, inline detail or playback/handoff
   commands. Unavailable storage still permits URL recovery; a missing source
   follows the collection's existing all-playlists/empty-state fallback.
   Browser/PWA routing is unchanged. This is reload recovery, not startup
   preference or general collection persistence.
4. Zoom persistence is unaffected: the failed reload's
   `did-start-navigation` already saved the level and released ownership,
   the recovery load's `did-start-navigation` is then a no-op, and the new
   document's preload restores the level as after any other reload. The
   main-process close guard also treats the recovery like any full
   navigation (`did-navigate` disarms it).
5. Regression coverage: `renderer-reload.e2e.ts` reloads from the main
   process (`webContents.reload()`, the menu role) on Sources and from the
   renderer (`window.location.reload()`, the settings guard) on a settings
   section and asserts a NEW document is rendered on the same route with
   the parameter gone (`renderer-reload.support.ts` marks the old document,
   since the URL alone is identical before and after);
   `window-zoom-level.e2e.ts` reloads the same way. Unit coverage:
   `renderer-reload-fallback.spec.ts`, `renderer-reload-route.util.spec.ts`,
   `app.spec.ts` ("renderer reload recovery"), `renderer-reload.spec.ts`.
   `navigation-context.e2e.ts` additionally checks Favorites/Recent tab and
   scope through both reload paths, a new document, subsequent Back/Forward,
   an offline source and a removed source.

Layout integration:

1. When the controls are enabled, `document.body` gets a `frameless-platform` class (set in
   `AppComponent`, same mechanism as `dark-theme`) — body-level so rules
   also reach cdk-overlay content rendered outside `app-root`.
2. `apps/web/src/styles.scss` reserves `padding-right: 196px` in
   the top-aligned drag region (`.workspace-header`) for the 4 × 46px
   menu and window-control button strip. At ≤640px the rail is the top band
   (a zoomed-in window reaches it: 900px at 144% is 625 CSS px), so the
   rail's host reserves the 196px instead (`workspace-shell-rail.component.scss`,
   outside the rail's sideways scroller, so no link scrolls under the
   controls) and the header drops it. Component styles, not `styles.scss`,
   keep this out of the initial bytes. `window-controls.e2e.ts` ("controls
   never cover rail or header buttons in the phone layout") sizes the
   viewport, not the window, so a window manager cannot skip it.
3. Button colors follow the theme via CSS variables (`--app-on-surface`,
   `--app-hover-overlay`); the close button uses the Windows-style red
   hover (`#e81123`). No theme IPC is involved.

Window decorations on Linux (shadows, corners):

1. Hiding the title bar removes the window manager's decorations, so the
   shadow/rounded corners must come from client-side decorations (CSD).
   Electron 43 enables rounded corners by default when the Linux desktop
   environment supports CSD. GTK drop shadows and extended resize boundaries
   remain environment-dependent; Electron selects native Wayland automatically
   on Wayland sessions.
2. Linux environments without CSD support can still show a square,
   undecorated window. Windows 11 keeps its DWM rounded corners and shadow
   because the standard frame is retained.

Toolchain notes for the Electron 43 baseline:

1. `better-sqlite3` remains pinned exactly so native dependency updates happen
   deliberately with database-worker, packaging, and Electron E2E validation.
   Version 13 uses Node-API and ships its supported platform binaries in the
   package. It must not be listed in pnpm's `onlyBuiltDependencies`: forcing an
   implicit `node-gyp rebuild` bypasses those binaries and makes installation
   depend on the host compiler toolchain. The old `node-abi` override belonged
   to v12's removed `prebuild-install` path and is no longer required.
2. Local development supports **Node 22.23.4–22.x or 24.22.1–24.x**, declared in
   `engines` as `^22.23.4 || ^24.22.1`. Use `.nvmrc` (currently 24.22.1) for
   development and CI. These floors include the October 2026 Node security
   fixes. Angular 22 supports both LTS lines and requires
   TypeScript `>=6.0 <6.1`. `electron-builder` 26.15.7 also pulls `@electron/rebuild` 4,
   which requires Node 22.12 or newer, and the root `postinstall` runs
   `install-app-deps` on every `pnpm install`. The 26.15.7 minimum also
   carries the v26 backport that fully extracts the Snap template's `.tar.7z`
   payload; 26.15.0–26.15.6 can
   produce a Snap that is missing `desktop-init.sh`.
3. Dependabot keeps Electron, native database, packaging, EPG parser, and
   version-locked Shaka/mpegts updates out of the shared npm minor/patch group.
   Those dependencies require standalone PRs so their dedicated package,
   worker, playback, and diagnostic-contract validation cannot be hidden by an
   unrelated grouped update.
   Electron majors are ignored: Electron 44 ships no `linux-armv7l` binary,
   and the release still packages armv7l AppImage, DEB and Snap builds. Remove
   the ignore together with those targets when 32-bit ARM support is dropped.
4. Electron 42 and newer download their development binary on the first
   Electron command instead of during package `postinstall`, so `electron`
   must not remain in pnpm's `onlyBuiltDependencies` allowlist. The first local
   `pnpm run serve:backend` can include a one-time download; use `pnpm exec
electron --version` to prewarm it before an offline run.

Known caveats:

1. DIY buttons cannot show the Windows 11 Snap Layouts flyout (only native
   caption buttons or the Window Controls Overlay get that).
2. Double-click-to-maximize on drag regions is handled natively by
   Electron/Chromium; on Linux the exact behavior depends on the window
   manager.

## Update restart and unsaved settings

Both the About action and the global update notification install through
`AppUpdateInstallService`. Registered settings guards first run the existing
Save/Discard/Cancel decision; cancellation or a failed save sends no install
IPC and keeps protection armed. Concurrent install intents share one decision.
Cancelling an install never sends an unscoped cancellation for an unseen native close.
The same unload-guard decision also owns competing native close/reload requests.
After approval only DOM unload protection is suspended; the main-process guard
stays armed until install IPC atomically clears pending closes and prepares the
updater's close bypass. Failed installation restores DOM protection and revisits
close requests received while waiting. The global notification retains download
errors with an announced
message and a Check again action instead of disappearing. A retry keeps the
known release while checking and on failure; a new verdict replaces it, and
changing channels still clears the previous channel's release. A no-update
verdict is not retained as an available update during another check.

Regression coverage: `app-update-recovery.e2e.ts` uses the real Electron
renderer/preload/IPC with a disposable updater fixture (no package installation),
checks both install entry points and verifies saved settings after restart.

## Maintenance Guidance

Use this document as the source of truth when changing workspace shell behavior.

1. New top-level user destinations should default to child routes under
   `/workspace`.
2. Shared provider navigation logic belongs in portal-shared util/UI libraries,
   not duplicated inside the shell.
3. If a provider route changes how playlist/session bootstrap works, update the
   route-session provider and shell-facing route contract together.
4. When adding a non-native keyboard shortcut, update the shared shortcuts
   registry, the help dialog tests, README, and the closest behavior test.
5. Historical migration notes, cleanup lists, and one-off refactor steps should
   stay out of this file; track them in issues or PR notes instead.
