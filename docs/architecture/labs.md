# Labs, the Explore lab and the Sports lab

Settings → Labs holds experimental features. Each one is off until the user
switches it on, applies at once (no save bar), stays on the device, and may
change or go away. This document is the contract for the Labs framework, the
steps for adding a lab, and the description of the labs that exist:
Explore and Sports.

## How Labs works

One registry describes every lab:
`LAB_DEFINITIONS` in `libs/shared/interfaces/src/lib/labs-settings.ts`.
Everything else reads it.

| Reader                                                                                 | What it takes from the registry                                                                                                                                                   |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Labs page, `libs/workspace/settings/feature/src/lib/settings-labs-section.component.*` | One compact row per lab in one card: icon, title, "N of M ready", description, switch, a button that opens the requirements checklist; Open and Options links while the lab is on |
| Stored settings, `normalizeLabsSettings()`                                             | `labs.<id>` (only a stored `true` is on) and `labs.<id>Options` through the lab's `normalizeOptions`                                                                              |
| Settings navigation and search, `libs/workspace/shell/util/src/lib/settings-search/`   | A search row `labs-<id>` per lab; the options page of a lab is a section that requires the capability `lab-<id>` and exists only while the lab is on                              |
| Workspace rail, `workspace-shell-route-state.service.ts`                               | A link to `route` while the lab is on                                                                                                                                             |
| Route guard, `labRouteGuard(id)` in `apps/web/src/app/app.routes.ts`                   | With the lab off, its route redirects to Settings → Labs                                                                                                                          |
| Requirement checks, `libs/workspace/shell/util/src/lib/lab-requirements.ts`            | Live status for each `requirements[].check`                                                                                                                                       |

A `LabDefinition` has:

- `id`: the key of the switch in the stored `labs` object.
- `icon`, `titleKey`, `descriptionKey`: the card.
- `route`, `openLabelKey`, `railLabelKey` (optional): where the lab lives.
- `optionsSection`, `optionsNavLabelKey`, `defaultOptions`,
  `normalizeOptions` (optional): its options page and stored options.
- `searchKeywords` (optional): extra words the settings search finds the
  lab by. The search row for the lab itself comes from the registry.
- `requirements`: what the lab needs. Each has a `check` id, a `level`
  (`required` or `recommended`), a label, a hint and an optional `link` to
  the place where it is set up.
- `runtime` (optional): `web` for a lab that exists only in the browser and
  self-hosted web version, because the desktop app has the feature built in.
  `labsForRuntime()` leaves it off the desktop Labs page, and its search row
  requires the `web-version` capability.

### Stored shape

`Settings.labs` is flat: `{ <id>: boolean, <id>Options: {...} }`. It is the
shape written before the registry existed, so older settings keep their
meaning. Anything that is not a stored `true` is off; unknown option values
fall back to the lab's defaults; keys of labs that no longer exist are
dropped on the next write. Labs are written by `SettingsLabsFacade`
(`setEnabled`, `setOptions`), never by the staged settings form.

### Requirement status

`injectLabRequirements(lab)` returns the lab's requirements with a live
status: `ok`, `partial` (works in a reduced form), `missing` (the user can
set it up) or `unavailable` (this runtime cannot do it; the desktop app
can). `<app-lab-requirements [lab]="lab">` renders the checklist with a
"Set up" link for `missing` and `partial` rows. The lab's options page shows
it in full.

On the Labs page the checklist is closed by default so that every lab is one
compact row. What must stay visible on the closed row:

- the "N of M ready" count next to the title, in the warning colour while a
  required requirement is not `ok`; when a required requirement is
  `unavailable` the count is replaced by that status ("Desktop app only");
- for a lab that is switched on, the first unmet required requirement as a
  line under the description, with its "Set up" link;
- a lab whose required requirement is `unavailable` cannot be switched on
  (it can still be switched off).

The section reads the statuses through the `LAB_REQUIREMENT_READER` token
(default `injectLabRequirements`) once per lab and hands the same signal to
`<app-lab-requirements [states]>`, so the row and the opened checklist
never disagree. Specs provide a fake reader.

Checks that exist today: `tmdb`, `network`, `library`, `epg`, `history`
(Explore), `sports-runtime`, `sports-guide`, `sports-channels` (Sports),
`for-you-runtime` (For you), `stalker-catalog-runtime`, `stalker-source`
(local copy of Stalker catalogs), `live-backup-runtime` (backup stream) and
`server-audio` (Sound converted on the server).

### A setting that becomes a lab

`labsWithLegacySwitches()` carries a switch that used to be an ordinary
setting into `labs` when settings are loaded: a stored
`stalkerLocalCatalog: true` turns `labs.stalkerCatalog` on and a stored
`webXtreamCatchUp: true` turns `labs.webCatchUp` on, unless the lab already
has a stored value. Add the next moved setting to `LEGACY_LAB_SWITCHES`.

## Adding a lab

1. **Settings type.** In `labs-settings.ts`, add `<id>: boolean` (and
   `<id>Options` if the lab has options) to `LabsSettings`. `LabId` follows
   from the boolean keys.
2. **Registry entry.** Add a `LabDefinition` to `LAB_DEFINITIONS`. Give it
   `normalizeOptions` and `defaultOptions` if it has options. A lab is off
   by default; there is nothing to set for that.
3. **Requirements.** Reuse the existing check ids or add a check to
   `LAB_REQUIREMENT_CHECKS` in `lab-requirements.ts`. A check runs in an
   injection context and returns a reactive reader. The spec fails if a
   registered requirement has no check.
4. **Translations.** Add the title, description, requirement labels and
   hints to `apps/web/src/assets/i18n/en.json` and translate them in every
   other locale file. Run `pnpm run i18n:check`.
5. **Route (optional).** Add the route under the workspace with
   `canActivate: [labRouteGuard('<id>')]` and set `route` in the
   definition. The rail link and the Open button follow.
6. **Options page (optional).** Set `optionsSection`, write the section
   component with `SettingsLabsFacade.setOptions('<id>', patch)`, and add
   its `@case` to `settings.component.html`. Add search rows for its
   settings to `settings-search-entries-profiles-labs.ts` with
   `requires: ['lab-<id>']`.
7. **Entry points in other screens.** Read the switch with
   `isLabEnabled(settingsStore.labs?.(), '<id>')` so the entry exists only
   while the lab is on.
8. **Tests.** `labs-settings.spec.ts` checks the registry as a whole. Add
   specs for the lab's own logic, its options normalization and its
   components. The lab's route needs a guard test like the one in
   `app.routes.spec.ts`.
9. **Release note.** Add `.changes/<area>-<slug>.md` and run
   `pnpm run release:notes:validate`.

Removing a lab is the reverse; its stored keys disappear on the next write.

## Labs that exist

- Explore, Sports, For you and Library: described below.
- Local copy of Stalker catalogs (`stalkerCatalog`, desktop only, read
  through `SettingsStore.stalkerCatalogLab`):
  [stalker-portal.md](stalker-portal.md), "Local Catalog Copy".
- Covers from watched channels (`channelFrames`, read through
  `SettingsStore.channelFramesLab`): while it is on, the built-in web
  players (Video.js, HTML5, ArtPlayer) and Embedded MPV's frame-copy engine
  keep one scored frame of a watched
  live channel per day in IndexedDB (`ChannelFramesService`, 50 MB, 30 days,
  removed with its playlist). The Dashboard hero and channel rails show it
  instead of the logo, the channel details dialog shows it as a banner, and
  every player shows it dimmed under a spinner while a live channel starts
  (`ChannelFramePosterComponent`, gone at the first playing picture or after
  30 s, or at an engine's error panel). Rows of the fullscreen channel
  panel and the multiview stream picker show a card with the frame on hover
  or focus (`ChannelFramePeekComponent` inside `app-channel-list-item`, a CDK
  overlay so the virtual scroll viewport does not clip it; on
  only under `CHANNEL_FRAME_PEEK`), and only for a known source: the panel
  passes the playing channel's source, a picker row its own.
  `injectChannelFrame` is the one lookup. It returns nothing while the lab
  is off, and nothing from a source with any locked category while the
  parental lock is closed: frames are keyed by channel name, and recents,
  favourites and the player do not all carry a category the lock can check.
  Nothing is captured while the lock is open. Frames are kept per profile:
  a profile's keys carry its `profile:<id>` prefix, the household keeps the
  plain keys, and a capture begun under one profile is dropped if the
  profile changes before it is saved. Multiview companions are never
  captured. Switching the lab off deletes the frames (the only clear action
  in the web version); on the desktop Storage also clears them. The
  frame-copy canvas is WebGL
  without `preserveDrawingBuffer`, so it is read right after an animation
  frame (`grabChannelFrameSource`); the player marks it `data-playing`
  while the session plays. MPV's native-view engine and external players do
  not capture yet.
- Backup stream for live channels (`liveBackupStream`, desktop only, read
  through `SettingsStore.liveBackupStreamLab` by `XtreamLiveBackup`): the
  Xtream live layout asks `DB_FIND_LIVE_CHANNEL_COPIES`
  (`live-channel-copies.operations.ts`) for the playing channel's copies
  in the user's Xtream sources, its own source included (an HD and an SD
  row are copies of each other). A copy is `reliable` by the same guide id,
  or by the same name without language and quality labels
  (`createCatalogLabelReader`, then `normalizeEpgNameFlexibly`, so numbers
  stay: "Sport 1" is not "Sport 2") under the same language mark, and
  `similar` when only the name agrees. Hidden categories, categories behind
  a closed parental lock, M3U and Stalker sources take no part. The button
  (`app-xtream-live-sources`) sits in the guide panel's toolbar
  (`[epgToolbarAction]`), so it is outside the video and works with every
  engine; it shows the number of sources, or the source's name while a copy
  plays. Choosing a copy replaces only the stream fields of the playback
  (`streamUrl`, `liveAutoTsUrl`, headers) through `XtreamLiveBackup.connect`:
  the session key, `catalogIdentity`, guide, favourites and history stay the
  original channel's, and archive playback is always the original's. The copy
  is bound to the original stream URL, so any new tune or archive start ends
  it. The panel is a CDK overlay with a fixed header, a scrolling list and
  a footer. A search (`findWorking`) walks the copies one at a time and
  stops on the first that reports `playbackStarted`; a copy that fails, or
  shows nothing within `LIVE_COPY_START_TIMEOUT_MS`, gives way to the next.
  Sources that played in this session go first and sources that failed go
  last; after that a copy whose latest stored starts all failed waits behind
  the rest, `reliable` copies come before `similar` ones, and the lab option
  `liveBackupStreamOptions.priority` (`stable`, the default, `picture` or
  `fast`; three buttons in the panel) decides among the rest
  (`orderLiveCopies` in `stream-passport-rank.ts`). The search starts from the panel, from "Find a
  working source" on the playback error screen
  (the layout provides `PLAYBACK_SOURCE_SEARCH`, which the error screen reads), or by itself when
  the stream fails and the lab option `liveBackupStreamOptions.autoSwitch`
  is on (the default; the panel carries the switch). The automatic search
  runs once per tuned channel and tries `reliable` copies only; the manual
  one tries every copy. The web players report through the player view's events; Embedded MPV reports its session status to the same token (`connectEmbeddedMpvSourceSearch`) and offers the search on its own error overlay. External players take no part. A source named by
  its URL is shown by host name only (`liveSourceLabel`), so a login in the
  address never reaches the screen.
  The lab also keeps a stream passport per source and channel in the
  `stream_passports` table (`stream-passport.operations.ts`,
  `DB_GET_STREAM_PASSPORTS`, `DB_SAVE_STREAM_PASSPORT`): the last ten starts
  (picture appeared or not, time to the first picture, whether it broke off
  later) and the facts the player measured after 30 seconds of unbroken
  playback (`connectStreamFactsProbe`: picture size, frame rate, codecs,
  audio languages, bitrate). `XtreamStreamPassports` records them for the
  stream the player is on, the channel's own or a copy, while the lab is on,
  also for a channel without copies. Multiview tiles record nothing. The
  panel shows each source's passport, and the toast after a search names the
  source and the change of picture when both passports know it. The key is
  `(playlist_id, content_type, item_id)` with `content_type` `live`, `movie`
  or `episode`, so movies and episodes can use the table later; rows go with
  their source (`ON DELETE CASCADE`). Passports are not part of backups or
  sync.
- Catch-up in the web version (`webCatchUp`, web version only, read through
  `SettingsStore.webCatchUpLab` by `ProviderCatchUpService`): Xtream archive
  playback, copy and download from the guide in the browser and self-hosted
  web version. The desktop app always offers catch-up. While the lab is off,
  the guide's notice for a channel with an archive points to it.
- Sound converted on the server (`serverAudio`, web version only, read
  through `SettingsStore.serverAudioLab` by `WebPlayerAudioRelay`): when a
  live channel plays without sound because the browser cannot decode Dolby
  or DTS, the silent-audio notice offers "Turn on sound". The server then
  relays the stream through FFmpeg, which converts only the sound. Its one
  requirement, `server-audio`, is ready when the server reports FFmpeg
  (`GET /stream/audio/status`) and `missing` until then. Routes, limits and what is relayed:
  [pwa-self-hosted.md](pwa-self-hosted.md), "Audio conversion". Films and
  plain HLS channels are not covered yet.

## The Explore lab

Explore (`/workspace/explore`) is a map of how movies, series and people
connect, marked with what the user can watch.

- **Start screen.** Search, "Because you watched" (movies and series from
  the watch history of every source), and this week's trending from TMDB.
- **Map.** One title or person in the centre and a ring of links: cast,
  directors or creators and similar titles for a title; the best-known
  titles for a person. Posters are titles, circles are people. A solid
  accent outline means the title is in the library; a dot means it airs on
  TV within 48 hours.
- **Side panel.** The centre with Open (the title's page in the source that
  has it), when it airs with Watch, filters (in my library, on TV, movies,
  series, people) and the links as lists. For a person the panel lists the
  filmography (up to 60 credits, newest first), split into "In your
  library" with Open on each row and "Not in your sources".
- **Navigation.** The workspace Back steps along the trail, then to the
  start screen, then out of Explore. The
  trail and the centre live in the URL (`node`, `path`), so reload and
  browser history work. Search jumps to any title or person.
- **Entry points.** The rail link, and "Explore connections" in the menu of
  Xtream and Stalker movie and series pages.

Code: graph, search, library matching, filters and airings are pure modules
plus two services in `libs/shared/tmdb-runtime/src/lib/explore/`; the views are in
`libs/ui/shared-portals/src/lib/explore-view/`; the route, which owns
loading and navigation, is `apps/web/src/app/explore-route.component.ts`;
the airings query runs on the read-only EPG search worker
(`DB_FIND_EPG_AIRINGS`,
`apps/electron-backend/src/app/database/operations/epg-airings.operations.ts`),
off Electron's main thread.

### What to enable for full functionality

| Needed for                    | What to do                                                                                                                            | Without it                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Everything (required)         | Settings → Metadata: turn on TMDB and enter a TMDB API key                                                                            | Explore shows "Turn on TMDB to explore"                                           |
| Everything (required)         | An internet connection                                                                                                                | Maps opened before stay available from the TMDB cache; new ones fail with a retry |
| "In your library" and Open    | Desktop app with at least one Xtream source whose catalog is imported                                                                 | Titles are shown but not marked as available                                      |
| "In your library" for Stalker | Watch or favorite titles in the Stalker portal                                                                                        | Stalker titles are not marked                                                     |
| On air badges and Watch       | Desktop app; Settings → EPG: add XMLTV sources and refresh them. Watch needs an Xtream live channel that carries the XMLTV channel id | No on-air information                                                             |
| "Because you watched"         | Watch movies or series from any source                                                                                                | The start screen shows only trending                                              |

The Labs card and Settings → Explore show this list with the live status of
each item.

Options (Settings → Explore, while the lab is on): links on the map (8, 12
or 16) and "Only titles I have".

### How library matching works

- **Xtream.** `CatalogTitleMatchService` matches TMDB titles (localized and
  original) against all imported Xtream catalogs in the database worker,
  with the year check and the parental lock applied. Desktop only.
- **Stalker and everything else.** Stalker catalogs are not stored locally,
  so Explore matches against what the app already knows the user has:
  movies and series in the watch history and favorites
  (`ExploreLibraryService`, `explore-library.ts`). Only items with a
  details page of their own count, so every match can be opened. A TMDB id
  stored with a history row is unvetted and is not used; titles are
  compared by normalized title and year.
- **M3U.** M3U entries have no movie or series page, so they are not
  matched.
- **Several copies.** A title opens in a source that answers
  (`createExploreAvailability`, with the ranking of `SourceChoiceService`):
  the catalog row first, a known item when its source ranks better.
  A copy in a source that does not answer counts when it is the only one; an
  expired or disabled source never does.

A person's ring is matched first and the rest of the filmography in a
second pass, so the map is usable before the long list is checked.

### Limits

- On-air data is a title match against imported XMLTV programmes for the
  next 48 hours; short or generic titles can match the wrong programme.
- The PWA has no catalog matcher and no programme store: it shows the map,
  search and history-based matches only.
- Search uses TMDB's first result page and is not cached.

## The Sports lab

Sports (`/workspace/sports`) finds games in the imported XMLTV guide and
groups their showings across channels. It works from the guide alone: no
sports API and no network request. Team and league names in other
languages come from a dictionary snapshot that ships with the app (see
"Team dictionary" below); a pair the dictionary does not know is matched
by spelling rules.

- **Screen.** One toolbar row: yesterday, today or tomorrow; a sport menu
  and a league menu built from what the day contains; "Mine" once the
  user follows something; a menu with the playlist (when
  there is more than one) and "Read the guide again". Above the list sits
  a switch "All, Live, Replays" with a count on each side. Live is `live`
  and `likelyLive`, Replays is `replay` and `likelyReplay`, judged by the
  showing the row speaks about; a game the guide cannot tell apart is only
  under All, and a line under the list says how many those are. The counts
  follow the day and every other filter but not the switch itself, and a
  side with nothing in it cannot be chosen. On a day the worker answers in
  part, the side travels as `air` and the counts come back in
  `facets.air`. The title carries no "Labs" badge. The search by
  team, league or channel is the workspace header's search box: the
  route kind `sports` is a `local-filter` page, the term travels in `q`
  and the route passes it to the view. While another day, playlist or
  selection loads for longer than 150 ms, the list and the pane turn into
  shimmer placeholders (`_skeleton-shimmer.scss`). The list is split into the user's own games,
  on now, later, earlier and not on the user's channels. The last two
  are folded to one line unless they are all there is, the user opened
  them or is searching. A row names the league (else the sport) and the
  channels that carry the match. Every section count
  is the shared `.app-count-badge`. In
  the pane, an exact channel whose showing has not started is still a
  button: its clock turns into play under the pointer and it opens the
  channel as it is now (`sports-open-channel`). Times are 24-hour in every language,
  like the rest of the guide.
- **Mine.** In the match pane the user can follow either side or the
  league and pin the match. A followed or pinned match that is on or
  still ahead moves to "My games" and carries a bookmark (a star is the rating glyph, a heart the favourite); "Mine" keeps only
  those. Follows are stored on the device (`localStorage`,
  `sports-follows`) by the side and league keys of the answer, so a team
  followed under its Russian title is found under its English one. A pin
  names the two sides and the day (`sportsPinKey`), not the match id,
  which changes whenever a listing joins or leaves; pins older than three
  days are dropped on load.
- **Kick-off.** A channel that opens with its studio lists the same game
  earlier. A slot that starts up to 45 minutes before the others and ends
  with them is the same showing (`STUDIO_LEAD` in `match.ts`). The match
  is listed at the start most schedules agree on, the later one on a tie
  (`kickoff` in `guide-view.ts`); the early channel keeps its own time in
  its row, with a hint.
- **Match pane.** It answers "where do I watch it". It speaks about one
  showing: the one on now, else the next, else the last (`sportsFocus`).
  Each channel of the user's that carries it is one filled row that
  starts the channel, with the guide's own title under the name; a
  name-only match is a row that cannot start; guide channels no playlist
  has are named in one line. Other showings take one line each. The
  verdict words are Live, Replay and "Live or replay?"; a `likely…`
  verdict is the same word with a dotted underline and the reason in a
  tooltip. Red marks only a live showing that is on right now.
- **Guide details.** The info button of the pane shows what the default
  view leaves out: the reason for each verdict, how each channel was
  bound, other spellings of the title, a guessed end time and whether
  the names came from the team dictionary. The
  programme button of a channel row opens the shared programme dialog
  (`EpgProgrammeDialogService`) with the guide entry and the first 600
  characters of its description (`SportsGuideShow.description`).
- **Verdicts.** A "probably" verdict never becomes a confirmed live. A
  match stays unclear when the guide says too little or the signs
  contradict each other. A listing that starts earlier than the
  corroborated start is shown as a note on the match and adds no channel
  to start.
- **Selection.** By default only games that at least two independent
  schedules list are shown. "Only in one schedule" at the end of the list
  adds the rest; when
  nothing is confirmed the answer is widened by itself and says so.

### Team dictionary

`sports/team-dictionary.data.ts` is a generated snapshot of Wikidata
(CC0): teams with their sport, leagues, names and other spellings in the
app's languages, and league names. `tools/sports/build-team-dictionary.mjs`
builds it by hand (`node tools/sports/build-team-dictionary.mjs`); review
the diff and commit the result. Only teams with a name in a non-Latin
app language are kept, since Latin spellings already meet through the
rules. The app never contacts Wikidata.

The snapshot is 3.7 MB of source, so it is not part of the database worker
bundle: `build-worker.js` writes it to `workers/sports-team-dictionary.js`
and `match.ts` requires it on the first sports guide request
([worker bundling](sqlite-db-worker.md#worker-bundling)). A worker that
never serves the guide never reads it.

- `team-dictionary.ts` indexes every name by the engine's own folded
  spelling, with and without club affixes ("FC", founding years).
- `detect` (`match.ts`) asks the index for both sides. When both resolve,
  the pairing key is built from the two ids, so "Arsenal — Chelsea" and
  its Cyrillic listing group as one match without any further rule.
- A name several clubs share is decided by the league the two sides have
  in common, else by a clearly better known club (Wikipedia editions);
  anything else stays unresolved and falls back to `team-names.ts`.
- The answer carries `sides` (id or `n:` + folded spelling), `league`
  when both sides share exactly one, `known`, and the title in the
  requested `locale` with English as the fallback. Team logos are not
  part of the snapshot and are not shown: most crests are trademarks.
- Specs swap the snapshot with `useTeamDictionary`; `null` runs the
  engine on spelling rules alone.

### Data flow

1. `SportsRouteComponent` (`apps/web/src/app/sports-route.component.ts`)
   owns the day, playlist and selection. Any of them, the app language,
   the EPG offset, the parental lock state and the EPG switch reload the
   request; a late answer to an older request is dropped.
2. `SportsGuideService` (`libs/services/src/lib/sports/`) reads nothing
   while the lab or the EPG is off. It asks in the provider's clock
   (`- offset`) and shifts every instant of the answer once (`+ offset`),
   so the screen compares programme times with the wall clock.
3. `EPG_DB_FIND_SPORTS_GUIDE`
   (`apps/electron-backend/src/app/events/database/sports-guide.events.ts`)
   validates the request and adds the parental-lock state of the main
   process.
4. `DB_FIND_SPORTS_GUIDE` runs on the read-only EPG search worker
   (`database/operations/sports-guide.operations.ts`). It keeps the scans of
   the last four windows, each until nobody asked for it for 15 minutes, so
   going back and forth between days reads no programme twice. A scan is
   keyed by the newest programme row and the guide's `data_version`: a guide
   refresh drops it, and Refresh bypasses it. The user's channels are a
   separate step. Any commit to the attached catalogue moves its
   `data_version`, also the history entry of a channel that was just
   watched, so a moved counter or a changed lock scope only binds the
   channels again (`rematchSportsCatalog`) and keeps the scan.
   `start-window.ts` cuts the programme window exactly inside SQLite for the
   UTC form imports store; any other spelling is checked per row.
   Between visits `SportsVisitMemory` (`libs/services/src/lib/sports/`)
   holds the last answers, the toolbar choice, the filters, the chosen match
   and the list position in memory. Coming back shows that answer at once
   and replaces it when the worker replies. It is given back only while the
   lock state, the lab, the EPG switch and the time correction are what they
   were, and it is dropped on a profile switch.
   Kill switches: `IPTVNATOR_DISABLE_SPORTS_SCAN_REUSE=1` (the worker holds
   one window and any commit drops it) and
   `localStorage['iptvnator.sportsInstantReturn'] = 'off'` (the screen
   starts afresh on every visit).
5. The engine is `database/operations/sports/`: `scan` (programmes to
   two-sided games), `match`, `team-dictionary` and `team-names` (sides,
   sport, qualifiers),
   `broadcast` and the `replay-*`, `live-profile`, `schedule-signals`,
   `time-conflicts` passes (verdicts), `fixtures` and `cards` (showings to
   one match), `catalog` and `coverage` (channels of the user's
   playlists), `guide-view` (the DTO in
   `libs/shared/interfaces/src/lib/sports-guide.interface.ts`).

### Rules that must hold

- No source address, credential, SQL text or playlist document leaves the
  worker. A channel is named by playlist id and item id (`xtream_id`, or
  the M3U channel `id`); the M3U player resolves the id to a stream itself
  (`openM3uChannelId`, see
  [detail navigation](portal-detail-navigation.md)).
- A channel is offered for watching only when it is bound exactly: by
  `tvg-id` / `epg_channel_id`, or by the user's manual EPG mapping. A name
  match is shown as a hint and never starts playback.
- Play tries the channel out in the mini player's window while the schedule
  stays; the route hands over ids and opens the channel's page only where
  the window cannot play it (see
  [mini player](mini-player.md#started-from-a-list)).
- Channels in locked Xtream categories and locked M3U groups are left out
  while the parental lock is active; while the lock withholds everything
  no channel list is read at all.
- Only programmes from guides imported by URL are scanned. The guides
  built into Xtream and Stalker sources are not requested, and Stalker
  portals have no saved channel list to bind.
- Fixtures, docs and screenshots use synthetic guides only. Counts measured
  on one real guide are not an accuracy claim and do not belong in the
  repository.

### Limits

- Desktop app only: the PWA has no programme database.
- Two-sided games of twelve sports. Races, tournaments without a pairing
  and studio shows are not listed.
- A past show can only be told apart from a replay as far as the guide
  goes back (about a week of context).
- Stream availability is not checked; the labels describe the guide.
- The dictionary covers well-known clubs and national sides. Lower
  leagues, youth and reserve teams rely on the spelling rules, and a
  league is named only when both sides share one in the snapshot; cups
  have none.
- No scores, line-ups or past results: the guide does not carry them.

## The For you lab

`/workspace/for-you` (`forYou`, desktop only): the dashboard's "Because you
watched" rail as a page that shows what it is built on and lets the viewer
correct it. While the lab is on, that rail's "See all" link opens the page.

Code: `ForYouService`, `ForYouPreferencesService`, `ForYouListsService` and
`for-you.util.ts` in
`libs/workspace/dashboard/data-access`, `ForYouComponent` in
`libs/workspace/dashboard/feature/src/lib/for-you`. E2E:
`apps/electron-backend-e2e/src/for-you-lab.e2e.ts`.

### How the page is built

1. **Seeds.** Up to eight distinct movies and series: the most recently
   watched ones, with two places kept for favorites that are not among them
   (`pickForYouSeeds`). A row the viewer took off TMDB in its detail view is
   never a seed.
2. **Candidates.** TMDB `recommendations` of every seed, through the same
   lookup the dashboard rail uses (`resolveDashboardTmdbDetails`), so a seed
   whose detail view was opened is answered from the SQLite cache. Watched
   and favorited titles are dropped (`buildExclusionIndex`).
3. **Catalog match.** `DB_MATCH_TITLES` runs once per seed, only for titles
   no earlier seed asked about, and the page shows a seed's cards as soon as
   its match lands. The match is the expensive part on a large catalog; it
   must stay per seed and must not be issued for the whole page at once.
4. **Layout** (`buildForYouView`). Cards that two or more seeds recommend
   lead as their own rail when there are at least three of them; every other
   card sits under the first seed that recommends it. Each card keeps the
   list of seeds behind it, which is the reason shown to the viewer.

The page has two views of the same cards (`ForYouView`), chosen by the
"Mix / By title" switch and remembered on the device:

- **Mix** (default). TMDB answers per title only, so the blend is ours:
  `buildForYouView` scores every card by how many counted seeds recommend it
  and how high it stands in each seed's list, with the TMDB rating as a
  tie-breaker. The page shows the 18 strongest as "Best matches", then rails
  by genre for the rest, then what no genre rail took. The seeds behind a
  card stay as its subtitle.
- **By title.** The layout of step 4.

The genre chips above the rails narrow both views. Genres come from the
`genre_ids` of the TMDB recommendation rows, mapped to the app's
`PORTALS.GENRES` keys (`forYouGenreKeys`), so the filter costs no request.

The card opens the catalog copy chosen by the shared title match
(`getTitleMatchNavigation`), like the dashboard rails.

### What the viewer can change

- **Switch a title off** ("muted"): its cards go away on the page and it
  stops seeding the dashboard rail. Stored under `forYouSeedKey` (type plus
  normalized title), because the TMDB lookup key of a row changes once a
  detail view records its TMDB id.
- **Not interested** on a card ("dismissed"): the card is hidden on the page
  and on the dashboard rail. "Show again" restores all hidden cards.
- **Switch all off / Switch all on**: mutes every counted title at once, or
  clears the whole muted list.
- **Refresh** in the page header asks again even when no input changed.

### Lists of the viewer's own

Above the titles sits a switch between "My viewing" (the history, as
described above) and lists the viewer made (`ForYouListsService`,
`ForYouListsComponent`). A list is a name (asked for once when the list is made, changed through
"Rename") and up to ten TMDB titles found
through the panel's search (`/search/multi`, movies and series; TMDB matches
a title typed in any language). While a list is active its titles are the
seeds: TMDB is asked by id (`getDetailsForMatch`), a title of the list is
never suggested back to it, and the rest of the pipeline (exclusion of
watched and favorited titles, catalog match per seed, layout) is the same.
A title of a list can be switched off like a watched one (it stays in the
list, stops counting and is still never suggested) or removed.

Lists are stored per profile in local storage
(`iptvnator.for-you-lists.v1.<personal scope>`) together with which one is
active. The dashboard rail never reads them: it always follows the history.

The muted titles and the dismissed cards live in local storage, one
document per profile
(`iptvnator.for-you.v1.<personal scope>`), capped at 300 entries each. They
are not synchronized between devices and are not part of a backup.

### Rules that must hold

- Mutes and dismissals apply on read (`ForYouService.view`,
  `DashboardRecommendationsService.items`), so the screen answers without a
  reload; the load keys of both services include them, so the next load
  refills the freed places.
- The parental lock filters matches on read through
  `CatalogTitleMatchService.visibleMatches`, as on the dashboard.
- Nothing about the viewer's taste leaves the device. The only requests are
  the TMDB lookups the app already makes for these titles, and the TMDB
  search for what the viewer types into a list's search field.

### Limits

- Desktop only: the browser has no catalog matcher.
- No genre or people controls yet, and no weighting by how much of a title
  was watched.
- A seed that TMDB does not know contributes nothing and is still listed.

## The Library lab

`/workspace/library` shows the movies and series of every saved Xtream source,
and of every Stalker source with a finished local catalog copy, as one catalog: one card per title, sorted by date added, title, year or
rating, with filters by language, genre, year, quality and source. The
playlist switcher gets a "Library" entry while the lab is on; on the page and
on a title opened from it, that entry is the current one, and choosing a source
opens the source. Live TV and M3U
playlists are not part of it.

### The index

The page reads a derived index in the desktop database, not `content` itself:
`library_items` holds one row per movie or series with what its title and
category say (language, subtitles, quality, year, read by
`createCatalogLabelReader`), its genres as bits of `CATALOG_GENRE_KEYS`, and a
key that is the same for copies of one title (kind, cleaned title, year).
`library_sources` remembers what each source looked like when it was read.

- The tables are created on the first visit, never by a migration, and no
  existing table changes. `{ action: 'drop' }` removes them; a new
  `LIBRARY_INDEX_VERSION` rebuilds them.
- The renderer drives the build through `DB_LIBRARY` (`window.electron.dbLibrary`,
  `{ action: 'sync', cursor }`): each call is one short transaction in the
  database worker, so other requests run in between. A source is read again
  only when its counts or sums changed; a removed source is cleaned first.
- The first build writes rows without indexes and creates them at the end.
  Until then the status says `ready: false` and the page shows progress.

Code: `apps/electron-backend/src/app/database/operations/library-index.*.ts`
and `library.operations.ts`; contract in
`libs/shared/interfaces/src/lib/library-catalog.interface.ts`.

### Stalker sources

- A Stalker source takes part while the `stalkerCatalog` lab is on and its copy
  has a finished pass (`stalker_catalog_state.completed_at`), per content type.
  The sync status names those sources (`stalkerPlaylistIds`); the page leaves
  every other Stalker source out of the filter.
- Its rows have `content_id` 0 and the portal's id in `provider_id`.
  `library_categories` keeps the portal's section and category; an item points
  at it with the negated id, so it never meets an id of `categories`.
- The year beside the title in the portal's row counts as listed by the source.
- Hidden categories come from the playlist's `hiddenStalkerCategories`. The
  parental locks of Stalker sources are known to the renderer alone, which
  sends them as `LibraryFilter.lockedStalkerCategories`.
- The search reads both names of a title (`names`), without an index.
- A copy is read again when its crawl state changed, not while a crawl runs.
- A title opens over its category list with `?from=library&item=<id>`; without
  `item` the route is a plain category.
- The copy has no category names. A title that names no language itself gets
  the one at least 90 % of the portal's descriptions are written in, Russian or
  Ukrainian only. It is a guess at the sound, made for the whole portal and
  never from a single description.

### How a page is read

- One card per key: the copy that comes first in the chosen order among the
  copies inside the filter. "Recently added" places a title by its oldest
  copy, so a source that re-adds its whole catalog does not flood the top.
- Pages use keyset cursors. A filter that leaves few titles is collected from
  the covering index and sorted in memory.
- Hidden categories never take part, locked ones not while the parental lock
  is active. Sources switched off on the page are left out; a source whose
  account has expired starts switched off.
- The header's search box writes `q`, which becomes `LibraryFilter.text`. Words
  of three letters and more go through `content_title_fts`, shorter ones are
  read from the titles; a title found by one copy keeps all its copies. The
  other filters stay on, and the Movies/Series toggle shows the matches of each.
- A language filter matches the sound or the subtitles of a copy.
- A card names two languages where they fit and counts the rest; hovering the
  line lists them all.
- "Check all" in the list of copies (`LibraryCopyCheckService`) resolves each
  copy's stream as Play would and probes it, one copy per source at a time. A
  series is judged by its first episode. What cannot be asked is "Could not
  check", never unavailable. The picture size a source states replaces the
  quality read from the title; Stalker movies state none. Verdicts are shared
  with the film page (`VodSourceProbeCacheService`, 10 minutes).
- A card with several copies lists them (`LibraryCopiesDialogComponent`),
  ordered by `orderLibraryCopies`: a source that answers, then the viewer's
  languages, then the picture quality. The chosen copy opens on its normal
  Xtream detail route with `?from=library` (`LIBRARY_ORIGIN_PARAMS`): the
  shell leaves out the source's categories, sections and search, the rail
  keeps Library marked, Similar titles stay in the Library, and Back without
  in-app history leads to `/workspace/library`.

### Rules that must hold

- The index is disposable: nothing else may read it, and no user data lives
  in it.
- Titles merge by cleaned title and the year the source lists. A copy without
  one joins only other copies without one. The year a detail page learns later
  (`release_year`) is shown but never decides which copies belong together.
- The page remembers its choices (kind, sort, languages, quality, sources) in
  `localStorage` under `iptvnator.library`, per device.

### Limits

- The index takes about 250 MB per million movies and series.
- Filter counts over several million rows take seconds; the grid does not
  wait for them.
- Watched and favorite marks, and a way to split two titles merged by
  mistake, are not there yet.
