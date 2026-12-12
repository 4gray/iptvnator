# Desktop couch mode

Navigation of the desktop app with a TV remote, a Bluetooth air mouse or the
keyboard alone. Opt-in: Settings → General → "Couch mode"
(`Settings.couchMode`, off by default). Switching it on applies as soon as the
settings are saved; switching it off applies at the next app start, because the
layer cannot be removed from a running page (the settings page says so). While
it has not been on, nothing is loaded and no listener is attached.

## Parts

| Part                                                                     | Owner                                                | Role                                                                                                                           |
| ------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `tv.js` in its desktop layout                                            | `tv-shell/android/app/src/main/assets/tvshell/tv.js` | Spatial navigation and the focus ring, shared with the TV shell                                                                |
| `CouchModeService`                                                       | `apps/web/src/app/couch-mode`                        | Loads the layer, marks `<html class="couch-mode">`, starts the controller                                                      |
| `CouchController`, `CouchSelection`, `CouchDetailFocus`, `CouchChannels` | same folder                                          | Home, Back from the picture, channels, jumps, fullscreen; loaded on demand through `couch-runtime`, outside the initial bundle |

The web build copies `tv.js` to `tvshell/tv.js`; the service injects it with
`data-layout="desktop"`.

## Desktop layout of `tv.js`

Unlike the TV shell, it keeps the mouse pointer, the scrollbars and the app's
animations, does not wrap network or clipboard APIs, and lets the arrows through
inside a `data-tv-passthrough` element. It still sets the `tv-shell` class, so
the poster grid stays windowed; `isAndroidShellRuntime()` ignores that class
when the Electron bridge exists.

## Keys

| Key                               | In a list or menu                                                 | On the picture or in fullscreen                                                             |
| --------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Arrows                            | Move the selection                                                | Up/Down: volume. Left/Right: jump 10 s, 1 min or 10 min for one, two or three quick presses |
| Enter                             | Select                                                            | Twice quickly: fullscreen. Once after a failed load: retry                                  |
| Enter held                        | Fullscreen while a player is shown                                | Toggle fullscreen                                                                           |
| Back (`BrowserBack`)              | The app's Back                                                    | Leave fullscreen, then return to the list                                                   |
| Home (`BrowserHome`, `Ctrl+Home`) | Next area, in a loop (see below)                                  | Leave fullscreen, then the area after the picture                                           |
| Menu (`ContextMenu`)              | Fullscreen while something plays                                  | Toggle fullscreen                                                                           |
| Previous / next media keys        | Jump 1 minute while something plays                               | Same                                                                                        |
| Page Up / Page Down (CH+ / CH-)   | Next / previous channel while a player is shown; otherwise paging | Same                                                                                        |
| Digits                            | Channel number; Enter confirms it at once                         | Same                                                                                        |
| Voice button (Windows)            | Search and voice typing                                           | Leave fullscreen first                                                                      |

`Shift+F10` still opens a row's context menu.

## Contracts

- Home (`CouchZones`): side menu, categories, channels (or posters and
  episodes), picture, past programmes that can be replayed, then the side menu
  again. Absent areas are skipped. Each area selects what is in use there (the
  section on screen, the selected category, the playing channel or replayed
  programme; in the side menu the provider's section wins over the workspace
  icons above it), else the item left there, else its first item (the latest
  programme for the past ones).
- Start (`CouchStartFocus`): as soon as the interface shows, the section on
  screen is selected in the side menu, and again once the last channel was
  resumed. The page is hidden while the application starts, so `tv.js` first
  lands on a window button; the request is repeated until the icon takes the
  focus. Any input before that keeps the focus where the user put it.
- Held OK (`CouchOkPress`): while something plays, a press does one thing only.
  Held for 450 ms it toggles fullscreen; released earlier it acts as usual, on
  release. Its repeats are dropped. With nothing playing it acts at once, and
  text fields and dialogs keep the key.
- Left into the rail: when that key moves the focus into the rail, it goes to
  the section on screen instead of the nearest icon.
- Last channel (`CouchResume`, `Settings.couchResumeLastChannel`, on by
  default): while a live channel plays, its category id, channel id and name are
  kept in `localStorage`. Once per application window, the couch mode opens the
  live page and clicks that category and channel again; any key, click, wheel or
  platform Back ends the replay, and it does not start from the settings page. It reads the Xtream
  live view; other views save nothing. A live page of another source is left for
  the saved one.
- Play / pause: web players follow the media key themselves; with the embedded
  player the controller turns it into the player's `K` shortcut.
- Voice button (`window-couch-voice.ts`): HID consumer usage `0x00CF` has no
  virtual key, so the main process reads it through Raw Input while the couch
  mode runs (blocking nothing, only with the window in front). The page then
  leaves fullscreen, opens the search with its own `Ctrl+F` and asks for Windows
  voice typing (`Win+H`), which the main process only sends to its focused
  window.
- Home on Windows: `VK_BROWSER_HOME` opens the default browser even when the
  page consumes the key, because Windows raises its application command first and
  Electron lets it through. While the couch mode runs and the window has the
  focus, the main process reserves the key as a system hot key
  (`window-couch-home.ts`, `RegisterHotKey` through `koffi`) and sends it to the
  page; other applications keep the key. Elsewhere the page receives it.
- A reload or a dead renderer gives the Home key and the voice button back
  (`couch-page-gone.ts`) until the next page switches its couch mode on.
- The controller listens on the window in the capture phase, ahead of `tv.js`
  and of the application's document shortcuts.
- Platform Back: `WorkspaceBackGesturesService` raises the cancelable
  `iptvnator:back-request` event before running its own Back. The controller
  prevents it to close an overlay, leave fullscreen or leave the picture.
- Channel keys and numbers (`CouchChannels`): the controller takes Page Up /
  Page Down while a player is shown, with a remote's direction (Page Up is the
  next channel, the opposite of the keyboard shortcut outside couch mode).
  Quick presses are counted and change channel once, at least two seconds after
  the previous change. Digits are read by physical key, so layouts whose
  unshifted digits are symbols work; the channel is tuned 1.5 s after the last
  one, after four digits, or on Enter. The typed number minus
  `Settings.couchChannelOffset` gives the position in the live list. Text fields
  and open dialogs keep these keys. Each digit shows as it is typed. The
  native-view embedded video paints above the page, so with it the notice sits in
  the controls dock under the video.
- Both go through `tuneCouchChannel`: the main process answers the same window
  with the remote control's channel events, so every live view handles them as
  it does the phone remote. Several presses become one change of that many
  channels (`steps`), which wraps around the list like a single press.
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

- Unit: `pnpm nx test web --testPathPatterns=couch-mode`, and
  `remote-control.events.spec.ts` in `electron-backend`
- Electron E2E: `apps/electron-backend-e2e/src/couch-mode.e2e.ts`
