# Xtream Portal Compatibility

## Movie catalog watch-status filter

The Movies catalog's Refine menu can select All, Unwatched, In progress or
Watched. This is a catalog-only Xtream VOD capability; series, live channels,
Stalker, collections and the separate search pages do not expose it. The
catalog's own query, category, minimum rating and sort combine with the status.
The Refine panel opens at its final geometry: entrance scaling must not move
submenu triggers beneath a stationary pointer and activate a neighbouring menu.

Classification reuses `resolvePortalWatchState`, including its rounded
percentage and 90% completion threshold. A manual watched mark uses the same
persisted full-progress position. A position without a known duration remains
Unwatched under the existing classification; the filter does not infer viewing
outside the application. Positions belong to a playlist, content type and
provider ID, never the local SQLite row ID or a matching title in another source.

The selection store filters the full catalog before taking the render-window
slice. Result count, window growth and `hasMore` use that same selection. It
uses the existing batch position reader in both Electron and PWA, without
per-card position reads or a new persistence format. Loading, failed reads,
successful empty history and an empty filtered result are distinct states.
Active filtering waits for positions owned by the current source; Retry reloads
them, while clearing the status leaves the other refinements intact.

The status survives category changes and detail round trips within Movies,
and clears on source/content-type changes or an application reload. Detail
return refreshes the position map so manual marks, progress resets and browser
playback affect the next catalog view. Scroll snapshots include the status;
see [Portal Detail Navigation](portal-detail-navigation.md).

This document captures the Xtream Codes compatibility rules shared by the
Electron and PWA paths.

## Runtime Selection And Ownership

`provideXtreamDataSource()` selects `ElectronXtreamDataSource` only when
`RuntimeCapabilitiesService.supportsXtreamSqliteDataSource` proves that the
complete SQLite-backed Xtream bridge is available. Otherwise it selects
`PwaXtreamDataSource`. A generic Electron or `window.electron` check is not the
data-source capability contract. Favorites and recent-item operations likewise
follow the selected data source and explicit capabilities.

Ownership follows the workspace boundaries:

- routed screens and screen-session orchestration:
  `libs/portal/xtream/feature`
- `libs/portal/xtream/client` owns the framework-free TV wire client, EPG
  normalization and VOD playback source resolution. The Angular API uses
  `@iptvnator/portal/xtream/client/epg` to load the EPG normalizer on demand
  and `@iptvnator/portal/xtream/client/vod` for playback helpers.
- `libs/portal/xtream/data-access` owns the Angular API, cache, Signal Store
  and data sources.
- provider-neutral collection services and reusable multi-source
  discovery/resolution: `libs/portal/shared/data-access`
- reusable presentation: `libs/portal/shared/ui`
- pure provider-neutral contracts/helpers: `libs/portal/shared/util`

Catalog writes belong to the runtime loaders behind `getCategories` and
`getContent`; `IXtreamDataSource` does not expose separate bulk-save methods.
Electron loaders keep writing through the worker-backed `DatabaseService`;
PWA loaders normalize API responses into their session caches. Tests load PWA
catalogs through those same API-backed readers instead of seeding a second
public write path.

Manual refresh belongs to `XtreamRefreshFlowService`; the data-source
contract has no separate clear-and-snapshot entry point. Refresh source
downloads first: the flow hands the source to
`XtreamSelectedCatalogRefreshService.refresh`, which fetches categories
and content of every selected type and only then replaces the saved rows, so a
source that does not answer keeps its catalog. A type that answers with an
empty list while rows are saved fails the whole refresh
(`XtreamCatalogEmptiedError`): panels answer an expired or blocked account
that way. Afterwards the flow writes a new `updateDate` (open views reload
from it) and opens the source only when the user is still where the refresh
started and not already inside that source. A failure before the replacement
changes nothing; a failure during it leaves the type incomplete and the next
import of the opened source finishes it. The flow that clears first remains
for Clear catalog, for a source with no section selected, for a source whose
restore is still pending (its catalog is already gone or incomplete) and behind the kill switch
`localStorage['iptvnator.xtreamRefreshInPlace'] = 'off'`.

Refresh source leaves the saved rows alone when the source returned the
catalog they were written from. After a finished in-place refresh the flow
stores a SHA-256 of each downloaded answer (categories and content as sent) in
`app_state` under `xtreamCatalogFingerprintKey(playlistId, type)`. The next
refresh compares after downloading: when every selected type matches, its
import status is `completed` and its rows exist, `XtreamCatalogFetchService`
throws `XtreamCatalogUnchangedError` before anything is replaced and the flow
reports an ordinary success. One changed type replaces all selected types.
The database worker clears the fingerprint in `saveXtreamContent`, which
writes the catalog rows of an import and of a merge (below), so a present
value always describes the saved rows;
a missing value, a failed read or no WebCrypto counts as changed. Bump
`FINGERPRINT_VERSION` when the rows written from one answer change. Kill
switch: `localStorage['iptvnator.xtreamRefreshSkipUnchanged'] = 'off'`.

A refresh that does replace the saved rows merges the downloaded answer into
them instead of deleting and importing them again. The flow passes
`retainRows` to `DB_DELETE_XTREAM_CONTENT` (`xtreamCatalogInvalidation`). The
worker then invalidates as before (import statuses back to `idle`, favorites
detached to their provider identity, user state collected and returned) but
keeps the rows and arms one marker per content type in `app_state`
(`xtream-catalog-merge-state.ts`). While a marker is armed,
`saveXtreamCategories` and `saveXtreamContent` of that type no longer return
early because rows exist:

- Categories are matched by provider ID. A kept one retains its row ID and
  content and takes the new name, order and flags. A change to the exact
  provider category ID or name invalidates the association on retained
  content until the stream refresh verifies it again. A dropped one goes with
  its content, in row-budgeted commits between which the worker serves
  queued requests. An empty category answer leaves the saved ones alone and
  the streams are merged under them, where deleting and importing again
  left the section without rows.
- Content is matched by category and provider ID, the key the import
  deduplicates on (`xtream-content-merge-plan.ts`). A row the provider still
  lists keeps its row ID, so favorites, Recently viewed and resolved TMDB
  metadata stay attached. A row whose title changed loses the resolved
  metadata, as it did when the row was replaced. An item that moved to
  another category is a new row.
- Up to 10,000 removed, changed and added rows of a type are read and written
  in one transaction: a reader sees the old list or the new one and a failure
  leaves the old one. A larger difference is written in several commits with
  a cancellation checkpoint between them; the type's `importing` status
  covers the partly written list as it does for an import.

`saveXtreamContent` consumes the marker; `clearXtreamImportCache` and an
invalidation without `retainRows` drop it. A marker left behind by a refresh
that stopped after the invalidation only means that the next save of that type
merges into the complete old catalog. The startup live refresh never merges:
it keeps its retained category IDs and its superseding fence. For an answer
that lists categories the result is the catalog a first import of the same
answer writes, in the same order (`xtream-merge-refresh.sqlite.spec.ts`).
Kill switch:
`localStorage['iptvnator.xtreamRefreshMerge'] = 'off'` deletes and imports
again; remove after 0.28.

Measured through the worker functions on a library of 900,000 rows, one
source of 100,000 rows, 4-vCPU Linux VM (each percentage is removed, changed
and added, so 1% touches 3,000 rows):

| Answer compared with the saved rows | Delete and import | Merge          |
| ----------------------------------- | ----------------- | -------------- |
| Same rows                           | 20.9 to 23.2 s    | 0.83 to 0.91 s |
| 0.1%                                | 20.6 s            | 0.96 s         |
| 1%, new items listed first          | 21.5 to 23.2 s    | 1.4 to 1.7 s   |
| 1%, new items at scattered places   | 20.4 s            | 1.4 to 2.0 s   |
| 10%                                 | 20.1 s            | 6.3 s          |
| 30%                                 | 19.9 s            | 19.3 s         |

At 1% the merge spends about a quarter each on reading the saved rows,
comparing, writing and committing.
`XtreamCatalogFetchService.all` asks for the categories and the content of one
type together; `localStorage['iptvnator.xtreamParallelCatalogFetch'] = 'off'`
restores one request at a time. Movies and series, the two long lists, are
asked for together and live after them, so a refresh holds four requests at
most, because panels limit the connections of an account
(`localStorage['iptvnator.xtreamParallelSectionFetch'] = 'off'` takes the
types in turn again). When the two sections fail together, or a saved one
comes back empty, every type is asked in turn once all open requests have
settled. If that succeeds, the source ID is kept in
`localStorage['iptvnator.xtreamSectionsInTurn']` and the source is asked in
turn from then on; if it fails as well, the refresh fails as before and
nothing is kept. Measured on three real panels (one pass, lists of 12,000 to
155,000 rows): 10.8 to 11.7 s in turn, 7.2 to 8.3 s with two sections
together; the movie list alone takes 5 to 7 s. Browser backup tests
use `PwaXtreamBackupStorage` export/restore to preserve typed collection identity,
saved snapshots and artwork. Manage Categories writes explicit SQLite choices
through `DatabaseService` on desktop. The browser stores changed provider IDs
per playlist and content type in `USER_DATA_STORAGE` and exports them in the
same backup field as desktop. Its data source filters the raw session cache
for browsing and visible-only portal search, which defaults on. The editor
and saved-item lookups retain access to raw rows, subject to the parental lock.
Global recent-item collection reads and clears belong to
`UnifiedRecentDataService`; `withRecentItems` retains playlist-local history and
played-content metadata work only. Overlapping refreshes publish only the newest
request for the mounted source; an unsubscribed older promise cannot restore a
removed row or an older order after the latest read completes.

Category initialization starts live, VOD and series reads in parallel, then
publishes the results together. A failed session waits for every sibling
category request to settle before releasing its busy hold and cleaning up.

Content initialization runs one sequential import sequence for enabled live,
VOD and series types, in that order, except that the route session passes the
section on screen (`initializeContent(firstType)`) and that type goes first, so
its first page does not wait for the others. Each type persists completion before
publishing rows or starting the next type. Publication retains its distinct
state fields and renderer performance phase; cancellation and progress callbacks
remain scoped to their owning session. Empty-catalog reuse and refill semantics
are unchanged.

Electron loads the category and content import module on the first full
catalogue read. Capture the active profile, connection, verification epoch
and cancellation signal before waiting for that module. Recheck ownership
after asynchronous reads. Drop late IPC progress events when ownership ends.
An independent read cannot publish after a parental lock change. Initial
hydration may finish the import, but withholds earlier rows until the
[deferred filtered reload](parental-lock.md#in-memory-catalogs).

The PWA loads its catalogue query helpers on demand. Check the same profile,
connection, verification epoch and cancellation signal across the import,
provider calls and visibility reads. Keep raw rows in the session cache and
apply category selection, visibility and parental filters on each browse or
search. A parental lock change during initial hydration withholds the rows
until the deferred reload. An independent read under an obsolete lock version
rejects. The category editor still receives hidden and locked categories.

On a playlist bootstrap the route session starts that initialization ahead of
the account check (`initializeContent(firstType, accountActive)`), so a saved
catalog shows without waiting for the portal. The promise becomes the
`beforeRemote` option of every data-source read of that initialization: the
Electron data source awaits it before clearing an unfinished import and
before asking the provider, and a refusal (`XtreamAccountNotActiveError`)
leaves the saved rows untouched and ends the initialization with the block
reason of the answered status. The route session then decides between the
cached-offline view and the block screen exactly as before. Runtimes without
a saved catalog wait for the answer before starting. Kill switch:
`localStorage['xtream-open:cached-first'] = 'off'` (remove by 0.29.0).

While a session imports, the workspace shell blocks only what waits for it.
A Live TV, Movies or Series section is covered until its own entry in
`contentLoadStateByType` is `ready`; Search and Recently added read every type
and stay covered until the session ends. The import overlay is rendered inside
the content frame (`contained`), so the rail, header and context panel remain
usable. Refresh preparation removes the saved catalog: it uses the same
contained overlay, and the category column of that source keeps its place but
is frozen (dimmed and inert) until the refresh's re-import reopens the sections,
so the content pane does not shift. During a refresh the sync panel calls a stored type "Saved" and says
that sections reopen when the sync finishes. After a refresh the store reports `isAwaitingRestoreImport`
until the parked user data is replayed: the content gate renders nothing and
the contained overlay stays, instead of the error view. The remaining types
are reported by the header sync button (`app-catalog-sync-indicator` from
`@iptvnator/ui/components`), which `WorkspaceShellCatalogSyncService.view`
feeds. During a remote import it is a progress ring with one row per enabled
type (`WorkspaceShellXtreamImportService.catalogSyncView`) and a stop action.
Where the SQLite catalog exists (Electron) the button stays afterwards as a
sync icon: its panel lists the saved counts and the last sync time and offers
Refresh source, and a check mark replaces the icon for a few seconds after a
sync has finished. The browser build shows the button only during an import.
`CatalogSyncView` carries localized strings only, so other providers can
publish the same model.

Persisted Xtream identity is playlist-scoped and content-type-aware:
`playlist_id + content.type + xtream_id`. Mixed collection keys likewise
include type plus provider ID because live, movie, and series IDs can collide.
Do not confuse the normalized SQLite row ID with provider `xtream_id`,
`stream_id`, or `series_id`, especially when recovering a hidden provider
category for detail playback.

See [Nx Workspace Boundaries](./nx-workspace-boundaries.md),
[SQLite DB Worker](./sqlite-db-worker.md),
[Portal Detail Navigation](./portal-detail-navigation.md), and
[VOD Multi-Source](./vod-multi-source.md).

Catalog category titles accept the desktop `name`/`title` fields and the raw
PWA `category_name` field in `XtreamCatalogFacadeService`. The all-items title
remains a view-owned localized fallback when no category is selected; the
shared catalog header does not normalize provider payloads itself.

## Movie and series genre bar

Movies and Series catalogs show a genre bar (#2560) above the grid when the
current list names at least two genres. Genres come from the provider's free
text `genre` field of `get_series` and, where a panel sends it, of
`get_vod_streams` items; TMDB is not queried. The SQLite import stores the text
verbatim, trimmed to 200 characters, in nullable `content.genre` (movie and
series rows only); the PWA keeps the API field on its session rows. Rows saved
before the column existed stay NULL until the source is refreshed once: the
merge (`xtream-content-merge.ts`) sets the genres of otherwise unchanged rows in
bulk, and fingerprint `v2` keeps that first refresh from being skipped as
unchanged.

`catalog-genres.ts` in `@iptvnator/portal/shared/util` folds each name onto a
fixed TMDB-style set of 18 genres: whole names in several languages, Slavic
names by prefix, "&", "/" and "and" splitting combined names. Unknown names are
ignored by the bar; development builds log, once per source and type, how many
rows carry genre text and the most frequent unmapped names.

The selection store counts genres over the category, search and rating result
before the genre filter, so counts never shrink to the chosen genre. The filter
narrows that result before the render window and the watch-status filter. The
choice survives category changes and detail round trips (opening an item from
All items routes through its category); a list that does not name the genre
shows every item and the bar shows All. A content-type change clears it;
scroll snapshots include it, and a chosen genre keeps the first page read ahead
of the list (`withCatalogHead`) off the screen. Stalker catalogs are read in
pages and show no bar.

## Grouped movie versions

`Settings.groupMovieVersions` (Settings > Appearance > Covers, #2577) shows one
card for the rows of one film (HD, 4K, a second upload) in the movie catalog. It
is off by default and offered only where the movie page can list the versions
([VOD multi-source](vod-multi-source.md)), so the PWA has no such setting.
Nothing is stored in the database.

`catalog-version-groups.util.ts` decides what is one film, with the tags read by
`catalog-version-tags.util.ts`. A wrong merge hides a film while a missed one
only leaves two cards, so every doubt keeps rows apart. Rows join when all of
this holds:

- the normalized name (the one `findTitleSources` compares, so that the movie page
  finds every grouped row), the bracket text without picture tags and the sound marks
  (subtitled, dubbed, multi) are equal;
- the language is equal, read from the title tag or else from the category. An
  unknown language never joins a known one: on panels whose category names are
  bare codes that rule would mix languages. "English" as a word in a category is
  not a language, since the genre shelves next to it name none;
- a stated year or a poster file name agrees, and no two years differ;
- the group has at most 12 rows; longer ones are placeholder names.

`createCatalogVersionsState` groups the list after category, search, rating and
sort and before the genre bar and the watch-status filter; a card carries the
genres of all its versions. The first row in the list's order is the card, so the first page read ahead of the list stays the
first page. Row keys are computed once per row. Counts beside the categories
still count streams; the header counts cards. A card shows the progress of the
version watched furthest, the watch-status filter uses it, and the card opens
that version.

Below its title a card lists the formats its versions state in their titles or
categories (`catalog-version-formats.util.ts`), best first, and the title drops
its own format. Most catalogs state none, so the "N versions" badge on the cover
stays unless every version has a format of its own.

## Cached Catalog Status And Scroll Ownership

When an initialized catalog remains available, Xtream shows one status strip
above the routed pane for `unavailable`, `expired` and `inactive` accounts.
Connection failures use the theme's warning colors; expired/inactive accounts
use its error colors. A pending explicit check uses a neutral surface and
disables repeated checks; an active account has no strip. Status text, icons
and a polite live region accompany the colors. The strip explains that saved
catalog entries remain visible while playback may be unavailable.

Check again resets the host connectivity guard in both runtimes and calls
the store's account-status probe. It does not retry content initialization,
clear the catalog or start an import. A source change during the guard reset
cancels that check; the store's existing connection checks reject stale account
responses. Without usable cached content, the existing blocked error/retry
screen remains responsible for initialization failures and cancelled imports.

The content gate and playlist collection routes share a full-height column:
the strip takes its natural height and `.xtream-route-content` fills the rest
with a zero minimum height. The route retains its own scroll owner, including
the VOD/series grid, Live TV panes, Recently added page and detail shell.
The workspace `main` must not acquire a second outer scrollbar when the strip
appears, wraps or disappears. The strip has no separate corner radius or gap
before the route header.

## Durable Electron Favorites

SQLite favorites are user-owned records keyed by playlist, normalized content
kind (`live`, `movie`, `series`), and provider ID. The nullable catalog link uses
`ON DELETE SET NULL`; only explicit favorite removal/clear or playlist deletion
removes a saved record. Refresh and import-cache cleanup never replay canonical
favorites from a temporary snapshot. The two Refresh entry points continue to
share `XtreamRefreshFlowService` and its per-playlist single-flight guard.

Favorite rows retain a durable `favorite_id`, saved title/artwork, added date
and order. Their `id`/`category_id` may be null; consumers must not invent a
catalog ID. Remove/reorder can use the stable favorite ID while detail toggles
resolve any category row through the same typed provider identity. Completed
imports reconnect valid identities. Display snapshots are replaced only after
the returning row confirms every saved TMDB ID/year; incomplete identity keeps
the saved title/artwork in collections and backups. Restore applies the same
confirmation guard before filling gaps in saved metadata from catalog rows.
When detail enrichment confirms the remaining identity fields, it immediately
copies the returning title, artwork and metadata into the saved snapshot without
waiting for another import. Blank catalog fields retain their saved values.
Conflicting known TMDB IDs or release years prevent automatic reconnection;
changed provider IDs never reconnect by title. Electron persists known conflicts in
`favorites.identity_conflict`, separately from catalog absence. Completed imports,
detail enrichment and destructive cache refresh reconcile this evidence; only a
candidate confirming every saved TMDB/year clears it. Sparse returns remain compatible
when no conflict was observed. Backup snapshots carry known conflicts across runtimes,
and explicit favorite removal/re-add starts independent ownership.
Adding a conflicting replacement returns an explicit failure and retains the
older favorite. Detail and recent-collection toggles stay inactive and explain
that the older entry must be removed from Favorites before the replacement can
be saved. Collection hearts change only after the storage write succeeds.
Recent collections also check the current catalog row's favorite status through
the data source when loading: a retained favorite's matching provider key alone
cannot mark an incompatible replacement as saved.

Manual TMDB corrections retain the provider's identity claims separately from
display metadata, so correcting a match keeps existing favorites usable without
weakening these checks. See [manual matching](tmdb-metadata-enrichment.md#manual-match-correction)
for the retained identity marker and persistence rules.

`catalog_status` is `present`, `missing`, or `unknown`. Only a completed import
of the relevant type can prove absence. Failed, cancelled and in-progress
imports remain unknown. Collections and dashboard rails retain unresolved rows
with saved titles/status and removal/order controls; they suppress playback,
details, downloads and EPG requests that depend on catalog resolution. History
navigation rechecks current collection state. Removing a live row or making it
unavailable closes its active detail and invalidates pending selection work,
including a retained player during a channel switch. Unresolved records are not
promoted to dashboard hero slides, including Continue Watching and the most-recent fallback.
Unavailable live candidates are excluded before EPG lookup, candidate limits and
slot reservation; Recent rail projections and EPG cards retain availability and cannot
borrow cached programmes. Unavailable series are excluded before continuation candidate
selection, so watched/season-zero positions cannot schedule replacement episode requests;
history and saved positions remain intact. Parental locks still gate display: an
unresolved category cannot prove that it is unlocked, so those records remain
stored but are withheld while locks apply. For duplicate category copies, ordinary
reads choose an unlocked compatible row before resolving the catalog link; a
locked earlier copy cannot hide a later unlocked copy. Detail favorite status, mutations and Recent recording carry the displayed normalized
TMDB/year through the worker lookup. That lookup excludes known conflicts and ranks
full confirmation before sparse compatible duplicates; omitted identity keeps legacy
lookup behavior. Async detail status ownership includes identity as well as typed provider
ID, so a late toggle cannot update a different displayed replacement. Fully confirming duplicates
rank before sparse compatible rows, with the catalog row ID breaking ties, so a
confirmed return can refresh saved artwork in reads, completed imports and exports. Backup reads remain
unfiltered.

Legacy pending favorites are converted before destructive refresh, import
requests and ordinary collection reads, even if portal-status preflight is
offline. Ordinary collection reads isolate failed conversions per playlist and
still read healthy database favorites, retaining pending state for retry. This
also applies when localStorage access or key enumeration fails. Backup reads
remain strict and fail if storage access or conversion fails. Backup merges convert any
older pending favorites before parking the incoming archive. Favorite inserts and a replay receipt commit together;
retries cannot resurrect a subsequently removed favorite. Deliberate backup import creates a
fresh receipt ID, which stays internal and is never exported. Identity-only old
backups use a labelled saved-item fallback until catalog metadata returns.
Backups include unresolved snapshots and locked records through a dedicated
unfiltered read; a failed favorites read fails export rather than producing an
empty collection. New backup imports materialize favorites before waiting for
an online catalog. Existing history, hidden-category and playback-position
restore contracts remain separate.
In server-storage mode the same shared import/replay boundary waits for a fresh
user-data read and earlier writes, then confirms the restored lists and required
snapshots with the server before consuming pending state. Restore receipts remain
client metadata in the atomic cache blob, never server playlist entries. Hydration
preserves them and shrinks favorite ownership on remote removals. Local write completion is separate from server confirmation: an unconfirmed receipt
retains its replacement target until the server accepts it. Retry and pending export use
that target, rather than a conflict-merged list. Explicit favorite/history/position edits
update the target atomically with their list and receipt, preserving removals and re-adds.
Only confirmed receipts may shrink ownership from later remote removals. Receipt-bearing
writes reject browser quota failures rather than acknowledge only in memory; ordinary
receipt-free server caches retain their existing memory fallback.

Browser imports convert desktop favorite snapshots into typed collection-cache
rows so saved titles and artwork remain visible offline. Browser exports include
the normalized nested favorite snapshots as well as their optional collection
cache, preserving metadata when the archive returns to Electron.
The backup boundary normalizes numeric-string TMDB IDs and years from older
browser snapshots with the shared metadata rules, preserving identity checks
after Electron restore. Nulls remain null; unusable placeholders are omitted.
Once all three browser catalogs have loaded successfully, a saved typed item
absent from those catalogs is retained with `missing` status. Favorites and
Recent persist that status across reload and disable catalog-dependent actions;
partial or failed hydration cannot establish absence. Returning compatible
catalog evidence can make the saved item available again without changing its
favorite date/order or an independent Recent snapshot's identity. Browser snapshots
record whether missing status came from absence or a known identity conflict.
A sparse returning typed row clears proven absence while retaining the saved
presentation and identity. It cannot clear a known conflict or an older missing
status whose cause is unknown; those still require identity confirmation. Favorite-status checks and stale detail-heart
mutations use the same retained-conflict rule; explicit removal with the saved original
identity remains available from Favorites. This
evidence survives reload and browser backup/restore for Favorites and Recent.
Favorite snapshot backups include allowlisted availability evidence in pending
state too, so retrying a failed snapshot write cannot enable a known conflict.
Older browser cache evidence is promoted only for the same typed identity and
compatible saved metadata; legacy optional-cache-only imports remain optional.
Duplicate category rows are ranked against the original collection snapshot:
fully confirming rows take precedence over compatible sparse rows, which take
precedence over conflicting rows. Favorite and Recent choose independently.
Catalog hydration keeps the saved snapshot separate from current provider rows.
Only a row confirming every saved TMDB ID/year may refresh that snapshot;
missing, partially confirmed or conflicting identity retains the original title,
artwork and metadata. Identity numbers use the shared Electron metadata normalizer: numeric strings
match numbers, and empty/zero placeholders are unknown. After confirmation,
blank catalog fields retain saved values. The favorite's added date and order always belong to user state.
Favorites and Recent reads/writes share this resolution. Recent/detail backdrop
writes check the actual catalog evidence, never the resolved collection row
which already carries saved identity. Browsing, reload and re-export therefore
cannot replace an imported snapshot merely because a provider reused its ID.
A known browser identity conflict marks the retained snapshot unavailable, so
collection and dashboard detail actions cannot open the replacement under the
saved title. This survives reload and clears only when the saved identity is
confirmed again. Legacy numeric aliases are deduplicated separately, with the
canonical typed snapshot taking precedence; stored copies never count as catalog
confirmation. Recent collection and dashboard mappings carry the same conflict
status into their detail guards. Explicit removal remains available. After removal, deliberately
favoriting the current item may replace the old snapshot (including legacy key
aliases); that replacement must persist before the new reference is saved, so
storage failure cannot silently resurrect the old title. Ordinary optional
snapshot-cache writes retain their existing quota behavior. The explicit browser
favorite and Recent writers, cold-detail favorite preparation, catalog normalization,
playback-position operations and pending-state serialization load on demand.
After loading, each mutation reads fresh storage and completes its writes
synchronously so concurrent additions are not lost; Recent snapshots and viewing
dates still share one atomic write.
Browser collection actions carry the rendered row's saved TMDB/year identity,
independent of whether the catalog has hydrated. Status, add and remove compare
that identity with the retained favorite; removal rechecks storage so a stale
Recent heart cannot delete a different favorite. Explicit removal of the original
row still works while the provider is showing a conflicting replacement.
Movie/series detail hearts carry the displayed detail identity too, and metadata
arrival refreshes their status after metadata persistence, without accepting stale
lookup results or an old detail completing after navigation. After
explicit removal, a cold Recent save uses its independently stored matching
snapshot; it persists that snapshot before the favorite reference. Missing
compatible metadata or a required snapshot-write failure rejects the save.
Cold detail enrichment updates the matching independent Recent snapshot without
treating it as catalog evidence or rewriting the retained favorite. This lets a
sparse Recent item gain its detail identity before a new favorite is saved.
For a cold Favorites-only detail, compatible enrichment stays in a bounded,
data-source-local candidate until the user explicitly removes and re-adds the
favorite. It never confirms catalog availability or mutates the retained snapshot
just by opening details. A changed stored snapshot invalidates the candidate;
re-adding persists its enriched snapshot before the favorite reference, so quota
failure leaves the item removed and retryable rather than restoring stale identity.
When a replacement favorite needs the shared snapshot, any Recent entry still
using the previous snapshot first receives its own copy, preserving the watched
identity and date. Failure to save that copy aborts the replacement. Sparse catalog
rows may refresh category routing even before confirming all saved identity fields;
protected presentation stays unchanged, and known conflicts still block actions.
Detail metadata fills missing identity and presentation fields in the current PWA
catalog row and reconciles each compatible saved snapshot separately. Identity-only
patches also persist, so an initially sparse favorite gains protection before a
later provider-ID reuse. A conflicting detail response cannot enrich another known
identity; independent Recent snapshots never backfill a retained favorite.
When a provider ID appears in multiple catalog categories, detail enrichment fills
only compatible missing metadata in each original row. The initial detail candidate
is selected against the normalized patch identity before saved snapshots are
enriched; a conflicting last duplicate cannot discard identity learned in details. It preserves each row's
category, title, poster, rating and other provider fields; conflicting rows are
left untouched rather than replaced by one resolved catalog object.
Favorite status and save guards choose raw catalog duplicates against the saved or
explicitly displayed identity as well. This selection hint cannot create catalog
evidence when no actual row exists, and an unrelated duplicate cannot veto a
matching heart action.
Saving a new cold detail favorite may hydrate and enrich its matching catalog
rows, but does not rewrite independent Recent entries. Optional history
enrichment cannot block the explicit favorite write when browser storage is full.
Playback captures the displayed title, artwork and normalized detail identity before
waiting for confirmation. That metadata travels with the captured playlist even if
navigation or catalog changes happen before the save. Shared live playback from
Favorites and Recent forwards the selected row’s metadata through the same
confirmed-playback boundary as the portal live view. New playback keeps its own
typed `collectionItem` on the Recent entry; a cold catalog never gives the older
independent Recent snapshot a new timestamp for a different played identity. Its metadata and viewing date are
saved atomically, independently of any retained favorite, and remain available
after reload, export/restore and deferred retries. Reading Recent never copies
that independent snapshot into the favorite cache. Older Recent entries still
use the shared cache; compatible optional caches keep their quota behavior.
Initial browser imports and deferred retries share `PwaXtreamBackupStorage`;
`PwaXtreamBackupStateService` supplies its injected storage for the importer.
Both write the lists first and require the nested favorite snapshots to persist
before consuming pending state. A quota or storage failure keeps the archive
parked for another attempt, including when the provider returns an empty catalog.
Each browser list write stores its restore receipt in the same JSON blob, under
`__iptvnator_xtream_restore_receipts__` outside the playlist arrays. Ordinary
list edits preserve that internal metadata, so retries skip completed list writes
and cannot undo later removals, reordering, history updates or playback progress.
A bounded per-playlist receipt remembers the imported keys still owned by the
archive. Explicit removal shrinks that set atomically, requiring no extra quota
space for a tombstone; a later re-add owns its current snapshot. Catalog hydration and
detail/cache normalization never count as an explicit replacement. Automatic Recent
reads/enrichment cannot append remote history to an unconfirmed server restore target;
they may only detach metadata for a legacy row already owned by that target. Actual
Play, removals and reordering remain explicit user edits. Remaining
metadata retries therefore preserve genuine user replacements without discarding
parked archived identity after an ordinary read. Pending exports combine current
applied lists with authoritative archived snapshots, dates and positions for
untouched imported favorites; receipts never enter the exported manifest.
When legacy Recent shares a required imported favorite snapshot, its metadata
is copied into the Recent entry with the viewing date before snapshot replay.
Removing or replacing that favorite cannot erase the history’s only metadata.
Legacy optional-cache-only imports keep their best-effort behavior. Saved
unavailable evidence can pass to an independent Recent snapshot only when both
snapshots confirm the same normalized identity in both directions. Only status
is copied; a different played identity retains its own metadata and availability.
Unavailable live Recent rows keep their individual history-removal menu action;
catalog-dependent playlist navigation, EPG mapping and details remain gated. A deliberate new
import gets a fresh ID and can intentionally apply the archive again.
Legacy browser-only `collectionItems` remain an optional cache. If a combined
write exceeds quota, restoration retries only the required favorite fields;
optional rows or extra cache fields cannot block metadata that fits. Optional cache fields enrich a required snapshot only when every saved TMDB/year
field is confirmed by the normalized cache identity; conflicting or partial
identity evidence cannot supply artwork or new identity fields. The same
fallback applies when copying a required favorite into legacy Recent. A failed
required-only write still keeps pending state.
The PWA retry loads that storage implementation on demand through a local module.
Collection identity lookups index only requested provider IDs per cached array,
including all typed/category duplicates. Recent heart checks reuse that index
instead of repeatedly scanning the catalog. Catalog refresh or detail enrichment
replaces the array and therefore invalidates its index; loading completeness
still comes from the original caches, never the requested subset.

Both Xtream data-source and portal-activity capabilities require the pending
favorite conversion bridge; activity reads also require playlist lookup. The
SQLite capability also requires the unfiltered favorite backup reader. An
unsupported atomic restore performs no favorite writes: a fresh archive stays
parked, while an older pending restore is retained without being overwritten.
Subsequent collection reads and early catalog imports must enforce the same
preflight before replaying those favorites. Ordinary reads still return existing
SQLite records. Exports that need to materialize parked favorites fail while
atomic restore is unsupported; exports with no pending favorites remain available.

Records already deleted by an older build cannot be recovered without a
surviving pending state or backup. Opening an Xtream section may initialize
content when its cache is not ready. Startup imports, automatic live refresh
and explicit refresh use the same durable persistence invariant.

## Desktop catalog selection

### Refresh live channels on startup

The desktop source editor reuses the per-source `autoRefresh` preference for
Xtream Live TV. The option and startup runner require the SQLite preload
surface and `xtreamStartupRefreshVersion: 1`. This version includes guarded
invalidation, retained category IDs and atomic completion. On launch, the
renderer loads the refresh implementation on demand and processes opted-in
Live TV sources in sequence.
Before each provider request it skips sources that were removed or whose saved
connection, opt-in, selection or refresh date changed since they were queued.
The app can read the saved catalog while the provider responds. It keeps the
cache if the reply contains no live streams, has invalid stream or category
IDs, or has a stream referencing a category absent from the response. Category
IDs and references must be safe integers or whole decimal strings.
Before replacing live rows, the selected-catalog service waits for source
activity to finish and rechecks the saved connection, preference and catalog
selection. The worker checks the connection, preference, live selection and
previous timestamp again in the transaction that starts invalidation. It drops
a superseded refresh without touching the saved catalog. If the refresh had
already prepared history, it keeps any inherited native watch journal. The
timestamp and catalog completion share a SQLite transaction through the
playlist write queue. The worker rechecks the full source condition, relinks saved live
favorites and updates their durable metadata in that transaction.
A superseded replacement clears its newly written cache and keeps user-state
recovery for the next catalog load. A successful refresh publishes the
committed timestamp so an open Xtream view can reread live rows and refresh
its search without resetting playback. A late history recovery error still
publishes a retained catalog commit and shows the refresh error. If replacement
fails after native invalidation starts, open views reread the remaining live
rows when the source hold is released. The Electron second-stream picker waits
for live replacement before
reading a source, Favorites or Recently Viewed. An open live picker can show
the cached channels during the provider fetch and reloads after the replacement
commits. It keeps the SQLite category ID for history and the provider category
ID for parental locks. Open Favorites and Recently Viewed reload their rows
after the commit. A detail favorite reread waits for
a pending toggle of the same item. SQLite live favorite toggles,
playback history writes and item removals wait for in-flight source work.
They hold the source from channel lookup through the write and resolve the
current row by provider identity. Collection actions also use the row's SQLite
category, including removals from the Dashboard. If the channel moves, the
lookup accepts a single typed match. If a live row disappears during
replacement, removing its favorite from Recently Viewed or Live TV uses the
saved favorite ID from the same filtered source. The heart stays set when no
compatible favorite can be found or storage rejects the deletion. Live history keeps one row per source and
provider stream, using the category of its latest confirmed playback. Deleting
that entry also removes any older category copies. If a channel disappears
from the replacement, confirmations from the portal player, collections and
companion streams retain the provider identity, category when known, and
confirmation time in the SQLite recovery journal. A later catalog with a
compatible channel replays the watch. When the journal and SQLite hold copies
of the same watch, recovery keeps the newest timestamp together with its
category. A retained SQLite category supplies the provider ID when a collection
row only carried the local ID. If a later confirmation has no category, its
journal entry retains the last known one. A native removal uses the provider
identity to clear the deferred archive and the SQLite journal whether the live
row is present or has disappeared.
Recovery records the newest legacy copy before replacement, prefers its
original live category and keeps ambiguous moves pending. Source and global history clears wait for the affected
Xtream catalog replacements to finish recovery. Clears and individual removals
run after already-confirmed writes and before subsequent writes in scope. This
includes hiding a series from Continue Watching. A delayed favorite or history action is canceled if its source
profile or sync consent changes before the write. Canceled item actions
preserve the displayed row or favorite mark. A partially completed clear
reloads the collection from storage. Lock-triggered
Xtream catalog reads wait for source replacement to release its hold. An open
history view reloads using the current consent when the same source's history
changes. SQLite history and the portable history outbox and local archive keep
the confirmation time when a source delays the write. Acknowledged shared history uses the
[server clock](./pwa-self-hosted.md#recently-viewed-synchronization). Delayed writes update
the visible list only when it still belongs to their source.
The selected and playing live channels, including companion streams, are
rebound by provider identity to their new SQLite rows. Each player keeps its
session while allowed and checks the refreshed provider category for parental
locks. A live or archive tune requested during replacement waits for the
source to become idle. It resolves its channel against SQLite before playback,
including selections from cached queues after replacement. Invalidation
retires an archive request whose URL is still resolving and a native launch
still waiting to close a previous session.
A cached selection without a matching catalog row cannot launch a new stream.
The picker tags each SQLite Xtream live row with the catalog revision read
under the source hold. An invalidated row triggers a reload when selected.
A pending choice is discarded if the revision changes before installation.
Retained categories keep their SQLite IDs so playback queues, the guide and
category history links still point to the same categories. During the launch
session, a removed category falls back to Live TV. The app replaces that
history entry after navigation settles and preserves its query parameters.
Movies and series use their existing catalog
lifecycle.

### Catalog preferences

Desktop source metadata optionally carries `xtreamContentTypes` using `live`,
`movie`, and `series`. Missing means all types (legacy behavior); `[]` means
load no catalogs. Add/Edit expose independent checkboxes only with the complete
Xtream SQLite capability. PWA imports keep their existing all-catalog behavior.
Catalog choices belong to the device's source profile. Canonical shared-source
definitions exclude `xtreamContentTypes`; remote title/connection updates retain
the device's existing choice. The local editor owns re-enabling and deferred
catalog replay, rather than another client's source-definition update.

Electron category/content cache reads and imports honor the selection. Ordinary
catalog search and recently-added SQL exclude disabled types; collection and
identity reads deliberately do not. Disabling a type retains its cached rows so
Favorites/history remain playable, with a disabled-type indication. Portable
favorites preserve that indication in global and playlist collections on SQLite
clients; PWA clients retain their all-catalog behavior. Disabling a type does not
delete playback positions or offline files. Saved metadata includes the selection
in startup projections without parsing large M3U payloads, and backups preserve
it, including an explicit empty array.

`XtreamSelectedCatalogRefreshService` refreshes newly enabled types on Save,
fetching their category/content arrays before deleting their old cache. The editor
prepares durable recovery after fetching, then confirms metadata persistence
through `beforeReplace` before replacing any cached state.
The callback returns accepted metadata. Before deleting any cache, the refresh
compares its normalized connection with the connection used to fetch the arrays.
A concurrent shared-source connection change aborts replacement; the accepted
metadata stays authoritative and opening the source retries against its current
connection. Old arrays must never become a completed cache for the new endpoint.
Native completion and recovery acknowledgment compare the fetched connection
with the current playlist inside their SQLite transaction. If a shared projection
changes it during writes or replay, every catalog replaced by that scan is
invalidated, including types completed earlier; pending recovery and its journal
remain available for retry. The editor rereads authoritative metadata after a
shared failure and rehydrates a changed connection without publishing its older
accepted projection or reusing stale form credentials.
An accepted mismatch before replacement also invalidates selected retained
caches and keeps recovery; their older completed markers cannot authorize reuse
on the new endpoint. Registering the native journal flushes its prepared DOM
snapshot before metadata acceptance, including this early cleanup path.
Terminal save errors also check the connection without writing recovery state;
a coincident projection invalidates earlier completed types from that scan.
Standalone saves persist the edited User-Agent before native completion checks,
whose column-first header lookup follows the authoritative playlist codec.
The active route waits for the edit-time activity hold before bootstrapping metadata published by
source-server synchronization, so an ongoing scan is never treated as an
interrupted import. Navigation queued during that wait uses its latest route.
A rejected save cleans its prepared recovery and leaves the original cache and
history intact. An accepted save is reused if later cache work fails, without
a second authoritative write. Recovery captures the complete source history in
SQLite, not the ordinary
100-entry browsing projection. The optional `dbGetRecentItems` `{ all: true }`
request crosses preload/main/worker; ordinary reads remain capped at 100. The
cache-recovery snapshot sets internal `preservePlaybackPositions: true`: catalog
replacement does not delete positions, so retry must retain current progress,
new entries and explicit removals, including those from untouched catalogs.
Explicit backup import clears that policy and keeps authoritative replacement.
Cache recovery also registers `xtream-history-recovery:<playlistId>` in the
profile's SQLite `app_state` before deleting content. Before acknowledging
recovery, both bootstrap and edit-time refresh consume dormant history copies
whose identities exist in current native history or in its removal tombstones.
The live-row read precedes the journal read so concurrent removals are covered.
A sticky native clear marker filters against current post-clear journal entries
and timestamps; newer watches whose content is missing again remain deferred.
Unavailable identities and hidden-category choices remain parked; generation
ownership still protects a newer archive. The worker captures live
history atomically with registration, then journals watch updates, individual
and batch removals, and source/global history clears in their write transactions.
Replay reads that journal in one transaction, so later user actions win over
the parked JSON snapshot. Tombstones prevent deferred archive entries from
undoing removals or clears. Deferred history ownership uses a generation token,
so an older import cannot consume a newly parked archive. Resolved history replaces the owned deferred
history before replay; hidden choices remain parked until applied. The journal is
acknowledged only after deferred completion, and source deletion removes it. The
app-state IPC flushes the updated deferred DOM state before clearing a native
history journal; a flush failure leaves the journal/tombstones intact. Source and
global history-clear IPCs also flush dormant history changes before native
clearing, including when no active journal exists. Source-scoped native clearing
uses a content subquery, avoiding one bound parameter per catalog row. Individual/batch removals
participate in active journal transactions and do not mutate dormant DOM records. Category imports
already apply the parked hidden flags, so cache retry preserves live visibility
instead of resetting it like an explicit backup restore. Only completed catalogs
can override archived visibility; default flags on partially imported rows must
not erase parked hidden categories.
Ordinary Refresh prepares the same cache policy and native journal before
catalog deletion. A pre-existing explicit archive keeps its authoritative state;
a cache retry retains its current flags and still-dormant owned history.
Older cache-only pending records without a journal/ownership token are upgraded
before bootstrap imports (and before export). Only unfinished catalog types seed
archival history; completed retained catalogs keep their current rows/removals.
An existing journal is reused so its tombstones remain authoritative. Every
explicit archive replay retries the journal reset first; a reset failure leaves
the archive pending and prevents backup history from being replaced by an older
cache journal.
The read-only progress signal reports the current type, network/local phase and
worker save counts. The editor stays modal with its close button hidden and uses
the same shared `ImportProgressComponent` as the workspace scanning overlay;
disable-only edits do not show scanning. This path does not advertise cancellation
it cannot perform.
Connected desktop sources use the same refresh path, including already cached
catalogs. Their metadata save goes through the authoritative server-aware playlist
service and dispatches the returned revision without a second persistence effect.
Edit-time requests honor the source's custom User-Agent, just like ordinary
imports. Catalog visibility checks use reactive playlist metadata already held by
NgRx, so each category/content/cache check does not repeat a playlist IPC read.
When the requested source is not in that metadata, the data source reads SQLite;
there is no separate long-lived selection cache to invalidate after edits.
Checkboxes and section selection share the sidebar's Movies → Live TV → Series
order. After a successful edit-time scan, navigate to the first newly enabled
type in that order; a single newly enabled type always opens itself. Initial
imports, manual refreshes and reopening a source from Sources choose the first
enabled type in the same order. Browser source navigation remains unchanged.
Failed scans and disable-only edits do not trigger the edit-time navigation. Cache
delete carries an optional type scope through the worker bridge, snapshots all
history/hidden-category state, and deletes only the requested catalogs. Ordinary
Refresh supplies the source's enabled types. Disabled catalog rows remain intact;
restore still sees the complete source's user state. Import completion and progress
exclude intentionally skipped types.

Failed edit-time writes clear only unfinished catalog types and retain their
pending user-state snapshot. Native save transactions commit in batches, so a
partially written catalog must be removed before bootstrap can retry it. Completed
types survive a failure in another type or in user-state replay. An existing
pending restore blocks a new edit before metadata persistence. Recovery prepared
for a rejected `beforeReplace` callback is removed only if its pending revision
still belongs to that attempt.
Native deletion resets existing statuses to `idle` before deleting any rows.
Edit preparation durably stages unfinished markers before accepting metadata,
including a shared connection change returned by acceptance. Marker failure
aborts acceptance. Rejected edits
conditionally restore the previous markers only while the original connection
still owns the cache; rollback failure retains recovery without deleting rows.
Accepted staged edits authorize cleanup even when deletion fails before reaching
the worker. An unchanged connection may restore healthy prior markers only when
strict reads prove every staged marker is still `importing`: native deletion
resets them to `idle` before mutating rows. An unknown or reset marker cannot
authorize restoring completion. Direct refreshes without metadata acceptance
authorize cleanup after native invalidation succeeds.
Replacement saves re-arm `importing` after deletion; failed preparation keeps
healthy rows intact. Interrupted deletion retains pending recovery for bootstrap cleanup. The deletion IPC flushes the sender session’s DOM storage
before native work, so an immediate process exit cannot drop the parked snapshot.
A failed/false completion-status write keeps the type unfinished and recovery
pending; it must not acknowledge the journal or snapshot.
This applies to route bootstrap retries as well as edit-time scans. PWA imports
do not write native completion markers.
The native journal records identities resolved by its latest replay in the same
transaction as history restoration. Watches add their identity atomically;
removals and clears retain that proof. Each replay replaces the proof so rows
lost in a later interrupted deletion remain dormant. Completion uses this proof
alongside current rows and tombstones, including a remove/rewatch between the
renderer’s separate history and journal reads.
Explicit category visibility writes update SQLite rows and their typed override
ledger in one transaction. Recovery and export honor these overrides even for
disabled unfinished catalogs, while untouched partial-import defaults remain
non-authoritative. Category reimport applies the same explicit choices.
Full-history backups resolve native content identities in bounded batches before
clearing existing recent history. A lookup failure preserves the previous rows;
backups larger than SQLite’s parameter limit remain importable.
Explicit backup replay returns exact typed history identities from the successful
native operation, including retained rows in disabled unfinished catalogs. Both
immediate and pending restore paths consume those dormant copies and flush DOM
storage; missing identities and unavailable hidden flags remain parked.
Startup clears leftover `importing` caches, including
`idle` caches with a pending cache-recovery record after interrupted deletion.
Bootstrap also clears leftover failed/cancelled type caches before reading or
reimporting categories. If cleanup still fails, retry stops before provider or
save work, retaining pending history. Completed warm caches keep their existing
read path; cold category-import code is loaded only when needed. Failed-import
cleanup also loads only on the error path, keeping the startup payload bounded.

The native content saver persists `importing` before its first content commit,
including a first import with no previous marker. Process exit between commits
therefore leaves an unfinished type for bootstrap cleanup; unfinished rows do
not qualify as a usable offline catalog. Warm reads do not change completion.
Both runtimes reject non-array category/content responses, including account
error objects; only an actual empty array proves a successful empty response.
Import options carry a renderer-local abort signal through cache reads, provider
responses and persistence boundaries. Existing session/operation IPC cancellation
still interrupts active Electron work. Category failure aborts sibling work and
waits for every request to settle before cleanup and releasing the source hold.
Phase callbacks belong to their import session and cannot revive a terminated run.
Browser imports propagate that signal to their HTTP subscriptions, including
pending target-registration waits; see [PWA request cancellation](./pwa-self-hosted.md#xtream-request-cancellation).
During import, `PROVIDER_RESPONSE_TOO_LARGE` directs users to the configurable
server limit. The standalone Android backend sends `ERR_RESPONSE_TOO_LARGE`.
For `get_vod_streams` this shows the device's movie list limit and the error
code. The device limit and the full catalog request stay unchanged.
Only session-owned bootstrap category loads may clear unfinished cache rows;
ordinary category/detail readers cannot interpret a live `importing` marker as
abandoned work. Lock-driven category reloads wait until initialization settles.
Cancelable or session-owned requests do not share promises with independent
readers, so cancelling an import cannot cancel a concurrent detail recovery.
When a completed empty type gains content during a sessionless cache refill,
the data source records completion after persistence. Cancellation or a failed
completion write leaves its unfinished marker intact. A refill cannot finalize
a type already marked unfinished by another owner; bootstrap completion stays
with the import session.

Fresh desktop backup restores separate dormant catalog-dependent history and
hidden choices from the active import snapshot. Offline restore readiness checks
only selected catalogs; completed retained caches can also accept their saved
state. Unavailable types remain dormant, and an empty selection needs no catalog
cache before its independent user state can restore. A cached route for an empty
or disabled scope settles its loading flags without reading catalog data. Enabled types initialize normally;
unloaded types retain durable restore data for re-export and later re-enabling.
Replay merges with current source history and does not overwrite later progress,
favorite removals or source-pin edits. See [backup restoration](./playlist-backup-restore.md).

See [isolated Linux testing](../development/xtream-content-selection-testing.md)
for the development build and manual validation checklist.

## PWA Collection Persistence

Collection operations carry `{ id, type }`: `id` remains the SQLite row ID
on Electron and the provider ID on PWA. Electron unwraps the row ID at its
existing database boundary. Typed lookups, favorite toggles, recent updates,
removals, backdrops and backup/restore retain the content type. A favorite toggle
reads persisted status for its exact typed target instead of borrowing the last
detail's favorite state. Live history uses the same confirmed-playback gate as
VOD and series: inline playback confirms its playlist-scoped session key, while
external playback confirms its URL. The initiating playlist and typed identity
remain captured across delayed confirmation. Selection without playback or a
resolved URL does not update history. See the
[playback-history contract](./embedded-inline-playback.md#recently-viewed-confirmation).

PWA keeps the existing localStorage keys. `xtream-favorites` contains ordered
`type:id` keys (for example `movie:42`); `xtream-recent-items` uses the same
keys in each entry's `id`, retaining `viewedAt` and backdrop metadata.
`xtream-collection-items` stores snapshots under those typed keys while each
snapshot's `id` and `xtream_id` remain numeric provider IDs. Hydration fetches
only the required content types; snapshots support collection reads offline.
Typed add/remove/status operations use synchronous local migration and never
wait for unrelated catalog hydration. `PwaCollectionStorage` owns that local
migration and snapshot persistence; the data source owns provider hydration for
collection loading and legacy numeric callers that still need identity evidence.

Legacy numeric and numeric-string references migrate lazily. A valid legacy
snapshot supplies its saved content type; otherwise all three catalogs must
be loaded successfully and exactly one type must match (repeated rows within
that same type are one identity). A partial catalog,
failed hydration, missing item or colliding ID never chooses a type. Such
references remain stored but hidden until identity can be resolved or the
user explicitly adds a typed item. Legacy numeric snapshot entries remain as
migration evidence for the other collection. Already-overwritten snapshots
cannot recover information lost by an older version. Ambiguous references
cannot be included in typed backup exports; the original browser storage is
retained. Migration merges into current storage after hydration, preserving
concurrent additions/removals, and duplicate recent references keep the newest
timestamp.

Migration writes and snapshot-cache writes are best effort when browser storage
is full. Reads still resolve the retained legacy evidence in memory. Typed
status and mutations match original numeric references through that evidence;
removal filters the original stored keys without first expanding the remaining
keys. Typed favorite-status checks never write storage. Additions save the
requested reference before attempting optional migration or snapshot copies, so
those copies cannot consume space needed by the requested save. Recent aliases
are deduplicated in memory before the 50-item limit, keeping the newest timestamp
and its original saved key until optional migration. Favorite/recent
writes requested by the user still propagate storage failures. A new reference
that fits can be saved without its optional snapshot and hydrated on a later
collection load.

## Connection Input

Xtream server URLs are normalized through
`normalizeXtreamServerUrl` from `@iptvnator/shared/interfaces`.

Rules:

1. Only `http` and `https` URLs are accepted.
2. URL username/password credentials are rejected.
3. Leading and trailing whitespace is ignored.
4. Trailing slashes are removed.
5. Full API or playlist URLs ending in `/player_api.php`, `/panel_api.php`, or `/get.php` are
   reduced to the portal base URL.
6. Provider subpaths are preserved. For example,
   `https://example.test/panel/player_api.php?...` becomes
   `https://example.test/panel`.

The Xtream import form may extract `username` and `password` from full
`get.php` or `player_api.php` URLs, but stored playlist metadata should keep
the normalized `serverUrl` plus trimmed credentials.

The playlist editor validates Xtream server URLs with that same normalizer and
requires nonblank username/password fields. Inline errors identify each invalid
field; Save and Test are disabled until the connection input is valid. These
validators apply only to Xtream: M3U metadata and optional Stalker credentials
keep their own rules. Saving valid edits or changing a title never requires a
successful network test. Stored sources with missing credentials still show both
credential inputs so the user can repair them.

### Explicit protocol discovery

Add and Edit source share `XtreamConnectionTestService` and form-owned
`createXtreamConnectionTestState` (`@iptvnator/services`). The explicit
**Test HTTPS and HTTP** button has a visible, accessible pre-request notice
that credentials may be sent over unencrypted HTTP. Clicking that action supplies
`allowHttpFallback`; the service defaults it to false, so an ordinary programmatic
test cannot authorize plaintext credentials. No modal or persistent opt-in is
needed. The test first probes the entered base, including the existing account-action variants.
Only an initial `ECONNREFUSED` or TLS wrong-version failure permits one HTTP
candidate on the same hostname/path. Default HTTPS port 443 becomes HTTP 80;
nonstandard explicit ports are preserved, never scanned. DNS, timeout, reset,
certificate, HTTP authorization, and redirected-destination failures cannot
trigger a downgrade. Aggregate and nested cause errors require positive
evidence from every address; mixed failures, cycles and truncated error trees
fail closed. TLS verification diagnostics include incomplete certificate chains.
On Android, the embedded backend can confirm an initial direct HTTPS refusal
with a TCP-only check before the HTTPS request. It requires the platform's
`ECONNREFUSED` errno for every resolved address and sends no credentials.
A response from an earlier account-action variant also
prevents downgrade. HTTP failures (including panels returning 500 for unsupported actions)
still try the remaining account actions on the same candidate.

An active account on HTTP replaces only the form's `serverUrl`, with localized
copy explaining that HTTP is unencrypted. Add/Save persists through the existing
metadata path; Test never writes storage. Edits, reset, destruction and newer
tests invalidate pending results and prevent a stale fallback request. Add/Save
is disabled while that form's test is running. Empty or whitespace-only
credentials produce a localized validation message without a network request. Passive status checks, startup,
refresh and playback never perform protocol discovery.
Every completed current test refreshes `PortalStatusService` for the exact
connection: account responses publish status and expiration; terminal failures
publish unavailable with no expiration, without another network request.
Older passive checks cannot overwrite this explicit evidence; stale form
results do not publish it.

Both transports return an optional, credential-free `connectionFailure` envelope
only for `connectionTest` requests. Electron returns it rather than throwing
through IPC (which loses custom error fields); the PWA proxy strips the control
parameter before contacting the provider and preserves validated redirect-chain
evidence. PWA URL/DNS-policy refusals and Electron URL/redirect-policy errors are local
connection failures, never reported as provider HTTP statuses or used to
authorize HTTP. Older backends without the envelope cannot authorize HTTP discovery.
Provider JSON remains nested in `payload` and cannot provide this evidence.

Electron resolves two more outcomes instead of rejecting them, because Electron
logs every rejected `ipcMain.handle` promise as a handler error with a stack
trace: a cancelled request (`XTREAM_CANCEL_SESSION`, a cancelled or expired
source-health probe) and an HTTP 401/403. Both return a
`{ portalRequestFailure }` envelope
(`libs/shared/interfaces/src/lib/portal-request-failure.util.ts`, classified in
`apps/electron-backend/src/app/events/portal-request-outcome.ts`) that
`ElectronService.forwardXtreamRequest` turns back into what its callers already
handle: health probes get an `AbortError` or an `HTTP Error <code>` Error
carrying `status`; catalog calls get the usual `{ type: ERROR, status, message }`
result — status 499 and no snackbar for a cancellation, the real 401/403
(previously lost as `[object Object]`) for a refusal. The main process logs a
refusal as one credential-free `console.warn` (unless `suppressErrorLog`), a
cancellation only under `IPTVNATOR_TRACE_IPC`, and everything else as before
at error level with a rejection.

The saved base drives catalog refresh, provider EPG, live/VOD/series/catch-up URL
construction and fresh Favorites/Recent resolution. The routed Xtream session
observes metadata connection changes and bootstraps the new connection. Separate
XMLTV source URLs, provider-supplied absolute URLs and already-issued download
or playback sessions retain their own URLs; they are not rewritten. No database
schema change or migration is required.

## Account Status

Account status handling uses `resolveXtreamPortalStatus`.

Compatibility rules:

1. Status text is case-insensitive, so `Active`, `active`, and `ACTIVE` are
   treated the same.
2. `auth` values `1`, `'1'`, and `true` can mark a response as active when no
   status text is present.
3. `auth` values `0`, `'0'`, and `false` mark the response inactive.
4. `exp_date` values `0`, negative numbers, missing values, or invalid values
   are treated as no expiry.
5. A past positive `exp_date` does not expire an account whose login the
   panel accepts (status `Active`, or `auth` 1 with no status): panels leave
   stale dates on accounts they still serve. Only the status `Expired` marks
   the account expired. Stalker expiry dates stay authoritative.

Status probes try account-info-compatible Xtream variants in this order:

1. `action=get_account_info`
2. no `action`
3. `action=get_profile`

This fallback exists because real panels differ even when they advertise
Xtream Codes compatibility.

## Request Construction

Electron IPC and the PWA backend both construct API requests by appending
`/player_api.php` to the normalized portal base URL. They must not append
`player_api.php` to an already full `player_api.php` or `get.php` URL.

Credentials sent to the API are trimmed before serialization.

The PWA backend only proxies Xtream requests through registered provider
targets. Those targets are validated when registered and revalidated before the
`/xtream` proxy request, including protocol, URL credentials, DNS resolution,
and private-network checks.

## Provider EPG

The "All channels" overview (Live TV with no category selected) has a grid and
a list, switched in its header like the Stalker overview
(`xtream-live-overview-view-mode` in local storage). Both show the programme on
air through `RecentlyAddedLiveEpg`, so they share the throttled queue and the
one-minute refresh with the channel list; `appVisibleCards` limits the requests
to the channels on screen.

The Xtream Live TV header, command palette, timeline and list panel, and `G`
open the shared multi-channel programme guide, with or without a playing
channel. Without one the dock asks for a channel at the height the player will
take, so the rows do not move under a double-click when the first pick starts.
The guide stays open when its stream ends or its external player closes.
On desktop, past programmes in the grid can play from their own channel's
archive within the provider's retention window. The grid uses the same archive
playback path as the Live TV EPG panel and keeps its displayed channel order.
The EPG time correction applies to the programme end and retention checks.
Replay URLs keep the provider's original timestamps.
With MPV or VLC selected, the preload must support session updates and closing
an exact session; no session has to be open yet.
When the player reports the stream stopped, an open guide keeps its schedule
visible and lets the user retry. If VLC's playback state cannot be read, Enter
or a double-click that starts on the active row explicitly retries it, even
after an earlier successful VLC status read. Cancelling a different pending
tune still retries the playing VLC stream if its status remains unreadable.
A double-click on a new row commits the tune requested by its first click.
The guide keeps the player mounted in the dock and hides the live sidebars
while preserving their browsing state. Short screens show a compact dock so
schedule rows remain visible. If an external channel switch fails and the
player restores the previous session or rejects a switch while the old session
is still playing, the guide keeps its scope and search. Enter and double-click
close the guide only after the requested stream opens, including in the inline
player. Committing the same row after an inline playback error or stream end
retries the stream; committing while it is still opening waits for that attempt.
An inline retry must confirm again even when the stream URL is unchanged.
On Android, leaving a live Media3 session returns to the guide as stopped,
including at the end of a stream. Selecting that channel again retries playback.
An embedded MPV reconnect also waits for the resumed stream to play.
A guide or remote switch reuses the managed player when available. Otherwise
it waits for the exact previous process to exit before opening the new channel,
so a one-connection account does not have two simultaneous streams. An older
VLC launch that has not spawned cannot take the newer guide's private reuse slot.
A newer tune waits for an already dispatched launch to become closable, and for an
already cancelled launch to exit. Selecting the previous channel while it is
stopping restarts it after exit and waits for that
playback to open, including when a click still lands on its active row.
An explicit Stop in the playback dock cancels an earlier external tune from
the same playlist, including during category or archive lookup or while waiting
for the player to exit. A tune already dispatched is cancelled by launch ID; its exact
session is closed when it becomes available. The dock's own Stop still owns
teardown of the session it targeted and clears any failed tune kept for the
remote. The handoff's exact close does not cancel its replacement.
Selecting the same channel during a dock Stop also waits for that process to
exit and confirms only the restarted stream.
If a replacement fails after the previous stream ends, the already open guide
keeps its scope and search so the user can retry, including when both streams
used the same process.
A fresh or reused MPV
process with IPC confirms its requested playlist entry, including siblings left
by nested redirects, and clears confirmation when that input ends or another
entry takes over. A late load or replay of the same entry can confirm again.
If the launcher exits before `loadfile` is sent, or the socket never accepts it,
MPV retries with the original URL argument after the idle process exits. Stop
or disabling instance reuse cancels that fallback and any pending IPC write.
An opening request cancelled by Stop or by disabling reuse waits for that exact
child to exit before releasing the next queued request.
The Unix socket lives in a private directory owned by the app user. The app
removes it when the child exits or on orderly shutdown, even if a detached
player is still running. Older MPV versions that acknowledge without an
entry ID keep the remote queue without confirming guide playback.
VLC guide launches use a private Unix socket for control where available, and
otherwise open directly without an unauthenticated TCP control port. VLC RC
checks the requested input before and after reading its playback clock. URL
comparison preserves escaped delimiters such as `%2F`.
VLC skips known direct media when verifying a mismatched input. A HEAD request
can follow up to three validated redirects within the same request limits. The
verifier reads only the identified playlist from the address that answered
HEAD, without resolving DNS again or following a GET redirect.
An unidentifiable input stays unverified. If the original URL has an M3U
extension and rejects HEAD as unsupported, it can be read directly.
When VLC opens a direct child of a plain M3U, the verifier resolves relative
entries against the final playlist URL. It rechecks the active input
before confirming. A playlist with an M3U extension or media type can omit the
header; HLS tags still exclude it. A mismatched child can refresh a previously
identified playlist after five seconds. Failed reads get up to three consecutive
retries. Playlist verification uses VLC's Origin as the fallback
Referer. Guide playback and verification use the same User-Agent, with the
standard Xtream player value when no override was provided.
A host change or HTTPS downgrade keeps only the standard User-Agent for
subsequent requests.
A readable zero stays pending; an unrelated URL invalidates confirmation. A
stopped VLC input must pass the clock check again before the guide marks it live.
VLC's initial stopped state leaves a new tune pending until confirmation,
timeout, or the launch ends.
Retrying the same unverified input closes the exact MPV or VLC session first,
including a VLC session restored after a failed switch. Temporary RC failures
keep the committed selection pending until a readiness timeout or terminal outcome.
If the player cannot verify readiness, the guide stays available for a retry and a
committed selection keeps it open. Committing the still-playing channel cancels
every outstanding switch away from it, including timed-out launches that can
still start playing. With MPV or VLC, it waits for those switches to settle
and retunes the original channel if the player no longer has it open. An unverified
VLC launch cannot replace confirmed playback.
The dock, player panel and remote status follow the confirmed session. The remote
keeps channel and programme metadata tied to the same playback. An unverified
channel can keep remote tuning available, including the first launch from the
sidebar. It supplies its tuning queue but no unconfirmed programme metadata.
An opened archive without media observation can still return to the live
stream for its channel, using the archive's saved queue. After switching to
the inline player, Return to Live follows inline playback even if the external
archive is still open.
Selecting the number of a channel already playing live cancels pending tunes,
including archive lookups, without reopening it.
The tune request service coordinates guide activation and playback confirmation.
It invalidates category and archive lookups, inline confirmation and deferred
retunes when Stop or a newer selection wins.
A native launch waiting for the previous player to exit checks this again before
dispatch. Choosing the same waiting launch can adopt it as the latest request.
Selecting a live channel in the guide, including **Watch Live** from programme
details, also retires older archive lookups while reusing any matching player
launch. When the queue has only one inline channel, the remote's channel
buttons can retry it after playback fails or ends.
The player panel stays on confirmed playback while a remote tune is pending.
The dock restores Stop for the surviving session when the launch that owns
the dock ends. An idle failed replacement closes before that restore. If the
first launch fails or exits before confirming
playback, its channel and queue remain available for remote tuning without
now-playing details, including when it exits after the readiness timeout.
An explicit Stop clears the exact unconfirmed tune, even
after a closable error or if MPV or VLC exits with a nonzero code while stopping.
Consecutive remote tuning commands advance from the latest requested channel
until it opens or fails. A VLC fallback from an older launch cannot retire a
newer tune.
IINA keeps the selection-based remote queue because its launcher can exit
while playback continues. MPV without an observation bridge keeps the queue
captured when the channel was selected, without confirming guide playback.
Browsing another channel does not replace the remote order or detach the
guide. Confirming the already playing channel in the guide replaces a sidebar
preview with that channel's programme without restarting it or changing its
saved remote order. A detached session's Stop or retry state does not affect
inline tuning or its remote queue. Starting archive playback from a preview
commits that preview's order when the archive session opens. An earlier live tune confirming
does not cancel a newer archive lookup. Inline and external archive requests
both check their own channel and category after resolving the URL.
If a relock withholds that
channel or the pending replacement, the guide hides the withheld channel and
closes its external session even if it finishes opening later, reports a
closable error, has already left the dock or returns while teardown is pending.
If the guide closes while its programme details have focus, it waits for that
dialog to close before returning focus to the workspace.
If teardown fails, unlocking the
category restores Stop for that same active session. Cancelling a queued replacement
leaves the allowed player running. If a replacement fails, the guide follows
the newest allowed session in the playlist that has opened and is still live. The
app retries an exact close if the external player cannot confirm its exit.
A replacement that opens and exits before the guide updates clears its
pending switch, restores the surviving channel's panel, and can be retried.
Returning to Live TV in external-player mode reattaches the guide to a session
still playing on the same playlist and provider connection, including a failed
replacement's survivor or a session displaced from the global dock. A server or
account change prevents reattachment to the previous connection. Each session
keeps its own category and queue, even when launches share a stream URL.
A retry closes a prior session by its ID; VLC never infers ownership from the URL.
Pending live and archive requests recheck that connection after asynchronous lookups.
Native lifecycle events carry the requesting launch's identifier so
unrelated players at the same URL cannot claim that session.
The queue saved for a same-channel replay is the queue it preserves.
Restoring a surviving session restores that session's order even if the
channel is the same. Guide tuning captures the rows visible after filtering.
The guide uses the current playlist's visible, unlocked
live catalogue and can scope it to a category or resolved live favorites.
If a saved favorite resolves to a locked or hidden copy, the guide uses a
visible copy only after verifying its favorite identity.
A stream shared by multiple categories appears in each of those scopes and
once in All Channels. Choosing another copy of a stream already playing
switches its EPG mapping without restarting playback and keeps temporarily
hidden channels in the saved queue. If the stream is still opening, the last
choice supplies its mapping when it opens. Programme
details play the copy they describe while it remains available. Remote tuning
also retains the category copy saved in the queue. Changing the copy of the
playing channel replaces that entry in the saved queue and preserves its order.

Xtream supplies full schedules per stream. The guide starts with the rendered
rows, shares in-flight work and a bounded five-minute in-memory cache, and
limits request concurrency. Schedule identity includes the name used for XMLTV
recovery, so category copies with different recovery names keep separate cached
schedules and search attempts. Switching channels from the guide uses that
same schedule for the player panel. The grid releases rows outside its rendered range
and buffer. Rendered rows and the playing stream's dock revalidate after their
schedules expire, even if the playing row is outside the current scope. The
dock follows the playing copy's latest XMLTV identity after a catalog recheck
and keeps the player panel and remote programme current when the guide closes.
After the guide closes, a refresh of the playing channel's panel replaces the
guide snapshot. The latest confirmed schedule stays tied to the playing channel,
even while the panel previews a different channel or the channel list is
reordered. Changing the Xtream server or account clears the panel's old playback
association even if the playlist and stream IDs are unchanged. Closing the
guide cancels its reads.
Initial failures retry when rows return to the viewport. If a visible row's
refresh fails, it keeps its last schedule and can retry after 30 seconds.
A coverage scan or dock refresh that obtains a fresh schedule also updates
the corresponding visible row after an initial failure or a failed refresh.
It checks the current scope's coverage only when the user turns on **Only with
EPG** and keeps channels whose coverage could not be checked until a successful
lookup determines whether they have programmes. It hides confirmed empty
rows as results arrive and keeps them hidden during rechecks. While the filter
is on, it rotates through expired results in batches of up to 12 per minute.
Rendered rows and the playing channel still refresh on schedule expiry. Failed
checks, including unavailable XMLTV reads, stay visible as unknown and retry
within the same budget. If both full-schedule actions are unsupported, the
provider has no schedule; a transient failure remains retryable. Programme
search reads the available live
catalogue on demand, including channels outside the viewport and distinct
schedules for streams shared by multiple categories. Search publishes
matches and progress as it scans, counting equivalent airings of the same
stream only once. A match keeps the first category copy that supplied
its schedule, even if the guide scope changes before the match opens. Guide
details close when their channel is withheld. A failed
schedule does not discard matches from other channels. Large scopes can take longer to
search or filter. Closing the guide cancels its in-flight provider requests.
Replacing a search or viewport request cancels work once no other guide
consumer needs it. An XMLTV read already sent to Electron keeps its concurrency
slot until the native request settles. During a parental-lock reload, the guide
keeps the requested category without showing withheld rows. It returns to All
Channels if the filtered category list confirms that the category is unavailable.
Visibility changes refresh the guide's favorites. Background favorites
synchronization also refreshes membership while the guide is open.
Rechecking the same playlist keeps the guide open and preserves its scope and
search query. Guide and player use the same full EPG resolver, including
manual XMLTV mappings and the user's source priority. The renderer loads the
provider response parser only when an EPG response arrives. Temporary failures
on the legacy provider action remain errors even if the primary action returned
an empty schedule.

The global `Settings.epgEnabled` opt-out gates short/full provider requests and
XMLTV fallbacks, including collections and dashboard previews. Turning it off
retires queue state and pending answers and hides programme UI; provider channel
logos remain visible. See the
[shared preference contract](m3u-playlist-module.md#global-epg-preference).
Channel lists attach guide-result, viewport and refresh listeners based on the
runtime capability, independently of the saved preference. Each callback gates
work on the current preference, so hydration or re-enabling cannot strand an
already mounted list without programme previews.

At zero display offset, `get_short_epg` feeds Live TV rows and visible
Recently added cards through the account-scoped `EpgQueueService` (three
items, two requests in flight), and collection previews through
`StreamResolverService`. With a nonzero offset both paths cut previews from
the full schedule at the [provider clock](m3u-playlist-module.md#epg-display-offset).
Full schedules use `get_simple_data_table` with the legacy
`get_simple_date_table` fallback. The live panel and grid share
`XtreamFullEpgService`. Collection detail tries uploaded data by channel ID,
then manual mapping, then the full provider schedule and finally a preview
window. All provider actions use the
ordinary `XTREAM_REQUEST` transport, so they are gated on
`RuntimeCapabilitiesService.supportsProviderEpg`. It is true in the browser
PWA, where `PwaService` forwards to the backend `/xtream` proxy, and in
Electron when the `xtreamRequest` and `stalkerRequest` preload methods exist.
Both runtimes send the EPG actions as silent background requests (no error
snackbar) through the same per-host connectivity guard as the catalog. Only
connection-level failures count, so a panel that answers EPG requests slowly
or with an error status cannot fast-fail playback.

The local XMLTV parts keep the XMLTV capabilities and stay off in the PWA:
the `epg_channel_id` fallback and `preferUploadedEpgOverXtream`
(`XtreamXmltvFallbackService`), and manual EPG mapping (`supportsEpgMapping`).
When the provider is preferred, a missing or failed provider schedule falls
back to available XMLTV. If both fail to provide a schedule, a provider error
remains an error so the guide can retry it.

Use `ProviderCatchUpService.enabled()` in Live TV, the guide and collections.
Electron supplies `supportsProviderCatchUp`. The PWA and self-hosted web app
offer experimental playback and URL copying when `webXtreamCatchUp` is
enabled (default off). Distinguish a disabled web setting from a channel
without an archive. Downloads also require `supportsDownloads`. The web
player uses the unprobed REST MPEG-TS fallback described below.

## User-Agent

Xtream account, catalog, detail, EPG, and source-health API requests carry the
playlist's trimmed `userAgent` separately from provider query parameters.
Credentials built for selected-channel and channel-list EPG, account dialogs,
PWA collections/category loading, category guards, and dashboard episode lookups
retain that value. Dashboard episode request identity includes the User-Agent so
an edited value retries a blocked lookup without waiting for the old cooldown.
Add/Edit connection tests use the current form value. Electron chooses a nonblank
override before `XTREAM_CLIENT_USER_AGENT`. The PWA proxy
accepts the override as a control parameter, removes it from the provider query,
and sends it as `User-Agent`. Blank overrides retain each transport's fallback.
Passive status caches and in-flight checks include the normalized User-Agent, so
changing it cannot reuse a refusal from the previous client identity.
The shared source-status service forwards the same override for browser-build
status indicators in the Sources page and playlist switcher, including rechecks.

Series-episode download URLs are built like playback
(`XtreamUrlService.constructEpisodeUrl`): normalized server URL and
percent-encoded username and password, so a password holding `#`, `?`, `/`
or `%` downloads the stream it plays.

Electron's `XTREAM_REQUEST` and stream-probe handlers plus fresh Xtream movie
and series-episode download requests share the exported
`XTREAM_CLIENT_USER_AGENT` fallback. A playlist's explicit User-Agent,
Referer, and Origin are propagated to either download kind; the explicit
User-Agent still wins over the fallback. Legacy
download rows without a stored User-Agent receive the fallback when retrying,
resuming, or recovering a missing completed file. Download rows intentionally
survive individual source deletion; when the playlist row is already gone and
its type can no longer be recovered, a headerless legacy download receives the
same IPTV-player fallback, while a still-identifiable Stalker row remains
unchanged. Some Xtream
panels sit behind a WAF (e.g. Cloudflare) configured to challenge
generic/incomplete browser-looking User-Agents while allowlisting known IPTV
player clients; a player-style User-Agent (currently a VLC signature) can avoid
that challenge page, whereas a browser-looking but non-browser TLS/HTTP client
(axios/curl with a Chrome or empty User-Agent) can be blocked even though a
real browser or a VLC-style client passes. XMLTV guide
downloads send the same constant (#2914). Keep every request site using the
shared constant instead of inlining the string again.

## Playback URL Formats

Ordinary movie Play/Resume and series episode playback copy the initiating
playlist's `userAgent`, `referrer` (as descriptor `referer`), and `origin` into
`ResolvedPortalPlayback`. Inline playback and forced MPV/VLC launches consume
that same descriptor; episode navigation resolves the headers again for the
next episode. Missing overrides remain absent so the transport keeps its
existing defaults. Multi-source alternatives retain their own source's headers.
An explicit Origin reaches inline Electron requests even when it differs from
the Referer's origin or no Referer is configured; the scoped bridge retains its
Referer-derived fallback when no usable Origin override is supplied.
The playback service specs and `xtream-playback-headers.e2e.ts` cover this
handoff, including actual Electron media request headers.

When account info includes `user_info.allowed_output_formats`, the current
Xtream playlist keeps those formats for the active session. The default
application format is `auto`: live stream URL construction chooses `m3u8` when
the provider allows HLS, falls back to `ts` when MPEG-TS is the only known
standard format, and otherwise uses the first provider-advertised format. If
the provider does not advertise output formats, `auto` falls back to `m3u8`.
Manual `ts` and `m3u8` settings remain supported; when a manual setting is not
allowed by the portal, URL construction falls back to the first
provider-allowed format.

Latency differs by format. With `ts`, many panels burst 20–30 s of backlog
when a connection opens and then stream at real-time rate. Embedded MPV's
jump-to-live button skips that backlog. With `m3u8`, data arrives in whole
segments (often ~10 s) and the client picks the start segment. The button
does not exist for HLS, and `Auto` keeps preferring `m3u8`. Details and
measurements: `embedded-mpv-native.md`, "Jump to live (MPEG-TS)".

### Initial Auto HLS failure

The routed Xtream Live TV host attaches `ResolvedPortalPlayback.liveAutoTsUrl`
only when the current user preference is Auto and the current account explicitly
advertises both HLS and TS. `XtreamUrlService.constructAutoLiveTsUrl` uses the
same credential encoding and provider-subpath URL builder as the initial URL;
no URL string replacement, manifest preflight, stream download, or API probe is
introduced. Unknown/empty formats and manual HLS/TS have no alternative.

`WebPlayerLiveAutoFormat` may consume that alternative once per mounted logical
live session, in the same selected web player, after an owned terminal network
diagnostic with HTTP 4xx/5xx, before the native video element reports `playing`.
A successful manifest is not playback. HLS key/media/unknown-stage failures,
DRM payloads, content-info VOD/episodes, and catch-up are excluded. Generic
network failures, status zero, cancellation, timeouts without an HTTP response,
and decode errors keep the normal explicit recovery surface.

The old application is first removed from the render tree. The next render
callback starts TS only after the web engine's synchronous loader teardown and
only while source, logical session and user intent still match. The TS payload
keeps the original headers, title and playback metadata; Electron applies them
through its existing scoped header handoff. HTTP-media requests retain the
existing transport/trust rules and do not feed new evidence or admission into
the separate portal-API host-connectivity guard. Recovery recommendations still
require a user action and never auto-switch engines. No settings or playlist
cache is changed. A TS failure displays normal recovery actions; Retry repeats
TS without rearming the automatic attempt. Changing the actual logical channel
or playlist, or mounting a new host, creates a new session; same-session metadata
or provider-source refresh does not rearm it. Same-channel replay and metadata
refresh preserve the chosen TS while the candidate URLs, headers and mode stay
the same; an actual transport/provider change discards that selection. This deliberately avoids a sticky
playlist preference and reevaluates advertised formats on the next channel.

| Player/path                              | Initial Auto failure support                                                                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTML5 / ArtPlayer, hls.js                | One advertised TS attempt after terminal HLS manifest/level/segment HTTP failure; waits for the engine's own bounded retries                                                                               |
| Video.js / VHS                           | Only an observable terminal HTTP diagnostic can trigger an attempt. A sole HLS rendition's failing segment can remain in VHS retry/exclusion cycles without such a diagnostic; use manual TS for that case |
| External MPV / VLC                       | Manual TS only. Process launch/exit and best-effort playing telemetry do not reliably identify the initial HLS media HTTP failure                                                                          |
| Embedded MPV                             | Manual TS only; no equivalent structured HTTP diagnostic                                                                                                                                                   |
| Unified Favorites/Recent live resolution | Manual TS; it does not own fresh session account-format evidence                                                                                                                                           |

For manual recovery, stop the current player, choose **Settings > Playback >
Stream Format > ts**, save, and reopen the channel. This keeps the chosen player
and avoids a second uncorrelated external process. The settings description
explains this route. This is partial playback coverage of #1513, not a claim
that all external-player and VHS scenarios automatically recover.

Synthetic regression media lives in the mock's `live-fallback:live-fallback`
account: HLS manifest 200 plus segment 403, manifest 403, a playable local
H.264/AAC TS alternative, a failing TS alternative, and a delayed HLS segment.
Tests assert actual video progress and the number of concrete TS requests.

If stored Xtream playback credentials contain an invalid server URL or blank
username/password, stream URL construction returns an empty URL instead of
throwing during playback.

VOD playback uses the standard
`/movie/{username}/{password}/{streamId}.{containerExtension}` URL after
resolving the stream id and container extension as one source. A provider's
explicit absolute HTTP(S) `direct_source` is also a complete source when paired
with a positive stream id; its address is used verbatim for playback and
download, including when the extension is null, missing or blank. Other URL
schemes and relative addresses are ignored. Fields from
`movie_data` take priority, with the top-level catalog fields used as a
fallback when extended metadata is absent or incomplete. A source requires a
positive integer id and either a non-empty container extension or a valid direct
address; otherwise URL construction returns an empty string. No container is
guessed. Each candidate must belong to the requested provider stream id, and a
catalog candidate with conflicting known TMDB/year identity cannot supply
playback fields or presentation. This does not change durable favorite identity
or make an unavailable saved favorite available.

The Electron catalog cache does not persist the container extension. If the
merged detail response and cached row still cannot resolve a source, the detail
loader requests the exact VOD from its provider category and merges that raw
catalog row in memory. An Electron route category uses the SQLite row id, so
the loader maps it through the complete persisted category set, including
hidden categories, before sending the provider `category_id`. Cross-portal
Similar links already carry that provider id, so recovery accepts either the
SQLite `id` or `xtream_id` representation while preserving local-id lookup
precedence. If the numeric representations collide, candidate provider ids are
deduplicated and tried in that order until the exact VOD is found. PWA falls
back to its API-backed visible categories, and an unresolved database id is
never sent as though it were a provider id. This recovery request is skipped
when the detail response or owner-valid cached catalog fields are already
sufficient. Recovery is best-effort and never gates the detail page: the initial
sparse selection is published and the loading shell ends before the category
lookup completes, then a successful result upgrades that same fallback
reactively with playback actions. Detail, recovered, and cached
playback fields remain separate candidates: the first complete pair wins, so
two incomplete rows can never synthesize a source. A failed lookup leaves the
already-rendered item safely unplayable. A second identical `get_vod_info`
request is not issued automatically after a fresh incomplete response; reopening
the detail retries through the normal loader. Detail requests are generation- and
playlist-guarded, and detail teardown invalidates the active generation, so a
late response cannot replace a newer selection or repopulate a closed detail.
In-memory VOD category and stream arrays record the playlist that populated
them. Cross-portal Favorites/Recent details ignore arrays owned by another
playlist, so colliding Xtream ids cannot suppress recovery or contribute a
foreign playback extension, title, poster, category, or recommendation.

Null or absent detail payloads normalize to empty metadata before source recovery.
Catalog identity checks use provider-stated years; a release date filled by TMDB
cannot veto an otherwise matching playback source.
Metadata availability and VOD playability are independent. An empty or sparse
`get_vod_info` response keeps the curated fallback detail page, but that page
offers the same Play/Resume and Download actions when the source resolves.
Favorite and Watched are independent of stream availability and retain their
typed playlist/provider identity and existing persistence/playback guards. An
unresolved source keeps Play disabled with a translated explanation covering
playback and download; it cannot launch a player or enqueue an empty address.
A downloaded local copy remains playable. Playback and download
descriptors also fall back to the catalog title and poster after `info` and
`movie_data`.

A new PWA favorite from a cold detail hydrates only its typed catalog when
needed. When the initial detail backfill ran before catalog hydration, the
explicit save applies that metadata to the compatible current row. Retained
Favorite/Recent snapshots keep the existing identity, conflict and quota
protection; adding a favorite cannot rewrite an older saved movie implicitly.

Provider stand-ins in `get_vod_info` / `get_series_info` (`N/A`, `-`, an
unrated `0` score) are emptied before the response becomes the store
selection (`stores/xtream-detail-metadata.ts`), since both detail routes bind
`info` fields directly. A `get_vod_info` response made only of stand-ins
therefore counts as sparse and gets the fallback page above.

Episode fields get a stricter pass, for every `getSeriesInfo` caller:
`services/xtream-series-episode-fields.ts` turns a `title`, `releasedate`,
`plot`, `duration` or `movie_image` that is not a string (a number, `[]`,
`{}`) into text or `''`. A text method called on such a value throws inside an
episode row and stops the render pass there, so later rows appear one per
pass (#2972). Strings, stand-ins included, stay as sent.

## Catch-Up Playback URLs

Xtream-compatible portals differ on archive playback URL shape. IPTVnator
supports these catch-up variants:

1. REST-style `/timeshift/{username}/{password}/{duration}/{start}/{streamId}.ts`
   and `.m3u8`.
2. Legacy `/streaming/timeshift.php?username=...&password=...&stream=...&start=...&duration=...`
   with optional `extension=ts` or `extension=m3u8`.

Electron probes concrete catch-up variants before caching a playlist-level
choice. The cache key includes the playlist id and the normalized
`allowed_output_formats` advertised by the provider, so a catch-up variant
detected before account capabilities are known cannot force stale MPEG-TS URLs
after the portal later reports HLS-only playback. The probe uses a short range
`GET` through `probeStreamUrl` with the playlist's User-Agent, Referer and
Origin, as playback sends them, follows only validated redirects, and accepts
only `200` or `206` as playable. MPEG-TS is preferred before HLS when the
provider allows it because some portals return a valid HLS manifest while the
first media segment fails in Chromium/video.js. Only a variant that probed
playable is persisted, under `xtream-catchup-variant:v5:`; v4 values are
ignored because they may hold a fallback stored after header-less probes.
When none does (a network failure, a programme without archive, or no
Electron probe API in the PWA), the request uses the REST MPEG-TS URL and
nothing is persisted; that programme (playlist, formats, stream and start)
answers with the fallback from memory for 60 s, then probes again, while
other programmes of the playlist are still probed.

Live TV, Favorites and Recently viewed pass `sourcePlaylistId` for the source
switcher's playback status when opening an archive. The player can attribute
the result without assigning the programme a live catalog identity or a
history entry.

Catch-up playback descriptors carry the playlist's `userAgent`, `referrer`
(as `referer`) and `origin` like the live stream: the Live TV `playCatchup`
descriptor sets them, and Favorites/Recent catch-up copies the live
descriptor that `StreamResolverService.resolveXtream` builds with them.

Catch-up is offered from the Xtream Live TV tab and from the unified
collection surfaces (per-playlist and global Favorites and Recent). The
`tv_archive` / `tv_archive_duration` columns are carried through the
favorites and recently-viewed DB projections and mapped onto
`UnifiedCollectionItem.tvArchive` / `tvArchiveDuration` so the shared live
tab can gate the timeline's archive window. `tv_archive_duration` is
interpreted as **days** everywhere, matching
`live-stream-layout.controlledArchiveDays` (issue #1138).

While a programme plays from the archive, both entry points draw it on the
player's seek bar as a titled segment; see "Timeline segments" in the
[player controls contract](player-controls-contract.md#timeline-segments).

Programme details in the Live TV and Favorites/Recent EPG timeline/list also
offer **Copy archive URL**. This uses the same resolver and persisted server
timezone without changing playback. See the M3U module's "Copy archive URL"
contract for clipboard feedback and credential/header handling.

### Start time is the panel's clock, not the viewer's

The `{start}` segment (`Y-m-d:H-M`) is read by the panel with `strtotime()`
in ITS OWN timezone — the one it reports as `server_info.timezone` in the
account-info response — never the viewer's local clock (issue #1562). The
timezone is learned by `withPortal.checkPortalStatus()` and normalized by
`resolveXtreamServerTimezone()` (`libs/shared/interfaces/src/lib/xtream-server-timezone.util.ts`):

- a timezone name the runtime's ICU resolves (`Europe/London`) is kept as is;
- otherwise (`UTC+3`, a typo, an unknown alias) the offset is derived from
  the clock pair the same response carries — `time_now` read as a naive UTC
  wall clock minus `timestamp_now`, snapped to 15 minutes — and stored as
  `UTC±HH:MM`. This is a snapshot without DST rules: for such a panel,
  programmes on the far side of a DST switch are off by an hour until the
  next account-info check refreshes the offset. Xtream Codes reports PHP
  timezone identifiers (IANA names), so the snapshot only serves
  non-standard servers, where the alternative was the viewer's clock;
- with neither, nothing is stored and the URL falls back to the viewer's
  clock, the only remaining guess.

The value is persisted on the playlist row (`Playlist.serverTimezone`)
because the two catch-up entry points read different sources: the Live TV
layout uses the store's `currentPlaylist`, while the Favorites / Recent
resolver (`StreamResolverService.resolveXtreamCatchupUrl`) reads the stored
row through `dbGetAppPlaylist` / IndexedDB. The write goes through
`IXtreamDataSource.rememberServerTimezone` and is atomic against the row's
CURRENT connection in both runtimes — Electron: one conditional UPDATE
(`DB_SET_PLAYLIST_SERVER_TIMEZONE` → `setPlaylistServerTimezone`,
`json_set(payload, '$.serverTimezone', …)` only while `serverUrl`/`username`/
`password` still match the request and the payload does not already carry
the value; a malformed payload is never rewritten); PWA:
`PlaylistsService.transformPlaylistMeta`, whose read and write share one
IndexedDB readwrite cursor transaction. No read precedes the write, because
the database worker interleaves requests and the Xtream edit dialog saves
through `DB_UPDATE_PLAYLIST` outside `PlaylistsService`'s queue: a
read-modify-write could hand a concurrent upsert's newer payload back to the
past or undo an edit that landed in between. The reverse ordering is covered
on the upsert side: `DB_UPSERT_APP_PLAYLIST(S)` (`playlistConflictUpdate`)
carries the STORED clock into a snapshot that has none while the row still
points at the same connection, so a favorites, recent-items or metadata write
built from a pre-clock snapshot cannot strip it; a snapshot carrying its own
clock, or moving the source, wins as is. The store offers the resolved
value on every check (a transient write failure is retried by the next one),
patches its own state only while the selected playlist is still the panel the
answer came from (`answersFor`: id + connection), and returns the store's
verdict about the current selection when it is not. An update that moves
`serverUrl` (`mergePlaylistMeta`, `DB_UPDATE_PLAYLIST`) drops the clock until
the next account-info check. Electron's `DB_GET_PLAYLIST` projects the
persisted value from the row payload so the store is seeded with it before,
or without, the account-info check. The same timezone lets
`XtreamApiService` read timestamp-less EPG `start`/`end` strings in the
clock the panel wrote them in (`parseXtreamServerLocalDateTime`);
`start_timestamp` still wins whenever it is present. Formatting uses
`hourCycle: 'h23'`, so server midnight renders as `00`, never `24`.

### Downloading completed catch-up programmes

Desktop Xtream Live TV exposes a TS-only download action in programme details.
It reuses the canonical timeshift resolver and original timestamps, preserves
playback headers and does not change playback. See
[Download Manager](download-manager.md#xtream-archive-downloads) for identity,
restart, expiry and transport-completion limits.

## Store composition and catalog windowing

`XtreamStore` is the public facade built with `signalStore()`, composing
`signalStoreFeature()` features for portal, content, selection, search, EPG,
player, favorites, recent and playback positions. Most features live under
`libs/portal/xtream/data-access/src/lib/stores/features/`; favorites and recent
items live directly under the data-access library’s `src/lib/`.
Routed components consume that facade; features delegate persistence/networking
to `IXtreamDataSource`, selected through `provideXtreamDataSource()`. Complete
SQLite capability uses database-first cache reads and API fill; the PWA source
uses API requests and session memory. This does not move screen orchestration
into shared utility projects.

Catalog lazy loading: catalog grids scroll infinitely instead of paging.
`withSelection` keeps a `visibleCount` render window over the in-memory
catalog plus bounded per-selection scroll snapshots for detail/tab
round-trips; the shared `InfiniteScrollDirective`
(`libs/portal/shared/ui`) measures container overflow to auto-fill tall
viewports (terminating on lack of container growth, not on a load count)
and fires `loadMore` near the bottom. It reads scroll outside Angular's event
binding (no change-detection pass per scroll frame) and emits a scroll-triggered
load in a task after the frame, cancelled on reset, on destroy or by a
fill-check load, so a synchronous append never lands in the frame of the key
press that crossed the threshold. Poster surfaces (the catalog grid, the Xtream
and Stalker search results) ask two rows ahead (`infiniteThresholdPx` /
`nearEndThresholdPx` 640); other lists keep 240 px. The search layout routes its results
container through the same directive (`nearEnd*` inputs). Stalker feeds the
same contract from server-paged appends: portal pages accumulate into one
deduplicated list, `hasMoreContent` derives from accumulated length vs
`total_items`, a failed append keeps loaded pages and offers a tail retry,
and the facade maps page 0 to the skeleton and later pages to the tail
spinner. These catalog/search surfaces use incremental loading instead of
page buttons.

First page before the list (desktop): the store holds each saved movie and
series list whole, and reading a long list and passing it through two
processes takes the same time whether the grid shows 50 cards or all of
them. During an initialization the store therefore first asks the worker
for the first `CATALOG_INITIAL_WINDOW` rows of each movie and series list
(`getContentHead`, `DB_GET_CONTENT_HEAD`, see the
[database worker](sqlite-db-worker.md#content)), publishes them as
`catalogHead` (`with-content.catalog-head.ts`) and starts the list read after
one painted frame. `catalogHeadItems` (`with-catalog-head.feature.ts`) gives
that page to `XtreamCatalogFacadeService` only while the type is loading and
only where it is the first page the whole list will give: the section root
without a category, Date added (latest first), no search term, no rating or
watch-status filter and no saved scroll position for the selection.
Everywhere else it is `null` and the grid keeps its skeleton. While the page
is shown the header says that the saved catalog is loading where the count
will stand, the tail spinner stands for the rest of the list, and the
shell's import overlay leaves that section uncovered
(`WorkspaceShellXtreamImportService`). The list replaces the page in the same
grid window, so the scroll position stays. The worker answers only for a
list whose import status is `completed`: a first, cancelled or failed import
never shows a partial list as the first page. Live channels, the offline
cached view (it hydrates the open section without an account check before
it) and the PWA do not use the page. Kill switch:
`localStorage['iptvnator.xtreamCatalogHead'] = 'off'` shows the skeleton
until the list is read; remove after 0.28. Measurements:
[J2 on a large library](performance-journeys.md#j2-on-a-large-library-opt-in).

For linked sources, resolve category support before reading the first page.
The worker receives the same effective selection as the full list. The
renderer checks the connection, profile, source incarnation, inventory and
selection revision before and after the read and while showing the page.
If verification changes, discard the preview and wait for the full list.

List as text (desktop): the whole list behind that page reaches the window
as one JSON text instead of as row objects, which are copied row by row at
every process boundary. `DatabaseService.getXtreamContent` reads through
`readXtreamContent`, which asks `DB_GET_CONTENT` for the text, parses it in
the page and falls back to the rows as objects when the text does not fit
its row count. The store, the data source and the views get the same rows
either way. Contract, numbers and the kill switch
(`IPTVNATOR_DISABLE_XTREAM_LIST_TEXT_READ=1`, remove in 0.29.0):
[database worker](sqlite-db-worker.md#content).

A failed initial search is distinct from a successful empty result. The search
store exposes an error state to the shared search layout; Retry retains the
query, content-type filters and hidden-category choice. New searches clear the
error, and obsolete failures cannot replace newer results. Global search uses
the same recovery surface without resetting the user's query or filters.

## Forced external launches from detail pages

The "…" menu's MPV/VLC launch follows the shared rules in
[Forced External Launches From Detail Pages](./embedded-inline-playback.md#forced-external-launches-from-detail-pages).
The movie page's pin and reset rules are in
[VOD Multi-Source](./vod-multi-source.md#menu-launch-and-reset-follow-the-primary-button).

The series page keeps its launch state at module level in
`serial-details-external-launch.ts`, so it outlives a recreated page:

- The owner is `playlist:series` (`launchOwner()`). It changes when the page
  shows another series and is null once the page is gone.
- Forced launches of one owner run on one chain. A later launch waits for the
  earlier one to settle, closes the owner's running episode session and then
  launches. Each step rechecks the owner, and a launch that resolves after the
  page left the owner closes the session it opened.
- The duplicate guard is keyed by page token plus episode. The token
  (`pageToken()`) is owner, page instance and visit, so a launch left behind
  by an earlier visit of the same series does not swallow a launch from the
  reopened page; that launch queues on the owner's chain.
- While a forced launch of the owner is pending (`forcedLaunchPending`), a
  start that does not force a player is queued instead of started. One choice
  is kept per owner, the latest wins, and it carries the host and `start` of
  the page that made it. Once the chain settles, the player the launch opened
  is closed first while the owner stays pending. The choice is dropped when
  that page no longer shows the owner or the close was not confirmed.
- The pending flag also disables the menu's external-player row and the
  season and series watched actions, and counts as active playback for "Reset
  progress".
- The launch-position marker and a launch-failure message apply only while
  the page token is unchanged.

Regression coverage: `serial-details-external-launch.spec.ts` (chain,
duplicate guard, queued choice), `serial-details-playback.service.spec.ts`
(page token, the queued start, the launch-position marker),
`serial-details-menu.service.spec.ts` (launch-failure message, the rows held
while a launch is pending) and, for the external-player and reset rows,
`libs/ui/components/src/lib/detail-ui/series-hero.state.spec.ts`.

## Catalog order and recency

Desktop, web, and TV Xtream movie and series catalogs offer Provider order
and default to Date added (latest first). The API-backed catalogs keep response
order. The desktop SQLite importer writes rows in that order, so the desktop
catalog can recover it from local row IDs even when the cache is read by date.
Titles with the same date keep the provider order.

A refresh that merges into the saved rows keeps their row IDs, so it stores
the order in nullable `content.provider_order`. Every reader orders by
`coalesce(provider_order, id)`: live lists in the worker (`content-list.ts`),
Provider order and equal dates of movies and series in the store
(`compareImportOrder`). Most providers list new titles first or by category,
not last, so the positions are sparse: new items take free positions before,
between or after the rows that stay (step 1,024), and a list is renumbered
only when two neighbours have no room left between them or the provider
reordered rows that stay. A list imported before positions existed has
consecutive row IDs as its positions; its first merge with a new item between
two rows renumbers it once, about 0.3 s per 100,000 rows because the title
index trigger ignores that column (see the
[database README](../../libs/shared/database/README.md#upgrade-compatibility-and-migrations)).

The catalog timestamp helper uses the shared epoch validator, accepts ISO dates,
and falls back to `last_modified` for series without a usable `added` value.
TV applies it before client pagination. Desktop and web catalog rows keep
the timestamp in milliseconds as `catalog_added`, with zero for an undated
item. The dashboard continues to rank by its legacy `added` field. Desktop
caches from before the change use the existing date until a catalog refresh.
See [TV application](tv-application.md).


## Optional shared favorites

Mounted channel lists clear their own favorite marks at profile commit, cancel
outgoing reads and disable hearts and favorite-folder actions until the incoming
membership read succeeds. A failed read leaves the incoming marks empty and
unavailable until a later refresh; sidebar and fullscreen lists follow the same rule.
Membership follows late arrival or replacement of the current playlist ID.
Acknowledged row marks retire older reads before updating either list instance.

The [self-hosted favorites opt-in](pwa-self-hosted.md#favorites-synchronization)
projects typed provider membership through the selected data source in both
runtimes. Collection references can carry a portable `providerId` alongside the
existing local row ID, including removal of a retained row with no catalog link.
The shared snapshot cannot turn a known TMDB/year conflict into a playable catalog
row. Global collections and dashboard use the same projection when this profile
has used favorites sync. Recently Viewed has a separate optional history sidecar;
collection order stays local.
Native collection actions select storage with `supportsPortableFavorites(playlistId)`
for each source. After opt-out, a new/restored source without a verified favorites
context keeps ordinary SQLite behavior, including favorite-ID removal of unlinked
rows. Bulk removal shares the single-item path; mixed collection reordering updates
only native source positions while retaining the complete local collection order.
Received PWA references resolve through the needed typed catalogs before their
collection cards become playable. Reuse the data source's cache and visibility
filtering, share concurrent loads, index requested rows once per typed catalog,
and keep snapshots unavailable on provider
failure so a later read can retry. Re-read membership after catalog loading and
discard results from retired source incarnations. Membership writes stay cache-only.
SQLite lookups retain saved/requested TMDB and provider-year hints when selecting
between duplicate rows; a compatible row does not erase an explicit identity conflict.
Shared SQLite projections request category-lock filtering; ordinary identity
lookups used by the PIN guard remain unfiltered. While locked, unresolved category
ownership is withheld too. Unreadable lock state or a lock version change during
projection returns no rows. Single-item hearts and edits project only their target,
without catalog lookups for other memberships. A playlist-only portable reorder
replaces its existing global-order slots and preserves other sources' positions.
Capture source incarnation, profile and consent before reading either archive or
catalog. Recheck ownership before publishing a projection and before committing
a membership action, including lookups after a native projection has completed.
Action/status paths and guide membership call `getFavorites(playlistId, false)`
to read the PWA archive without hydrating older unresolved entries. Ordinary collection reads retain
hydration by default; reference/snapshot conversion stays in the shared provider
reference adapters used by preview and backup.
PWA cache-only identity lookup also applies TMDB/year hints, preferring fully
confirmed duplicates over compatible rows with missing metadata and rejecting
contradictions. Without hints, the previous first-row/type order is retained.
Received PWA favorites use the same preference when hydrating a catalog: a row
confirming every saved identity field wins over an earlier compatible sparse row.
The pure lookup lives in the existing metadata module: an empty content cache
returns immediately, and populated caches have already loaded that module during
normalization, so membership actions never fetch a new lookup chunk.


## Optional shared viewing history

The [history opt-in](pwa-self-hosted.md#recently-viewed-synchronization) uses typed
provider IDs captured by the confirmed playback writer. SQLite row IDs remain
local. Received history without a native catalog row has a null row ID; collection
actions resolve a typed provider identity instead of treating its provider ID as
a SQLite row ID. Display-only keys never become native favorite targets.
Native favorite lookups retain the received TMDB/year selector.
An unresolved native lookup rejects the favorite action, preserving its unsaved UI state.
Both data-source and global/Dashboard consumers read the sidecar overlay;
remove/batch/current-tab clear use that same path on Electron and PWA. Series
history keeps the existing parent-series row. Remote progress does not create it.
Known catalog identity conflicts and parental locks remain enforced when resolving
received entries; history metadata never supplies playback URLs.
An incompatible archived row does not prevent an identity-aware catalog lookup.
A replacement must confirm the received identity; missing, sparse or conflicting
matches retain the conflict, and explicit snapshot rejection remains enforced.
The data source's
`supportsPortableHistory(playlistId)` permits confirmed provider-only starts on
verified history sources, including native playback without a SQLite content row.
Ordinary native sources still require that row; metadata backfill remains row-only.
The series detail menu can hide portable history without a native catalog row,
using the typed provider ID and the same source/profile ownership fence.
The active recent-items cache reloads on shared-history invalidation, keeping an
open series menu's Hide action current. A superseded or failed read is caught inside
the request, so later menu reads remain subscribed even after a source switch.
Refused clear/remove operations likewise keep their per-request error boundary,
so a later explicit edit can still run.
Reloads discard retired source/profile
results, and the store removes its listener when destroyed.
Both active-store and late-confirmation writers recheck source ownership after
asynchronous lookups. Shared native Dashboard rows retain TMDB, year and original
title hints. Cold PWA history reuses the favorites typed-catalog loader and
rechecks history and locks before publication; membership writes remain cache-only.
PWA cache lookups honor the existing `excludeLocked` collection flag, filtering
candidate duplicates before identity selection and withholding unknown category
ownership. Default lookups remain unfiltered for the PIN guard.

History uses the existing uncapped native archive read through the data source
before applying sidecar removals and the final 100-row browsing limit. Locked
collections read all native categories and filter only locked ones, preserving
hidden-but-unlocked history. Unknown category ownership stays withheld; a
full import preview retains the complete archive. Sparse received rows keep
saved TMDB/year hints and title; unconfirmed catalog presentation cannot replace
that protected snapshot. Fully confirming rows may refresh its presentation.

The shared-history browsing cap also counts eligible rows after lock and identity
filtering. Locked newer entries cannot hide older unlocked ones. PWA hydration
checks every represented content kind before projection; tombstones are applied
to the complete local archive even when 100 eligible shared rows are already found.

History projections, explicit-import previews and backup overlays normalize
legacy SQLite UTC timestamps through the shared date normalizer before comparing
them with ISO timestamps. The merged browsing cap therefore preserves genuinely
newer archived entries outside UTC; local Stalker archive/import uses the same rule.
