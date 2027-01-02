# TMDB Metadata Enrichment

This document describes the opt-in TMDB (The Movie Database) metadata
enrichment subsystem introduced in phase 1: settings opt-in, the TMDB
service layer, the SQLite cache, and the Xtream detail-view integration.

Related:

- [TMDB Capability Roadmap](./tmdb-roadmap.md) — follow-up backlog: unused
  API surface, known defects, and what we deliberately will not build
- [SQLite DB Worker](./sqlite-db-worker.md)
- [Nx Workspace Boundaries](./nx-workspace-boundaries.md)

## Summary

- Xtream VOD and series detail views can be enriched with TMDB data (plot,
  cast, director, genres, rating, artwork) via a **field-level merge** — the
  provider stays authoritative for stream-related data and for any field
  TMDB cannot fill.
- Grid rating badges use the IMDb label only when `rating_imdb` supplies the
  displayed score. A fallback from the generic `rating` field uses the generic
  rating label; provider or TMDB scores must not be presented as IMDb scores.
- The M3U player is a consumer too: an entry recognized as a movie file opens
  in the VOD detail shell fed purely by an `enrichMovie` lookup (there is no
  provider payload to merge into). Gated by the additional
  `Settings.m3uVodDetails` toggle (default on) below the master switch; see
  "Movie Recognition (VOD Detail View)" in
  `docs/architecture/m3u-playlist-module.md`.
- Enrichment is **opt-in** via `Settings > Metadata (TMDB)` because it sends
  movie/series titles to a third-party API. Default: disabled. Users supply
  their own TMDB API key; distributed builds ship without a shared key.
- The detail view renders provider data **immediately**; enrichment runs
  asynchronously and patches the selected item once TMDB responds. A
  staleness guard drops responses that arrive after the user navigated away.
- All TMDB lookups are cached: SQLite (`tmdb_metadata` table) in Electron,
  session-scoped in-memory map in the PWA.
- Attribution (TMDB logo + "This product uses the TMDB API but is not
  endorsed or certified by TMDB.") is shown in the settings TMDB section and
  in Settings > About, as required by TMDB's terms.

## One-time key transfer

Connect both devices to the same IPTVnator library server. The Android TV
shell uses the PWA's transfer dialog. In
**Settings → Metadata (TMDB) → Transfer key from another device**, choose
**Receive key** on the receiver, then **Send a saved key** on the sender. Enter
the receiver's four-character code and explicitly send the key. The receiver saves
it locally only after **Save key** or **Replace key**. TMDB enablement and other
settings do not travel with the key. Start a new transfer after rotating it.

The transfer uses the selected server's authenticated transport and checks the
instance identity. Use HTTPS or a trusted local network; the relay sees the key
in memory. The five-minute session has separate send and receive capabilities.
The shared code can submit one key and cannot read it. The server limits
short-code checks and sends to 12 requests per minute per connecting IP.
Updated clients request the short format from the server and also accept the
original long code. A receiver with an older client or server still displays a
long code, which works with either sender version. Sending to a short code
requires an updated sender. The receiver claims the
key once; claim, cancellation, expiration or server restart discards the server
copy. The receiving device needs writable IndexedDB. It compares the previous
key and saves the replacement in one transaction. A failed local write can be
retried in the same open dialog before expiry.
Ordinary settings saves preserve the key already in IndexedDB unless the user
edits that field. Save accepts a whitespace-only edit and displays the stored
key. Backup import retains the last confirmed key and any draft key edit,
including an edit whose write failed.
Other tabs reread the key after a save notification. The
notification contains no key, and a tab keeps any unsaved key edit. A key edit
reverted after a failed storage write lets the form adopt the latest saved
key. After storage succeeds, a newer key from another tab supersedes the
submitted key. A key edited again before Save acknowledges the earlier
submission stays staged.
If the claim response is lost, start a new transfer. The sender reads the local
saved key directly, so a draft or embedded build key is never sent. Neither the
session nor the key is saved in the server library or shared user state.

## Module Layout

Framework-free code lives in `libs/shared/tmdb/` (`@iptvnator/shared/tmdb`,
`scope:shared`, `domain:tmdb`, `type:data-access`). It owns the API client,
ID resolver, movie/TV metadata orchestration and the pure configuration,
matching, credits, cache-payload and language-fallback helpers listed below.
`TmdbSeasonClient` owns lazy per-season requests, language-scoped caching and
original-language text fallback for both the Angular facade and TV adapter.
`TmdbPersonClient` and the pure person/filmography projections are shared too;
Angular retains its default 80-credit limit while TV requests the complete list.
`TmdbApiClient` accepts optional request cancellation; `TmdbMetadataClient`
accepts runtime/cache interfaces and a sanitized failure callback. A bounded
`TmdbMemoryCache` serves the TV runtime. Pure helper tests live with this core.

The Angular service layer remains in `libs/shared/tmdb-runtime/src/lib/`:
`TmdbApiService`, `TmdbIdResolverService` and `TmdbEnrichmentService` wrap the
shared classes with dependency injection. Import matcher helpers and their
types from `@iptvnator/shared/tmdb/matcher`. Angular owns the desktop SQLite
and PWA caches, runtime settings, provider merges and trending/discovery
services. Person and season services are injectable facades for the shared clients.
The existing portal API and persisted cache keys are unchanged. TV integration
and its narrower feature scope are specified in [TV architecture](tv-application.md).

The table covers both the shared core and Angular facade (pure helper filenames
refer to the shared core; `*.service.ts` and provider merges to the facade):

| File                         | Responsibility                                                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `tmdb-config.ts`             | API/image base URLs, empty default API key placeholder, cache TTLs, app-language → TMDB-language mapping                                              |
| `tmdb.types.ts`              | TMDB v3 response shapes (search, details with credits)                                                                                       |
| `tmdb-api.service.ts`        | Thin `fetch`-based client (TMDB supports CORS; works in Electron renderer and PWA). Accepts v3 keys (`api_key` param) and v4 tokens (Bearer) |
| `tmdb-matcher.ts`            | Title normalization, year extraction, and the match-confidence gate (pure functions)                                                         |
| `tmdb-cache.service.ts`      | Environment-aware cache (Electron IPC bridge vs in-memory LRU capped at 300 entries) with caller-supplied TTLs                               |
| `tmdb-merge.ts`              | Field-level merge into `XtreamVodInfo` / `XtreamSerieInfo` (pure functions, no mutation)                                                     |
| `tmdb-credits.ts`            | People out of credit payloads: display cast, person chips, and the two-shape union a series cast needs                                       |
| `tmdb-cache-payload.ts`      | Trims a details payload before caching (aggregate roles/crew) without changing what a merge over it produces                                 |
| `tmdb-runtime.service.ts`    | Shared runtime context: opt-in gate, effective API key, language resolution                                                                  |
| `tmdb-enrichment.service.ts` | Movie/TV orchestrator and facade: id resolution → details fetch → cache; delegates person/season lookups                                     |
| `tmdb-person.service.ts`     | Cached person details + combined filmography (`person:<id>` rows)                                                                            |
| `tmdb-season.service.ts`     | Cached lazy per-season payloads — overview + episode list (`id:<id>\|season:<n>` rows)                                                       |
| `tmdb-trending.service.ts`   | Weekly trending (movie + tv merged by popularity, `trending:week` rows, 1-day TTL)                                                           |

Integration glue per portal:

- **Xtream**: `libs/portal/xtream/data-access/src/lib/stores/xtream-tmdb-enrichment.ts`;
  `XtreamStore.fetchVodDetailsWithMetadata` / `fetchSerialDetailsWithMetadata`
  fire it after `setSelectedItem(...)`.
- **Stalker**: `libs/portal/stalker/data-access/src/lib/stores/stalker-tmdb-enrichment.ts`;
  hooked inside `withStalkerSelection().setSelectedItem` so every detail flow
  (catalog, search, favorites/recent) is covered. The enriched item is
  applied via direct `patchState` — never `setSelectedItem` — so the hook
  cannot recurse. Live/radio selections are skipped. Movies and series share
  the `StalkerVodInfo` shape, so one merge function
  (`mergeStalkerInfoWithTmdb`) covers both; Stalker has no TMDB id, so
  resolution always goes through the title search. TMDB also supplies a
  backdrop (`tmdb_backdrop`) — Stalker portals never provide one.

Components read the selection through signals and re-render when the merged
item lands. Enriched cast (`tmdb_cast` with profile photos) renders as
avatar chips in the detail views, and so do directors/creators
(`tmdb_directors`: movie directors from `credits.crew` with
`job === 'Director'`, series creators from `created_by`) — both chip kinds
carry `tmdbPersonId` and open the same person page. Series detail views
also show a production-status chip (`tmdb_status`): TMDB returns `status`
as an ENGLISH string regardless of the request language, so it is
normalized to a token (`normalizeSeriesStatus`) and rendered through
translated labels (`seriesStatusLabelKey`) — the raw value never reaches
the UI. Unknown values are dropped rather than displayed. A "check key"
button in the settings section validates the API key against
`/configuration`, and a cache panel beside it shows the stored row count
plus payload size and can drop the lot (`DB_GET_TMDB_CACHE_STATS` /
`DB_CLEAR_TMDB_METADATA`, in-memory map in the PWA). Sizing is a full
scan, so it only runs once the TMDB section is the active one. Clearing
costs nothing but the next few requests — enrichment refetches on demand
— and it is also the escape hatch when a lookup-key version bump orphans
rows, since a bump makes them unreachable rather than deleting them.

Age classification runtime helpers use the public secondary entries
`@iptvnator/shared/interfaces/age-rating`, `@iptvnator/shared/tmdb/certifications`
and `@iptvnator/services/age-rating`, rather than adding their code to eager
barrels. Pure provider merges are exposed by `@iptvnator/shared/tmdb-runtime/merge`.
The eager Xtream/Stalker data layer loads those merges through
`loadTmdbMergers` only after a details lookup, and repeats its selection guard
after the asynchronous module load. A module-load failure leaves provider
metadata intact. Offline detail mapping imports the pure secondary entry
statically inside its already-lazy feature. These entries preserve the startup
bundle budget while keeping the existing synchronous merge contracts.
The metadata client and ID resolver load confidence-matching functions when
an asynchronous lookup needs them. Matching rules, lookup keys and client cache
lifetimes remain unchanged; the optional matcher stays off the startup graph.
Cache trimming imports the shared aggregate-role selector from
`tmdb-aggregate-role.ts`, independently of the credit presentation module.
The synchronous selector stays unchanged. Credit presentation functions use
the public `@iptvnator/shared/tmdb/credits` entry, outside the shared/services
eager barrels; cache users do not pull cast formatting into the initial graph.
The matcher stays out of the eager shared and services barrels. Consumers
that only need title normalization can use the lightweight helpers in
`@iptvnator/shared/interfaces`.
The season facade is resolved through the existing injector only on the first
season lookup, preserving its singleton/cache behavior while keeping season
response handling off the startup path.

## Match Confidence

Wrong metadata is worse than no metadata, so id resolution is conservative:

1. If the provider returns a usable `tmdb_id` (Xtream VOD info often does),
   its details are fetched directly and normally used as-is. Series have no
   show-level `tmdb_id`, so they always go through search. The id is a
   strong hint rather than gospel — panels ship dead and stale ones — so
   the payload it returns is weighed against the provider item
   (`assessProviderId`):
    - a matching title **or** a compatible release year (±1; for series,
      any earlier premiere) → **corroborated**, use it;
    - both years known and incompatible → **contradicted**, the stale-id
      signature ("Blade Runner 2049" carrying the 1982 film's id): the
      title search may take over, and does so only if it finds a confident
      match of its own;
    - title differs with no year to arbitrate → **inconclusive**, keep the
      details. TMDB returns titles in the request language and
      normalization strips stylized prefixes ("IT - Chapter Two" →
      "chapter two"), so a name mismatch alone says more about our inputs
      than about the id.

    A 404 is the one hard verdict: the id is recorded as dead
    (`badProviderId:<id>` row), skipped next time, and the title search
    takes over. Transient failures (auth, rate limit, 5xx, offline) neither
    disable the id nor trigger a search — that request would hit the same
    outage, and a title match that did come back would be weaker evidence
    than the id already in hand.

2. Otherwise `/search/movie` (or `/search/tv`) runs with the normalized
   title. Normalization strips bracketed tags, quality markers (`4K`,
   `1080p`, `MULTI`, …), leading language prefixes (`EN - `), diacritics,
   punctuation, trailing release years, and trailing season markers
   (`The Boys s05`, `Season 2`, `сезон 3`, `Staffel 2`, `Temporada 2`).
   `buildSearchTitleVariants` produces ordered candidates — original
   title, display title, then fallbacks with a leading language token
   stripped (`DE Batman`, `English The Godfather`; ALL-CAPS short codes
   only, so articles like "The"/"De Lift" survive) — tried sequentially
   until a confident match.
3. A result is accepted only when its normalized `title`/`original_title`
   (or `name`/`original_name`) is **exactly equal** to the normalized query
   AND the release year matches within ±1 (year comes from the provider's
   release date, falling back to a year tag in the raw title). For series
   the year gate additionally accepts shows that premiered **before** the
   provider year — portals report the current season's year while TMDB's
   `first_air_date` is the premiere. Without a year, the exact-title match
   must be unambiguous (single hit).
4. Several admitted results are ranked by **year evidence first**
   (`yearEvidenceTier`): the provider's exact year beats a year off by one,
   which beats the series "premiered earlier" tolerance. The strongest tier
   must contain exactly one result; a tie leaves the provider metadata intact.
   Popularity and vote counts cannot identify two unrelated productions with
   the same localized title and release year. A tie preserves provider data
   until the user explicitly chooses the correct match.

   The tolerance is a last resort, not an equal. Ranked alongside the
   exact-year tier it handed every new series its older, better-known
   namesake: because TMDB returns titles in the request language, an
   unrelated 2018 foreign series came back under the same `ru-RU` name as a
   2026 local-language series and outvoted it, rendering its poster, cast
   and genres. Over 400 Cyrillic series titles sampled from a real catalog,
   20 normalized keys had a same-titled older series and 16 of those were
   the more popular row.

   The mirror case is accepted knowingly: a long-running show whose stated
   season year happens to BE another same-titled show's premiere year now
   resolves to the newer show. Separating those two needs the older show's
   season air dates, which a search response does not carry — and the shape
   needs three coincidences at once, against one that needs none.
5. No confident match → the provider data stays untouched, and the negative
   verdict is cached (shorter TTL) so browsing back doesn't re-search.

The year filter is applied client-side rather than via TMDB's strict
`year`/`first_air_date_year` search params, which would drop correct results
when the provider's year is off by one.

**Non-Latin titles**: TMDB matches translated titles but returns `title` in
the _request_ language, so a Cyrillic query issued with `en-US` would come
back with an English title and fail the exact-match gate.
`tmdbSearchLanguageForTitle` detects Cyrillic queries and issues the search
with `ru-RU` unless the app language is Russian (`ru-RU`), Belarusian
(`be-BY`), or Ukrainian (`uk-UA`), in which case it keeps that language.
Details are still fetched in the app language afterwards.
For mixed catalogs, a Cyrillic search that has no confident Ukrainian match
retries in Russian. Each language keeps its own cached verdict; a cached
Ukrainian miss still permits the Russian lookup. Transient API errors do not
trigger a retry in another language.
Latin provider titles also retry a confident miss in `en-US` when the preferred
language is different. This covers English translations of foreign shows whose
localized and original names both differ (for example, The Chestnut Man).
The same strict title/year gate applies, each language caches its own verdict,
and details still use the user's selected metadata language.

## Manual match correction

The Stalker and Xtream movie/series detail overflow menus offer **Correct TMDB
match…** when TMDB is enabled and a key is configured. The shared lazy dialog
uses the existing dialog shell and app theme tokens. Search stays within the
item's media type and shows posters, original titles, release years and TV
origin countries (original language for movies). A failed request offers Retry;
empty results still allow provider-only or automatic mode. Selection is explicit,
and Cancel/Escape never writes a choice.

`TmdbMatchService` stores each choice in a separate local Web Storage key:
`iptvnator:tmdb-match:v1:` plus a JSON tuple of provider, playlist ID, TMDB media
type and provider item ID. Regular Stalker series append a `series` catalog
discriminator. Collection details and dashboard cards honor the recorded catalog.
Untyped rows with embedded or lazy episode markers retain their VOD key. When
the portal reuses an ID, each recorded catalog keeps its own choices. Choices
are local to this installation/browser origin, outside the TMDB
cache and playlist backup format. Clearing the metadata cache leaves them intact.
Storage failures leave the dialog open and do not change the visible selection.

The choice service is a lazy public entry point, `@iptvnator/shared/tmdb-runtime/match`;
the main services barrel exports its types only. `TmdbEnrichmentService.getMatches()`
loads it for an item-scoped detail request, keeping saved-choice storage off the
initial renderer graph. Generic automatic queries do not load it. Selection
helpers recheck ownership after loading before registering refresh callbacks.
If that chunk cannot load, item-scoped enrichment retains provider data rather
than guessing over an unavailable saved choice.

- **Choose in TMDB:** validate the chosen ID's details, then persist that ID.
  `getDetailsForMatch` honors opt-in, localization and the normal details cache,
  bypassing automatic title/year corroboration for this explicit user decision.
  Placeholder or missing provider titles do not prevent an explicit match.
  A failed manual lookup keeps provider metadata; it never guesses another ID.
- **Provider data:** persist a provider-only verdict, restore original editorial
  fields and skip show/movie TMDB lookup for this item.
- **Automatic:** remove only this item's choice and rerun the normal resolver.

The existing selection enrichment helpers register one refresh callback per
owning store. Explicit changes reapply from the captured provider metadata while
preserving playback/source identity. Stalker retains that metadata as
`info.tmdb_provider_info` in enriched favorite/recent snapshots; normalization
preserves it, so reopening can undo the enrichment. Historical enriched snapshots
written before this field existed have no recoverable original metadata until
the portal supplies a fresh item. Xtream restores the original provider episode
map and resets its season metadata status/overviews/posters when changing a
series match. Provider-only choices also skip lazy season enrichment, including
when the provider supplied a TMDB ID. Stalker's season overlays are already keyed by TMDB ID.
Xtream manual enrichment retains the provider's original identity claims in
`info.tmdb_provider_identity`, including an empty object when none were supplied.
The shared content metadata adapter uses those claims for favorite/recent lookup
and write-once catalog backfill; the selected TMDB ID remains display metadata.
Existing favorites therefore survive corrections while conflicting provider
claims still trigger the normal reused-ID guard. The marker survives JSON
snapshots and is removed when restoring raw provider or automatic metadata.
Per-item revisions and source/selection guards reject responses started under
an older choice. Menus do not expose this action for live/radio or the TV app.

Regression coverage includes `tmdb-match.service.spec.ts`,
`stalker-tmdb-enrichment.spec.ts`, `xtream-tmdb-enrichment.spec.ts`,
`tmdb-match-dialog.component.spec.ts`, `apps/web-e2e/src/tmdb-match.e2e.ts` and
`apps/web-e2e/src/xtream-tmdb-match.e2e.ts`.

## Age classifications in movie and series details

The primary Angular player shows one informational classification chip in the
routed Xtream and shared collection/Stalker movie details, Xtream/Stalker
series details (including embedded-VOD
series), and recognized M3U movie details. Live channels, catalog cards, TV UI
and the separate Downloads offline details are outside this scope. Series use
show-level classifications, never inferred episode or season classifications.

`Settings.ageRatingCountry` is `auto` by default (also for legacy settings),
or an ISO 3166-1 alpha-2 country. Automatic follows the existing app-language
mapping, e.g. `de` → `de-DE` → `DE`; it does not detect the viewer's location.
An explicit country survives language changes. The Metadata settings section
offers this selector even with TMDB disabled: provider metadata needs no opt-in.
Normal Save/Cancel, settings search and dirty tracking apply.

Movie details append `release_dates`, TV details append `content_ratings` to
the existing request. `ContentCertification` retains the source, country and
original value; movie entries can also retain the release type. All countries
stay in the cached payload and `info.tmdb_certifications`, so switching the
classification country is a local projection with no HTTP or playback restart.
Stalker's normalization whitelist preserves this field, including an empty
array clearing an older value. Raw provider age fields remain unchanged.

Display priority is selected-country TMDB, selected-country provider, US TMDB,
other known-country provider, then provider with no known country. The chip
always labels a known country and identifies unscoped provider data as such.
It never chooses an arbitrary foreign TMDB country or uses production country.
Differing classifications in one country remain visible together, deduplicated
and ordered consistently; the explanation identifies differing releases.
There is no conversion between systems such as `R`, `PG-13` and numeric ages.

The initial provider adapter recognizes Xtream movie `mpaa_rating` values G,
PG, PG-13, R and NC-17 as US classifications, and numeric `age` labels in the
range 0–21 without inventing a country. Bare provider zero is ambiguous and
omitted; explicit `0+` is retained. Official TMDB `0` remains valid. Blank,
N/A, NR and Unrated do not mean unrestricted. Missing or failed metadata hides
the chip; Play remains available. Tooltip and accessible text explain
the source and foreign-country fallback. This is descriptive metadata, not
an age gate or a promise that content is suitable for children.

Fresh legacy details cached under `id:<id>|v2` may lack the appended property.
On the next lookup of that title only, the shared client refreshes that same
row in place. If the optional upgrade fails, the readable **fresh** legacy
payload still supplies existing metadata without extending its timestamp.
A failed upgrade waits five minutes before another attempt for the same media
type, id and language. This session-only retry map is bounded to 300 entries
and never alters the persisted payload or its freshness. Expired rows receive
no such fallback, even during the retry cooldown. Presence of the appended property,
including empty results or an appended error object, prevents repeated
capability upgrades until ordinary TTL expiry. This requires no SQLite schema
change, mass cache invalidation, new cache key or title-search key change.

## Details Fetch and Localization

Details are fetched with
`/movie/{id}?append_to_response=credits,videos,recommendations` (`/tv/{id}`
for series). Credits provide cast/director — for series the request also
appends `aggregate_credits`, because TMDB documents a TV id's `credits` as
the **latest season's** credits. What `aggregate_credits` covers is
described in one self-contradicting sentence — "it does not return the
newest season. Instead, it is a view of all the entire cast & crew for all
episodes belonging to a TV show" — so it is either the whole run minus the
newest season or the whole run. `unifiedTvCast` is written not to care:
it unions the two by set difference (whole-run billing order first, then
anyone `credits` has that the aggregate lacks), which under the second
reading appends nothing. Either way, long-running shows neither lose
departed regulars nor miss new ones. Payloads cached
before this landed have no `aggregate_credits` and fall back to the old
behaviour until they are refetched; videos supply the best YouTube
trailer (official trailer > trailer > teaser, merged into
`youtube_trailer` / `tmdb_trailer`); recommendations power the "Similar"
rail. In Xtream detail views the rail shows only recommendations that
match the provider catalog by normalized title
(`libs/portal/xtream/feature/src/lib/tmdb-similar.util.ts`). Matching is
two-tier (`normalizeTitleKeys`): exact normalized titles compare first
(a trailing year in a TMDB title is part of the title — "Blade Runner
2049"); the provider's year-stripped form only counts when its stripped
year tag is compatible (±1) with the TMDB year, so "Blade Runner" (1982)
never claims a catalog "Blade Runner 2049". The rail navigates
to the matched item — the detail components re-initialize on route param
changes (reactive `routeParams` signal) because the router reuses the
component for detail→detail navigation.

`CrossPortalSimilarService` (`libs/services`) extends the rail across
sources: recommendations are matched against ALL imported Xtream
playlists and, with the Stalker background sync on, the finished local
Stalker copies, in one batched match (`DB_MATCH_TITLES`, sent in small
requests, see "Sending a batched match"; Electron only,
same two-tier + year rule). Stalker and Xtream detail views append these
matches after matches from the current catalog and remove duplicates
(`createSimilarInSources`). The match runs once per recommendations array and
excluded source, compared by reference: an item write that keeps the array
(each enriched season) neither matches again nor empties the rail, so a writer
must not copy the array. Once a rail holds a title of another source,
every card names where it opens: the source, or "This source".

#### Which source a title opens in

A title often exists in several sources, and one of them may be dead.
`SourceChoiceService.rankOf()` (`@iptvnator/portal/shared/data-access`)
ranks the copies for `pickTitleMatch`: the current source, then sources that
respond or were never checked (responding first), then those that do not
respond. The rank's group outweighs the match evidence (the year tier), its
order inside the group does not. Rails leave a title out when every
copy is in a source that does not respond, and an expired or disabled
account is never chosen. That includes the titles a rail lists from the
source being browsed (`opensIn`). The Actor and Discover pages keep a title whose
only copy does not respond (`allowUnreachable`), because they list what the
library holds.

- The status is the one the Sources page shows (`SourceStatusService`),
  including the result kept from the last session. A network failure or a
  timeout counts only when another source answered in the same round of
  checks or later: without a connection every source fails, and the rails
  must not empty.
- `keepChosenSourcesChecked` checks, in the background, only the sources
  the shown cards would open, and a failed one again after 15 minutes, also
  while the page stays open. When everything on the page fails, one source
  that last answered is asked too, which tells a dead connection apart. A
  source that fails hands its titles to the next copy, which is then
  checked. The checks are desktop only and start with the first match.
- Consumers: the four "Similar" rails, the dashboard's recommendation and
  trending rails, the Actor and Discover pages, the Explore lab. A new consumer of the title
  match should pass a `rankOf` too.
- A page can still open in a source that has just died, or from Favorites,
  history and search, which name one source. When its details fail,
  `XtreamDetailLoadErrorComponent` asks that source once (`recheck`), names
  the cause with the Source Signal Screen titles, and lists up to four other
  sources that hold the title (`createTitleInOtherSources`, shown by
  `app-title-other-sources`). The title comes from the saved catalog row, not
  from the store: a page opened from Favorites has no catalog in memory. The
  list sits below the error's hero, so its late arrival does not move Retry.
  When the source answers, the page says that the details could not be
  loaded; the request's own error is for developers and stays in the log.
- A source with a saved catalog is not blocked as a whole when it is down or
  expired, so its title pages always reach that screen. The Source
  Signal Screen replaces a source only when nothing of it is saved, and then
  there is no title to look for elsewhere.
- Opening an Xtream source checks its account. When the answer and the status
  disagree, `keepSourceStatusInStep` asks the source once, so that it moves in
  the ranking at that moment.

The Stalker catalog is paginated by the portal. With a finished local copy
(background sync) `StalkerSimilarService` looks every recommendation up in
it. While TMDB is enabled, titles the copy does not answer for are searched
in the portal: Stalker details search the first page for up to four recommended titles
through the existing portal request flow. Film recommendations search
VOD films. Series recommendations search the regular series catalog and
VOD series, keeping the destination's catalog type for episode loading.
Only matches by normalized title, media type and compatible year appear;
of several copies of a title the first one opens, as with the local copy. Without an explicit release year, a conflicting release tag
in a title alias can disqualify the row. The search works in Electron and
the PWA, runs independently of details and playback, and stops starting
new requests when the selection changes. Category locks are checked when
rendering and opening a recommendation. In both Stalker and Xtream movie
and series details, the rail follows Cast & crew. With no visible matches
the rail stays hidden.
The `language` param derives from the app language setting
(`Language` enum → TMDB code, e.g. `de` → `de-DE`); cache rows are keyed per
language, so switching the app language re-fetches localized metadata.

TMDB language-filters both text AND videos — a Russian-only title returns
an empty overview and no trailer for `en-US` (its trailer is tagged
`iso_639_1=ru`). When the app-language payload is missing either, the
enrichment refetches once in the content's `original_language` and fills
only the missing fields (`tmdb-language-fallback.ts`): the details
overview and/or trailer (each independently, so a present app-language
overview is kept while the trailer is filled), and — via the same rule in
`TmdbSeasonService` when a season payload carries no usable text — the
season overview and per-episode names/overviews. Genres, credits and
artwork stay in the app language; both language rows land in the cache.

Trailers embed via `https://www.youtube-nocookie.com/embed/…`. YouTube
requires a Referer on the embed request ("Error 153 — Video player
configuration error" without one); the packaged Electron app loads from
`file://`, which never sends one, so the Electron main process injects the
project site as Referer for YouTube embed hosts
(`request-header-overrides.service.ts`, registered at startup via
`registerStaticHeaderShims`). Dev builds (localhost origin) are unaffected.

## Season/Episode Enrichment

Show-level merges store the matched id as `tmdb_id` on the enriched info
(`XtreamSerieInfo` / `StalkerVodInfo`). When the user opens a season, the
detail views lazily fetch `/tv/{tmdbId}/season/{n}` via
`TmdbEnrichmentService.getSeason` (cached per language under
`id:{tmdbId}|season:{n}`) and overlay its episodes with
`mergeEpisodesWithTmdb`:

- generic provider titles ("Episode 4", "Серия 4", "S01E04", bare numbers)
  are replaced with real episode names; meaningful provider titles are kept
- overviews and stills are TMDB-preferred; air date and rating only fill
  empty provider fields; durations stay provider-owned
- episodes without a TMDB counterpart (by episode number) pass through
  untouched

Season enrichment re-fires from the serial detail view after every
selection write, so its own write is convergent: a repeat cache-served run
that would change nothing (episodes already merged, overview already
stored) writes nothing, ending the re-fire chain.

The same payload's season `overview` is stored on the Xtream selection as
`tmdb_season_overviews[seasonKey]`. The serial detail view renders season
descriptions provider-first (`buildSeasonDescriptions` in
`libs/portal/xtream/feature/src/lib/serial-details/season-descriptions.util.ts`):
a `get_series_info` season overview wins when it is real prose, but panels
routinely fill it with a bare cover-image URL —
`sanitizeProviderOverview` (`@iptvnator/shared/interfaces`) treats a
URL-only value as absent, and the stored TMDB overview fills the gap.

The same payload's `poster_path` — every TMDB season has its own poster,
distinct from the show poster on most shows — is stored as a full `w342`
URL (`tmdbSeasonPosterUrl`) in `tmdb_season_posters[seasonKey]` beside the
overview, under the same write-only-if-changed convergence guard. Stalker
keeps it in `StalkerSeriesTmdbSeasonsService.posters(tmdbId)` next to
`descriptions(tmdbId)`, dropped together with the entry when a replacement
fetch fails. Season posters resolve **TMDB-first**, like the show artwork
merge (`prefer(tmdbPoster, provider)`): `buildSeasonPosters`
(`libs/portal/xtream/feature/src/lib/serial-details/season-posters.util.ts`)
takes the stored TMDB poster and falls back to the provider's
`seasons[].cover_big`/`cover` from `get_series_info`, accepted only as a
trimmed http(s) URL that differs from the show poster because panels repeat
it on every season. Stalker has no provider season art, so it is TMDB-only.
The detail views render the selected season's poster as the season cover
beside the season tabs and in the fullscreen episode panel's season strip;
both are withheld for one-season items (that poster is the show poster) and
fold on a failed image request. Contract: "Two-State Detail Layout" in
`embedded-inline-playback.md`.

The **hero poster** of a series entry follows its title (`pickSeriesPoster`
in `libs/shared/tmdb-runtime/src/lib/tmdb-series-poster.ts`, used by both
provider merges). TMDB's show poster is often one season's art and differs by
language, so an entry whose raw title names exactly one season
("Show (4 season)") takes that season's `poster_path` from the details
payload's `seasons[]` (no extra request), then the provider's own cover, then
the show poster. Entries without a marker, with a range or list ("1-3 сезон", "Season 1 & 2"), with
title fields naming different seasons, or holding several seasons keep the show
poster, and selecting another season never changes the hero. Xtream knows its
season count at merge time; Stalker loads seasons later, so the merge keeps
`tmdb_show_poster` and the series view falls back to it once several seasons
arrive. The backdrop is always the show's: TMDB has no season backdrops.

The season number `{n}` is the provider's episode season number, with one
correction (`resolveEnrichmentSeasonNumber` in
`libs/shared/interfaces/src/lib/season-marker.util.ts`): providers often
slice a show into per-season catalog items ("The Mandalorian (2 season)",
"Пацаны 2 сезон", "The Boys S05") and renumber the single contained season
to 1. When the item contains exactly ONE season and the raw title carries
an explicit season marker (`extractSeasonFromTitle`: `s02`, `season 2`,
`2 season`, `2nd season`, `сезон 2`, `2-й сезон`, `staffel`/`temporada`/
`saison` forms, bracketed or not) that differs from the provider's number,
the marker wins and that TMDB season is fetched. Multi-season items always
keep provider numbering. `normalizeTitleKeys` strips the same markers
(including number-first forms like "2 сезон") from search titles, so the
show-level match is unaffected by them.

Stalker applies the same correction before rendering: single-season regular,
embedded VOD and lazy `is_series` items use the resolved season for tabs,
quick-start labels, episode metadata and TMDB lookups. Lazy VOD corrects the
season VM before episodes load, retaining `providerSeasonKey` and
`providerSeasonNumber` for stable tracking IDs and legacy-position matching.
Portal requests still use the original `video_id` and season `id`. The marker
parser is independent of the UI language and accepts Russian and English
markers in either title field (`name` or `o_name`).

Lazy VOD season resources depend on provider item identity and mode rather
than the full selected metadata object, so a TMDB patch cannot reload the
season resource and discard loaded episodes. Episode replies apply only to
the exact loading season VM; a response from a previous selection or refresh
cannot populate a replacement season that happens to reuse its provider id.

Wiring: Xtream — `XtreamStore.enrichSelectedSerialSeason(seasonKey)` fired
from the serial detail's `(seasonSelected)`; Stalker — the series view
keeps a `${tmdbId}|${seasonKey}`-keyed map and overlays it inside its
`mappedSeasons` computed using the corrected display keys. Each Stalker entry
also records the resolved season it was fetched for, so a fetch made with
stale detail-to-detail navigation context can be replaced once the real
context resolves. The fetch effect gates on coherence rather
than timing: it waits while the season resource reloads and requires the
selected key to exist in the map with episodes. The retained season
selection deliberately survives navigation — the season container
deduplicates `seasonSelected` emissions, so items sharing one season-key
set would otherwise never re-trigger enrichment. Without a show-level match or with enrichment
disabled everything is a no-op — the `SeasonContainer` UI already renders
every episode field conditionally.

## Actor Pages

TV also opens person pages from circular actor/director/creator controls. The
complete deduplicated acting/directing/creating filmography is virtualized.
Selecting a credit performs an on-demand search in the active provider only,
using localized and original titles, existing title normalization and compatible
release years. A found provider item opens its own details; equally strong
versions are offered for selection. Only a completed search reports absence.
Failures, repeated/incomplete pages (20-page limit) and the 15-second deadline
show a retry, while cancellation or navigation prevents stale results opening.
Movie and series identities remain separate; TMDB IDs never become stream IDs.
Back restores the previous person/detail/card focus and scroll position.
TV episode stills are stored separately from the parent cover. Home resume cards
retain series artwork, while season cards show available stills and descriptions.
Home and fullscreen playback can open the exact parent series, including
historical progress recovered from its current provider identity.
See the [TV contract](tv-application.md#artwork-and-optional-tmdb-metadata).

Cast chips carry the TMDB person id (`tmdbPersonId` on
`TmdbEnrichedCastMember`) and navigate to `actor/:personId` inside the
current portal. The page loads `/person/{id}?append_to_response=
combined_credits` via `TmdbEnrichmentService.getPersonDetails` (cached
under `person:{id}` with media_type `person`) and renders the shared
`ActorViewComponent` (`libs/ui/shared-portals`). The filmography merges
acting credits (`combined_credits.cast`) with directing/creating credits
(`combined_credits.crew`, jobs `Director`/`Creator`) into one list —
acting wins the per-title dedup, directing-only titles show the job in
the character slot — so the page serves actors and directors alike.
Only the latest request may update the page, even on a return to the same
person. An invalid person id clears the page and replaces the current history
entry with the default section of the same portal.

Filmography has two scopes:

- **This portal** (default): the Xtream route component matches every
  credit against the loaded catalog via `buildCatalogTitleIndex`
  (movies → vodStreams, tv → serialStreams) — matched titles get an
  "In your library" badge and navigate straight to their detail view; the
  rest open the portal search prefilled with the title (`?q=`). Stalker
  has no local catalog, so every title goes through the portal search.
- **All portals** (Electron only, toggle hidden in the PWA): one batched
  match (`DB_MATCH_TITLES` worker requests of five titles, see "Sending a
  batched match") runs a trigram-FTS lookup per title
  over ALL imported Xtream playlists
  (`operations/title-match.operations.ts`), confirming candidates with
  the same two-tier normalized-title matching the renderer uses
  (`normalizeTitle` now lives in `@iptvnator/shared/interfaces` so the
  worker and the renderer share it). Matches carry the playlist name
  (shown in the badge) and navigate into that playlist's detail view.
  This also works from Stalker actor pages — the one place the Stalker
  catalog limitation is lifted.

### Sending a batched match

`CatalogTitleMatchService.matchTitles` deduplicates the titles, keeps the
first `TITLE_MATCH_TITLE_LIMIT` (200, the worker's own cap) and sends them
in `DB_MATCH_TITLES` requests of `TITLE_MATCH_REQUEST_SIZE` (5), one after
another, concatenating the answers in order. The DB worker answers one
request at a time, so a whole rail's batch in one request held every other
read behind it: on a 3.9M-title library one recommendations batch took
95 s cold and kept the dashboard's playback positions (and with them the
Continue Watching rail) waiting; now other reads wait for five titles at
most. The answer stays all-or-nothing: a failed
request, or a parental lock that starts withholding everything midway,
returns no matches, as one failed request did before. One request ran
under one parental-lock state, so a batch does too: when
`ParentalLockService.version()` changes between requests (a relock, an
unlock, a changed lock list) the batch starts over, and after
`TITLE_MATCH_LOCK_ATTEMPTS` (3) changing attempts it returns no matches.

### Resolving a batched match

Every `DB_MATCH_TITLES` consumer — the Trending rail, the "Because you
watched" recommendations rail, the cross-portal "Similar" rail, and the
actor and Discover pages' "All portals" scope — turns the worker's flat result list
into one row through the same pair of helpers in
`libs/services/src/lib/catalog-title-match.service.ts`:

```ts
const grouped = groupTitleMatchesByKey(matches);
const match = pickTitleMatch({ type, titles: [title], year }, grouped);
```

`groupTitleMatchesByKey` keeps **every** row per
`type:exactNormalizedTitle`. Collapsing to one row per key is the trap
this replaced: the year that separates same-titled rows belongs to the
LOOKUP, which the grouping cannot see, so a catalog holding both
"Dune 1984" and "Dune 2021" kept whichever the worker returned first and
the other lookup then failed its own year check with the right row
already discarded — rendering a movie the user owns as unavailable.

`pickTitleMatch` ranks the year-compatible rows by evidence: a row whose
stripped year IS the lookup's year wins, then an untagged row (the only
tier reachable when the lookup year is unknown), then anything else
compatible. `titles` accepts aliases most-trusted-first; ranking spans all
aliases at once, so a weak hit under the first alias cannot veto a strong
one under the second, and alias order only breaks ties inside a tier. The
recommendations rail is the one caller that passes two — TMDB's localized
title plus `original_title` — via `candidateLookup()`; the rest pass one.

Multi-source VOD discovery deliberately does NOT use these
(`operations/title-sources.operations.ts`): there every copy in every
playlist is a distinct selectable source, not a single best answer.

## Discover Pages (clickable metadata chips)

The year, genre, and country chips on VOD/series detail pages are the
Discover entry points — the same "TMDB list → what's in my library →
else search" pattern as actor pages, generalized to metadata facets
(issue #1449).

**Structured facets from the merge.** All three merge functions in
`tmdb-merge.ts` additionally emit `tmdb_genres: {id, name}[]` (from
`details.genres`) and `tmdb_countries: {code, name}[]`. Countries come
from `details.origin_country`, NOT the fuller `production_countries`:
Discover filters by `with_origin_country`, so offering a co-production's
other partners would promise "titles from here" and return a different
set. Names are read out of `production_countries` (the only place TMDB
states them) and a code it does not name is dropped rather than rendered
as a bare `FR`;
`mergeStalkerInfoWithTmdb` also emits `tmdb_media_type`, because Stalker
embedded-VOD series route as movies structurally and the shared detail
view needs the real media type for the Discover link. Cached details
payloads already carry `genres`/`production_countries`
(`trimDetailsForCache` only trims `aggregate_credits`), so existing cache
rows produce facets without a refetch. Like person chips, facet chips are
clickable ONLY with TMDB backing: genre/country chips render per-entry
from the structured arrays (falling back to today's static joined-string
chip without them), while the year chip renders from provider data and
so needs a gate of its own. That gate is the navigation TARGET, not the
item's identity: `createDiscoverFacetNavigation()` offers a facet only
when its click can land somewhere, and the four hosts return `null` from
their target unless a playlist resolves AND
`TmdbEnrichmentService.isEnabled()` — Discover reads its results from
TMDB, so a chip must never promise a page enrichment cannot fill. An
earlier version gated on `typeof tmdb_id === 'number'` instead; that is
wrong, because `XtreamVodInfo.tmdb_id` is `number | string` and a
provider sending a JSON number satisfied it with enrichment never having
run. Discover-by-year does not use the item's TMDB id at all.

**Navigation.** Chip clicks navigate (via
`createDiscoverFacetNavigation()`, shared by all four render sites) to
the portal-scoped
`discover` route: `/workspace/{xtreams|stalker}/:id/discover?type=
movie|tv&year=&genre=<id>&genreLabel=&country=<iso>&countryLabel=`. The
query-param assembly is centralized in `discoverLink()`
(`libs/portal/shared/util/.../navigation/discover-link.util.ts`); parsing
lives in `parseDiscoverParams()` (`libs/ui/shared-portals/.../
discover-view/discover-params.ts`) — labels are dropped without their
filter values, and `type`+`genre` are an atomic pair (movie and TV genre
id spaces differ, so a genre never survives a type flip).

**Data.** `TmdbDiscoverService` (facade via
`TmdbEnrichmentService.discoverTitles`) fetches `/discover/{movie,tv}`
sorted by popularity, up to 5 pages (early stop at `total_pages`),
mapped/deduped by `mapDiscoverResults` (`tmdb-discover.ts`). Results are
deliberately session-cached in memory only (FIFO-bounded Map keyed by
mediaType|facets|language) and never persisted to `tmdb_metadata` —
popularity rankings are volatile. Any failure returns `null` (not
cached). `createDiscoverRouteState` tells the two `null` cases apart: with
TMDB off (`tmdbEnabled`) the page shows `app-state-view` with an action that opens
`/workspace/settings/tmdb` and loads once TMDB is turned on; with TMDB on
it reports `loadFailed` and the page shows the retryable error state. An empty list means
TMDB answered with no titles for the selection.

**Surface.** The page sits on the workspace content surface and maps the
names `app-title-results` expects (`--text-primary`, `--chip-bg`, …) to app
tokens; it defines no palette of its own. The selected filter chip uses the
selection tokens.

**Route containers.** `XtreamDiscoverRouteComponent`
(`libs/portal/xtream/feature/src/lib/discover/`) and
`StalkerDiscoverRouteComponent` clone the actor route containers: same
scope toggle, same portal/global matching (Xtream in-memory index by the
facet's media type; Stalker search-prefill only, global scope matching
Xtream playlists), same navigation on click.

Facets change via query params on the SAME route instance, so staleness
cannot be decided by instance — and, for the discover load, not by facet
either: A→B→A leaves two in-flight requests whose `discoverFacetKey()`
is identical, so an older one failing after the newer succeeded would
replace valid results with an empty page. Recency decides instead, via
`createLatestRequestGuard()` (`libs/portal/shared/util`). The catalog
match keeps both: the guard owns the in-flight INDICATOR (a request whose
subject changed must not clear a spinner its replacement now owns, and a
request with no replacement must still clear it) while the facet key
decides whether the RESULT is still wanted. The actor pages use the same
guard for the same reason.

Availability also waits for the catalog, not just for TMDB: the content
gate renders the route while a cold import runs, and TMDB usually answers
first, so publishing then would state that owned titles are missing.
Readiness is keyed on the in-flight flags rather than
`isContentInitialized`, so a failed import settles the page instead of
spinning forever. Both
render the shared `DiscoverViewComponent`, whose grid is the
`TitleResultsComponent` extracted from `ActorViewComponent`
(`libs/ui/shared-portals/src/lib/title-results/`) — one grid, filter
chips, and badge set shared by actor and Discover pages.

## Cache

Single table with several row kinds discriminated by the `lookup_key`
prefix:

```
tmdb_metadata (
  media_type  'movie' | 'tv' | 'person',
  lookup_key  'id:<tmdbId>|v2'               -- details payload row
              'id:<tmdbId>|season:<n>'       -- season payload row
              'title:<query lowercased>|year:<y>|v5' -- search resolution row
              'person:<personId>'            -- person payload row
              'trending:week'                -- trending list row
              'badProviderId:<tmdbId>'       -- id confirmed 404 by TMDB
  language    TEXT,       -- TMDB language code
  tmdb_id     INTEGER,    -- NULL on a search row = negative cache
  payload     TEXT,       -- raw JSON details, NULL for search rows
  fetched_at  TEXT,
  UNIQUE(media_type, lookup_key, language)
)
```

TTLs (enforced at read time in `TmdbCacheService.isFresh`): details and
positive matches 30 days, negative matches 7 days.

Search keys carry a `|v5` and details keys a `|v2` version suffix
(`buildSearchLookupKey` / `buildDetailsLookupKey` in `tmdb-matcher.ts`): for
search rows so normalization or query changes cannot reuse stale positive or
negative resolutions, for details rows because payloads now include videos
via `append_to_response` and pre-videos cache rows had to be invalidated.
Search v2 → v3 retired the rows written while the folded comparison key was
also the wire query (see "Search query vs. comparison key" below); v3 → v4
retired the rows resolved before year evidence was tiered, where a positive
row naming the wrong show would otherwise stay fresh for 30 days. The v4 → v5
bump retires popularity-based tie verdicts. Old v4 rows are
unreachable and can be removed through the existing Clear TMDB cache action;
this change does not migrate or rewrite stored provider data. Database
startup deletes the pre-v4 search rows once, each
under its own `app_state` marker so a skipped release still runs the cleanups
it missed (`migration:tmdb-search-lookup-v2-cache-cleanup:v1` for the
unversioned rows, `…-v3-…` for the `|v2` rows, `…-v4-…` for the `|v3` rows;
`LEGACY_TMDB_SEARCH_CACHE_CLEANUPS` in `connection.ts`); details and person
cache rows are unaffected.

### Search query vs. comparison key

`buildSearchTitleVariants` yields `{ query, normalized }` pairs. `normalized`
is `normalizeTitle` — the folded key used for `pickConfidentMatch`, where
both sides fold the same way. `query` is `cleanTitleForSearch`
(`libs/shared/interfaces`): the same tag, bracket, season and trailing-year
stripping, but the letters left as the provider wrote them. The search's
identity is the query with only its case removed (`searchQueryIdentity`):
variants are deduplicated by it and every attempted variant is cached under
its own key (`title:<identity>|year:<y>|v5`, in the language that variant
was searched in), never by the folded key and never only under the first
variant — "Леика" and "Лейка", an illustrative pair, fold to one key while
staying two different searches that can get different answers, so a verdict
for one must not be read back for the other;
a misspelled original title must not swallow the display title that TMDB
actually knows; and two items that share an original title but not a display
title walk different variant lists, so a row keyed on the first variant alone
would hand the second item the first one's answer, or its cached miss. The two must differ because folding is lossy outside Latin: NFD
splits Cyrillic "й" into "и" + a combining breve and "ё" into "е" + a
diaeresis, and Arabic hamza forms ("أ") into a bare alef + a combining hamza
that the punctuation step then turns into a space inside the word. The key
drops or splits on those marks, and TMDB's `/search` does not fold them the
same way, so a folded query matches nothing there. Under the old single-form
design that hit every Russian title carrying "й" or "ё" and every Arabic
title carrying a hamza form: each was searched folded, missed, and cached as
missing for the 7-day negative TTL. The Cyrillic and Arabic strings used
throughout this section are illustrative stand-ins chosen to fold the same
way, not the titles the failures were observed on. Compare results only
through `normalized`; never send it over the wire.

Electron IPC path (follows the standard DB worker contract, see
[SQLite DB Worker](./sqlite-db-worker.md)):

- Worker ops: `DB_GET_TMDB_METADATA`, `DB_SET_TMDB_METADATA`, plus the two
  maintenance ops behind the settings cache panel,
  `DB_GET_TMDB_CACHE_STATS` and `DB_CLEAR_TMDB_METADATA`
  (`database-worker.types.ts`, `database.worker.ts`,
  `operations/tmdb.operations.ts`)
- IPC registration: `events/database/tmdb.events.ts`
- Preload bridge: `dbGetTmdbMetadata` / `dbSetTmdbMetadata` /
  `dbGetTmdbCacheStats` / `dbClearTmdbMetadata` on `window.electron` (typed
  in `ElectronBridgeApi`)

`TmdbCacheService` treats the maintenance pair as optional on the bridge: an
Electron shell that predates them reports `null` (unsupported) rather than
falling back to the renderer map, which is always empty in Electron and
would claim the SQLite cache is empty. A `clear()` first awaits the writes
already in flight so they land and are deleted with everything else, and
holds the clear promise for its duration so a write starting meanwhile
queues behind the delete instead of racing it. Rows written after the user
cleared are deliberately kept.

The panel's full path — settings button, preload bridge, DB worker, real
SQLite — is covered by `@settings @electron @persistence sizes and clears
the TMDB metadata cache` in `apps/electron-backend-e2e/src/settings.e2e.ts`.
It seeds a row through `dbSetTmdbMetadata` rather than through enrichment,
so the test does not depend on a TMDB API key or external API access.

The PWA uses a session-scoped in-memory map (acceptable for phase 1; TMDB
supports CORS so the PWA calls the API directly).

## Settings and API Key

`Settings.tmdb?: { enabled: boolean; apiKey?: string }`
(`libs/shared/interfaces/src/lib/tmdb.interface.ts`). The settings page has
a "Metadata (TMDB)" section: enable toggle, user-provided API key with a
"check key" button (validates against `/configuration`), the M3U
movie-recognition toggle (root-level `Settings.m3uVodDetails`, shown only
while TMDB is enabled and bound via `[formControl]` because it is not part of
the `tmdb` form group), and a cache panel
showing the stored row count plus payload size with a button that drops the
lot. Sizing is a full table scan, so it runs only once that section is the
active one, and a failed read or clear says so instead of showing an empty
cache.

Distributed builds ship **without a shared TMDB API key**. To use
metadata enrichment, users enable it and enter their own key under
`Settings > Metadata (TMDB)`. Key registration is available through the
[TMDB account settings](https://www.themoviedb.org/settings/api); see the
[TMDB API FAQ](https://developer.themoviedb.org/docs/faq).

This is a project distribution policy, not a claim that TMDB's terms
categorically prohibit embedding an application key. A key shipped in a
client can be extracted and misused; revoking a shared key could interrupt
metadata access for everyone using it. TMDB also applies
[service rate limits](https://developer.themoviedb.org/docs/rate-limiting),
so a personal key does not remove the need to respect throttling.

`DEFAULT_TMDB_API_KEY` in `libs/shared/tmdb/src/lib/tmdb-config.ts` is
empty by default. The build tooling still supports optional injection:
`tools/tmdb/inject-tmdb-key.mjs` reads `TMDB_API_KEY` during the "Inject
TMDB API key" step in `.github/workflows/build-and-make.yaml`. With no
non-empty secret, that step is a no-op. Its presence does not mean release
builds include a key; leave the secret unset for the no-shared-key policy.
Never commit a real key or reuse keys found in other repositories.

At runtime, a non-empty user key takes precedence over an injected default.
With neither available, enrichment stays inactive even when the toggle is
on. This applies to release, local development, and fork builds alike.

## Portuguese metadata language

`pt-PT` requests Portuguese metadata for Portugal; `pt-BR` requests it for
Brazil. Legacy saved `pt` preferences normalize to `pt-BR`, matching the
existing Brazilian UI. Cache keys already include the TMDB language, so the
two regional payloads remain separate without deleting cached data. The
regional mapping and legacy normalization live in `@iptvnator/shared/tmdb`,
shared by the Angular facade and TV runtime.

## Failure Behavior

Enrichment is strictly best-effort: any API/cache/parse failure logs a
warning and returns `null`, leaving the provider data untouched. Enrichment
never blocks or delays rendering of the detail view.

## Out of Scope (later phases)

Artwork upgrade for M3U VOD, persistent PWA cache (IndexedDB). (The
similar rails, actor cross-catalog search, and the trending and
recommendations dashboard rails from earlier versions of this list have
since shipped.)

## Dashboard Integration

- **Trending rail** ("Trending this week", `dashboardRails.tmdbTrending`
  toggle): `DashboardTrendingService`
  (`libs/workspace/dashboard/data-access`) pulls the weekly TMDB trending
  lists (cached one day per language) and runs ONE batched
  `CatalogTitleMatchService.matchTitles` call (worker requests of five
  titles, see "Sending a batched match") against the imported
  Xtream playlists — matched cards navigate straight to their detail view
  and show the playlist name; unmatched cards open the global search
  prefilled. Requires both the TMDB opt-in and the Electron DB worker
  (the rail is hidden in the PWA). The load fires only after the
  dashboard's own recent/favorites data is in, so it never competes for
  the worker at startup, and latches per TMDB language and imported-playlist
  id set: a language change re-localizes the titles, and importing or
  deleting a playlist re-runs the matching (a deleted one would leave cards
  linking nowhere). An empty or failed load does not latch. If the inputs
  change during a request, the pending inputs load after it settles,
  even when that request returned no entries. Cached cards stop linking
  to deleted playlists even while TMDB is unreachable.
- **Recommendations rail** ("Because you watched",
  `dashboardRails.tmdbRecommendations` toggle): TMDB has no account-free
  "recommendations for you" endpoint, so `DashboardRecommendationsService`
  (`libs/workspace/dashboard/data-access`) seeds from the user's most
  recently watched movies/series (up to 3 distinct seeds). Each seed
  resolves through the enrichment facade using the shared
  `dashboard-tmdb-lookup.util.ts` attempt builder (the same one the hero
  uses, including the Stalker hints and the movie→tv retry), and the
  `recommendations` list rides along in every cached details payload —
  seeds whose detail view was opened cost zero network. Per-seed lists are
  interleaved round-robin, deduplicated by TMDB id, stripped of anything
  already watched or favorited, and matched against
  the imported libraries with ONE batched
  `CatalogTitleMatchService.matchTitles` call (worker requests of five
  titles). The watched/favorited
  exclusion index is built through the same lookup-attempt builder the
  seeds use, so an activity row is indexed under more than its display
  title: under the media type the detail view enriched with (a Stalker
  embedded-VOD series routes as `'movie'` but is a `tv` show to TMDB, and
  a `series:` recommendation would sail past a `movie:`-only entry) and
  under its stored original-language title (`info.o_name`). That resolved
  media type REPLACES the routing one rather than joining it — keeping
  both would make the watched show exclude an unrelated film of the same
  name; a row the builder cannot classify keeps its routing type, the
  only thing then known. Only the builder's PRIMARY attempt is indexed —
  its second attempt is a fallback guess, and indexing it would let a
  watched film exclude the same-named show. On top of that the exclusion runs on two title tiers, because a
  provider stores whatever the panel named the file: the exact normalized
  title, plus a year-gated base tier for the common `"Inception 2010"`
  shape whose exact key can never equal TMDB's `"Inception"`. Both tiers
  are year-gated, but from different sources. The exact tier uses only a
  year the row STATES in a metadata field (Stalker's `info.releasedate`),
  so a watched 1954 `"Godzilla"` cannot exclude the 2014 one — while
  `"Blade Runner 2049"`, whose year belongs to the NAME, still excludes
  itself. That follows `releaseTagYear`'s rule: on a whole-title match a
  trailing number is part of the name and nothing can settle it, so an
  inferred year must not veto the match. The base tier keeps using the
  trailing year it stripped, which is a year suffix by construction, and
  that gate is what keeps a stored `"Blade Runner 2049"` from swallowing
  the 1982 `"Blade Runner"`. A row that states no year records `null` and
  keeps excluding unconditionally; an unknown year on either side counts
  as agreeing, since re-recommending something already watched is the
  worse failure. Exclusion works through BOTH the localized title and
  the TMDB original-title alias (cards always display the localized
  form) — catalogs frequently name items in their original language
  while the app language localizes the TMDB titles.

  Catalog matching itself is the shared pair described under
  "Resolving a batched match": this rail is the caller that passes two
  aliases, via `candidateLookup()`. Only matched, year-compatible titles
  render, each card navigating to its detail view. What stays local to
  the rail is what happens AFTER a row is picked — title collisions are
  resolved by the catalog row a candidate resolved to, since same-titled
  remakes ("Dune" 1984 and 2021) are different films that must both
  reach the matcher, while two candidates landing on one row would
  render as duplicate cards opening the same item. Fewer than
  `MIN_RECOMMENDATION_MATCHES` (5) hides the rail — and resets
  the latch entirely, because an empty match result is indistinguishable
  from a transient worker failure (`matchTitles` maps failures to `[]`),
  the next visit has to load again (mirrors trending's retry-on-empty), and a
  previously successful input set must be reloadable after a hidden
  interlude. The rail header names the seed ("Because you watched X")
  when exactly one seed contributed, else falls back to the generic
  "Recommended for you". A load latches only once EVERY seed answered —
  a seed that did not resolve may have failed transiently, and latching
  on its behalf would drop its recommendations for the session; a seed
  that has no TMDB match never resolves either, so that user's rail
  re-runs each visit. What such a re-run repeats is the seed lookup (cached
  enrichment misses), not the catalog match: a batch of 60 to 120 ranked
  searches is the expensive part (see "Sending a batched match").
  `RecommendationMatchCache` (`dashboard-recommendation-match-cache.ts`)
  keeps the last answer, one entry, for ten minutes, keyed by the
  imported-playlist id set, `ParentalLockService.version()` and the exact
  title list. The key is read again after the request and a changed one
  keeps nothing; an empty answer is never kept, since it may be a failure.
  The parental lock and the choice between sources apply on read, to a kept
  answer as to a new one. A refreshed source keeps its id, so a card for a
  title it just gained can come up to ten minutes later.
  `localStorage['dashboard:recommendation-match-cache'] = 'off'` matches on
  every load again (remove by 0.29.0). Latched loads are keyed by the TMDB language
  (payloads are localized; the facade exposes `language()` for this), the
  seed set, the watched/favorited exclusion set AND the imported-playlist
  id set — watching something new re-seeds on the next dashboard visit,
  favoriting a recommended title re-filters it out, a language change
  re-localizes the cards, and importing/deleting a playlist re-runs the
  matching (a refresh keeps its id and is not detected, parity with
  trending); a cleared watch history
  clears the rail (the service is root-provided and outlives the
  dashboard); a load requested while one is in flight is queued and
  re-run afterwards; a load where no seed resolved (TMDB unreachable)
  does not latch and retries instead. Offline, changing a seed's choice
  removes the attribution to its previous match. A card recommended by
  multiple seeds stays visible while another contributor's match is
  unchanged, and the card takes its attribution from the first remaining
  contributor. Same gating as trending: TMDB
  opt-in + Electron DB worker, deferred behind the dashboard's own data.
- **The viewer's match choice** (`TmdbMatchService`, set in a detail view's
  "Match on TMDB" dialog) holds on the dashboard too. Both the hero and
  the recommendations rail resolve a row through
  `resolveDashboardTmdbDetails` (`dashboard-tmdb-match.util.ts`), which
  builds the row's match identity the way the detail views do (Xtream:
  catalog type and stream/series id, using the parent from playback
  progress for episode-keyed history; the rail rechecks those identities
  when playback positions arrive. Stalker uses the stored entry's id,
  media type and catalog) and reads the choice first. A manual match is
  loaded by its media type and TMDB id, including for rows with no
  searchable provider title. "Use the provider's data"
  resolves to no TMDB data at all, so the automatic attempts (and their
  movie→tv retry) cannot find another title; rows without a choice run
  the automatic attempts. The choice is part of the hero's memo key and
  the recommendations load key and seed de-duplication
  (`dashboardTmdbMatchToken`), so re-matching a title reloads both. The
  match store loads on first use with TMDB on, off the startup path: the
  hero uses an activity-specific key while the store loads. Waiting
  callers share one enrichment request keyed by the resolved choice. The recommendations rail waits for the store before
  deduplicating and keying seeds. Rows with the same lookup and match
  choice share one request and keep their separate match identities for
  offline pruning. A row with a match identity skips TMDB when the store
  cannot be read. Rows whose viewers chose provider data leave room for
  older usable seeds and lose any cached recommendations from the old match.
- **Hero extras**: `DashboardHeroTmdbService`
  (`libs/workspace/dashboard/feature`) patches each movie/series hero slide
  with a TMDB backdrop (when the activity row has none), a rating badge, up
  to two genre chips, the overview and the release/first-air year — resolved
  through the enrichment facade, so items already opened in a detail view
  come from the SQLite cache without network. Found extras are memoized per
  lookup identity (TMDB language and match choice included) for the
  session once the match store has loaded; a lookup that found nothing
  is not memoized, since it may have failed
  offline — a lasting miss is the enrichment layer's own negative cache.
  A key or language change discards an in-flight result. New Stalker snapshots
  identify confirmed automatic matches so they can reuse their TMDB ID.
  When a history card borrows a confirmed automatic match from a favorite and
  its artwork fails, the lookup keeps that identity until a 404 confirms that
  TMDB removed it. The replacement search can fill a missing title, original
  title or year from the favorite. Shared title lookups can also re-search a
  stale cached match after a 404, excluding confirmed deleted IDs before
  ranking matches. A cached miss is re-evaluated when recovery supplies a new
  set of exclusions.
  If an enriched snapshot has original provider fields and lacks confirmed
  automatic provenance, a new automatic query uses the original fields.
  Slides render immediately from provider
  data; extras appear when resolved and disappear when TMDB is turned off.
  Series slides additionally show the tracked "S{n}·E{n}" badge from the
  playback position (no TMDB involved). Live slides never query TMDB.

    The query is built to **match what the detail view searched with**, not
    just what the card displays. A title alone is weaker identity than the
    detail page had: without a year `pickConfidentMatch` requires a single
    exact title match, which common titles never satisfy, and the miss lands
    in the negative cache under a lookup key the detail view's hit can never
    be found at. Stalker rows carry those facts —
    `extractStalkerItemTmdbHints` (`libs/shared/interfaces`) reads
    `info.name`, `info.o_name`, `info.releasedate` and `info.tmdb_id` off the
    stored entry, mirroring `enrichStalkerSelectionWithTmdb` field for field.
    Xtream rows carry them on the `content` row instead — see
    [Identity on Xtream content rows](#identity-on-xtream-content-rows).
    A `'movie'` verdict gets a second attempt under `'tv'` — `'movie'` is what
    every row falls back to when nothing says otherwise, and an embedded-VOD
    series is a `'movie'` activity row but a show on TMDB. That retry **drops
    the id**, which is only ever valid for the media type it was resolved
    under: `/movie/<tv id>` resolves to an unrelated film. A `'tv'` verdict
    gets no retry — it is reached only on positive evidence (series category,
    `is_series`, or a non-empty episode array), and the gate cannot tell an
    adaptation sharing its show's name and year from the show itself.

    Note the id in a stored Stalker entry is not a provider claim. Stalker
    portals never send one; its only source is a match this app already made
    and gated. History and collection details resolve the recorded catalog
    before reading saved choices. Unmarked
    legacy snapshots with embedded or lazy episode markers use the VOD key,
    matching the collection detail flow.

### Identity on Xtream content rows

An Xtream dashboard row (recently viewed, favorites, recently added) uses its
`content` row, and the catalog endpoints that create those rows carry only a
title and a poster. So a dashboard lookup used to be rebuilt from the display
title alone, while the detail view had searched with the original title, the
release date and often a TMDB id.

Three `content` columns close that gap — `tmdb_id`, `release_year`,
`original_title`, alongside the existing `backdrop_url`. The detail views
back-fill them from what is on screen
(`xtreamDetailContentMetadata` in `libs/portal/xtream/data-access`) through
`XtreamStore.backfillContentMetadata` →
`DB_SET_CONTENT_METADATA_IF_MISSING` →
`persistContentMetadataIfMissing`. The activity SELECTs project them,
`dashboard-mappers.ts` puts them on `PortalActivityItem`, and
`buildDashboardTmdbAttempts` reads them back.

Contracts worth keeping:

- **Per-column, never overwrite.** Enrichment supplies the pieces at
  different times — the release date and original title arrive with the
  provider's detail response, the id only once enrichment resolves one (and
  never, with enrichment off). A row-level "already populated" guard would
  let whichever piece landed first block all the others forever.
- **`release_year` is the year the PROVIDER stated**, never one read out of
  the title. Readers already apply that fallback themselves, so an absent
  column means "the provider gave no date" rather than "nobody looked" — and
  a title year like "2001: A Space Odyssey" can never be frozen into the row
  as that film's release year.

  Keeping that true needs one thing from the merge. `xtreamDetailContentMetadata`
  runs against the object the detail view is RENDERING, and
  `mergeVodInfoWithTmdb`/`mergeSerieInfoWithTmdb` fill `releasedate`/
  `releaseDate` from `details.release_date`/`first_air_date` whenever the
  provider left them empty — silently, so afterwards the field alone cannot
  say who stated the date. The merge therefore marks its own substitution
  with `tmdb_supplied_release_date`, and the extractor skips the year when it
  is set. Sniffing for enrichment instead would not work: the `tmdb_*` fields
  the merge adds are all conditional on having content, so a film with no
  credits and no recommendations carries none of them and reads as
  un-enriched. Since the column is never overwritten, getting this wrong is
  unfixable after the fact — a real provider date arriving later cannot
  correct it. Stalker entries never reach this column, but the same marker
  rides in their stored `info`, and `trustedReleaseYear` (the recommendations
  exclusion index) reads it first: a date TMDB supplied does not gate the
  exact tier. `createStalkerInfo()` keeps the marker through re-normalization.
- **The id is stored unvetted.** Every consumer reaches TMDB through
  `TmdbEnrichmentService`, whose `detailsForProviderId` runs
  `assessProviderId` and lets the title search take over when the years
  contradict. Vetting on write would record one verdict permanently where
  the shared gate re-decides per lookup.
- **No media-type column.** For Xtream the catalog files movies and series
  apart, so `content.type` already is the media type. Stalker needs one
  because its embedded-VOD series are stored as movies — hence the field on
  `StalkerItemTmdbHints` and not here.
- **Both sides validate through `normalizeContentMetadataPatch`**
  (`libs/shared/interfaces`), so a legacy row, a row whose detail page has
  never been opened, and a provider's `"0"` all collapse to the same thing:
  no identity, and the title-only fallback.

Rows whose detail page has never been opened keep the title-only fallback.
Refreshed catalog rows re-learn missing metadata on the next detail open.
The PWA also fills normalized identity on its session catalog and compatible
persisted collection snapshots, including identity-only patches. Favorites retain
that evidence across reload/refresh to detect reused provider IDs. Independent
Recent snapshots are enriched separately; a conflicting replacement never supplies
metadata to the older favorite. See [PWA collection persistence](xtream-portal-compatibility.md#pwa-collection-persistence).

### Stalker backdrops on activity rows

Xtream detail views back-fill `content.backdrop_url`, which the dashboard
reads directly. Stalker items never reach the `content` table, so their
backdrop travels inside the stored playlist entry instead
(`info.tmdb_backdrop`, written by the same merge that enriched the detail
view) and the activity mappers surface it as `backdrop_url` —
`mapStalkerPlaylistRecentItems` in `playlist-recently-viewed.utils.ts` and
`buildStalkerFavoriteItems` in `dashboard-mappers.ts`. Entries saved before
enrichment (or with TMDB off) simply have none, and the dashboard falls back
to a blurred poster.

### `badProviderId:` rows

Providers ship `tmdb_id` values that do not exist. A failed details fetch
caches nothing, so without a marker the same 404 is re-issued on every
detail open, forever. These rows record that verdict: `tmdb_id` NULL,
language `any` (a dead id is dead in every language), read with the
negative-match TTL.

Only a **confirmed 404** is recorded. Transient failures (401, 429, 5xx,
offline) leave no marker — they say nothing about the id. Neither does a
title mismatch: that id exists and may be correct for a _different_ item,
and since the row is keyed by id alone and shared across playlists,
recording per-item mismatches here would deny the direct lookup to every
other item that legitimately uses the same id.
