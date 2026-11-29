# Desktop couch mode

Navigation of the desktop app with a TV remote, a Bluetooth air mouse or the
keyboard alone. Opt-in: Settings → General → "Couch mode"
(`Settings.couchMode`, off by default). Switching it on applies as soon as the
settings are saved; switching it off applies at the next app start, because the
layer cannot be removed from a running page (the settings page says so). While
it has not been on, nothing is loaded and no listener is attached.

## Parts

| Part | Owner | Role |
| --- | --- | --- |
| `tv.js` in its desktop layout | `tv-shell/android/app/src/main/assets/tvshell/tv.js` | Spatial navigation and the focus ring, shared with the TV shell |
| `CouchModeService` | `apps/web/src/app/couch-mode` | Loads the layer, marks `<html class="couch-mode">`, starts the controller |
| `CouchController`, `CouchSelection`, `CouchDetailFocus` | same folder | Home, Back from the picture, jumps, fullscreen; loaded on demand through `couch-runtime`, outside the initial bundle |

The web build copies `tv.js` to `tvshell/tv.js`; the service injects it with
`data-layout="desktop"`.

## Desktop layout of `tv.js`

Unlike the TV shell, it keeps the mouse pointer, the scrollbars and the app's
animations, does not wrap network or clipboard APIs, and lets the arrows through
inside a `data-tv-passthrough` element. It still sets the `tv-shell` class, so
the poster grid stays windowed; `isAndroidShellRuntime()` ignores that class
when the Electron bridge exists.

## Keys

| Key | In a list or menu | On the picture or in fullscreen |
| --- | --- | --- |
| Arrows | Move the selection | Up/Down: volume. Left/Right: jump 10 s, 1 min or 10 min for one, two or three quick presses |
| Enter | Select | Twice quickly: fullscreen. Once after a failed load: retry |
| Back (`BrowserBack`) | The app's Back | Leave fullscreen, then return to the list |
| Home (`BrowserHome`, `Ctrl+Home`) | Go to the picture | Return to the item left in the list |
| Home twice | The section icons | The section icons |
| Menu (`ContextMenu`) | Fullscreen while something plays | Toggle fullscreen |
| Previous / next media keys | Jump 1 minute while something plays | Same |
| Page Up / Page Down | Previous / next channel | Same |

`Shift+F10` still opens a row's context menu.

## Contracts

- The controller listens on the window in the capture phase, ahead of `tv.js`
  and of the application's document shortcuts.
- Platform Back: `WorkspaceBackGesturesService` raises the cancelable
  `iptvnator:back-request` event before running its own Back. The controller
  prevents it to close an overlay, leave fullscreen or leave the picture.
- Channel keys: while couch mode runs, a focused channel list does not keep
  Page Up / Page Down for native paging (`ChannelScrollFocusDirective`,
  `getChannelZapDirection`).
- Opening a film or series page selects its Play or Resume button as soon as
  it is available (`CouchDetailFocus`) and keeps it for four seconds while the
  page fills in. A key or a click hands the selection to the user at once, and
  an open overlay keeps it.
- A channel change made on the picture or in fullscreen keeps the picture
  selected while the player is rebuilt, until another key or a click.
- Fullscreen goes through the player's own button, marked
  `data-player-fullscreen-toggle`.
- Jumps are one relative seek, requested with the cancelable
  `iptvnator:seek-request` event. The player that owns the keyboard shortcuts
  takes it (see the
  [player controls contract](player-controls-contract.md#keyboard-ownership)),
  so multiview jumps the selected window and the player decides whether its
  content can seek.
- In fullscreen the arrows and OK belong to the picture only while the picture,
  the page or the fullscreen button holds the focus. Any other focused control
  (settings or dock panel, channel list) keeps them.

## Checks

- Unit: `pnpm nx test web --testPathPatterns=couch-mode`
- Electron E2E: `apps/electron-backend-e2e/src/couch-mode.e2e.ts`
