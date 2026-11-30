# IPTVnator TV prototype

The TV client is a separate Preact 10 application (`apps/tv`), with feature,
UI, data-access and pure contracts under `libs/tv`. It does not load the Angular
renderer, Electron bridge, Node runtime or another player engine.
The approved target is LG OLED55BX9LB, firmware 04.64.00, webOS 5.x / Chromium 68.
Samsung Tizen TV uses the same client/build, with a minimum of Tizen 5.5
(2020, Chromium 69). Tizen 5.0 (2019, Chromium 63) is below the build's Chromium
68 floor; see Samsung's [engine table](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html).
The [community device report](../development/tv-tizen-validation.md#community-device-test)
records verified scenarios on a Samsung Q60C with Tizen 9.0 and remaining checks.

## Runtime and ownership

- `tv-feature`: shell, sources/settings forms, cinematic home, catalogs, live
  preview, detail/episode navigation, and selection/request ownership.
- `tv-ui`: poster/hero primitives, directional geometry, stable focus keys and
  platform Back. Pointer movement focuses controls without starting streams.
- `tv-data-access`: provider adapters, backend transport, TV storage, explicit
  direct-access diagnostics and the single native video adapter.
- `tv-util`: provider, source, catalog and playback contracts. A media key is a
  JSON tuple containing source identity, provider, content type and provider ID.
  Episode keys additionally preserve parent and season/episode coordinates.
- Framework-free clients live in their provider domains and are exposed via
  `@iptvnator/portal/xtream/client` and `@iptvnator/portal/stalker/client`.
  Angular imports must continue to use the existing data-access wrappers.

The Vite build targets `chrome68`, emits a single classic deferred IIFE and
relative assets for packaged `file://` launch. Runtime module inspection rejects
Angular, NgRx, RxJS and Electron. TV client lint rejects Node/framework imports
and existing domain/type constraints remain additive.

Vite consumes the scoped paths from `tsconfig.base.json` in descending alias
length, so configured sub-entrypoints resolve before a parent barrel. The
Stalker client uses the shared `stalker-session` sub-entrypoint; `tv:verify-build`
must continue to build this real graph and enforce the browser-only contract.

## Samsung Tizen package

The LG Vite configuration, public manifest and `package` target stay unchanged.
`tv:verify-build` stages `dist/tv-tizen-input` from the same `dist/apps/tv`:
only the Tizen input receives `apps/tv/tizen/config.xml`, with the LG manifest
removed and the shared icon/version retained. Both inputs pass the same classic
script, ES2018 and unsupported-builtin checks; Tizen also checks its XML,
minimum version, icon and exact privilege set. `tv:package-tizen` invokes the
external Tizen CLI using a local `TIZEN_SIGNING_PROFILE`; signing material and
WGT output stay outside Git. The neutral widget ID is
`https://github.com/4gray/iptvnator/tv`, package `IPTVnatorT` and app ID
`IPTVnatorT.TV`; the maintainer may change these before distribution.
Internet permits configured backends/media/artwork; `tv.inputdevice` permits
remote media-key registration. No other platform privilege is requested.
The wildcard access policy permits user-selected HTTP(S) endpoints; it does not
replace backend Origin admission. webOS network-service discovery stays LG-only;
Tizen keeps the existing hostname discovery and manual backend entry.

`libs/tv/util/src/platform.ts` owns detection and key mapping;
`libs/tv/ui/src/platform.ts` owns guarded platform APIs. All navigation layers share Back codes 461 (LG) and
10009 (Samsung). Only six used media keys are registered when the Tizen input
API exists; an unsupported key warns with its static name and does not block
remaining keys. Play/Pause 10252 toggles the native player. No colour actions
are used. Root Back uses Tizen application exit at the same point as LG platform
Back; dialogs, fullscreen and route history retain priority. About identifies
Samsung Tizen TV and reads its installed app ID through the application API.
See [development](../development/tv-development.md#samsung-tizen-tv) and the
[device checklist and results](../development/tv-tizen-validation.md), including
Samsung Store exit-confirmation policy, before claiming device support.

Only staged Tizen HTML loads the device-provided `$WEBAPIS/webapis/webapis.js`
before the deferred application bundle; LG HTML is unchanged. The platform
binding follows the existing video element: active visible playback disables
Samsung's screensaver, while pause, end, error, source removal, app hide/pagehide
and disposal restore protection. Missing AppCommon APIs leave playback alone;
device failures report only a static warning. This uses no additional privilege.
Actual Auto Protection Time behavior remains an unchecked hardware requirement.

## Provider contract

`ProviderClient` implements connection, paged catalogs/categories, metadata,
episodes, EPG and fresh playback resolution. Transport is explicitly configured
by the user; it never silently falls back from backend to direct access.

The backend's existing `provider-targets`, `xtream`, `stalker` and `parse` routes
retain URL admission, redirect, host-guard and MAG-header policies. Backend URL
and optional access token are configured on the TV. Packaged app deployments
must allow their actual Origin in the backend's `CLIENT_URL` setting. A backend
is an explicit credential destination; use one you control. No API response,
credential, portal URL or resolved stream URL is logged by the TV application.

The TV client allows 310 seconds for an M3U `parse` response, including the
backend download, parsing and response transfer. Target registration and portal
requests use 35 seconds. The accompanying Docker proxy allows 300 seconds to
receive the backend's response after a playlist request. The TV transport opts
into playlist heartbeats when its backend is hosted through Cloudflare.

Xtream retains URL normalization, account status, complete VOD stream-ID and
extension or explicit HTTP(S) direct-address candidates, Unicode/base64 EPG and
panel timezone conversion. Direct addresses from loaded details, catalog rows or
fresh detail responses are used without constructing a provider path. EPG
normalization is extracted from `XtreamApiService`, whose existing API remains
available. Provider stream paths retain source/type identity; local row IDs are
never sent as Xtream IDs.

Stalker uses the existing authentication implementation with a narrow transport
interface, observed full/simple endpoint classification, persisted idempotent
tokens, one shared repair attempt, MAG profile/identity rules and watchdog.
Before a full portal's Live `create_link`, TV awaits a best-effort
`watchdog/get_events` with `event_active_id=0`, `cur_play_type=0`, and `init=1`
for a new authenticated session. Later Live resolutions and the 25-second
keepalive send `init=0`. Concurrent Live resolutions share preparation;
authentication repair resets initialization, and disposal stops the timer.
Simple portals and VOD/Series do not start this Live lifecycle. This matches
Stalkinator's provider-compatibility behavior; native LG acceptance and the
remaining first-launch failure are recorded in
[the investigation](../development/tv-live-playback-investigation.md).
Editing a source preserves unchanged MAC bytes; only a new or explicitly edited
MAC is normalized. Manual source saves preserve serial/device/signature bytes,
including leading/trailing spaces, just like phone and library imports.
Catalog titles choose the first nonblank original name,
name or title supplied by the portal.
Device IDs/signatures are explicit source fields, never generated or bound
silently. Regular, embedded VOD and lazy Ministra series use the existing series
adapters; the latter no longer imports an Angular utility just for its flag
predicate. Lazy playback retains original file IDs, parent and season coordinates.
Relative commands, file lookup and static/temporary link flags retain provider
semantics. Bulk provider EPG falls back to short EPG independently of playback.

M3U URL imports use the existing backend parser and shared VOD detection.
Groups and recognized standalone VOD are exposed. Standalone episode URLs do
not acquire an invented series hierarchy. XMLTV and DRM are excluded.

## Backend discovery and phone setup

Sources and Settings verify the backend identity (`/tv/connection`, protocol 1)
and its authorized API check before displaying Connected. Saved addresses are
checked on launch and every 30 seconds while visible. Editing either address or
token invalidates the indicator and cancels stale checks. This TV package needs
the matching backend version; older backends without these routes must be updated.

With no saved address, the TV reads its current network through the read-only
webOS connection-manager service. Discovery probes only `iptvnator.local` and,
when a private IPv4 /24 or smaller subnet is available, that local subnet on
ports 3333, 3335 and 4333 (`/api`). Twelve concurrent requests, 750 ms per probe
and a 55-second search deadline bound the work. Discovery sends no credentials.
A single unprotected match is checked and saved automatically; multiple matches
require selection and protected servers require their access token. Other
subnets, IPv6, unavailable platform APIs, custom ports and failed searches keep
manual entry available. This is bounded HTTP discovery, not universal mDNS/SSDP.

The 30-second backend check updates connection status independently. Failed
provider initialization and initial catalog/detail loads retry after 2, 5, 10
and 30 seconds, then stop with a manual recovery action. Retries pause while
hidden, offline or in a playback session. Network/app return reinitializes an
idle provider; it never automatically replaces an existing media session.
Manual retry, a changed source/backend or network/app return resets the budget;
a healthy minute also resets it. Failed appended pages retain their loaded rows
and explicit Retry loading action. Reconnection recreates provider transport
and reloads the current view. Missing backend target registrations are renewed
once after a backend 404; upstream errors do not trigger target renewal.
Transport requests have a 35-second deadline and refuse redirects.

Sources and Settings offer the selected home server's shared library when its
public instance endpoint verifies compatibility. The capability probe sends no
token. Use this server's sources explicitly connects with the selected backend
token; it never silently changes the source library. Separate library URLs and
tokens remain available for companion deployments. Error notices own their
recovery action: saving settings/favorites/progress does not reconnect providers.

`apps/tv-setup` owns the lightweight phone form. The web backend builds and ships
its HTML/JS/CSS as assets and mounts the session API in
`apps/web-backend/src/app/tv-setup`. A TV creates a five-minute session after
backend authorization. Separate random capabilities authorize the TV and phone;
the QR carries only the phone capability in a URL fragment, removed from the
address bar after loading. No global backend token is sent to the phone.
Session creation is rate-limited; at most 32 sessions exist in backend memory.
The public setup HTML, JS and CSS share a 60-request/minute in-memory budget
per direct network peer (IPv6 grouped by /56); excess requests receive HTTP 429
with Retry-After. Forwarded client-address headers do not change this identity;
clients behind one reverse proxy share its budget. Discovery and active pairing
polling keep their separate behavior.
Restart, expiry, rejection or cancellation discards pending credentials.
Use a trusted local backend/network, or HTTPS when deployed beyond it.

The phone accepts M3U URLs, Xtream accounts and Stalker/MAG identities. It sends
one narrowed source draft; the TV shows its name, provider and hostname for
confirmation. Existing Stalker identity/password bytes are preserved. Only a
committed TV IndexedDB write produces a Saved receipt. Failed writes remain
retryable, and a stable session-derived source ID prevents retry duplicates.
The phone never reads source credentials back. QR transfer is source entry,
not account synchronization, playlist-file upload or a media relay.

Settings uses a fixed category column beside one independently scrolling panel:
Connection (including direct diagnostics), Library & sync, Appearance, Programme
guide, Metadata · TMDB and Your remote. Forms stay mounted while switching
categories, preserving unsaved input. Appearance and programme-guide saves each
patch only their own field in the current snapshot; hidden drafts are never
submitted. An explicit committed phone update refreshes all phone-managed drafts, even
when its values equal the previous snapshot; failed writes retain those drafts.
Connection and library drafts are unaffected by this refresh.
Category, last control and panel scroll positions survive leaving and returning
to Settings within the app session; these navigation hints contain no credentials.
Controls declare stable focus keys in their owning components. Dynamic backend
results have separate keys; inserting them must not renumber or reuse keys of
existing controls.
Right/OK enters the category's last available control, Left returns to its category
except while editing text, and Back returns to categories before leaving Settings.
Moving focus onto a text field keeps the on-screen keyboard closed. OK or a click
starts editing, and clicking inside existing text preserves the pointer's caret
position. Typing on a physical keyboard starts editing directly. Once editing,
the field keeps its native caret and Backspace behavior. An invalid submission
lets the browser focus the first invalid field and show its validation message.
Native selects keep Up/Down for their choices.
Within a panel, Up/Down follow visible enabled controls instead of crossing into
categories; Right leaves a select for the next control (including Save), while
OK toggles a checkbox without submitting its form. Closed-disclosure fields are
excluded from entry and restoration. At a panel control boundary, Up/Down can
scroll the remaining explanatory content without changing category.
Phone setup is a compact action available above every category; an open QR session
owns modal directional and Tab focus. A viewport backdrop blocks background
pointer access, and a focus guard rejects programmatic focus outside the dialog.
Restoration ignores disabled controls and restores each category's saved scroll
when its panel becomes visible. Its cancellation and committed-write rules remain
unchanged. Panel layout uses Chromium-68-compatible flex and explicit dimensions.

Settings > About shows the shared TV package version and publisher from `appinfo.json`,
the workspace release, license and project address from package metadata,
and the build's Git revision, local-change indicator and UTC build time. Vite
injects these values; the TV runtime never invokes Git or fetches build metadata.
Samsung reads the installed application ID from its platform API; other runtimes
use the build manifest ID. The build cache includes revision and worktree-wide
local-change identity, including shared dependencies, so a cached artifact does not claim a different
revision. Source archives without Git show revision as
unavailable. Device information is limited to platform, browser engine, viewport
and system language; credentials and source URLs are not part of About. A static
panel accepts Right/OK focus, Up/Down scrolling and Left/Back to categories.

Settings has its own purpose-bound QR session for layout, EPG and TMDB
preferences. The phone receives only nonsecret defaults and a has-key flag.
An empty key field preserves the saved key; a replacement is visible only to
the TV capability and never echoed in the review. The TV validates the narrow
settings draft, requires a key when enabling metadata, and commits it atomically
without changing sources/history. Source and settings sessions cannot exchange
draft types. The same expiry, cancellation and committed-write receipt rules
apply. Navigating away during a write waits for its outcome before acknowledging.

## Optional server source library

Settings can connect independently to the self-hosted `/v1` server-storage API.
The client verifies service, API version, storage mode and instance identity before
sending a saved token or writes. Redirects are refused. A changed instance requires
an explicit reconnect; a failed, aborted or invalid read never replaces the cached
sources. A TV-only refresh that cannot confirm source identity keeps the previous
source list and its contexts together for offline playback. A snapshot becomes visible only after the TV IndexedDB transaction commits.
Startup, visible app return and a 60-second foreground timer refresh sources while
not playing; Settings also exposes manual refresh, status and last successful sync.
This timer is independent of backend health checks and provider reconnection.

M3U URLs, stored file/pasted M3U payloads, Xtream and Stalker sources are supported.
The mapper preserves provider credentials, explicit MAG identity and observed
full/simple mode, but never imports another device's Stalker session token. Existing
TV sessions survive unchanged connection fields. Shared framework-free
`sourceIdentity` matches accounts using the same rules as PWA migration. A matching
local source retains its TV media ID and an original configuration copy; new entries
have an instance/playlist-scoped ID plus the original server playlist ID.
If an existing server row changes provider account (provider/URL, Xtream username
or Stalker MAC), TV allocates a fresh media ID and clears its old detail/navigation.
Old favorites/history/positions remain under the old identity, never sent through
the replacement account; a linked original local source is restored. Metadata,
password refreshes and stored-file M3U content updates retain the media identity.

The server controls linked source configuration. Edit/delete happen in the PWA;
refresh applies changes and removes missing server entries, retaining local viewing
data and restoring an original local source when one was linked. Disconnect restores
original local configurations and keeps other downloaded sources as local copies.
History, progress and TV preferences stay on the TV.
Source credentials are cached locally just like manually entered TV sources.
Custom header fields are retained for copying; only the existing M3U parser's
User-Agent option is applied here. Native video still cannot attach arbitrary
provider headers, and this change does not add Xtream header handling.

### Shared favorites

Library & sync offers a separate opt-in for favorites when the server advertises
`favorites-v1`. The TV verifies the server instance and source incarnation,
receives current memberships, and then sends queued edits for verified sources.
A source that fails to refresh keeps its own edits queued while healthy sources
can synchronize. An instance change or rejected access stops refresh. Operations and their
optimistic projection commit together in IndexedDB. A conflicting receipt
retires the queued sequence if the server already matches the TV's final choice.
Each queued edit uses the preceding operation's revision while its receipt is
pending, including when a refresh has already seen the server apply it.
Clicks capture their desired membership from the current projection and earlier
pending local clicks. Server refreshes cannot invert that intention. Identity
preparation is ordered per provider address; unrelated addresses remain independent.
Xtream IDs with leading zeros share the same pending projection and edit queue.
Retries join that order and retain their source and consent guards. Pending
clicks from a retired source incarnation cannot affect a new selection’s desired
membership.
That check includes the selection’s captured edit scope, even when a stale
card is clicked after the replacement context has already arrived.
Divergent edits pause for an explicit choice in Library & sync, retaining
the unsent Xtream sequence for local replay. Confirming the TV choice retains
that sequence locally until the fresh operation settles. This includes
two Xtream saves with contradictory identity hints at the same provider ID.
Confirming the TV choice sends a fresh operation against the received server
revision.
For a confirmed Xtream removal, the operation uses the current server identity
while its local replay retains the originally selected title.
Disconnecting or changing consent ends the old scope. The TV retains the selected
item for an unsent edit independently
of the server's projection. Disconnect restores those edits and drops the shared
projection. Choosing **This TV only** during server verification cancels
the pending enable and its confirmed upload. Turning sharing off restores the local archive and
applies unsent Xtream edits in order, even when successive edits use the same
provider ID for different titles. Removing a TV-only
favorite requires no server connection, including on a linked source.
Replacing a stored M3U payload retires its favorite context and applies its
unsent manual edits to the local archive in the same update.
Catalog and favorite selections keep the source incarnation from when they
were opened. An old selection cannot edit a replacement source, even when the
account configuration matches. Bulk upload keeps archived favorites with a known
retired incarnation local, even if the archive was reopened for viewing.
Archived and shared membership remain separate when the new source reuses a
provider ID. An archived favorite with a verified retired incarnation cannot
resolve playback through its replacement. Removing that archive card changes
only the local archive.
Shared Stalker removals hide matching local cards by their typed provider
reference, including archives saved before verification of the current source.
URL-based M3U removal and replay are scoped to the verified incarnation. Replayed
saves stamp the queued address's incarnation on the matching archive copy or
the newly saved entry. Disconnecting preserves that
scope for archive edits and allows playback through the local source.
Retiring or replacing a verified source incarnation recreates its provider and invalidates
catalog/Home caches. First verification keeps current playback; each completed
connection has a new catalog generation so cached rows cannot survive replacement.
Verification after retirement also reloads rows fetched during the unverified interval.
A confirmed replacement drops shared projections from older incarnations after
restoring unsent manual edits to the local archive.
Archived viewing aliases capture that edit scope separately from their original
checkpoint identity. Reopening a private archive captures the current source;
an already open selection retains its original scope.
Offline edits require a previously verified context. An access refusal survives
restart and disables offline edits and queued conflict choices until the app
verifies the instance and gets a valid authenticated source context again.
Both requests must start after the latest refusal.
Both conflict choices verify the instance and obtain a fresh authenticated source
context before changing the outbox. Cached revisions cannot discard unresolved
edits after refusal, replacement or an unverified connection.

Enabling sharing can import TV favorites with explicit confirmation. Previously
recorded server choices are preserved. Import skips any favorite removed from the
TV while the server list is loading. Episodes and favorites on unlinked sources
stay local. M3U URL sources use the provider parser to match exact URL hashes.
Delivery leaves a failed source queued and continues with other verified sources;
access refusal, instance replacement and cancellation stop the whole pass.
Sources retired before membership lookup or during delivery count as unrefreshed; status asks for
a library-source refresh instead of reporting a successful synchronization.
This includes linked sources replaced while an earlier source lookup is pending.
URL-valued display fields stay out of shared favorite snapshots. Invalid
category IDs are omitted while valid identity hints are kept.
Bulk import prepares references before writing the outbox in one update. The
update indexes the current archive and reuses one private copy of the outbox.
Membership refresh and delivery finish before loading provider playlists for
display. A new edit can start delivery during that load. Background refreshes
hydrate cold URL playlists sequentially, bounding in-flight download and hashing
work without holding membership delivery. Removed or disconnected sources are skipped.
Each favorites playlist download has a 35-second deadline so later sources can
refresh even when an earlier playlist stalls. Source activation keeps its longer
download budget.
Membership polls keep an active hydration batch running and coalesce waiting
batches to the latest one. A waiting manual refresh retains its reload request.
Hydration queues before delivery releases its lane, so a follow-up edit cannot
drop an explicit playlist reload.
Accepting a manual refresh also retires older in-flight M3U cache and availability
writes; an obsolete response cannot offer removal before the forced read finishes.
Each deferred source captures its generation when queued, including sources
waiting behind the current download, so they cannot adopt the newer generation.
Playback and disconnection cancel pending work. Consent and connection changes
retire the hydration scope; retired results cannot merge into a replacement.
Completed availability updates use the latest successful membership summary,
so slow batches cannot leave status blank or overwrite a newer sync failure.
Delivery errors publish immediately even while an older playlist batch is pending.
Received memberships still hydrate after an unrelated delivery failure, without
replacing its error status with a successful availability summary.
Unknown M3U availability displays “Loading favorites” until a lookup completes.
Background refreshes reuse up to eight URL indexes for five minutes. Scanning
more sources downloads the overflow without evicting the active indexes.
URL index keys include the verified server, library source and source incarnation;
recreating a playlist at the same URL cannot reuse its retired availability.
A manual refresh or an explicit channel save reloads the playlist and retires
in-flight cache and availability writes
before queueing its intent. A deferred lookup can update availability only in
the generation it started in. A successful lookup can still update availability
after a newer membership ACK without reverting that ACK or resurrecting a removal.
That lookup updates availability only for hashes its original member list checked;
an older tombstone cannot hide a save acknowledged during the lookup.
An explicit save from the exact URL selection clears an older missing result
immediately, including offline; importing the archive alone does not. A later
successful playlist read can confirm that the URL is missing again.
Library & sync offers removal after a successful playlist read confirms the
favorite URL hash is missing. The last successful lookup stays in effect
through a failed or truncated playlist refresh. A row without a stream URL
invalidates the new favorite index. A queued removal also applies to an archived
copy if the TV switches back to local mode before delivery.
Failed refresh status counts only previously confirmed missing hashes; cached
playable favorites stay available while the source error is reported separately.
A confirmed missing hash hides exact archived URL copies while shared mode is
active; the archive remains available after switching back to TV-only mode.
Shared Stalker snapshots carry no playback commands. The TV confirms one
unambiguous provider row in the current provider session before playback or
episode lookup, including for edits just acknowledged by the server and saved
items resumed after restart. Resuming a shared series episode verifies the
parent and matches the episode against the current provider response. Repairs
to parent presentation match and preserve this typed reference and source
incarnation, including colliding embedded and lazy series IDs. Legacy local
parents retain the mode encoded in their provider row. A repaired provider
session retires commands verified with its earlier token. A repair triggered by
link creation restarts the shared lookup before retrying the command.
A regular Stalker episode resumes by its provider episode ID and number even when
an earlier season changes its displayed slot. Embedded episodes stay scoped to
their single verified parent row. Episode progress scoping and Next use the same
regular episode identity.
Playback allows one session repair, then reports another rejection. Lookups
discard pages and episodes collected across a repair before caching commands,
including when mixed-session rows caused an ambiguity error during the scan.
The repair budget covers catalog, episode, file, watchdog and link requests for
the whole playback attempt.
Joining an already active repair also consumes that budget, including across
later lookup or link calls in the same playback. Failed handshakes consume it too.
Delayed responses use the repair budget captured for the playback, even after
an active handshake has failed and cleared. A completed concurrent repair is
recognized by session generation even when the portal reuses its token.
Successful link replies also recheck that generation before playback.
Selecting an already verified episode preserves its raw object and inherits
the shared source scope from its parent, keeping verification session-bound.
Authentication failures stop
catalog fallbacks, while unsupported catalog endpoints may still use a fresh
bulk exact match after the bounded unfiltered collision check.
Repeated provider identities across pages do not count toward complete catalog
coverage when display fields change. Their valid rows still establish collision
evidence. Regular, lazy and embedded series count as distinct identities.
Both the initial request and its single repaired retry classify HTTP 401/403;
a second rejection stops the lookup without another catalog fallback.
TV and web write the
same typed reference, preferring the catalog row ID. Older stream-ID references
can still be opened or removed from Favorites at their original address. Playback
and the programme guide use the catalog row ID. A guide request that repairs the
session rechecks the alias and skips the previous session's bulk cache and
pending request. Earlier subscribers retry against the repaired session.
This also keeps series episode
progress consistent between Favorites and the catalog. Live playback returns the
hydrated catalog item for History, Recent channels and Previous channel while
retaining the original shared reference for edits. Favorite cards
use the typed reference, including the series mode. A complete title-filtered
lookup can confirm an exact ID after the bounded unfiltered scan checks for
legacy collisions. Matches by stream alias require a complete
global unfiltered scan within 20 pages using the catalog's `genre=*` selector.
Every exact candidate completes that bounded collision scan before opening.
Repeated or invalid-coverage pages do not end the unfiltered collision check:
later pages are still inspected within its bound before a bulk match can open.
An invalid final wire page keeps earlier confirmed exact matches eligible. After
a coverage gap, later exact rows can validate at their requested page offset.
An empty final page cannot close an earlier coverage gap for an alias-only match.
Rows from rejected pages supply collision evidence only; a validated response
must confirm a row before it becomes a playback candidate.
Observed collisions survive incomplete scans and genre or title fallbacks.
That evidence includes conflicting nonempty commands for the same typed row.
Valid rows in an incomplete or partly malformed bulk reply still establish
collision evidence; only a complete bulk reply can supply a playback candidate.
Bulk and saved-genre lookups can
confirm exact IDs, including channels whose live genre is given as `tv_genre_id`.
Radio and TV
memberships stay separate. Older
saved radio items use the same radio identity in Favorites and History. A
station listed through ITV requests its link through ITV when the portal omits
the temporary-link flags. The flagless static shortcut applies to stations
listed by the radio endpoint. A radio catalog with no match or an explicit
unsupported-method response (including upstream HTTP 501) sends the shared
favorite lookup to ITV. TV checks
the exact ID and an explicit radio marker. The result retains
its radio identity and uses ITV for link creation. After
a shared channel fails to open from Home or Favorites, it can be removed
directly from the error message.
Embedded series stay local if they have no valid episode numbers or more than
2,000. Settings shows unresolved conflicts by their saved title or typed
reference. Shared Xtream playback checks provider IDs and identity metadata
before selecting a playable row. A shared live favorite checks the current
catalog when opened. Sparse movie and series details also check the catalog for conflicting
identity metadata. Catalog identity can confirm complete details without
supplying its own playback fields. A single typed catalog row and fresh details
can confirm complementary fields of the saved identity. Complete verified
details take priority over a sparse playable row that cannot confirm their
identity. A playable catalog candidate carries its own
identity confirmation; sparse duplicates cannot bypass another row's conflict.
When saved hints match several playable rows, contradictory candidate identities
remain ambiguous rather than choosing by catalog order.
Live and series catalog checks also compare matching rows with one another.
Year-only fresh details still check the catalog; a year cannot distinguish two
contradictory same-ID titles.
Catalog fallbacks also compare validated fresh detail hints with catalog rows;
a sparse saved snapshot cannot hide disagreement between those endpoints.
An ambiguous same-ID movie catalog cannot confirm playback, even when one row
matches the saved year and the conflicting row lacks a TMDB ID.
With a saved TMDB ID, an independently matching catalog row can supply its own
direct URL if the other title does not advertise that URL.
When details are unavailable or refer to another stream, a matching row can
use the provider stream URL if competing rows supply their own direct URLs.
Empty details and replies without identity or a playable URL count as unavailable.
TV checks that each candidate yields a playable URL before ranking it and
compares the resulting URLs across titles, regardless of how they were supplied.
When available, a playable row confirming the fresh detail identity takes
priority over a sparse row, regardless of catalog order.
Live checks every same-ID row for conflicts. TV-only and shared movies with contradictory identity hints
remain distinct in Favorites even if they share a numeric provider ID. An
identity conflict also gives the replacement its own viewing key while retaining
the original movie's progress. Provider IDs and shared membership keys stay stable.
A verified detail response can tie the catalog and detail years to the same
stream and TMDB ID. The existing favorite stays selected and edits retain its
saved year when that response confirms both years.
This also applies to a year-only favorite when the details supply a TMDB ID
and confirm both years for the selected stream.
When identity metadata becomes sparse, a uniquely compatible saved key retains
the replacement's progress. Conflicting saved identities do not establish an alias,
including parent identities saved under other episode coordinates. Replacement
keys include the source incarnation; unresolved keys cannot overwrite a saved
identity after metadata enrichment. Catalog selections capture the verified
incarnation before choosing progress keys. Private archive keys stay local;
portable imports resolve progress again against their receiving incarnation.
Archive checkpoints preserve their original incarnation after the archive entry is removed.
Replaying a disconnected archive records its captured incarnation even when the
older checkpoint predates library verification. Stalker hydration retains that
capture, and episode checkpoints record it on the parent series. Compatible
Stalker catalog replays keep a previously verified parent scope after disconnect.
Scoped keys recheck enriched identity metadata before selecting or writing
progress. Movie playback, watch and reset actions await missing provider details
before committing a borrowed key; playback retains the revision captured at intent.
A failed or unconfirmed lookup leaves a borrowed movie key read-only for playback,
watch and reset actions. Explicit identified archives and unowned first playback
keep their existing offline and optional-metadata behavior.
Compatible movie and episode checkpoints retain previously known title or parent
identity hints when the current catalog is sparse, without adding shared-playback markers.
An unverified `null` incarnation stays unknown for viewing matches, so first
verification keeps compatible local resume progress. Captured edit scopes still
compare `null` strictly; distinct verified incarnations remain isolated.
Playback, watch and reset reject a captured retired source before resolution and
recheck it after asynchronous work, including inside serialized watch/reset writes.
An open detail also uses the incarnation captured for favorite edits when it
borrows a checkpoint written before source verification.
A checkpoint's known incarnation also fences
an unverified selection borrowing its key. New playback uses a separate key across
Stalker, M3U and Xtream replacements; compatible writes retain known provenance.
Episode parent repair preserves a known incarnation when the candidate is still
unverified (`null` or absent), keeping a replacement from borrowing its checkpoint.
Compatible movie writes preserve that known incarnation too, including replay to
the original checkpoint key while its current source is unverified.
Successful playback also binds a legacy checkpoint to the verified source
captured when its favorite was selected.
Watch-state writes re-scope the selected key inside the serialized update. A key
claimed by another identity while the action waited is rejected; Retry resolves
the replacement key and preserves the original owner's checkpoint.
Fresh movie details validate provider IDs and all identity evidence even for
ordinary catalog selections, before a borrowed progress key becomes writable.
Selected catalog and cached hints remain binding across incoming details. A new
catalog selection can establish a replacement identity; a contradictory details
response cannot redefine the selected title or its shared snapshot.
Saved selections also retain identity learned from their opened details, so a
stale catalog row cannot override a contradictory subsequent detail response.
Cached ordinary movie details receive the same validation before playback.
Identity hints choose the first valid provider alias; an empty or zero placeholder
cannot hide a valid TMDB ID or release date supplied in another alias.
Saved shared hints use the same normalization: zero IDs and zero years are missing
metadata rather than confirmed identity. Positive zero-padded IDs canonicalize
to their decimal representation before identity comparisons, including episode
streams with missing episode numbers. The saved checkpoint keeps its key.
Zero years, including `0000-00-00`, are excluded from display-year fallbacks.
Shared identity retains valid historical years in TV, Electron and PWA.
Viewing source provenance is captured for linked sources in both shared and
TV-only mode. On a TV-only library refresh, verified source contexts publish with
the source list, including when reconnecting through a different library URL
returns to TV-only mode. That refresh does not read membership or send edits.
If a previously verified instance stops advertising favorites support, TV
keeps the last checked source list and its contexts until verification succeeds.
A fresh unverified catalog selection cannot borrow a checkpoint
from a retired verified source; explicit archive aliases retain their own keys.
Archive removal also requires an unambiguous identity match.
Membership compares content hints within the separately verified source scope.
Sparse shared edits preserve known identity hints and cannot choose between
contradictory local and shared titles at the same provider ID. Imports count a
conflicting local title as kept local even if an earlier item in that import
already queued membership for the same provider ID.
An ambiguous TV-only movie save also requires fresh provider proof before any
archive edit. Unresolved selections leave the existing entries unchanged rather
than adding another unverified copy. This does not gate unowned first playback.
Removing a movie from a sparse catalog selection first confirms every known
identity hint against current provider details. An explicit saved selection with
those hints can still be removed offline. A conflicting or unconfirmed lookup
retains both the local archive and shared membership and offers a retry.
Unavailable optional details do not block complete archived playback fields.
First-time playback with complete catalog fields also skips optional detail
lookups; the extra identity lookup is reserved for possible saved-key reuse.
Ordinary Xtream series browsing tolerates differing catalog and detail release
years while still checking the provider and TMDB identifiers.
The catalog year stays part of the episode's parent identity when available,
preserving older local checkpoints, while detail dates stay visible in the UI.
A TV-only series favorite can tolerate a conflicting detail year when its
catalog identity is confirmed again. First-time movie playback accepts the
details' playback fields when the provider and TMDB IDs confirm the same movie,
including ordinary selections from library-linked sources.
For a catalog row without a TMDB ID, the detail response can confirm the
selected stream through `movie_data` or a top-level stream ID. Its supplied
TMDB IDs must agree. Alternative dates in that response can coexist when one
matches the explicit catalog year or the catalog supplies no year.
A TV-only saved movie can keep a different detail year when fresh details
confirm its saved identity and the archived catalog row has the same TMDB ID.
The response has to confirm the saved stream and TMDB ID. A saved year
confirmed in any part of that response takes precedence over alternate dates.
TV retains all valid release-date fields within each verified detail object
when checking the saved year and the dates of playable catalog rows.
If a favorite was saved with a year before the details supplied a TMDB ID,
the current catalog must also corroborate the saved movie on reopening.
When verified details lack playback fields, a complete catalog row can supply
the stream if it has the same provider and TMDB IDs and a confirmed date.
The same rule applies to a complete archived row when provider requests fail.
If the catalog omits a TMDB ID, a complete TV-only archive can still supply
the format when verified details confirm its stream and dates and the current
catalog supplies no contradictory evidence.
Movie catalog date aliases remain display hints, including on sources linked
to a library. A valid `release_year` takes precedence over `year`, even when
it holds a full date. New shared snapshots can use an explicit numeric year
or the year from verified details. A saved movie without a TMDB ID can play from
fresh details that confirm its known year after the typed catalog is checked.
The catalog still supplies evidence of explicit year or TMDB conflicts.
Resumed shared Xtream episodes verify the parent and match current episode
coordinates before using the provider's current stream ID. Episode lookups
require confirmation of known parent hints; matching the series
ID alone does not verify a saved shared episode. Checkpoints retain the verified
current episode stream ID under the original progress key, so subsequent resumes
can prefer that exact stream when coordinates collide. Catalog, Home and
episode lists receive their viewing keys before watch actions run. An episode
whose stream ID changes keeps its compatible saved progress key and successor
only when the current parent confirms the saved Xtream identity hints.
Different episode coordinates sharing one stream ID keep distinct rows and keys,
including when the parent has no display title.
Typed compatible parent identity survives a changed private parent key, including
episodes whose coordinates are not yet known.
Ambiguous coordinates cannot borrow another stream's key. An exact surviving
stream keeps its own progress even if a removed duplicate was watched later.
Resuming also prefers a unique exact stream ID before an unambiguous coordinate match.
An original progress key cannot override the checkpoint's verified current stream ID.
An open selection rechecks a borrowed episode key after an exact stream gains
its own checkpoint. A watch edit on a compatible pre-verification checkpoint
records the verified incarnation while preserving its saved playback metadata.
Checkpoint ownership also selects the matching stream before its former key.
Coordinate fallback cannot borrow a different stream if either the saved or
current coordinates are known to be ambiguous.
Ordinary Xtream episodes can also use a viewing-key alias already proven by
checkpoint scoping, after exact-stream matching and the ambiguity checks.
An exact stream can resume with unknown episode numbering; coordinate fallbacks
require a valid episode number and never guess a different stream from missing data.
Unknown numbering still checks key ownership and conflicting parent identities.
The receiving client
indexes saved episode coordinates once per data revision, preserving the archive.
Historical episodes without parent snapshots keep their key when source, parent,
provider stream and known coordinates still match; parent repair is additive.
Local Stalker series IDs that cannot be shared retain private typed viewing keys;
an unrelated provider's index never applies shared wire validation to that archive.
Parent snapshots retain normalized identity hints before trimming detail payloads.
Those hints stay provider metadata and do not opt ordinary episodes into shared playback.
Home memoizes its recovered parent for the current history, catalog and favorite
selection so metadata completion cannot restart enrichment on every render.
Empty Home results also keep a stable reference while a new route loads.
An archived TV favorite keeps its saved detail and can be removed when Xtream
reuses that ID. Details verified during the current provider session can cover a
temporary lookup failure if fresh data shows no identity conflict. Once a movie
ID has conflicting evidence, playback requires fresh proof for that provider
session, even on a subsequent outage.
An unconfirmed movie refresh retains the previously verified details for playback.
Positive catalog identity metadata can verify complete movie details for that
cache; a same-ID row without identity metadata cannot.
Fresh movie details and a confirming current catalog take precedence over the
older browse cache. A verified detail year can also confirm a saved series when
its current catalog rows identify the same series and contain no conflict.
Fresh conflicting series details revoke the previous
payload's verification, including for selections that still retain that object.
Episode proof follows the current parent response, including across different
selections of that parent. A late older request cannot restore proof after a
newer response for the same canonical ID. Refreshing another series retains its
own proof.
Zero or blank detail stream IDs are missing evidence; conflicting positive IDs
still invalidate the response before any fallback source can play.
Parent repair uses the same
pure identity rules for catalog rows and persisted hints, and retains saved hints
when fresh rows lack them, before requesting series details. TV-only
copies can also use complete saved playback fields. When browsing a reused ID,
remove the unavailable shared favorite
before adding the replacement.

Copy to server is an explicit per-source action. It re-reads the library, keeps an
existing provider account unchanged and creates missing records with stable IDs and
`If-None-Match: *`. A conflicting ID or failed write is visible; a retry after a lost
response cannot overwrite a server record. Concurrent independent uploads of the
same account with different IDs are not globally deduplicated by the server API.
No automatic source writes or server deletions occur. Malformed/unsupported documents
fail the refresh as a whole, preserving the previous cache rather than silently
losing entries. Full file M3U payloads are fetched only for sources without a URL.

The optional [TV companion container](../../docker/tv/README.md) can provide TV APIs
and a narrowly configured gateway to an existing PWA library without touching its
service or database. The existing server remains authoritative; the gateway does not
create a second shared database. Electron still does not activate server storage.

## Playback and local data

TV source, catalog, season and settings choices use the shared `TvSelect`.
Its large list owns directional and Tab focus; moving focus does not select.
OK or a pointer click commits, while platform Back cancels and restores the
trigger. Lists with more than twelve choices offer a text filter. Dialogs use
`TvDialog` outside scrolling content so settings navigation cannot capture their
keys. Long detail descriptions expose a full-text dialog whose scroll region
accepts Up/Down; closing it restores the description action.

One `HTMLVideoElement` exists for preview and fullscreen. Focus movement never
switches streams. First OK starts live preview; repeated OK opens fullscreen.
Fullscreen Back restores the opening control, and detail Back restores item
identity and catalog page. Controls appear on demand; remote media keys and
native VOD seeking use the same adapter. In fullscreen, Space and clicking
the picture toggle playback or restart an ended title. The seek slider keeps
its arrow keys, and an open dialog keeps its own Space activation.
Delayed channel-list focus restoration does not move focus away from a dialog
button while its native keyboard or pointer activation is held.
Failed fullscreen stream re-resolution retains the player surface and recovery
controls. Source changes clear source-owned route filters and Back history;
stale details return Home. Detail and playback requests reject another source's
media, and provider readiness is scoped to its source/backend identity before
passive connection effects run.

Live opens a large category list in its left pane. OK enters the selected
category; its header button or Back within the Live panes returns to categories.
Back from categories leaves Live; catalog-origin fullscreen Back first returns to preview.
Re-entering the same category restores the channel identity and scroll window;
choosing another category starts at its first channel. Category browsing never
starts or replaces playback. Source changes reset this local browse state.
Manual source selection in Movies, Series, Search and Live retains the section
and source-picker focus, while clearing the old category, query and page. An open
source-bound detail/person screen returns to its movie or series catalog. Old
provider requests lose publication rights; changing sources never starts playback.
This also applies when a server-library refresh removes the active source while
Live remains open: category, query and retained focus/scroll are cleared before
browsing the replacement source.
Category rows use the same bounded 20-row window as channels, including distant
focus restoration; the All channels row remains available without provider groups.

Live owns a viewport-height flex/grid frame rather than the outer page scroll.
Its two independent scrollers are the category/channel list and programme guide.
Both reserve a scrollbar with `overflow-y: scroll`, supported on Chromium 68;
changing EPG content cannot resize or move the preview. The guide is a named,
focusable region: Up/Down scroll its contents, Up at the beginning exits, and
Left/Right use spatial navigation. Preview and channel actions remain fixed.

Live fullscreen offers Channels, Programme and TV Guide controls. With controls hidden,
Left opens the channel drawer directly; pointer users select Channels. The drawer
starts in the playing category and focuses the playing item. A playing item beyond
loaded provider pages appears once as a pinned row rather than crawling the catalog.
An older progress warning leaves this shortcut available once the control timer
expires. If a warning action has focus, Left navigates within the controls.
Category browsing and focus never change playback; OK resolves a selected channel.
The same native video element remains mounted. The fullscreen information and
single-channel EPG header name their exact source. Go to playlist reveals the
playing channel's source catalog and existing preview without reloading video;
Back returns to fullscreen, including after category browsing. Modal Back still
closes its owning overlay or picker first. Back closes the overlay before
leaving fullscreen; the category header changes groups within the drawer.
The fullscreen transition clears the old overlay before the preview controls
can open another, so the guide can reopen as soon as the preview appears.
The shared browse state retains loaded pages and scroll positions across surfaces.
Closing an overlay cancels its queued opening focus. Deferred return focus only
applies while that overlay is closed and the viewer has not focused another control.
Channel-list focus belongs to a visible channel pane; other dialogs, fullscreen
controls and later views keep their focus.

Home's Recent channels rail derives up to twelve unique Live entries from the
existing confirmed history, newest first, retaining exact source/provider/media
keys (including Stalker's separate Live and radio prefixes) and excluding unavailable sources.
Replacement channels validate their catalog identity through `viewingBaseId`
while retaining their private viewing key. Recents and Previous exclude known
retired source incarnations even if the account and catalog ID were reused.
Focus only browses; OK activates the exact saved source and resolves a fresh link.
Back returns to the opening Home card. Reload restores recents without starting
video; the history cap, favorites and VOD positions keep their existing storage.

Fullscreen Live exposes Previous channel after two distinct channels have played
in the current session. Only a native `playing` event for the current loaded,
ready, unpaused stream advances the pair. Repeated confirmation, failed resolution
or native start, and obsolete events do not replace it. A new confirmation keeps
the latest valid distinct channel when a source change invalidates a candidate.
Each switch activates the saved source and resolves a fresh link. A cross-source
switch may stop video while connecting. Removed or changed source/account connections invalidate the
corresponding candidate. The pair is session-only: history is not treated as a
current playing channel after launch. Pending Previous can be canceled with Back;
the visible Back and Go to playlist controls also retire it before leaving fullscreen.
A failed switch offers Retry previous channel until the viewer leaves fullscreen
or chooses another action. The source activation uses the result of the current
connection attempt even when a progress-save error is already visible. A failed
progress write retains its own retry when the source switch fails as well. A
later checkpoint or manual watch-state save for the same title clears the
warning once it supersedes the failure.
If the warning had focus when it closed, fullscreen returns focus to Play/Pause.
The Up Next card waits while the progress warning is visible. If a warning hides
the focused card, focus moves to Retry saving progress. Recovering a save leaves
the viewer's focus in place when the card or Next episode is available.
The episode ending still focuses Next episode unless the warning owns focus.
Modal Back closes its overlay first. Existing Left/drawer, media and system keys
are unchanged; no Channel +/- hardware support or autoplay is added.

Expand guide in preview and Programme in fullscreen open the single-channel guide.
It shows only supplied dates, with Now, programme details and independent scrolling.
At most 21 programme rows (including a retained selection) and seven date buttons
are mounted. Midnight-spanning programmes belong to their start date. Empty,
disabled and failed guide requests remain separate from playback. The compact
preview remains limited to 12 rows; this change does not extend provider coverage:
Xtream still requests short EPG, Stalker uses its existing bulk/short fallback,
and M3U XMLTV remains excluded.

TV Guide opens the multi-channel grid from Live preview, fullscreen or the drawer.
It keeps the current native video mounted and playing. Its own category/catalog,
schedule requests and selection never mutate playback merely through focus. OK on
any channel/programme focuses Watch live; only that action resolves playback and
opens fullscreen. Fullscreen Back restores the Live TV Guide control after a
grid-initiated switch. Closing the grid or opening its categories cancels any
pending Watch live resolution without stopping the existing channel. Failed
resolution keeps the guide usable. The chosen category is
retained with playback for later drawer entry and retry. Back from the grid's
category list returns to its grid, then Back closes the overlay to its origin.
Programme details retain a selection only while it overlaps the visible time
window; moving to a day without supplied programmes clears the old details.

Rows advance through provider pages as the viewport approaches the end; at most
13 channel rows (12 plus a retained selection) and 65 programme buttons per row
(64 plus a selected dense-schedule item) are mounted. The opening playing channel
stays pinned at the same index, with its catalog duplicate removed. A two-hour
axis supports programme-by-programme Left/Right, time-aligned Up/Down, Now, earlier/
later windows and local-calendar day steps. Programme details retain original
start/end values even when blocks cross midnight or the viewport. Programme
windows outside supplied data display an empty state, not fabricated listings.
This does not add archive/catch-up playback, date-specific provider requests,
XMLTV, or extend Xtream's existing short-guide coverage.

`@iptvnator/shared/epg` is the pure `shared-epg` Nx utility (shared-contracts domain).
Both Angular EPG and TV use its epoch-ms axis projection, half-hour ticks and
render clipping. The Angular module preserves its existing exports and adapters;
`src/timeline.ts` owns implementation and coverage; `src/index.ts` only re-exports.
TV imports no Angular components, services or barrels. Elapsed ticks preserve DST
transitions; day navigation changes the local calendar date.

Grid EPG uses one sequential request lane for the current row window, a 150 ms
viewport debounce, a 10-second per-row abort deadline, and at most 60 cached channel
schedules. Closing, category/source changes and superseding windows cancel owned
requests; late responses cannot publish. The foreground minute tick rechecks only
visible rows, with a five-minute cache age and manual Refresh guide. Refresh keeps
old programmes visible while loading and restores a replaced programme's focus.
Stalker's bulk cache independently deduplicates concurrent callers and expires
on demand after five minutes. Bulk programmes are normalized before checking
current coverage. Invalid, past-only or future-only lists request the short guide
and merge it with valid bulk entries, which win exact start-time collisions.
A failed short request retains a usable bulk schedule.
Cancelling one subscriber leaves the others alive;
the final cancellation and provider disposal abort/fence the shared request.

An overlay owns directional and Tab focus, including hidden page/control exclusion.
Closing restores its opening control. EPG publication is keyed to the selected
channel so an earlier channel's programme cannot flash while its replacement loads.
The TV drawer uses a translucent dark gradient supported by Chromium 68; it does
not depend on backdrop blur, animate full-screen surfaces or capture native video.

Native VOD resume waits for confirmed playback and seek readiness, retries
ignored/rejected assignments at most every 750 ms, and requires a subsequent
media event at the requested position with seeking complete. Metadata alone is
not confirmation on webOS. A 250 ms poll and readiness events handle late
duration/ranges; a 30-second deadline pauses with a recoverable error. Progress
writes are suppressed during restoration and seeking, including pause/leave.
Timeout preserves the previous saved position. Retry playback reads that
position again, including records whose duration was unknown; completed items
still restart. Stop/source replacement cancels the retry timer. Positive timeline
seeks use the same confirmation path; explicit seek-to-zero starts over.
After completion, a confirmed seek clears the end-of-playback marker so the
saved status follows the new position.

Movie/episode labels, progress, resume and continuation use one browser-only
policy matching desktop: rounded playback percentage at or above 90 is watched.
Nonfinite/unknown durations do not imply completion. Confirmed `ended` records
explicit completion even without duration, preserving raw seconds and duration;
subsequent pause/stop checkpoints retain it. Additive optional watched/reset and
revision fields remain in schema-1 progress records. Manual Mark watched,
Mark unwatched, Reset progress and Start over commit before UI publication and retain raw
positions, unrelated history/favorites and unknown snapshot fields. Every manual
action increments the item's revision, fencing old session ticks and save retries.
Playback captures that revision before resolving a stream, so a delayed launch
cannot overwrite a manual action committed while resolution was pending.
Start over uses the normal fresh playback resolver after the reset commits.
Retry start over repeats both steps. Leaving the player or opening another
title retires that retry. A stale watch action cannot recreate viewing records
after its source is deleted. Linked actions capture their source link, provider,
inline M3U payload and library instance at the initiating click. The serialized
write checks that scope again, and Retry retains it after removal, disconnect
or restoration of a local original. A new offline archive action has a new scope.
TV-only saves recheck linked source provenance and current inline playlist URLs
inside the storage update. Removing an existing local archive remains available.
Watch and reset intents, including retries, run in order for the same provider
title even when their metadata lookups finish out of order. Positive Xtream
provider IDs share that queue after decimal normalization; other providers retain
their opaque IDs. A newer action's
verified details update the selection and retire its older pending detail request
while the initiating detail screen remains active. A delayed watch update keeps
its storage write and leaves the next screen's catalog request running.

Series Details focuses a primary Start/Resume/Continue action naming the actual
season/episode. Detail actions stay on one row: play (a movie in progress names
the time it resumes from), Start over while in progress, favorite and a ⋯ menu
with Mark watched/unwatched and Reset progress (for a series, applied to the
episode the primary action names). The progress text beside the bar reads
watched and remaining time from the same position and duration as the bar.
Episodes follow the actions as a horizontal rail with one focus stop per
episode: OK plays, the still shows progress or a watched check, and long
seasons keep only a window of about 24 episodes around the selected one in the
DOM, with spacers that preserve scroll coordinates. Down from the rail reaches
one Episode options button for the selected episode (Up returns to it); its
dialog holds the watch actions and Start over. Starting over captures the
episode's focus for Back or Stop. The player validates
successors against exact source/parent/episode identity in provider-supplied order.
Next episode is available during playback, including season transitions. Near
the end, Up next joins the fullscreen controls in remote navigation. Back
dismisses the card first and returns its focus to the Play/Pause control. The
next Back leaves the player. Settings → Playback controls autoplay and card
visibility independently. Autoplay waits for both the end of playback and the
provider's successor, including when the episode list arrives after playback
ends. Autoplay waits while the app is hidden and cancels a pending stream
resolution on app hide. Returning to the app retries the ended episode's
successor. A replay intent owns playback while identity verification, its
saved-position reset or fresh playback resolution is pending, including retries.
The viewing-action hook owns this pending state with the same request signal.
An in-flight Series details lookup also holds autoplay until its
navigation settles. Committing the autoplay successor preserves its consecutive-episode
count. With autoplay off, the Next episode button receives focus at the end.
Manual Next and autoplay both resolve a fresh link, retain the mounted video
and originating page focus, and cancel pending resolution on Back or a source
change. No IDs or media files are inferred from episode numbers. Missing
parents, failed lookups and unavailable successors retain the current episode,
with retry where appropriate.

Remote Stop (413) cancels pending source actions, tears down the stream and
returns focus to its origin or channel. Back from catalog-origin fullscreen
Live returns to the ongoing preview instead.

Lazy Stalker episodes retain provider movie/season/episode coordinates and use
the shared framework-free episode command resolver before `create_link`.
Their viewing checkpoints and successor lookup also require the provider
episode ID when the playlist reuses the same season and episode number.
An episode ID is never invented as a media-file ID. Old saved TV episodes without
these coordinates refresh their exact parent-scoped episode from the provider;
their persisted identity and progress remain intact. Missing/ambiguous saved
episodes fail visibly rather than selecting another show's file.

Single-line text fields keep Left/Right caret movement and use Up/Down for
spatial focus. Native select controls keep Up/Down for choices and leave with
Left/Right. Disclosure summaries, including explicit MAG identity fields, are
part of the remote focus order. Actual webOS keyboard interaction remains a
physical-device check.

Separate request lanes own catalog/detail, EPG and playback resolution.
Superseding requests abort transport and lose publication rights, even if a
transport later delivers a response. Xtream live favorite playback verifies
fresh rows without replacing the browse catalog. Movies, series, search and live
lists append provider pages near the scroll boundary. A failed append preserves
loaded rows and exposes Retry loading. Repeated or duplicate pages cannot create
an endless request loop. Source/category/query changes cancel the append lane. Returning
from details retains the active query's loaded items, identity and scroll offset.

`VirtualCollection` windows the DOM with measured row geometry and spacer
heights: at most 60 poster cards, 20 channel rows, 30 compact channel cards or
30 episode rows. Favorites and supplied episode arrays use the same scroll
window instead of page buttons.
Deferred row navigation retains its originating focused element. Moving focus
elsewhere cancels that move, so a delayed append cannot steal search focus.
Arrow Left/Right stays in the current grid row when a neighbor exists;
Up/Down moves by logical row and loads the next batch when necessary;
scroll and Magic Remote pointer use the same viewport. Focus never starts a
stream. Resize and restoration are measured against the actual scroller before
pruning rows. Home's editorial rails remain capped previews. Provider APIs that
return whole catalogs/episode arrays still do so; this is not a claim that every
provider supports network pagination. Guide/search work remains debounced.

Movie/series catalogs default to recently added and offer title A–Z or provider
order. The two choices are persisted separately, additively hydrated for older
TV data, and published only after storage commits. Sort is part of the request
identity: changing it aborts an append, resets the scroll/window, and starts the
new order at its first page. Details/Back and relaunch preserve the selected mode.

Stalker sends `sortby=added` (descending on the portal) or `sortby=name` before
server pagination; provider order omits the parameter. Its page cache already
keys all parameters, including sort. This follows the existing Angular Stalker
request and the middleware's [VOD implementation](https://github.com/iptvhakr/stalker_portal/blob/master/server/lib/vod.class.php).
Portals that ignore ordering cannot be globally repaired by sorting one page.
Xtream sorts matching rows before taking a client page and retains one ordered
list of row references per provider instance. Each page uses the latest category
labels and maps only its own rows to media items. The temporary browser storage
key `iptvnator.tv.disableXtreamCatalogOrderCache` set to `1` disables reuse on
reload. Remove the key and reload to enable reuse. Retire the switch within two
TV releases. The framework-free `xtreamCatalogTimestamp` uses the shared epoch
validity policy, accepts provider ISO dates and falls back from missing series
`added` to `last_modified`, with an on-screen explanation. Release year is never
recency.
Missing/invalid dates go last; ties explicitly preserve provider ordinal because
Chromium 68 does not promise stable native sorting. M3U without addition dates
keeps playlist order with a visible explanation; alphabetical VOD remains
available. Live channel order and season/episode numbering are unaffected.

`iptvnator-tv-user-data` is a separate IndexedDB database (schema 1 and payload
version 1). Sources, active source, backend settings, favorites, history and
positions survive browser relaunch. Updates serialize and become visible only
when the read/write transaction completes. Quota, open and write failures are
visible; the application never reports an uncommitted favorite as saved.
Until the initial snapshot is successfully read, the repository rejects all
writes and editing/navigation is hidden behind a storage recovery screen.
An unchanged repository update does not write or publish another snapshot.
Equal favorite refreshes retain existing entry references; only changed favorite
data or source contexts trigger persistence, without serializing unrelated playlists.
Retry reading saved data reloads the original snapshot without clearing it.
Aborted read transactions reject instead of leaving startup pending.
Playback history begins on `playing`, then saves every 10 seconds, on pause/leave/hide.
Explicit watch actions on titles without a saved position create a local entry.
Editing a saved position preserves the last-played date and history order.
Recent history is bounded to 200 entries; playback positions are retained
independently, so an older title still resumes. Additive reads recover positions
from older TV snapshots that only contain history. Closing an OS process can lose the interval
since the last committed write; asynchronous pagehide writes are best effort.

History in the sidebar shows the latest saved entry per media identity across all
sources, including finished titles and live channels, newest first. Pages contain
at most 24 entries with source and last-played date. Resume/Watch again and Details
activate the saved item's source; Back restores its initiating control. Replayed
entries move to the newest page; Details preserves the page unless playback
changes the entry's order.
History is local TV data, not a cross-device or per-session viewing log.
History and Continue watching use the shared 2:3 poster treatment, with a bottom
progress strip only for known duration and one focus target per title. OK/click
opens the title's actions dialog with Resume/Watch again initially focused,
Details and watched status below. Back/Close restores the cover. Each action
retains the cover's focus key and main scroll position through source activation,
playback and Details. Live entries offer Watch live; unknown durations show
watched minutes without an indeterminate progress strip. History dates use a
compact day/month label; episode coordinates and source remain explicit.
Restoring a saved scroll offset also reveals the focused control, so a title
moved by playback cannot remain offscreen after returning through Details.

Home cards and the featured title show remaining minutes when duration is known
or watched minutes when duration is unknown. A queued successor is labeled Next
episode. History keeps completed titles. Mark as unwatched restores any saved
position to continuation. Reset progress keeps the raw record but restarts from
zero. Existing schema-1 entries with a `watchedUpdated` timestamp still reject
legacy retries captured before that edit. New edits use the playback revision.
A confirmed playback at the current revision replaces the override with actual
progress. Failed status writes leave committed state visible and offer Retry
viewing status.

## Artwork and optional TMDB metadata

Stalker artwork resolves portal-root and protocol-relative paths through the
framework-free `resolveStalkerArtwork` helper in the provider client entrypoint.
Blank/placeholder fields fall through to screenshot/logo candidates; non-HTTP
schemes and URL-embedded credentials are rejected. The existing Angular mapper
re-exports its unchanged `makeAbsoluteUrl` helper from the extracted module.
Poster boxes use a Chromium-68-compatible percentage ratio of 2:3 at every
width, with `object-fit: cover`. Live logos use compact square boxes and
`contain`, with a local SVG television icon for absent or failed images.
An unavailable provider image keeps a text fallback and never blocks browsing.

Section headings, counts and the source selector share a compact top row;
filters follow directly below. Decorative top slogans and the prototype footer
are absent. Favorites separates Movies, Series (including saved episodes) and
TV across all sources by default. Its All playlists / Current playlist filter
is one persisted, additively hydrated preference over the original favorites
array; changing it never copies, merges or removes records. Counts follow the
filter, and every card names its source. Unavailable-source entries remain visible
and fail with recovery guidance instead of borrowing the active provider.
Movie/series posters retain their proportions;
channels use horizontal cards. Detail Back restores the selected favorite type,
item and scroll position. Home Continue watching uses the ordinary poster-card
proportions (or a local fallback icon), crops artwork with `object-fit: cover`
inside the fixed 2:3 frame, and exposes playback through the title's actions menu.
Progress stays at the cover's lower edge; episode and source labels sit below it.
Available parent series artwork takes precedence over episode imagery without
requesting a new catalog.
Historical Stalker history/favorites recover missing covers from their saved raw
fields through the provider artwork resolver, without rewriting saved commands,
positions or credentials.
Episode mappings persist `seriesTitle`, `seriesYear` and an exact `parentSeries`
snapshot independently of their
episode title, parent-scoped ID and command. Home, resume cards and the player
show the parent title with separate episode information. Historical records gain
this context when their exact source/parent appears in Home, a catalog, favorites
or the selected series; unavailable parent names are not guessed. This additive
repair also updates retained positions without changing seconds or timestamps.
Parent snapshots retain provider fields needed to reopen regular, embedded and
lazy series, but exclude cached Xtream episode lists and nested parent snapshots.

Home features up to three recently watched, unfinished titles across all TV
sources. Its saved-title and favorite-channel rails also combine sources, and
cards and the featured title show the source name. Each saved-title rail previews
the twelve most recently saved entries; favorite channels remain capped at eight.
Home focus keys include the rail identity, so copies of a title in different rails
restore to the initiating placement. Shared Xtream cards key by source incarnation
and canonical provider address, so enriched metadata does not replace a focused
button. Conflicting local archives retain their hint discriminator.
Re-saving a removed shared title moves it to the most recent saved position.
Catalog preview rails remain
explicitly labeled with the selected source; full catalogs stay source-scoped.
The source picker belongs to catalog/detail/settings screens, while Home displays
All sources. A series contributes one continuation derived from its latest
activity. Known sequences advance to the next supplied unwatched episode after
completion, across season boundaries, without reviving an older gap. Season-0
extras do not displace regular seasons; an extras-only series uses its supplied
run. A caught-up series offers explicit replay in Details. Unknown-duration
positions remain resumable. The Continue watching rail retains up to eight titles
using the same grouping. Retained history from a removed source remains visible
as unavailable; it cannot launch through another source or gain a new successor.
Previous/Next controls wrap on OK or pointer click; there is
no automatic rotation or playback on focus. Changing the featured title cancels
pending Home activation, series details and playback-address resolution before
updating the visible selection. Home owns resolution retries too; changing title
retires the previous recovery action. Late responses cannot open or play the
abandoned title. Continue watching resolves the
original saved media identity, while Details opens the parent series and episode
list for an episode. The feature uses the series title, artwork and description;
episode coordinates and title remain secondary progress information. A saved
parent works even outside the Home catalog preview after relaunch. Historical
entries retain Details and resolve their exact parent in the current provider,
using the saved series name to narrow catalog queries. Only a matching
source/parent identity can open; title similarity never synthesizes a parent.
Recent episode entries recover exact parent context and supplied sequences on
Home, sequentially for at most three parents in the active source. Parents are
deduplicated, successful sequences have a session cache capped at twelve, and
route/source/provider changes cancel the lane.
Typed Stalker series key the cache, parent hint deduplication and Home grouping
by source, provider parent and regular/embedded/lazy identity. Home validates the saved episode against a supplied
sequence before suggesting a successor; malformed saved references cannot borrow
another series' cache.
Xtream series with reused provider IDs stay separate when saved parent hints
contradict; compatible sparse parents share one list. Parent evidence is indexed
once per data revision, and ambiguous sparse parents cannot borrow either list.
Private viewing aliases do not split otherwise compatible parent lists. Callers
use `seriesListKey` rather than a private parent checkpoint ID for cached sequences.
Xtream parent comparisons and episode checkpoint scopes normalize positive numeric
parent IDs, retaining original checkpoint keys. Callers pass the actual provider;
Stalker parent IDs retain their typed and opaque identity.
Named historical entries can use
exact parent lookup, bounded to 20 pages per catalog and 15 seconds for the lane;
unnamed entries never trigger an unfiltered portal scan. A late exact parent
from the Home catalog resumes lookup without leaving Home. Lookup failure
leaves Home usable and Details retains explicit retry. Other sources are
activated only by deliberate existing Home actions; Home never scans every portal.
Fullscreen episode playback also has Series details: it saves/stops playback and
opens the parent episode list. Exiting fullscreen cancels a pending parent lookup;
its late response cannot navigate away from Home.
Starting a newer playback request also cancels pending series-details navigation,
including Home lookups; the details action's own stop does not cancel its transition.
Series-details retries use the current provider and retire with their route/source;
a successful retry retains the original navigation focus and scroll.
Playback captures its actual initiating control and main scroll position before
resolution; returning from series details restores
the hero Continue watching button or resume card that started it.
Selection survives detail/player Back and source activation; relaunch starts at
the latest unfinished title. With no unfinished history, a saved title or first catalog movie
(or first available item) remains the featured fallback. Artwork-only parent
fallbacks and optional TMDB enrichment never replace saved playback commands.
The hero's title/progress/actions remain usable while metadata loads or fails.
While there is something to continue, the hero shows the time left instead of
the description (which stays in Details), so the Continue watching rail starts
on the first screen.

Home and Favorites share exact-source activation, serialized source saves and
cancellable playback/detail intents. Opening or resuming a saved item activates
its exact source before using the existing detail/playback paths. Favorites
channels start fullscreen on OK; focus alone does not activate a provider. Back
stops that fullscreen session and restores the originating Favorites type,
filter, card and scroll. Movie/series favorites open their existing details;
saved episodes reopen their exact parent. Cancel, a newer action, changing the
favorite type/filter or leaving the screen retires the pending intent. Activation waits for the matching provider's
readiness and preserves the initiating Home control and scroll. A newer Home
selection queues behind any source save that has already started, even after
its previous intent is cancelled. Playback waits for the latest source write and
matching provider readiness instead of trusting a briefly stale active source.
A newer Home action, navigation away, Back/Cancel, or a changed source configuration
or backend retires the pending intent. The 40-second deadline applies to source
saves and portal activation. After an M3U source is selected, activation waits
for its playlist transport result. A retired connection cannot launch playback.
Failed activation offers Retry Home title or Retry favorite
for its initiating surface. Retained activity
whose source is no longer available remains visible with an unavailable-source
label and a recovery message, without borrowing another source's provider.
Explicit local source removal still removes that source's viewing data. A queued
progress save or retry checks that the source still exists before writing.
Global history is local TV activity, without cross-device synchronization or
parallel connections to every provider.
Playback-resolution retries retain the full originating control and scroll,
including when source activation has reset the visible Home position.
New Home actions, Cancel and Back also retire an unfinished series-details
lookup or save before it can navigate. Its retry callback is scoped to that
request. Background connection notices preserve an existing foreground recovery
action, so automatic reconnects cannot replace Retry Home title with a generic
connection retry.

Home and details share a backdrop beginning at the top of the content viewport,
behind the header. Left and bottom gradients keep text readable and fade into
the page background. There is no blurred panel or animated backdrop. Home
publishes its catalog immediately, then requests the fallback movie's provider
details to obtain wide artwork. History uses its saved detail artwork, with
available parent art for episodes. Missing images leave the controls usable.

Settings exposes opt-in TMDB enrichment, a masked v3 key or v4 read token,
metadata language, connection check and an explicit save result. These settings
survive relaunch in the same atomic IndexedDB snapshot; older snapshots default
to disabled. The TV requires a user-entered key, even in builds with an injected
desktop default. Requests go directly to TMDB, independently of the provider backend.

`@iptvnator/shared/tmdb` owns the framework-free API client, title/year confidence
matching, dead provider-ID recovery, language fallback and metadata orchestration.
The TV adapter enriches the Home feature and selected movie/series details for
all providers, including episode features with saved parent titles. Artwork,
description and displayed cast/directors/creators come from the shared merge
helpers; provider identity, stream ID/extension pairs, episode hierarchy and
playback commands stay authoritative. Movie directors and series creators lead
one horizontal cast row, with role
labels and duplicate people removed; a TV series has no invented show-level
director. Read-only detail chips show available year, genres, countries, playlist
category, duration and TMDB rating. Catalog adapters attach category names without
changing category IDs. TMDB fields come from the existing detail response; missing
metadata falls back to supplied provider year, genres and countries, and unknown
values and internal category IDs stay hidden.
The selected season loads through shared `TmdbSeasonClient`, with the existing
language cache/fallback and explicit single-season title-marker correction.
Episodes match by number within that season. TMDB fills descriptions/stills and
generic titles; meaningful provider titles and every playback coordinate remain
unchanged. Missing TMDB episodes/fields leave provider content usable. Live
channels, whole-catalog enrichment, discovery and trailers remain
outside this TV integration.
Episode landscape artwork lives in `episodeStill`, separately from the series
cover in `poster`/the parent snapshot. Home and Continue watching use the
series cover. Provider details save the series backdrop and cover in the exact
parent snapshot; sparse catalog repairs retain validated artwork, overview and
year without replacing episode-specific descriptions. Home and
Continue watching prefer current parent artwork, then validated saved parent
artwork. Historical episode images are not cover/backdrop fallbacks when a parent
is known. Episode cards use the still in a fixed 16:9 frame; without one the frame
shows the episode number, so delayed stills never change card size or move the
focused episode. The selected episode's description is shown once, under the
rail.
Circular actor/director/creator controls open cached, language-scoped person
details and the complete combined acting/directing/creating filmography. Missing
photos keep initials. Selecting a filmography card searches only the current
provider, trying display and original titles and paging its search results.
Stalker TV credits search both the regular series catalog and VOD-embedded/lazy
series. A failed catalog or query does not suppress a match from another one;
absence is reported only after every relevant lookup completes.
Normalized title/year confidence keeps remakes and movie/series collisions
separate; canonical numeric titles do not become release-year tags.
Local Xtream/M3U catalog filters admit punctuation/diacritic equivalents before
filmography matching. A later TV year is accepted only for an explicitly marked
season after season 1; an unmarked show must corroborate its premiere year.
Explicit bracketed release years corroborate matches even without a separate
provider year field. Release-year suffixes across all matching alternate names
must agree with the requested release; an exact original name or separate year
field cannot hide a conflicting remake year. Canonical numeric titles remain
titles, including when a different alias appends the actual release year. Season metadata reads markers across the provider's raw
name/original-name/title fields as well as its chosen display title.
Search pages finish before choosing between one match and several equally
strong versions, including exact title/year matches on different pages. An
incomplete search retains Retry even when an earlier page contains a match.
Matches are combined across completed localized/original-title lookups and both
Stalker catalogs before ranking and choosing a version; repeated IDs are deduplicated.
Several equally strong versions require a choice. Found entries open actual provider
details, preserving all stream coordinates and commands. A finished search with
no match reports that the title is unavailable in this portal. Only complete
lookups contribute candidates, retaining valid fallback results when an alternate
catalog is unsupported. Without a complete match, errors, repeated pages, the
20-page safety limit and the 15-second deadline report an incomplete search with
retry. Cancellation, source changes and navigation discard obsolete
results. Person/detail Back preserves card focus and scroll position. Returning to a
person control waits for provider details and optional metadata to settle before
consuming its focus key; missing/failed metadata uses the normal fallback. Filmography
cards reserve two subtitle lines to keep virtual row heights and scroll coordinates stable.
The selected series season belongs to its detail-route visit: person-page Back
restores it, while opening a fresh detail visit starts at the first available season.
Back cancels pending detail browsing before restoring its previous route. Route
changes own that cancellation; browser Back on Home keeps catalog requests alive
when no platform navigation occurs.
Route commits also cancel browsing during layout cleanup, so a late detail response
cannot consume the pending person-card focus before its filmography loads.
Deferred route-entry focus and scroll changes apply only while their destination
is current, preserving the restored filmography after a fast Back before paint.
Provider-version choices live in an app-owned snapshot for that exact person
route visit. New choices receive remote focus; returning from details restores
the chooser and selected version, while a fresh person visit clears it.
Replacing the provider settles pending searches with a retry action. Found
results, including retries, return to the initiating filmography card and scroll
position rather than an ephemeral status control.
Focused biographies consume Up/Down to scroll their text; reaching an edge lets
the next directional press leave the text and continue normal remote navigation.
Settings distinguishes key validation from saved enablement and warns about
unsaved changes; checking a key does not enable enrichment automatically.

Provider content renders before metadata. Each selection has cancellation and
an eight-second deadline; obsolete responses cannot overwrite the current view.
Failures expose a retry without blocking playback. A session-only LRU holds at
most 120 entries, separated by media type and language, with the existing TTLs.
Changing key/language or disabling enrichment replaces the cache. No key or API
response is logged. The settings section includes the official logo and attribution.

## Horizontal navigation

Home rails, combined credits, provider-version choices and programme dates use
`HorizontalRail` with a `data-tv-horizontal` scroller. Left/Right moves focus
between enabled row items and stops at either end; Up/Down leaves the row.
Focus scrolls the item into view without opening or playing it. Pointer-only
side arrows advance a visible group and focus the newly revealed item. They
appear only when content overflows and disable at the corresponding edge.
Arrows stay outside remote and Tab focus and do not overlap cards.
Focus restoration retains the saved main scroll offset for virtualized items
while their windows are measured. Other targets still scroll into view, including
horizontal rails and History covers reordered by playback.

Horizontal native scrollbars are hidden; vertical lists and long text retain
explicit dark WebKit scrollbars. The LG Chromium 68 target ignores
`color-scheme`, so native scrollbar colours must not depend on that property.
Overflow is remeasured after rendering, scrolling and window resizing; the
implementation does not require ResizeObserver or smooth scrolling.

## Type, spacing and focus

`apps/tv/src/tokens.css` holds the 1920×1080 type scale (display 88, title
56, heading 32, body 28, meta 24, eyebrow 22 with +14% tracking), the 8px
spacing scale, the 64×48 safe area, 72px controls with a 14px radius and 96px
list rows. No text is below 22px; the serif face is only for content and
channel titles. Styles use these tokens instead of literal sizes. Windows
narrower than 1400px redefine the tokens to the earlier, denser scale.
Virtualized channel rows keep a 9px spacing, which the list's step assumes.

`apps/tv/src/focus.css` loads last and owns the three state signals:

- Focus is the only use of the mint ring (5px outline, 5px offset). Action
  buttons also take a mint fill; cards scale to 1.06; list rows and grid cells
  use an inset ring on their own fill.
- Selected (current nav item, settings category, tab, category, day) uses a tinted
  fill or a bottom indicator.
- On toggles (`.tv-toggle`, such as Saved) show a filled glyph and no border.
  Primary buttons are light at rest, so mint never suggests a second focus.

Empty Favorites tabs are disabled: dimmed to 40% and skipped by spatial
navigation. Chromium 68 constraints apply: no flex `gap`, no
`backdrop-filter`, transitions only on `transform` and `opacity`, and outlines
rather than large shadows. Chromium 68 draws outlines as rectangles around
rounded controls.

## Media feasibility is a separate gate

The API proxy does **not** relay media. Native video opens provider URLs on the
TV. Standard HTML video cannot attach arbitrary MAG Authorization/Cookie,
Referer or User-Agent headers. A tokenized `create_link` URL may work directly;
a provider requiring those headers needs a separately designed media relay.
No relay or transcoder is included in this prototype.

HLS URLs whose pathname ends in `.m3u8` use a native `<source>` with explicit
`application/vnd.apple.mpegurl` before `load()`, following LG's native transport
selection contract. This alone does not solve every signed-link rejection;
provider session and media access still require separate checks. Query parameters remain unchanged;
other URLs retain native format detection. Stop/switch removes both `src` and
child sources, and source-level errors reach the playback retry UI. This does
not add headers, rewrite manifests or proxy media.

The explicit HLS source, bounded seek restoration and visibility pause are
standard HTML-video paths shared by both platforms. The Samsung device report
covers HLS playback and seek on one model. Other codecs, models and app
visibility transitions still need device testing.

Settings exposes an opt-in direct catalog request and a separate media HEAD
probe. A readable HEAD response establishes HTTP reachability only, not native
codec, audio, seek or HLS support. A failed CORS probe does not prove native
video failure. Real subscription credentials must be entered through Sources.

LG documents the target engine in the [CLI guide](https://webostv.developer.lge.com/develop/tools/webos-tv-cli-dev-guide),
[Back handling](https://webostv.developer.lge.com/develop/guides/back-button),
[mediaOption](https://webostv.developer.lge.com/develop/guides/mediaoption-parameter)
and [streaming support](https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm).
See the [development and device checklist](../development/tv-development.md)
for commands and the exact distinction between mock and hardware verification.
