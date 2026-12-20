# Labs and the Explore lab

Settings → Labs holds experimental features. Each one is off until the user
switches it on, applies at once (no save bar), stays on the device, and may
change or go away. This document is the contract for the Labs framework, the
steps for adding a lab, and the description of the first lab, Explore.

## How Labs works

One registry describes every lab:
`LAB_DEFINITIONS` in `libs/shared/interfaces/src/lib/labs-settings.ts`.
Everything else reads it.

| Reader                                                                                 | What it takes from the registry                                                                                                                      |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Labs page, `libs/workspace/settings/feature/src/lib/settings-labs-section.component.*` | One card per lab: icon, title, description, switch, requirements checklist; Open and Options links while the lab is on                               |
| Stored settings, `normalizeLabsSettings()`                                             | `labs.<id>` (only a stored `true` is on) and `labs.<id>Options` through the lab's `normalizeOptions`                                                 |
| Settings navigation and search, `libs/workspace/shell/util/src/lib/settings-search/`   | A search row `labs-<id>` per lab; the options page of a lab is a section that requires the capability `lab-<id>` and exists only while the lab is on |
| Workspace rail, `workspace-shell-route-state.service.ts`                               | A link to `route` while the lab is on                                                                                                                |
| Route guard, `labRouteGuard(id)` in `apps/web/src/app/app.routes.ts`                   | With the lab off, its route redirects to Settings → Labs                                                                                             |
| Requirement checks, `libs/workspace/shell/util/src/lib/lab-requirements.ts`            | Live status for each `requirements[].check`                                                                                                          |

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
"Set up" link for `missing` and `partial` rows. The Labs card and the lab's
options page both show it.

Checks that exist today: `tmdb`, `network`, `library`, `epg`, `history`.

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

- Explore: described below.
- Mini player: [mini-player.md](mini-player.md).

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

A person's ring is matched first and the rest of the filmography in a
second pass, so the map is usable before the long list is checked.

### Limits

- On-air data is a title match against imported XMLTV programmes for the
  next 48 hours; short or generic titles can match the wrong programme.
- The PWA has no catalog matcher and no programme store: it shows the map,
  search and history-based matches only.
- Search uses TMDB's first result page and is not cached.
