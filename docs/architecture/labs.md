# Labs (experimental features)

Settings → Labs is where features ship before they are finished. A lab is off
until the user turns it on, applies at once, stays on the device, and may
change or disappear. Nothing of a lab is visible while it is off: no rail
link, no menu entry, no route, no settings page.

## How it fits together

| Piece                                                  | Where                                                                                                                                                           |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registry: every lab, its texts, links and requirements | `libs/shared/interfaces/src/lib/labs-registry.ts` (`LABS_REGISTRY`)                                                                                             |
| Stored flags and options, defaults, normalizer         | `libs/shared/interfaces/src/lib/labs-settings.ts` (`LabsSettings`, `normalizeLabsSettings`)                                                                     |
| Reading the flags                                      | `SettingsStore.resolvedLabs()`; in shared UI use the tolerant read `settingsStore.labs?.()?.<id> === true`, because hosts and tests may provide a partial store |
| Labs page (renders the registry)                       | `apps/web/src/app/settings/settings-labs-section.component.*`                                                                                                   |
| Writes and requirement checks                          | `apps/web/src/app/settings/settings-labs.facade.ts`                                                                                                             |
| Settings nav group `labs` and per-lab option sections  | `apps/web/src/app/settings/settings-options.ts` (`requires: ['lab-<id>']`)                                                                                      |
| Settings search rows                                   | `libs/workspace/shell/util/src/lib/settings-search/settings-search-entries-profiles-labs.ts`                                                                    |

The Labs page is a loop over `LABS_REGISTRY`. Each card has the lab's glyph,
title, description and switch; while the lab is on it also shows "Open" and
"Options" links. Under the card sits the checklist **For the full
experience**: every requirement of the lab with its live state (ready,
required, recommended), one sentence on what the lab gains from it, and a
"Set up" link to the page where the user turns it on.

Labs write immediately through `SettingsLabsFacade` (like the parental lock).
They never join the staged settings form, so the save bar does not appear and
Save or Discard never undoes a lab switch.

## Adding an experiment

1. **Flag.** Add `<id>: boolean` to `LabsSettings`, `false` in
   `DEFAULT_LABS_SETTINGS`, and read it in `normalizeLabsSettings` as
   `input['<id>'] === true` (anything not explicitly on stays off). Options go
   in a nested `<id>Options` object with their own defaults and validation.
2. **Registry entry.** Add `<id>` to `LabId` and an entry to `LABS_REGISTRY`:
   `icon`, `titleKey`, `descriptionKey`, and when they exist `openLink` +
   `openLabelKey`, `optionsSection`, `requirements`. The Labs page needs no
   template change.
3. **Requirements.** Reuse the existing ids (`tmdb`, `tmdb-key`, `desktop`,
   `xtream`, `epg`). For a new kind of dependency add it to
   `LabRequirementId` and give it a check in the `met` record of
   `SettingsLabsFacade`; TypeScript refuses to compile until the record is
   complete. Mark as `required` only what leaves the lab useless when
   missing; everything that merely unlocks a part of it is `recommended`.
4. **Gate every entry point** on the flag: the route (a guard that awaits
   `settingsStore.loadSettings()` first, see `exploreLabGuard` in
   `apps/web/src/app/app.routes.ts`, so a cold start on the lab's URL does
   not bounce), rail links, menu entries, buttons on other pages.
5. **Options page (optional).** Add a section to the `labs` nav group in
   `settings-options.ts` with `requires: ['lab-<id>']`, a section component,
   and write through a `set<Id>Options` method on the facade.
6. **Settings search.** Add a row with id `labs-<id>` (and rows for its
   options, gated the same way) to
   `settings-search-entries-profiles-labs.ts`.
   `settings-search-registry.spec.ts` fails until every registry entry has
   one with the same title and description keys.
7. **Texts.** Title, description, requirement labels and hints in all
   locales (`pnpm run i18n:check`). Requirement labels live under
   `SETTINGS.LABS.REQ.*` and are shared between labs.
8. **Release note.** A `.changes/` note that says the feature is in Labs.
9. **Tests.** `labs-registry.spec.ts` checks every entry (unique ids, a flag
   that is off by default). Add specs for the lab's own logic.

### Rules for a lab

- One switch per lab. Sub-options live on the lab's options page.
- Off means invisible and inert: no background work, no requests, no IPC.
- A lab degrades instead of failing: a missing recommended requirement hides
  the part that needs it, a missing required one shows a state with a link
  to the setting.
- No schema migrations for a lab's data if it can be avoided; a lab that is
  removed must leave nothing behind that a later release has to clean up.
- Graduating a lab: remove its registry entry and flag, drop the gates, move
  its options into a regular settings section, and say so in the release
  note. `normalizeLabsSettings` ignores the stale stored flag.

## Explore

A map of how movies, series and people connect: cast, directors, similar
titles, a person's filmography. Route `/workspace/explore`; state lives in
query parameters (`node`, `path`, or `kind`/`title`/`year` for a title that
has no TMDB id yet), so Back, reload and links work.

Entry points while the lab is on: the rail link, "Explore connections" in the
"…" menu of movie and series details (Xtream and Stalker), the same link on
an actor page, the search box on the Explore page ("/" focuses it), and the
start screen (recently watched titles, then this week's trending).

On the map the chips above it narrow the ring (all, people, titles, in my
sources, on air) and only appear when they would change something. The side
panel lists the same links grouped by relation, titles the user has first,
with Open/Play for those.

### What to turn on

| Requirement                     | Level       | What it unlocks                                                                                                                     |
| ------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| TMDB metadata (Settings → TMDB) | required    | Everything: all nodes and links come from TMDB                                                                                      |
| Own TMDB API key                | recommended | Works on builds without a bundled key; avoids the shared rate limit                                                                 |
| Desktop app                     | recommended | Matching against the library and the TV guide (both live in SQLite); the PWA shows connections only                                 |
| An Xtream source                | recommended | "In your sources" marks, the "in my sources" filter, Open/Play from the panel (the title matcher reads the imported Xtream catalog) |
| XMLTV EPG (Settings → EPG)      | recommended | "On air": what from the map is on now or soon, with Watch for channels of Xtream live sources                                       |

Current limits: Stalker and M3U catalogs are not matched; "On air" reads the
XMLTV database only (no provider EPG); person search and history need TMDB.

Code: `libs/services/src/lib/explore/` (graph, trail, filters, start items,
airings), `libs/ui/shared-portals/src/lib/explore-view/` (view, map, search,
start, on-air), `apps/web/src/app/explore-route.component.ts` (loading and
routing), `apps/electron-backend/src/app/events/database/epg-airings*.ts`
(schedule lookup).
