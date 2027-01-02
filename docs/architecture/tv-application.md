# IPTVnator TV prototype

The TV client is a separate Preact 10 application (`apps/tv`), with feature,
UI, data-access and pure contracts under `libs/tv`. It runs independently of the
Angular renderer, Electron bridge and Node runtime. A single native video
element also handles the optional local MPEG-TS and HLS transports described below.
The approved target is LG OLED55BX9LB, firmware 04.64.00, webOS 5.x / Chromium 68.
Samsung Tizen TV uses the same client/build, with a minimum of Tizen 5.5
(2020, Chromium 69). Tizen 5.0 (2019, Chromium 63) is below the build's Chromium
68 floor; see Samsung's [engine table](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html).
The [community device report](../development/tv-tizen-validation.md#community-device-test)
records verified scenarios on a Samsung Q60C with Tizen 9.0 and remaining checks.

## Older Chromium compatibility

The standard TV package starts with a single classic script, lowered to ES2016 so
older Chromium 53 engines can parse it before checking runtime capabilities.
Missing browser APIs (including string padding) and focus-within behavior are
installed conditionally. Legacy focus classes expand the navigation rail only
in remote mode; in pointer mode the rail follows its explicit open state even
when focus stays on the selected button. Where AbortController is missing, the
legacy fetch wrapper rejects both the pending request and body reader on abort, preserving
application deadlines even if the browser cannot stop the underlying transfer;
Flexbox layouts apply only when Grid is unavailable. Chromium 68 and newer
retain their native implementations and existing Grid layout. Compatibility
does not add a new server API or certify codecs, device authorization, or
the native provider service on older webOS; older service runtimes may need
a separate home-server setup.

Chromium 53 has no `BigInt`. The TV build replaces only the pinned
`@noble/hashes/sha2.js` initialization block with its precomputed 32-bit
words. If an upgrade changes that block, review it before updating the pin.
The TV tests compare all six SHA-2 variants with Node, and the legacy
browser test starts the built app with `BigInt` unavailable.

## Runtime and ownership

- `tv-feature`: shell, sources/settings forms, cinematic home, catalogs, live
  preview, detail/episode navigation, and selection/request ownership.
- `tv-ui`: poster/hero primitives, directional geometry, stable focus keys and
  platform Back. Pointer movement focuses controls without starting streams.
- `tv-data-access`: provider adapters, provider gateways (home server, device
  service, direct), TV storage, explicit direct-access diagnostics and the
  single native video adapter.
- `tv-util`: provider, source, catalog and playback contracts. A media key is a
  JSON tuple containing source identity, provider, content type and provider ID.
  Episode keys additionally preserve parent and season/episode coordinates.
- `portal-xtream-client` and `portal-stalker-client` are independent Nx
  libraries exposed via `@iptvnator/portal/xtream/client` and
  `@iptvnator/portal/stalker/client`. TV and the Angular data-access wrappers
  depend on the clients. The Angular stores stay outside the TV build graph.
- `tv-webos-service` (`apps/tv-webos-service`): the webOS JS service packaged
  with the LG app. It serves the provider routes on loopback; see
  [Provider gateways](#provider-gateways).

The Vite build lowers syntax and CSS to `chrome53`, emits a single classic deferred IIFE and
relative assets for packaged `file://` launch. Runtime module inspection rejects
Angular, NgRx, RxJS and Electron. TV client lint rejects Node/framework imports
and existing domain/type constraints remain additive.

Vite consumes the scoped paths from `tsconfig.base.json` in descending alias
length, so configured sub-entrypoints resolve before a parent barrel.
`tv:verify-build` builds this graph and enforces the browser-only contract.

The startup splash covers loading only. Install remote handlers before the first
interactive frame. As soon as the session view, profile chooser or recovery UI
is ready, remove the splash and its input guard together. The logo animation
can finish during a slow load, but it never delays access to a ready screen.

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
Internet permits configured backends, providers, media and artwork; `tv.inputdevice` permits
remote media-key registration. No other platform privilege is requested.
The wildcard access policy permits user-selected HTTP(S) endpoints, including
direct Xtream and M3U requests without a home server; it does not replace
backend Origin admission. The Samsung TV web service needs partner-level
certification, so Tizen has no device provider service. webOS network-service discovery stays LG-only;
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
episodes, EPG and fresh playback resolution. Provider adapters send their
requests through one `ProviderGateway`; see [Provider gateways](#provider-gateways).

The backend's existing `provider-targets`, `xtream`, `stalker` and `parse` routes
retain URL admission, redirect, host-guard and MAG-header policies. Backend URL
and optional access token are configured on the TV. Packaged app deployments
must allow their actual Origin in the backend's `CLIENT_URL` setting. A backend
is an explicit credential destination; use one you control. No API response,
credential, portal URL or resolved stream URL is logged by the TV application.

The TV client allows 310 seconds for an M3U `parse` response and for a whole
Xtream catalog list (`get_live_streams`, `get_vod_streams`, `get_series`),
including the backend download, parsing and response transfer: a large
provider keeps sending such a list well past 35 seconds, and the TV then
showed "Could not load titles". Target registration and other portal requests
use 35 seconds. The accompanying Docker proxy allows 300 seconds to
receive the backend's response after a playlist request. The TV transport opts
into playlist heartbeats when its backend is hosted through Cloudflare.

### Stored catalogs

Xtream whole lists (`get_live_streams`, `get_vod_streams`, `get_series`) and
URL M3U playlists are kept on the TV in IndexedDB: the index database
`iptvnator-tv-lists` names each saved list, and each saved copy has a database
of its own, `iptvnator-tv-list-<generation>` (`libs/tv/data-access/src/catalog-lists.ts`,
`catalog-cache.ts`, `catalog-store.ts`, `catalog-idb.ts`, `catalog-chunks.ts`). A list comes from memory, then from the
TV, and only then from the provider; a download is saved after it is shown.
Lists of the last opened source stay in memory when its provider is recreated,
so returning to the app or reconnecting reads nothing again; opening any other
source releases them and empties their maps, so a provider of the earlier
source that something still references holds no rows while the next source
downloads. Requests for one list share a single load. Leaving the
screen that asked for it, for example opening Movies while Home loads, does not
stop it: the next screen joins it. Only closing the provider (switching source
or reconnecting) cancels a download in progress.

A stored list saved six hours ago or more, or later than the TV clock, is shown
at once and downloaded again in the background, one list at a time. The next
first-page request (Home, or a grid that is opened, filtered, sorted or
searched) adopts the refreshed list; appended pages come from the list the
grid's first page used. `ProviderClient.revision` changes on adoption, so a grid entered again
afterwards reloads instead of reusing its rows, and a grid whose list was
replaced meanwhile (by Update now or another screen's first page, also while
one of its pages loads) starts again at the new list's first page instead of
appending from it (`libs/tv/feature/src/use-catalog.ts`). A failed refresh keeps the
stored list and is not repeated until the provider is recreated or a viewer
presses Update now. As on desktop, only an actual array is a list: an account error
object or an error page fails the download (`InvalidCatalogError`) and is never shown or stored as an
empty list.

The Movies, Series and TV page headers show the list behind the page
(`ProviderClient.sync`, `libs/tv/feature/src/use-catalog-sync.ts`): when it was
downloaded ("Last updated today, 14:05", "yesterday" or a date), its state and
Update now. The states are Downloading…, Updating…, New list ready, Up to date,
Not saved on this TV, and Update failed with a short reason from
`failureOf` (`failure-reason.ts`): TV is offline, took too long, source sent no
list (also for a reply that arrived whole but is not JSON), access refused,
couldn’t connect, reply was cut short, list is too large,
TV service didn’t start, provider error
or server error with its HTTP status. Raw error text is never shown. Update now
shows a ready list at once; otherwise it downloads the list, joining a refresh
already running and queued behind other lists, then reloads the grid's first
page in place, keeping the titles until the new page arrives and focus on the
button. Each page's button is busy only for its own list, so Series can be
updated while Movies downloads, and only a grid whose list changed reloads. A
grid scrolled beyond the new first page, as a channel list in its own pane can
be, shows the end of that page instead of an empty window. A failure stays with the source's resident lists, so a reconnect still
names it, until a download succeeds. So does Not saved on this TV. Stalker and server-library playlists have
no whole list and show no status; below 1100 px wide the status is hidden.

Xtream categories are still requested with every page, so labels stay current;
when that request fails or answers with anything but a list, such as a
maintenance page, the page uses the categories this source answered
last in the session, or none, and the log notes it. The Xtream account check on connect still needs the provider. Stalker
catalogs, which the portal pages, and server-library M3U playlists, saved with
their source, are not stored. Lists are keyed by source ID and a hash of
provider, URL, username and password: renaming a source keeps its lists, and
changing its account or removing it deletes them.

Rows are written in 10,000-row records into the copy's database, one
transaction each, with the field names once per record and then each row's
values in that order, a third less to store than whole rows. The index notes
the database before it is created; a final transaction switches the list's
header to it, and the previous copy's database is then deleted, so an
interrupted write leaves that copy in use. Each copy has a database of its own
because deleting a database frees its space at once, also on Chromium 68,
where deleted records keep counting toward the quota until a later compaction
(a deleted list's records still counted 30 s later on the webOS 5 emulator).
An Xtream download keeps only the fields the TV reads from a list
(`xtream-rows.ts`): identity and playback, titles, dates, category, artwork,
year, genre, country and TMDB ID. Plot text, cast, ratings and the rest come
with a title's details, which its detail page and Home's featured movie
request. A write for a source the TV
has left stops before its next record the same way, again after each storage
estimate it waits for, and inside each header change just before it, so it
neither replaces the previous copy nor deletes a list of the source the TV
opened meanwhile; only a list whose header is already gone is still deleted,
which costs that source one download. "Left" follows
`ResidentLists.departure`, a signal that a reconnect to the same source keeps
and opening another source aborts for good, also when the TV returns to the
first source later. At that moment the write lets its rows go and answers
`false`, even while a record or its cleanup is still being written: only a
`PendingRows` holder references them (a background refresh drops its own
references while its save runs), and the next source may build its lists at
once (a stored list or a server library) rather than after a download. The
write itself still finishes its cleanup before the next queued one starts, and
does not start the header switch, which would delete the previous copy.
Reading a stored list stops when its provider closes, which happens before the
next source's provider starts, so a list the TV left is not built in memory;
the records it read so far go at once, not at the abort event a later task
delivers.
Pruning, queued behind writes, deletes the databases no header names: those
the index notes and, where the browser lists its databases (not Chromium 68),
any other list database. A write starts only while `navigator.storage.estimate()`
reports under 80% of the origin quota and stops before a chunk once usage
passes 90%, keeping the previous copy, so viewing data keeps room. Over either
limit, other sources' lists are deleted first, then the list's own previous
copy, which the write replaces anyway; a list that still does not fit
stays in memory and is retried after the app restarts. A save for a source the
TV left never marks its list that way, and a save of the list that succeeds
anyway, already queued, clears the mark. Sources, settings, favorites and
viewing progress come first: a save of them that the browser aborts for space
(`QuotaExceededError`; `put()` itself never throws for it) deletes every list
database (26.5 MB became 0.2 MB in 0.3 s on the webOS 5 emulator), marks the
lists in memory Not saved on this TV, logs it and, if it deleted any, saves
once more (`UserDataStorage`, `freeStoredCatalogs`). Deleting the databases needs no
write to the index, which a full TV may refuse. The index stays, naming no list:
it keeps noting a database whose deletion did not finish, or that a write
still in progress may create, so a later prune deletes it and Chromium 68,
which cannot list databases, loses none. A list write that overlaps the
deletion stops before its next record or header change, keeps nothing and
does not mark its list as not fitting. Lists stored by earlier
versions in `iptvnator-tv-catalogs` are deleted when the store first opens and
download once. Measured on the emulators, the origin quota was 43 MB on
webOS 5 and 80 MB on Tizen 10. A provider with 201,000 movies, 47,000 series
and 56,000 channels needed about 92 MB and 133 MB there as whole rows, more
than either quota. As stored now, the app used 21.6 MB on webOS 5 and 44.7 MB
on Tizen 10 with those lists saved, and read them back in 0.6 s. Storage
failures show as Not saved on this TV and in the Diagnostics log.
Setting the browser storage key `iptvnator.tv.disableCatalogStorage` to `1`
keeps lists in memory for the current connection only, as before, from the
next reload. Retire the switch within two TV releases.

### Provider gateways

`createProviderGateway` (`libs/tv/data-access/src/provider-gateway.ts`) selects
the gateway from the saved settings:

| Mode     | When                                                       | Requests                                                                      |
| -------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `server` | A backend URL is saved.                                    | `ProviderTransport` to the home server's provider routes, as above.           |
| `device` | No backend; the platform package ships a provider service. | `ProviderTransport` to that service on `127.0.0.1` with its per-launch token. |
| `direct` | No backend and no device service.                          | The TV app requests Xtream and M3U endpoints itself.                          |

A saved backend is never replaced silently. When it fails, requests fail and
recover as described in [Backend discovery](#backend-discovery-and-phone-setup);
only **Stop using home server**, or saving a source with an empty server
address, changes the mode. `device` and `direct` keep credentials on the TV.

Request building and reply shapes are shared, framework-free routines:
`@iptvnator/shared/interfaces/provider-gateway` (Xtream/Stalker requests,
control parameters, timeouts, replies and failures) and
`@iptvnator/shared/m3u-utils/url-playlist` (the `parse` playlist document,
kept out of the m3u-utils barrel so eager bundles do not load the parser). The
web backend, the webOS service and the direct gateway all use them, so each
returns the same values for the same provider response.

Direct requests omit cookies, follow provider redirects in the web runtime and
use the same 35/310-second deadlines. A web runtime cannot send Stalker's MAG
Cookie and User-Agent or a source's custom User-Agent. Stalker therefore needs
a home server on such a TV. The Stalker form says so as soon as it is chosen
with an empty server address and does not save a portal without one; a saved
portal whose server was removed fails with the same explanation, which the
connection panel shows as well. M3U downloads omit a source User-Agent. Direct
mode relies on reading cross-origin responses. Packaged apps on the LG webOS 5
and Samsung Tizen 10 emulators read provider responses that carry no CORS
headers; they send no Origin header and no preflight, send `X-User-Agent`,
`Authorization` and `SN`, and drop `Cookie` and a custom `User-Agent`. A desktop
browser needs providers that send CORS headers.

The webOS service (`apps/tv-webos-service`) has the app ID plus `.service` as
its ID; `tv:package` packs it with the app. esbuild bundles it for Node 8.12,
the JS service runtime of webOS 5 and 6, with polyfills for missing globals.
The service registers under the `name` in its _package.json_, and the app
subscribes once per launch to `luna://<app ID>.service/start`, reading its own
app ID from `webOSSystem.identifier` (or `PalmSystem.identifier`). A package
whose app and service IDs are both renamed therefore uses its own service.
If neither identifier is available, the bundled application ID selects the
service. Stable and Nightly use distinct IDs and local storage.
The reply `{ returnValue, protocol: 1, port, token }` locates an HTTP server
bound to `127.0.0.1` that requires a random 32-byte Bearer token. The open
subscription holds a keepAlive activity; 60 seconds after the last subscription
ends, the server closes. A request that cannot reach the service, or that the
service refuses with its token-rejected code, locates the service again once
and retries; concurrent failures of the same service share one replacement. A
provider's own failure, including a reply that breaks off, keeps the service.
The service
implements the `provider-targets`, `xtream`, `stalker` and `parse` routes used
by the TV with the web backend's request and reply shapes: at most five
redirects, no cycles, no credential headers across origins, gzip/deflate as
lenient as the web backend's axios (a missing gzip trailer, raw deflate), a
128 MiB response cap (see below) and the shared per-route timeouts. Without a User-Agent
override, Xtream requests send `XTREAM_CLIENT_USER_AGENT`, as Electron does:
Node sends none, and some panels challenge generic clients. A redirect or failure
answer is closed as soon as its status and location are read. The server has
no idle socket timeout, which Node 8 otherwise sets to two minutes and which
would cut a reply still waiting for a slow provider. It does not apply the
web backend's private-network admission or host guard, because the TV user is
its only client and providers on the home network must stay reachable.

The `xtream` and `stalker` routes relay a provider's JSON object or array into
the reply's `payload` byte for byte as it arrives, instead of parsing and
serializing it again. Catalog lists and a portal's weekly guide reach tens of
megabytes: holding a 62 MiB movie list
parsed took the service to about 600 MB on the 1 GB webOS 5 emulator, where the
kernel stopped it, and the app then showed "Could not load titles". Relayed,
the service stays near 50 MB at any list size. The reply parses to the same
value as the web backend's; any other body (HTML, a JSON scalar, an empty body)
is parsed as before, up to 4 MiB, after which the request fails with 413 and
`PROVIDER_PAGE_TOO_LARGE` and its download stops: that page is no list, so the
TV reports a provider error and keeps its retries. A body that starts like JSON but is not valid fails on the
TV instead of arriving as text. Stalker endpoint discovery probes
(`skipConnectionGuard`) are still parsed whole, as the web backend does,
which drops a portal-page marker sent by the portal itself; the TV reads no
marker from any other answer.

Because the `xtream` and `stalker` routes relay, their cap bounds what the app
parses, not the service's own memory. Large panels exceed 64 MiB: a list of about 200,000
movies is about 80 MB, sent chunked, uncompressed and without a length, and the
earlier 64 MiB cap cut it short on every download. On the webOS 5 emulator
(273 MB JavaScript heap limit) such a panel's three lists, the movie list
downloaded beside about 70 MB of series and channels, peaked at 148 MB of app
heap and kept 113 MB; Update now on Movies peaked at 139 MB, while the service
stayed under 70 MB. In direct mode the Tizen 10 emulator peaked at 194 MB of
its 347 MB heap with the same lists. The cap is therefore 128 MiB. The `parse`
route keeps 64 MiB of playlist (`MAX_PLAYLIST_BYTES`) and holds the document it
sends to the same 128 MiB: that document is about three times the playlist, and
the TV parses it whole. On the webOS 5 emulator a 200,000-entry playlist
(36 MB) became a 116 MB document that peaked at 168 MB of app heap on a clean
start, while a 330,000-entry playlist (60 MB, a 189 MB document) is cut at
128 MiB instead of stopping the app. The 1 GB emulator did stop the app when
a large playlist arrived while another source's 100 MB of lists, or a
reloaded page, were still in memory, even a second into its download: the
engine had not yet freed the earlier lists. webOS then started the app again
with the new source. Entries rather than bytes set the app's memory, so a
playlist of very short entries can stay under the cap and still exceed a
webOS 5 heap; parsing and keeping playlists in pages would remove both limits. The home server keeps its
64 MiB default (`IPTVNATOR_MAX_PROVIDER_RESPONSE_MB`, see the
[PWA contract](pwa-self-hosted.md)), and direct mode has no cap.

The `parse` route converts a playlist into its document while it arrives
(`createUrlPlaylistImportStream` in `@iptvnator/shared/m3u-utils/url-playlist`):
whole entries are parsed in batches of 500, or fewer once a batch holds 1 MiB
of text (inline artwork), and their JSON is sent before the next batch
arrives. On the emulator a 100,000-entry playlist (18 MB) took the
service to 356 MB converted whole and 51 MB converted this way. The document
parses to the one `createUrlPlaylistImport` builds, apart from key order:
`count` follows the playlist. The first non-blank line still decides the
status, so a body that is not a playlist answers 502 without being downloaded
in full.

Once a streamed reply has started, a provider failure or the size cap can only
end it early, as a body that breaks off (a `TypeError` on the TV). The service
therefore names each relayed reply (`X-Iptvnator-Reply`, exposed to the app)
and remembers the last 32 it cut at its size limit: after a reply breaks off,
the app asks `GET /replies/<id>` once. A cut list or playlist then reads "list
is too large" (`PROVIDER_RESPONSE_TOO_LARGE`) and gets no timed retries; any
other break reads "reply was cut short" (`INTERRUPTED`) without blaming the
provider and keeps them. Retrying a 128 MiB cut made the 1 GB webOS 5 emulator
stop the app on the third attempt, as each attempt holds the body it received,
so a list refused for its size is not downloaded again for other screens,
categories or searches: Update now, the grid's Retry loading (one request for
that list, owned by the grid and dropped if the viewer leaves), Retry connection
or the next start try once more (`CatalogLists`, `use-catalog.ts`). A question
that the viewer's cancellation or the request's deadline overtakes stays an
abort.
A reply that arrived whole but is not JSON
rejects with a `SyntaxError` instead and reads "source sent no list"
(`INVALID_REPLY`); both were checked on the webOS 5 and Tizen 10 engines. The service
signals these failures with an `error` event and no `end`, not with
`destroy(error)`: on Node 8 a destroyed `PassThrough` ends first, which passed
a cut body off as complete.

LG's access control (ACG) applies to the app and its in-app service together:
webOS TV 26 Re:New enforces `requiredACG` once _appinfo.json_ declares it, and
webOS TV 27 requires it. The app declares `network.query` for the connection
manager's network status (discovery) and `activity.operation` for the service's
keepAlive activity. `tv:verify-build` fails when the app or service bundle calls
a Luna service whose group is not declared; calls to the app's own service need
none. LG's ACG table lists no group for `com.webos.media`, which names and
switches embedded tracks, so the list cannot declare it and `tv:verify-build`
skips it. If webOS TV 26 refuses that service under the declared list, the
player keeps the element's own track lists. ACG enforcement has not yet been
validated on a webOS TV 26 Re:New or 27 device. The webOS TV 26 Simulator runs the app and its service (with its own
Node, a no-op activity manager and no ACG), which covers the app–service
handshake only.

Another TV shell adds its `DeviceServiceLocator` to `deviceServiceLocator()`.
An Android TV variant can reuse the Android shell's embedded Java backend, which
already serves these routes on loopback.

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

M3U URL imports use the shared playlist parser on the selected gateway and
shared VOD detection.
Groups and recognized standalone VOD are exposed. Standalone episode URLs do
not acquire an invented series hierarchy. XMLTV and DRM are excluded.

The webOS native HTTP service admits requests against measured process descriptor
and available memory snapshots, reserving response memory at headers and enforcing
the existing per-response byte limits for streamed bodies. Unknown OS limits use
a conservative four-request fallback. If memory readings become unavailable,
the last lower memory budget and live reservations still apply. Completed
requests count only until the next resource check. A zero memory budget
requires a fresh positive reading before requests can resume. Memory exhaustion
during a socket operation or certificate read also resets the budget to zero.
Opted-in library and typed linked-provider
requests may reuse connections only within the same pinned origin, original Host
and TLS trust bundle. Idle sockets retire on pressure. Every server identity,
capability, token, account and source fence still runs; neither authorization nor
response data is cached here. The temporary service environment rollback
`IPTVNATOR_DISABLE_NATIVE_HTTP_OPTIMIZATIONS=1` restores the original HTTP
transport. Native service diagnostics are opt-in and report only route classes,
timings and resource counts.

### Diagnostics log

Settings › Diagnostics shows what the TV did recently, newest first, so a tester
can read or photograph it on the screen; there is no other log collection.
Each rendered log lazily reuses a localized clock and short-date formatter,
capturing the day boundary once per render. A refresh uses the device's current
locale and timezone; unavailable formatters fall back to native Date formatting.
The temporary local-storage rollback
`iptvnator.tv.disableDiagnosticsFormatterCache` (set to `1`) uses the former
per-entry formatting path.
`tvLog()` (`libs/tv/data-access/src/tv-log.ts`) keeps the newest 400 entries
and saves them in local storage (`iptvnator.tv.log`) two seconds after a change
and when the app is hidden, so they survive a restart. Clear log empties it and
hides older TV service entries. Entries record:

- the app start (version, platform, engine, viewport), uncaught errors, and
  network and visibility changes;
- every provider request's API action, gateway, duration and outcome
  (`LoggedGateway`, which `loggedProviderGateway` wraps around the selected
  gateway); quick detail requests that succeed are skipped;
- list reads, downloads, saves and refreshes, and storage clean-up;
- connection attempts, automatic retries, TV service start and restart, and
  banners shown to the viewer;
- playback start and media errors.

The TV never logs portal or stream addresses, account values, tokens or source
names. Requests are named by their API action only, and `scrubLogText` removes
every address, up to the next space, double quote or angle bracket, since
account names may hold parentheses or quotes, and hides credential-like values,
MAC addresses and long tokens in any text before it is kept; only the setting
name `IPTVNATOR_MAX_PROVIDER_RESPONSE_MB`, which the size-limit notice names,
stays readable. A Stalker portal's
refusal is logged by its kind only: the portal's own words may name the
account. Where local storage refuses the log, it stays in memory for the
session.

In `device` mode the panel also reads the TV service's log from its
token-protected `GET /log` route (`apps/tv-webos-service/src/service-log.ts`):
the newest 300 events with route, API action, relayed size, duration, failure
code and the service's memory, plus listen, connect and idle-close events. It
holds no provider address, account or target ID and lives until the service
stops. A service that stopped answering is located once more for the panel, as
for provider requests. The panel also shows the connection mode, network state, origin storage
use and, where Chromium reports it, JavaScript heap use.

## Backend discovery and phone setup

Sources and Settings verify the backend identity (`/tv/connection`, protocol 1)
and its authorized API check before displaying Connected. Saved addresses are
checked on launch and every 30 seconds while visible. Editing either address or
token invalidates the indicator and cancels stale checks. This TV package needs
the matching backend version; older backends without these routes must be updated.

During first setup, with no saved address and no sources, the TV reads its
current network through the read-only
webOS connection-manager service. Discovery probes only `iptvnator.local` and,
when a private IPv4 /24 or smaller subnet is available, that local subnet on
ports 4333 and 4335 (`/api`, the Docker app and its TV companion), 3333 and 3335.
The desktop-hosted server on 4334 is not searched, because it accepts paired
devices only and the packaged TV app cannot pair yet. Forty-eight concurrent requests, 750 ms per probe
and a 55-second search deadline bound the work. Discovery sends no credentials.
A single unprotected match is checked and saved automatically; multiple matches
require selection and protected servers require their access token. Other
subnets, IPv6, unavailable platform APIs, custom ports and failed searches keep
manual entry available. This is bounded HTTP discovery, not universal mDNS/SSDP.
A TV that already has sources never searches by itself: it may run without a
home server. **Stop using home server** clears the saved address and token,
and saving a source with an empty address does the same; sources then use the
device or direct gateway.

The 30-second backend check updates connection status independently. Its
failures read as advice: an offline TV, an unreachable or silent server, an
address without `http://` and an incompatible reply each have their own status;
raw browser errors such as "Failed to fetch" never reach the status line.

If initial provider initialization remains incomplete for 15 seconds while the
backend check is disconnected, the shell names the configured server in an
unreachable alert. Failed attempts and automatic retry gaps share that initial
deadline; fast connection refusals do not restart it. Changing the server starts
a fresh deadline. Try again starts a fresh initialization and deadline, while
Sources / Settings opens the backend entry; the timeout does not cancel the in-flight or scheduled
reconnection, and a later success clears the alert. Foreground errors and their
recovery actions remain visible ahead of the backend alert. Without a configured
home server, device and direct connections do not show this alert.

Failed provider initialization and initial catalog/detail loads retry after 2, 5, 10
and 30 seconds, then stop with a manual recovery action. An Xtream account the
provider reports as expired, disabled or refused names that cause instead and
gets no timed retries, as does a Stalker source on a TV without a home server;
so does a list or playlist over a gateway's size limit
(`PROVIDER_RESPONSE_TOO_LARGE`: refused by a home server, or cut by the TV
service, which the app asks about; on a grid, on connecting or when all of
Home's lists fail), whose message names `IPTVNATOR_MAX_PROVIDER_RESPONSE_MB` for
those who use a home server;
returning to the app or the network checks it once more, and Retry connection
remains. Retries pause while
hidden, offline or in a playback session. Network/app return reinitializes an
idle provider; it never automatically replaces an existing media session.
Manual retry, a changed source/backend or network/app return resets the budget;
a healthy minute also resets it, counted only while no list or Home is loading:
a whole list may take up to five minutes, and one that always failed after more
than a minute would otherwise retry forever. Failed appended pages retain their loaded rows
and explicit Retry loading action. Reconnection recreates provider transport
and reloads the current view from lists already in memory or on the TV (see
[Stored catalogs](#stored-catalogs)). Missing backend target registrations are renewed
once after a backend 404; upstream errors do not trigger target renewal.
Transport requests use the deadlines above and refuse redirects.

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
The TV labels the QR code “Add a TV source” or “Change TV settings”. The phone
shows the same heading once the server identifies the session purpose.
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
Connection (including direct diagnostics), Library & sync, Category selections,
Appearance, Programme guide, Playback, Metadata · TMDB, Your remote,
Diagnostics and About. Forms stay mounted while switching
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
owns modal directional and Tab focus. On Sources, the phone setup action precedes
saved source rows. When Add from phone is enabled, Up from any button in the
first saved source row focuses it directly. Down from Add from phone focuses the
first saved source. Up and Down between saved rows keep the same control when it is
enabled, otherwise focus moves to the source name in the adjacent row. A viewport
backdrop blocks background pointer access, and a focus guard rejects programmatic
focus outside the dialog.
Restoration ignores disabled controls and restores each category's saved scroll
when its panel becomes visible. Its cancellation and committed-write rules remain
unchanged. Panel layout uses Chromium-68-compatible flex and explicit dimensions.

Settings > About shows the publisher from `appinfo.json`, the TV version,
workspace release, license and project address from the workspace `package.json`,
and the build's Git revision, local-change indicator and UTC build time. Vite
injects these values; the TV runtime never invokes Git or fetches build metadata.
Stable writes the workspace version to the packaged LG manifest, provider
service metadata and generated Tizen widget. The [Nightly webOS build](release-pipeline.md#nightly-homebrew-channel-repository)
injects its own app ID, title, numeric TV version and full release version.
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
an explicit reconnect; a failed/aborted/invalid read never replaces the cached
sources. A snapshot becomes visible only after the TV IndexedDB transaction commits.
Startup, visible app return and a 60-second foreground timer refresh sources while
not playing; Settings also exposes manual refresh, status and last successful sync.
This timer is independent of backend health checks and provider reconnection.

On packaged webOS, installing the legacy fetch shim also selects the private
Luna service for pairing and shared library requests. A missing bridge fails
the request. Tizen, browser sessions and webOS with native AbortController
keep using fetch. The service checks the caller and the server instance before
sending credentials or mutations. Library requests support the root, `/api`
and the [companion](../../docker/tv/README.md) prefix `/library`. HTTP library
hostnames must resolve to a private IPv4 address. The service uses that same
address and original Host for the identity check and the operation.
It accepts only known routes and retains
encoded source IDs on the wire. The system profile ID `default` is valid for PIN
unlock, while named profiles still require a UUID. Replies over 65,536 characters
use ordered chunks that the owning client can discard after cancellation.
The phone pairing button remains hidden on `file:` pending device verification.
The standard and nightly packages continue to use IndexedDB. Setting
`TV_SERVER_CLIENT_VERSION` to a numeric webOS version builds the separate LG
app `com.iptvnator.tv.serverclient`. A nightly build with
`TV_NIGHTLY_SERVER_CLIENT=1` uses `com.iptvnator.tv.nightly.serverclient` and
its own service. Each Server Client opens private DB8 state only for its
matching webOS origin. Pair each app separately. Neither imports data from
another installation. Older LG versions can share file-origin storage, so
the Nightly Server Client prefixes browser database names and local keys,
including language and LG subtitle preferences, with
`iptvnator-nightly-serverclient:`. Existing clients keep their original keys.
The 256 KiB DB8 limit is independent of IndexedDB, so checkpoint recovery
leaves downloaded catalogs intact. A separate private 256 KiB DB8 record
holds pending personal operations and revision checkpoints. Verified remote
results stay in memory. Newly queued history touches stop adding duplicate
archive copies at 16 KiB per scope. The original local history, imported
archive, rejected operations and pending deliveries remain intact. A quota
failure leaves pending changes available for retry and allows verified
read-only results to appear. Neither Server Client build targets Tizen.

In both Server Client builds, **Library & sync → Cloudflare sign-in (QR code)**
starts [phone approval](pwa-self-hosted.md#optional-tv-approval-through-cloudflare).
The phone needs permission to approve devices. The TV displays the public
request identifier and keeps the claim proof and PKCE verifier on the device.
The private Luna service verifies the HTTPS token endpoint against discovery
before exchanging or refreshing a grant. Concurrent requests share a refresh,
and retrying a failed local save reuses the rotated grant. A token refresh
keeps the same device and profile identity. Newly linked Xtream sources use
server browsing when the library advertises the catalogue capability. Existing
choices remain in effect.

On an expired grant, **Sign in again** repeats phone approval for the
verified library and device. An empty invitation checks the existing device
without enrolling a new one or restoring a revoked device. Keep the same
server origin, instance, device key, sources and personal data. Only after a
successful save may existing clients use the new grant. Retire pending
refreshes of the old grant. A cancelled approval leaves the pairing intact.

The Library & sync panel also supports the existing approved-device pairing API.
The QR contains only the public claim ID; the claim secret stays on the TV. The
approval link must match the selected server origin and exact approval route.
Browser approval requires HTTPS; a paired phone with approval permission or the
server owner can approve via the existing controls. The TV verifies the public
instance identity before sending the device token. The credential is committed to
TV storage before any source refresh; a failed local save can retry the same
approved credential in the dialog, and a failed refresh retains the saved pairing.
Changing libraries detaches cached sources as with an explicit disconnect; viewing
records survive. This ordinary pairing flow uses a device token.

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
Favorites have a separate opt-in below. History, progress and TV preferences stay local.
Source credentials are cached locally just like manually entered TV sources.
Custom header fields are retained for copying; only the existing M3U parser's
User-Agent option is applied here. Native video still cannot attach arbitrary
provider headers, and this change does not add Xtream header handling.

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

The separate Server Client package keeps viewing data local on a new
connection unless the viewer explicitly chooses to sync authorized profiles.
Changing the server address or token clears any pending choice. Connecting
to the same verified owner without a new choice preserves existing settings.
The paired owner, exact server instance and support for favorites, progress
and history must be verified before an automatic grant takes effect.
Each profile gets its own consent generation only after verified selection,
including any required PIN. Existing local items are never uploaded automatically.
Local-only and read-only preferences survive refresh and profile switches.

The viewer can turn off automatic sync without a connection. A new consent
generation invalidates pending mode changes and old profile projections.
Before Default is verified, unrelated settings saves preserve its hidden
outbox. After offline startup, a successful catalogue refresh retries failed
profile discovery before restoring automatic sharing. Selecting a profile
never initializes other profiles' storage.

### Preparing Continue Watching before selection

The Default profile in Server Client can separately allow this TV to prepare
the first Continue Watching page at startup. The setting is off by default.
It requires verified profile sync, consent to read progress in that profile
and an eligible adult profile without a PIN. The chooser stays interactive.
An inactive profile gets no new consent or viewing history from this read.
Revoking sharing or replacing the paired owner invalidates the preference.

The optional `activity-resume-prefetch-v1` route uses the server's scoped
read authorization, including device enrollment in hosted mode. It checks
profile revision, exact scope, PIN policy and source version before returning
a bounded page. The TV keeps prepared progress in memory. Only the matching
verified selection may consume it after rechecking the source. Direct image
requests wait until selection. Any missing proof falls back to the ordinary
selected-profile flow. The library read optimizations switch also disables
preparation.

With this opt-in, the TV can reuse static poster paths between launches.
Only public TMDB image paths in the supported poster format are eligible.
Other hosts, query strings, fragments and credential-bearing paths stay
out of this cache. Slots contain hashed scope and item keys plus paths,
never a resumable page. A current authorized page and matching profile,
consent, device, source version and incarnation are required on every read.
The cache holds up to 48 slots with 12 references each and evicts old
entries under storage pressure. Disabling preparation or switching progress
to local storage clears these optional references.

On Home, the first visible Continue Watching row takes priority over
automatic favorites, history and catalogue reads. The selected-profile
fallback gets the same priority for artwork. Navigation releases these
reads immediately and the timeout is two seconds. The
`iptvnator.tv.disableInitialResumePriority` switch disables this delay.
Selecting an already active named adult profile closes the picker in place
only after fresh discovery confirms the same identity, scope, pairing and
absence of a PIN. Other selections follow normal activation.

## Shared profile discovery (transport foundation)

The TV's server-library client understands the existing `profiles-v1` capability
and validates the same household list and unlock responses as the web app.
Discovery checks the saved library identity without credentials before requesting
profiles with its bearer token and instance header; older servers are unsupported.
A choice requires enabled profiles, a current adult profile, and a successful PIN
unlock when protected, including the Default profile. Default cannot be a kids
profile. The client rechecks the identity and household revision
before returning a protected choice. Cancelled or invalid responses fail closed.

The PIN is a household light lock. Server authorization remains independent.
The adapter persists neither the PIN nor the selection. The picker activates an
adult profile only after verifying that the library and choice are still current.
Kids profiles stay unavailable until safe exit and parental locks are supported.
There is no automatic migration of personal data between profiles.

Named adult profile viewing state has a separate record in the existing IndexedDB
state store. The key uses the normalized, full library URL, exact instance ID and
shared personal scope; it does not include the token or depend on a profile's
mutable name. Default retains the historical `user` record and existing v1
hydration. A new named scope starts empty, not as an import of Default. The
named record commits local favorites, favorites view and consent, server
membership/outbox and verified source contexts, history and positions together
in one read-modify-write transaction. Connection settings and device ID remain
outside the partition. Reads verify the record's binding and schema; an invalid
record fails closed rather than replacing it. Foreign favorite addresses or
outbox generations cannot be committed. Writes recover from quota aborts using
the existing list-eviction policy, never clearing profile data to make space.

When a playback checkpoint still encounters a quota refusal, the TV may commit
a compact per-profile IndexedDB journal rather than rewriting the full record.
It coalesces the latest revisions by item, verifies the current source account,
and is bounded to 512 KiB per profile. A normal successful save folds and removes
the journal in the same transaction; a failed journal write is never considered
saved or queued for server delivery. Full user data and credentials are never
copied into alternate localStorage recovery snapshots.

This storage layer does not select or activate profiles. Existing clients still
read only the historical Default record, and cannot confuse named records with
it. Callers must use a verified adult server choice and enforce selection
ownership, including stale asynchronous saves, before activation. Scoped remote
favorite/activity/history requests and picker/parental behavior remain separate
work. Neither the existing Default data nor a named record is implicitly merged.

The runtime repository can now activate a verified adult server profile for
a single in-memory session. It retains the Default snapshot independently
of the named projection, queues the transition after the old playback
checkpoint, and publishes the new state only after the named partition read
succeeds under the same library connection and selection generation. A
`ProfileRuntime` coordinator stops the player and awaits the old scope's pending
checkpoints. If a save fails, it retains the latest unsaved checkpoint per item
and leaves the previous profile and its retry controls active. Retrying the save
or selecting again can commit that checkpoint before changing profiles. Only a
still-current, successfully verified transition clears diagnostics and retires
the view's routes, browsing and retries. Each personal edit or playback
checkpoint owns its original generation; a delayed timer or retry cannot write
through a different active profile.
The same generation identity fences stale Default favorites work after returning
to Default. Scope ownership is not persisted alongside user data.

The named runtime exposes the selected profile's local and shared favorites,
history and positions. Its retained membership, outbox and consent are restored
only after verified adult selection. Library replacement and mixed
personal/global edits are still refused. A global-only change keeps Default
personal state unchanged, including when initializing the global favorites
device ID before committing named consent separately. Returning to Default is
explicit and does not overwrite named records.

A keyed TV profile session now owns the existing view hooks while the durable
repository and library stay mounted. After saved data loads, the TV makes a
bounded profile discovery request only when a library is connected. A server
that explicitly supports and enables profiles opens the adult profile picker
before any personal view is mounted. An explicit request to sign in again
also opens the picker, even without a saved PIN hint. Rediscover profiles
after sign-in and enforce any required PIN. Older, disabled or unreachable servers
continue with the ordinary Default view. A token-free policy hint, keyed to the
exact library URL and instance, remembers only whether a verified enabled Default
requires a PIN. If that known protected library is offline at startup, keep the
neutral picker and offer retry instead of exposing Default data. A verified list
that no longer requires the lock clears the hint. A known enabled household can open the
picker from the navigation rail; an unavailable list during an explicit switch
keeps the existing verified owner rather than returning to Default. An authenticated
disabled household list while a named viewer is active checkpoints that viewer
and returns to Default only if a fresh policy check still confirms disabled
profiles at the transition. A failed checkpoint, unavailable policy or re-enabled
household keeps the old owner and offers retry; enabled protected Default still
requires verified PIN selection.

Each profile card uses the verified server model and existing modal remote
controls. A light fill identifies the focused card. The chooser labels locked
and unavailable profiles and shows the chosen name while opening a profile.
The Default choice also goes through verified selection and any
required PIN. During verification focus stays on the selected card or PIN
submit button. Close remains available and the picker owns Back even if
focus leaves its panel.
Closing a PIN prompt aborts the
selection and clears the PIN, and closing the startup picker returns to the
neutral choose-profile screen. Profile unlock and selection are in memory only.
An approved switch cancels and fences pending playback resolutions before
stopping native playback and committing its final checkpoint in the
old scope before aborting its view. If that write fails, the picker explains the
storage failure and keeps the prior profile active; selecting again or using the
existing progress retry can recover the checkpoint. The old view unmounts only
once the switch succeeds, cancelling its route,
catalogue, source and favorite actions; callbacks use the view's captured
generation and signal. The same library and source settings remain available in
the freshly mounted view. Local favorites/history/resume edits target only the
selected scope. Named shared favorites and server viewing progress are optional
per profile. Recently viewed history also has separate read or share consent;
kids' parental enforcement remains separate work.

## Optional server viewing progress

Library & sync offers "Read from server" for linked Xtream sources. Consent is
specific to the selected verified adult profile, normalized library URL and
instance, independently of favorites. Older servers without activity-v1
cannot enable this mode. The TV verifies the live library instance, provider
account and independently tracked activity source incarnation; every named page
has the exact scope, and malformed or foreign address/state, cursor loops,
empty continuation pages, more than 201 pages or 10,000 entries, replacement and
cancellation are rejected. The Default list keeps its
historical unscoped route. Read from server never uploads activity.

The validated activity snapshot is transient and owned by the current view and
consent generation. It overlays resume/watched state in detail, episode and
Home Continue watching displays and playback resume, but never rewrites the
locally persisted positions or recently viewed history. Unknown episode IDs use
the exact provider series response. With library read optimizations enabled,
TV resolves episodes on demand. The rollback path looks up at most 40 series
per refresh, two at a time, newest first per source. Verified mappings may be
reused for five minutes in the same view, source and incarnation. The periodic
refresh leaves a read already in progress alone. Unavailable or ambiguous episodes
remain unprojected. Local playback/manual
edits newer than the server state or made during the read take precedence,
including manual edits whose history timestamp is unchanged. A confirmed native
checkpoint carries its capture time as the local activity-intent clock, so a
later server reset or resume can supersede an earlier completed playback.
Legacy manual records without an intent clock remain protected. Disabling,
changing the library or profile, or a failed refresh removes the remote
projection; local data remains available.

"Share with server" is a separate explicit opt-in. It uses the existing shared
activity client, local mutation barrier, session begin/checkpoint generation
and ordering, coalescing, idempotency receipts, leases and conflict resolution.
A confirmed native playback creates one session; each accepted local checkpoint
also commits its shared intent before the profile checkpoint barrier allows
retirement. Network delivery is secondary to both durable saves. A previously
verified exact Xtream source incarnation remains usable for offline enqueue;
without one, playback stays local and the TV reports that limitation. The
global activity device identity is independent of favorites. On native Server
Client, a cold start requires a fresh verified snapshot before new shared
activity or history writes. Playback stays local meanwhile. A later checkpoint
in the same session can enqueue its first history touch after verification.
Other builds use a separate IndexedDB namespace bound to canonical URL, server instance, exact
personal scope and write-consent generation; previous opt-out queues cannot
become active under new consent. Obsolete namespaces are retained pending a
safe storage cleanup policy, not erased silently; they do not replay and can
consume storage if consent is changed repeatedly. No local archive is
implicitly uploaded.
Switching profiles revokes the old transport and releases delivery leases;
returning to the same verified profile/consent retries its durable queue.
Mark watched and explicit Reset progress use the upstream operations; Mark
unwatched remains local because the upstream protocol cannot unset watched
while preserving resume. Conflict choices concern the server copy and do not
erase the locally saved positions/history. Receiving or writing activity for
Stalker/M3U viewing progress remains separate work.

## Optional server recently viewed

Library & sync offers “Read from server” independently of favorites or viewing
progress. Only the exact selected adult profile and verified library identity,
linked Xtream provider account and current history/favorites source incarnation
are eligible. Every named request carries the personal scope; a Default response
or foreign source is rejected. A read snapshot augments the History screen only,
without inventing episode resume or becoming local history. Server removals and
clear revisions hide remote entries; the TV's existing local history is retained
and newer local viewing takes precedence. A failed/disabled read or profile,
library or consent change drops the associated remote projection. Read mode never
uploads recently viewed entries or affects viewing progress.

“Share with server” separately enables newly confirmed playback history, using the
shared history engine's atomic record/outbox, idempotent operation receipts and
clear/removal revision barrier. A confirmed playback session queues one touch
(movie, channel or episode's verified series parent) after its local checkpoint;
no old TV history is uploaded. The TV physically partitions the history database
by normalized library URL, instance, personal scope and consent generation. The
legacy web database name is unchanged. Prior generations cannot replay; their
storage is retained until an explicit safe cleanup policy exists. Previously
verified source incarnations are remembered before enqueue for offline retry;
otherwise viewing history remains local. The server projection uses only the
acknowledged base, never the shared engine's rejected local archive, so a stale
touch rejected after a clear cannot resurrect a server entry. Explicit remove
and per-source clear confirmations affect the selected scope on the server only;
local history and viewing progress stay intact. Closing the title removal
confirmation restores card focus and scroll; if removal drops that card, lost
focus falls back to the current History navigation button. Old view/consent requests are
fenced, and delivery remains retryable after restart.

## Category selections

Settings › Category selections edits the active linked source on a compatible
authenticated library. Xtream keeps Live TV, Movies and Series separate. M3U
uses the same group selection across sections. Ungrouped represents a missing
or empty group name. The editor shows each leading, trailing or repeated space
as `␠` and saves the original group name. The Default profile sets the
household choices, including how to handle new categories. A named profile can
override a choice or use Inherit to follow Default again. Choose categories
opens a searchable checklist of up to 25 rows per page and refreshes the
server selection. Only the expanded checklist requests a category inventory.
Manage categories opens the same editor from the catalogue picker or the
Live TV category list. It reloads the selection for the current section and
requests the full source inventory, including categories hidden from browsing.
An empty or invalid inventory leaves editing disabled until a successful
refresh. Saving a new Live selection invalidates the remembered list of groups.

The TV can apply an existing Stalker selection but cannot edit it. It verifies
membership, item identity and counts across all provider pages of the selected
groups before presenting results. Later TV pages reuse the same snapshot.
If the portal response is incomplete or exceeds the bounds, show an
unavailable message and keep the restriction. See the [Stalker request and
paging limits](../../apps/tv/docs/stalker-selected-categories.md).

Only Save writes changes. Moving between Settings tabs retains the draft.
An update to the section being edited requires reviewing the new values.
Unrelated sections keep their drafts. A temporary outage can retain verified
choices for the same source and profile, with editing disabled. A changed
library identity, revoked access or different pairing cannot reuse that state.
After an authorization or revision conflict on Save, browsing waits for a new
verified selection even if the next refresh fails. Refreshing a URL playlist’s
group list adopts any newer playlist already available on the TV.

The [server contract](category-selection.md) defines exact category identity,
profile inheritance and conditional updates. Apply the selection before
search, counts and pagination. Keep Favorites, History and their exact-ID
artwork lookups independent. These are display preferences. Parental controls
and authorization still apply separately.

## Optional server search and browsing

In Default's Library & sync settings, a verified linked Xtream source on a
compatible library can opt into Use my server. Use this TV is the default.
The server catalogue route verifies its instance and linked account before
and after bounded 40-title page requests; only the stored source ID, filters
and paging parameters cross the route. A cancelled or failed request never
falls back to downloading the local list. Revision changes restart the
grid's page sequence. Live channels always retain provider order in both browsing
modes, including Home and refresh; movie/series sort preferences are unchanged.
Update now explicitly rebuilds the current kind on the
server, at most one refresh per kind and two catalogue requests per provider.
A successful refresh reloads page one of the visible query without requesting
another rebuild; a failed rebuild retains the displayed page. When the server's
index expired and the provider is down, browsing keeps showing the server's last
list. In this mode,
details, episodes and EPG reuse the existing authenticated library provider
gateway when no separate backend is configured. Each request verifies the
stored provider account and library revision before and after use; a replaced
source is not accepted and there is no silent fallback. An explicitly configured
backend still wins. Playback media URLs remain handled by the selected TV player,
not proxied by the new mode. The original local list cache and direct/device
provider paths remain usable after an explicit switch back.

A library with the [linked metadata API](pwa-self-hosted.md#optional-stored-xtream-catalogue-api)
can supply details, categories and short guides using the verified source ETag.
Browser and Tizen check the public instance before sending the saved token,
even when reusing an ETag. On webOS the native library service checks the
instance and capability before forwarding the authenticated request. Only
this service can also reuse the source ETag for bounded catalogue pages.
Refused requests invalidate the cached revision. Older servers use the
existing account checks and provider gateway.

Home, details, Favorites and History can request missing covers by exact
provider ID in bounded batches. The TV keeps up to 512 entries in memory.
Hits are eligible for refresh after ten minutes and misses after one minute.
A profile switch, library change, account change or consent change invalidates
the projection. Artwork from these lookups may appear in the UI but must
never be saved to a favorite or playback checkpoint. Home retains its rails on
detail return while refreshing the same source. Each ordinary catalogue section
(movie, series, live) is published as it completes. Only positively classified
transient transport failures retain a verified warm section under the same
profile, source and category generation. Authorization, identity and invalid
reply failures clear the affected section, even when the gateway reports a
malformed reply as HTTP 502. Continue watching uses the
effective synced position to decide which series need a next episode lookup.

On a server advertising `xtream-catalogue-warm-artwork-v1`, artwork uses
`cacheOnly=1` for batches of up to 40 exact IDs. A cold index never starts
a full import for these requests. Up to four missing film or series covers
per pass can use exact linked metadata. Unattempted IDs can be retried on
the next ten-second tick while the TV is visible. A live channel waits for
a warm catalogue. The saved views render their rows before the artwork
arrives. Read-only history can display the first linked source while others
are loading. A refresh keeps the previous snapshot until completion.
The four-cover limit is shared across sources. A deferred source stays
eligible for the next visible tick. When a saved poster fails, the TV can
request a replacement by exact ID once. A failed capability check backs off
for one minute without consuming that attempt. A repeated failed URL stays hidden
on Home and on the detail page. The display copy of a title can replace
unsupported decorations after a language tag. Playback, storage and search
keep the original title and IDs.

Set `iptvnator.tv.disableCatalogueArtwork` to `1` in local storage and
reload to stop catalogue artwork reads and retries. Existing images stored
with personal records remain available. Remove the setting to re-enable reads.

For rollback set `iptvnator.tv.disableLibraryReadOptimizations` to `1` in
local storage and reload the TV app. This restores per-request source checks,
the original provider route, aggregate Home catalogue loading and view-local
artwork. Remove the setting and reload to re-enable these optimizations.

Concurrent native reads can also share outstanding (never completed) public
instance and exact linked-source preflights when callers opt in. The in-flight
key includes the typed backend, instance, credentials and timeout. Each waiter
retains its own cancellation; no result is reused after completion, and
authenticated personal reads, writes or postconditions never join this lane.
Personal activity/history source proofs are explicitly fresh after reading the
context: a pending catalogue document from the old account cannot authorize a
replacement account incarnation.
Native profile selection relies on the native service's existing fresh identity
and profile-capability check rather than a duplicate public GET. Browser and
rollback paths retain their original explicit verification. Every protected
operation retains the same owner/source/scope fences.

The compact Continue Watching lane is an optional display-only selected-profile
read. It verifies the identity/capability, exact scope, linked source and strong
source ETag before reading the first visible page. Local pending and newer reset
decisions still win, and the normal full activity refresh stays authoritative.
The rail renders only the current viewport and requests later pages at its edge;
canonical episode and parent artwork metadata are resolved only as demanded.
The library-read rollback setting disables the compact lane and restores eager
episode resolution. Server versions without the capability retain full activity
sync. This is not pre-profile fetching or a persistent cache.

## Optional shared favorites

Library settings can opt into the existing `favorites-v1` API for the selected
verified adult profile. Default keeps the existing unscoped list requests for
older servers. Named profiles send their exact scope on every list page and
operation address and reject missing or foreign scope replies without falling
back to Default. Context caching includes the profile scope; legacy context
keys already confined to a verified named record are normalized in its
projection. Connecting sources alone never enables sharing. Enabling offers
an explicit local import; declining keeps the archive untouched. Linked Xtream,
Stalker and M3U favorites use the shared typed references, while episodes and
unlinked sources stay local. Favorites consent is independent from viewing
progress and does not enable any activity or history request.

The favorite button shows the pending choice immediately. Repeated presses
for the same item in that source and profile cannot queue duplicate writes.
If the write fails, the button returns to the saved state and offers a retry.

The TV stores membership and its outbox together in its existing IndexedDB record.
Current shared membership, including removals, projects over matching local rows;
disabling restores the local view without deleting the archive. Imports preserve
server decisions, including concurrent removals, and never replace a newer local
removal or an existing shared decision. Conflicting ordinary edits wait
for “Use server choice” or “Keep TV choice”; a fresh operation ID accompanies the
latter. Later queued actions survive acknowledgements of earlier actions.
The rendered favorites view (including status counts and conflicts) is reused only
for the identical committed repository snapshot and view signal. Its membership
and linked-source lookups are indexed for linear projection work; the first active
record still overrides a local row, and retired sources and foreign scopes stay inert.
New profile selections and committed edits always produce a fresh projection.
Set localStorage `iptvnator.tv.disableFavoritesProjection` to `1` for the
original uncached scans as a temporary rollback; remove this switch by 0.28.0.

Startup, foreground return, manual refresh and a 60-second foreground timer refresh
favorites outside playback. Contexts are revalidated before delivery, are scoped by
server instance, and verify that the linked provider account still matches. This
accepts stored M3U playlists and either the configured or discovered Stalker URL. Async
imports and edits retain their original consent; disconnect revokes it. Retired
source rows remain stored but cannot project or deliver through a replacement.

Received Stalker commands are resolved locally by typed ID through the existing
session and paged catalog when opening/playing; title is only a search hint. M3U
references resolve against the receiving TV’s parsed playlist. Unavailable playlist
metadata does not block verified membership changes; retained local M3U URLs also
match server removals during the first refresh. Commands, URLs and
credentials remain outside shared snapshots. This does not alter ordinary local
provider playback, session repair, history or resume behavior.

## Playback and local data

TV source, catalog, season and settings choices use the shared `TvSelect`.
Catalog filters are one row of filled controls that show their own value; their
names stay as accessible labels. In a catalog of one kind, poster cards drop the
kind badge and the source filler, except for a title of another kind (Stalker
lists series among films). A detail page hides its poster once the title's own
backdrop has loaded; a missing or failed backdrop keeps the poster.
Its large list owns directional and Tab focus; moving focus does not select.
OK or a pointer click commits, while platform Back cancels and restores the
trigger. Lists with more than twelve choices offer a text filter. Dialogs use
`TvDialog` outside scrolling content so settings navigation cannot capture their
keys. Long detail descriptions expose a full-text dialog whose scroll region
accepts Up/Down; closing it restores the description action.

Movies, Series and Search show seven covers across above 1400px, five at
901–1400px and three at 900px or below. At the smallest width the filters
wrap onto two rows. A blank global Search makes no catalogue request.
Clearing it cancels pending work, hides the results and clears its category.
Typing waits for 300 ms of inactivity. Clearing the local filter in Movies,
Series or Live keeps the selected category. While a new query is pending,
keep the last committed page visible with progress inside the search field.
Do not carry it across views, sources, profiles, category selections, sorts
or connections. If replacing results removes the focused card and the viewer
has not moved elsewhere, return focus to search.

The guide waits 180 ms on the selected channel before fetching listings.
It reuses up to 40 entries for one minute within the same connection.
A failed refresh or a ten-second timeout removes expired listings and shows
the unavailable state. An empty schedule and a pending request have separate
messages. Guide availability never gates playback.

One activation starts one playback request. On first opening the player,
the video surface becomes visible before native playback starts. Next starts
the replacement episode on the visible surface before the old episode's
controls unmount. An unconfirmed VOD start times out after 25 seconds.
Pressing Play again on an already playing video does not restart this timer.

One `HTMLVideoElement` exists for preview and fullscreen. A native `play()` that
rejects with `AbortError` may be interrupted by media startup: wait for
readyState ≥ 2 for up to six seconds, retry that loaded source only once,
and preserve the pending seek. Non-transient failures remain visible. Pause,
stop, an explicit new play intent or changing the loaded media invalidates the
retry. A replacement request retires the old native attempt before resolving
the new URL, without stopping confirmed playback; an obsolete request cannot
report a failure. A confirmed current
`playing` event clears the native playback warning, but not a failed resolution
of another requested title or the independent progress-save warning.
Focus movement never
switches streams. First OK starts live preview; repeated OK opens fullscreen.
Fullscreen Back restores the opening control, and detail Back restores item
identity and catalog page. Controls appear on demand; remote media keys and
native VOD seeking use the same adapter. In fullscreen, Space and clicking
the picture toggle playback or restart an ended title. The seek slider keeps
its arrow keys, and an open dialog keeps its own Space activation.
Left and Right on the slider move a preview in steps of 10 seconds, growing to
120 while held; `useSeekScrub` seeks once, 700 ms after the last press or on OK.
A single native seek took about 5 seconds on a 2019 Samsung, so seeking per key
press stalls playback. Up and Down between the player buttons pass through the
slider. The buttons below the slider are icons that show their name while
focused; an episode offers Previous episode next to Next episode.
The seek slider sits on one row between the elapsed and total time, with its
caption kept for assistive technology only. The controls carry no decorative
captions: the line above the title is the season and episode, or a red `LIVE`
mark on a channel, and is absent for a film.
Failed fullscreen stream re-resolution retains the player surface and recovery
controls. Source changes clear source-owned route filters and Back history;
stale details return Home. Detail and playback requests reject another source's
media, and provider readiness is scoped to its source/backend identity before
passive connection effects run.

The audio and subtitle chooser follows the current video element's native
track lists. It offers audio alternatives and captions or subtitles with
an Off option. Unsupported changes leave the prior selection in place
where the decoder permits. The list scrolls inside the dialog.

### Embedded tracks on LG webOS

LG's `<video>` does not expose tracks embedded in MKV, MP4 or TS files.
`MediaTracks` (`libs/tv/data-access/src/media-tracks.ts`) lists and switches
them through `luna://com.webos.media`, addressed by the element's `mediaId`:

- The TV sends `sourceInfo` once, early, so it subscribes as soon as the
  element has a new `mediaId`. No extra provider connection is opened.
- A choice is applied 500 ms after `playing` or `seeked`, and `selectTrack`
  500 ms after `setSubtitleEnable`; the TV ignores earlier calls.
- For HLS only on and off are offered: choosing between in-manifest captions
  can freeze the picture on some webOS versions.
- The TV draws the text, so size, colour, background, position and timing are
  limited to what its service accepts. Picture subtitles (PGS, VobSub) may be
  listed but not drawn.

Once the TV has answered with a track list, the same "Audio & subtitles" dialog
shows those rows (`mediaTrackOptions`) instead of the element's own lists, plus
"Subtitle style and timing", which opens `SubtitleStylePanel` at the side so the
picture stays in view. Until then, and without a Luna bus (browser, Tizen), the
element's lists are offered. A choice the TV refuses returns to the last one it
accepted and the dialog says so. The last language, on/off and style are kept on
the TV in `localStorage`; timing belongs to one title.
Xtream Live trims and lowercases the advertised formats. It prefers HLS
(`m3u8`), accepts MPEG-TS (`ts`) and offers switching only when the account
advertises both. Unknown suffixes are never used to construct stream URLs.
Automatic recovery tries one alternative on a supported
failure. A user pause or a replacement playback request cancels recovery.
If paused while the local transport is loading, the next Play attaches the
same requested live stream. Repeated Play during loading waits for that
attachment. A channel change discards the old request.

On demand playback can restore a native audio track after a resume or seek.
Keep an explicit track choice made while paused. Wait for the current play
intent to reach `playing` and for position restoration to finish. Restore only
the exact same track object on the same source, once, if no track is enabled.
Respect mute and volume, and leave the decoder's current choice untouched.

If native playback of an exact live `.ts` or advertised live `.m3u8` URL shows no progress or picture
after ten seconds, the player checks whether the local engine supports live
playback. Keep the native source during this check. A late picture, pause,
stop or channel change cancels the handoff. Retry the same URL with the
engine at most once per source. Only fixed error categories and a valid
HTTP status for an HTTP error may appear in engine diagnostics.

The stall monitor checks for a stopped media clock after 25 seconds or a
stopped positive frame count after 12 seconds with at least four seconds of
media progress. A missing or permanently zero frame counter cannot establish
a frozen picture. These checks do not certify hardware codec support.

Live shows three columns: categories, the channels of the open category, and
the preview with the selected channel's programme. OK on a category loads it and
moves focus to its channels; Left from a channel or Back within the channel and
preview columns returns to the open category. The fullscreen channel drawer has
one column, so it still drills from categories into channels behind a header button.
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
The shared browse state retains loaded pages and scroll positions across surfaces.

Home's Recent channels rail derives up to twelve unique Live entries from the
existing confirmed history, newest first, retaining exact source/provider/media
keys (including Stalker's Live prefix) and excluding unavailable sources.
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
warning once it supersedes the failure. During playback, dismissing the warning
or waiting eight seconds silences it for the current title. Automatic saves
continue and playback errors stay independent. After playback stops, a failed
final checkpoint keeps its retry action available for profile switching.
If the warning times out while another title plays, stopping playback brings
back the unresolved retry. A successful save for another title cannot clear it.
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
A row waits at most three seconds for the bulk guide before asking for its
short guide. Later rows skip that wait for the same download. A bulk guide
that supplies the current programme during the short request completes the
row immediately and cancels that request. Otherwise merge any available bulk
entries with the short schedule. If the short request fails or returns no
programmes first, wait for the pending download within the original row
deadline before caching an error or an empty result. A completed row stays
subscribed to the download until the guide closes or its window changes.
Cancelling one subscriber leaves the others alive;
the final cancellation and provider disposal abort/fence the shared request.

An overlay owns directional and Tab focus, including hidden page/control exclusion.
Closing restores its opening control. EPG publication is keyed to the selected
channel so an earlier channel's programme cannot flash while its replacement loads.
The TV drawer uses a translucent dark gradient supported by Chromium 68; it does
not depend on backdrop blur, animate full-screen surfaces or capture native video.

Restored Xtream episode records may lack a container extension. The TV verifies
the exact canonical source/series/episode identity, requests fresh series
details, and takes only the matching episode's unambiguous valid extension.
It never guesses a codec or format and never rewrites the saved position during
resolution; the enriched metadata is saved only by confirmed native playback.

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
after its source is deleted.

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
successor. A replay intent owns playback while its saved-position reset is
pending. An in-flight Series details lookup also holds autoplay until its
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
transport later delivers a response. Movies, series, search and live lists append
provider pages near the scroll boundary. A failed append preserves loaded rows
and exposes Retry loading; repeated/duplicate pages cannot create an endless
request loop. Source/category/query changes cancel the append lane; a page or
failure that arrives after the grid changed or closed (Settings keeps its key)
but before that cancellation runs publishes nothing, so it can neither move
focus nor start a reconnect. Returning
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

Movie/series catalogs default to Date added (latest first) and offer title A–Z
or Provider order. The two choices are persisted separately, additively hydrated for older
TV data, and published only after storage commits. Sort is part of the request
identity: changing it aborts an append, resets the scroll/window, and starts the
new order at its first page. Details/Back and relaunch preserve the selected mode.

Stalker sends `sortby=added` (descending on the portal) or `sortby=name` before
server pagination; provider order omits the parameter. Its page cache already
keys all parameters, including sort. This follows the existing Angular Stalker
request and the middleware's [VOD implementation](https://github.com/iptvhakr/stalker_portal/blob/master/server/lib/vod.class.php).
Portals that ignore ordering cannot be globally repaired by sorting one page.
Xtream sorts matching rows before taking a client page and retains one ordered
list of row references per list type in each provider instance, so Home's
three rails do not discard each other's order. Adopting a refreshed list drops
the order built from the list it replaced, so that list can be freed even
before its grid is opened again. Each page uses the latest category
labels and maps only its own rows to media items. Direct Xtream matching scans
check elapsed work every 128 rows, yielding near 12 ms or at most 1024 rows
so remote input and cancellation can run. Normalized titles are memoized for
one successfully searched list (30,000 entries, 1.5 million UTF-16 code units
and 512 units per string). A cancelled or superseded scan does not publish
its staged memo, and a refreshed/cleared list drops its previous memo. Literal
matching, normalization fallback and provider sorting remain unchanged. TV providers expose pages of at most
40 titles (or fewer if a Stalker portal page is smaller), without skipping
rows. This bounds client materialization, not the size of an Xtream whole-list
download or a Stalker server response. The temporary browser storage key
`iptvnator.tv.useSixtyTitlePages` set to `1` restores 60-title client pages on
reload; remove the key and reload to restore the default. The temporary browser storage
key `iptvnator.tv.disableXtreamCatalogOrderCache` set to `1` disables order
and title memo reuse and restores the original 1024-row yield cadence on
reload. Remove the key and reload to enable reuse and adaptive yielding. Retire the switch within two
TV releases. The framework-free `xtreamCatalogTimestamp` uses the shared epoch
validity policy, accepts provider ISO dates and falls back from missing series
`added` to `last_modified`, with an on-screen explanation. Release year is never
recency.
Missing/invalid dates go last; ties explicitly preserve provider ordinal because
Chromium 68 does not promise stable native sorting. M3U without addition dates
keeps playlist order with a visible explanation; alphabetical VOD remains
available. Live channel order and season/episode numbering are unaffected.

`iptvnator-tv-user-data` is a separate IndexedDB database (schema 1 and payload
version 1); downloaded lists use `iptvnator-tv-lists` and a database per saved
copy instead (see
[Stored catalogs](#stored-catalogs)). Sources, active source, backend settings, favorites, history and
positions survive browser relaunch. Updates serialize and become visible only
when the read/write transaction completes. Quota, open and write failures are
visible; the application never reports an uncommitted favorite as saved.
Until the initial snapshot is successfully read, the repository rejects all
writes and editing/navigation is hidden behind a storage recovery screen.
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

Home features the title of the card in focus: any card on its rails, across
all TV sources. The hero stays in place and the rails scroll under it in their
own scroller (`.home-rows`), a focused card bringing its rail to the top. The
hero switches 200ms after focus rests on a card, but moving to another title
retires a pending opening or retry at once (`use-home-focus.ts`); Up from a
rail reaches the hero's own actions for that title, and focus leaving the
rails ends the wait at once. Navigation origins save and restore the scroll of
`.home-rows` on Home (`pageScroller`), `main` elsewhere. Without a focused card the
newest unfinished title is featured. Its saved-title and favorite-channel rails also combine sources, and
cards and the featured title show the source name. Each saved-title rail previews
the twelve most recently saved entries; favorite channels remain capped at eight.
Home focus keys include the rail identity, so copies of a title in different rails
restore to the initiating placement. Catalog preview rails remain
explicitly labeled with the selected source; full catalogs stay source-scoped.
The source picker belongs to catalog, detail and settings screens. Home
identifies the source on the cards and rails without an extra header. History
keeps the All sources label. Settings renders the page header inside its own navigation root and
places Set up from phone in it, between the title and the picker; Up from the
first category or from the top of a panel reaches that button. A series contributes one continuation derived from its latest
activity. Known sequences advance to the next supplied unwatched episode after
completion, across season boundaries, without reviving an older gap. Season-0
extras do not displace regular seasons; an extras-only series uses its supplied
run. A caught-up series offers explicit replay in Details. Unknown-duration
positions remain resumable. The Continue watching rail uses the same grouping,
mounts a window of cards and loads more as the viewer approaches the end.
Retained history from a removed source remains visible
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
entries retain Details and resolve their exact parent in the current provider.
On Xtream servers supporting category selection, a saved parent ID is looked
up independently of browsing filters. This lookup never copies artwork to
history. Other providers use the saved series name to narrow catalog queries.
Only a matching
source/parent identity can open; title similarity never synthesizes a parent.
Recent episode entries recover exact parent context and supplied sequences on
Home, sequentially for at most three parents in the active source. Parents are
deduplicated, successful sequences have a session cache capped at twelve, and
route/source/provider changes cancel the lane. Named historical entries can use
exact parent lookup, bounded per catalog to 30 requests with 40-title pages
(1,200 titles) or the previous 20 requests for 60-title rollback and smaller
provider-defined pages, and 15 seconds for the lane;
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
Global history defaults to local TV activity, without parallel connections to
every provider. For opted-in server history, a verified named-history HTTP 409
profile_missing refusal clears only that profile's pending history queues. A
profiles_disabled refusal, outage, or unknown response retains pending intents
for retry; only the recognized refusal code, never arbitrary server diagnostics,
reaches the history sync engine.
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

Movie descriptions load separately from catalogue and episode browsing.
Playback remains available during that request. A return visit can show the
last verified text while refreshing the exact provider ID. The in-memory
description caches keep up to 48 entries for ten minutes per owner. The
detail cache also checks source, client and connection generation. An
unchanged TMDB query can reuse its result without replacing provider playback
fields. Home and Detail use a description recovered during an exact artwork
lookup only when the title has no description. This fallback stays out of
favorites, history and playback checkpoints. Returning from a person page
waits for credits before restoring focus.
For rollback, set `iptvnator.tv.disableMovieDescriptionCache` to `1` in
local storage and reload. This uses the shared browse request for movie
details and disables description and query reuse. Remove the setting and
reload to restore the optimized path. Remove the switch by 0.28.0.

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
Every page uses the active profile’s category selection for that catalogue.
Changing the selection cancels pending searches and retires saved choices.
Each title/catalog lookup shares the exact-parent lookup limit: 30 requests for
40-title pages, and the previous 20 for other page sizes.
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

## Remote Back and connection ownership

Movies, Series and Live share a remote-editable search field. Typing resets
paging. Backspace edits the focused input and an active input method owns
composition keys, including Escape. An open player dialog owns navigation
even after the controls behind it fade. Tab navigation in the Live drawer
includes the search field.

Dialogs, channel and programme overlays, and the Up next card retain their
existing Back priority. A pending Next episode activation also takes priority:
one Back cancels it and leaves fullscreen. With no modal or activation pending,
Back dismisses visible fullscreen
controls without stopping the video; a distinct subsequent Back leaves
fullscreen and restores the playback origin. A held Back acts once even across
view changes; arrow repeats and typing Backspace retain their normal behavior. Controls
explicitly dismissed by Back remain hidden across pause state changes until
deliberate input. OK reveals the controls without activating them, restoring
the dismissed control or falling back to play/pause if it is unavailable.

Outside fullscreen, Back cancels an explicit backend setup/discovery from any
view, and an explicitly initiated source connection from Home only. Choosing
a saved source in Sources or Active source makes only that connection
cancellable. Playback retains its own cancellation handler. Passive source
startup remains running when Back leaves Home. From Home an explicit attempt cancels
without exiting the app; from other views it continues normal route navigation
and leaves the source connecting, since that is often its automatic start.
Backend setup is cancellable
through verification, but once verified settings are queued to storage, Back
navigates normally and the save completes with its actual result. Cancelled
source attempts cannot publish a late ready or failed state and offer manual
Retry connection. Periodic backend health checks are not treated as explicit setup.

In Settings, moving focus reveals the control inside its own category list
or settings pane on both axes. It preserves the outer page scroll position
even on older TVs that ignore the `preventScroll` focus option.
## Subtitles on Samsung TVs

HTML video on Tizen reports no text tracks for MKV or MP4 files. Where
`webapis.avplay` exists and the viewer turned on "Samsung player for films and
episodes" (Settings, Playback), `installAvplay`
(`libs/tv/data-access/src/avplay-video.ts`, `avplay-session.ts`) plays those
files through AVPlay behind the app's `<video>`: it overrides the media
properties and methods on that one element, so `NativePlayer` and the controls
stay unchanged. Live channels, HLS and other file types use HTML video, and so
does a file AVPlay cannot open. The resume position is applied before the first
frame, and AVPlay is suspended while the app is hidden.

The setting is off by default and kept in `localStorage` on the TV
(`samsungFilePlayer`), not in the synced user data: it describes the device. It
is shown only where `webapis.avplay` exists. It is an engine change for files,
checked on one Tizen 5.0 TV so far; make it the default only after more devices
are confirmed.

The file's subtitles and audio languages appear in the shared "Audio &
subtitles" dialog (`PlayerTracks`): `nativeTrackOptions` takes the subtitle rows
from `avplaySubtitleOptions` when AVPlay plays the file, and the audio rows from
the `audioTracks` the element reports. AVPlay delivers each line as text;
`SubtitleText` draws it. The chosen subtitle language is kept on the TV and
turned on again for the next title; subtitles are off until one is chosen.

## Horizontal navigation

Ordinary source and catalogue loads expose the busy state on the main view
without adding a connection message to every page. Navigation remains usable.
Keep the title details loading message and actionable connection errors.

Home rails, combined credits, provider-version choices and programme dates use
`HorizontalRail` with a `data-tv-horizontal` scroller. Left/Right moves focus
between enabled row items. At the left edge of main content, Left enters
the navigation rail at Home. Editing, dialogs and fullscreen playback keep
their own key handling. Up/Down leaves the row. Home follows rail order
even behind the fixed hero. Vertical movement in Live stays in the current
column or moves to the shared header. Up from the first channel reaches
its search field. Scroll only as far as needed to reveal the focused item.
Focus scrolls the item into view without opening or playing it. Pointer-only
side arrows advance a visible group and focus the newly revealed item. They
appear only when content overflows and disable when the first or last item
is fully visible, even if the outer padding or card gap is still offscreen.
Arrows stay outside remote and Tab focus. The right arrow sits in the safe
area. In the compact main layout, the left arrow uses the edge of a scrolled
row. At the start of the row it is hidden and ignores pointer input so the
first card remains unobstructed.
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
list rows. No text is below 22px. Text is set in Atkinson Hyperlegible Next and
content and channel titles in Archivo; both are bundled variable fonts
(`@fontsource-variable/*`, Latin subsets), so webOS and Tizen render the same
faces. Local [symbol font subsets](../../apps/tv/public/licenses/TV-symbol-fonts.md)
load on demand for supported characters. Other scripts fall back to the system
sans. Colours follow the main
app: graphite surfaces with its selection blue (`--tv-accent`) for brand and
progress, red only for live. Styles use these tokens instead of literal sizes. Windows
narrower than 1400px redefine the tokens to the earlier, denser scale.
Virtualized channel rows keep a 9px spacing, which the list's step assumes.

Main content starts 16px after the main menu's icon rail (`--tv-rail`).
The right and vertical safe areas retain their responsive sizes. The rail uses
64px at rest and 156px when open, 60px and 140px at widths up to 1400px,
and 56px and 136px at widths up to 900px.
While focus is in the rail its labels and a scrim appear over the
page; with a pointer they appear only while the cursor is over the rail.
Under remote focus the rail's box keeps its width: a label and its plate are
drawn by the button's `::before` and never cover a control underneath. Under a
pointer `MainRail` sets `.rail-open` and the box takes `--tv-rail-open`, so a
whole row takes the click and the cursor can travel along a label. It opens
when the cursor enters the icon rail, lasts while the cursor is within the
open rail, and closes when a section is chosen, which frees the page under
the labels at once; it opens again from the icons. Nothing but opacity
animates.

`apps/tv/src/focus.css` loads last and owns the three state signals. None of
them is a line: no focus ring and no side or bottom bar.

- Focus is one light plate (`--tv-focus-bg` with `--tv-on-focus` text) on
  buttons, fields, list rows and guide cells. Artwork cards scale to 1.08 and
  neighbouring cards keep their brightness. A checkbox lights its
  whole row; scrollable text lifts one tone and lights its scrollbar thumb; the
  seek bar grows.
- Selected (current nav item, settings category, tab, category, day) is the
  tonal `--tv-selected` fill.
- On toggles (`.tv-toggle`, such as Saved) show a filled glyph and no border.
  Primary buttons are the heavier tonal fill at rest, so nothing but focus is
  light.

Settings, Appearance offers colour themes (`libs/tv/util/src/themes.ts`):
Graphite, the default in `tokens.css`, and dark presets of the main app
(Catppuccin Mocha, Tokyo Night, Dracula, Nord, Gruvbox Dark, Rosé Pine). A
theme is a set of colour tokens put on the root element by `applyTvTheme`;
Graphite sets none. Styles therefore take every colour from a token, and
scrims use `rgba(var(--tv-bg-rgb), a)`. The choice previews at once, is saved
with the Appearance form as `UserData.theme` (an unknown value reads as
Graphite) and is not part of phone settings. `themes.test.ts` holds each
palette to the contrast the focus plate, text and accent need.

A pointer (mouse, air mouse, Magic Remote) moves the same focus to the button
under it. Moving it sets `.tv-pointer` on the root element, which reveals the
pointer-only rail arrows; the next arrow key removes it.

Empty Favorites tabs are disabled: dimmed to 40% and skipped by spatial
navigation. Chromium 68 constraints apply: no flex `gap`, no
`backdrop-filter`, transitions only on `transform` and `opacity`, and no
blurred shadows for focus.

## Media feasibility is a separate gate

The API proxy does **not** relay media. Native video opens provider URLs on the
TV. Standard HTML video cannot attach arbitrary MAG Authorization/Cookie,
Referer or User-Agent headers. A tokenized `create_link` URL may work directly;
a provider requiring those headers needs a separately designed media relay.
No relay or transcoder is included in this prototype.

HLS URLs whose pathname ends in `.m3u8` use a native `<source>` with explicit
`application/vnd.apple.mpegurl` before `load()`, following LG's native transport
selection contract. If a live account explicitly advertises HLS, even as the
only format, a native failure can load the local `engines/hls.js` light build
and try the same playlist once before any advertised alternate format.
An inferred extension alone does not opt a source in. The light build needs
MSE and CORS access to the playlist and segments. It does not provide DRM
or alternate audio and subtitle tracks. This does not solve every signed-link rejection;
provider session and media access still require separate checks. Query parameters remain unchanged;
other URLs retain native format detection except for raw live MPEG-TS.
For an exact live `.ts` URL on a Media Source Extensions device, the player
can load the local `engines/mpegts.js` script when native transport is unavailable
or rejected. The development server and TV packages serve the same script.
It uses the original URL under browser media access and CORS restrictions.
An unsupported engine leaves the original native path available if untried.
Stop/switch removes both `src` and
child sources, and source-level errors reach the playback retry UI. This does
not add headers, rewrite manifests or proxy media.

The explicit HLS source, bounded seek restoration and visibility pause are
standard HTML-video paths shared by both platforms. The Samsung device report
covers HLS playback and seek on one model. Other codecs, models and app
visibility transitions still need device testing.

Settings exposes an opt-in direct catalog request and a separate media HEAD
probe. While it runs, the check button stays focusable and marked
`aria-disabled`; disabling a focused button would drop remote focus to the page.
A readable HEAD response establishes HTTP reachability only, not native
codec, audio, seek or HLS support. A failed CORS probe does not prove native
video failure. Real subscription credentials must be entered through Sources.

LG documents the target engine in the [CLI guide](https://webostv.developer.lge.com/develop/tools/webos-tv-cli-dev-guide),
[Back handling](https://webostv.developer.lge.com/develop/guides/back-button),
[mediaOption](https://webostv.developer.lge.com/develop/guides/mediaoption-parameter)
and [streaming support](https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm).
See the [development and device checklist](../development/tv-development.md)
for commands and the exact distinction between mock and hardware verification.

## Languages

Components keep their English texts. `startTvLanguage` (`libs/tv/ui/src/language.ts`)
hooks into Preact's `options.vnode` and replaces text children and labels with
the entry from `libs/tv/ui/src/languages/<code>.json`: exact texts under `words`,
texts with values under `patterns` (`{1}` inserts a captured group, `{t1}` its
translation). A text without an entry stays English. The TV's language is the
default; Settings → Appearance → Language overrides it, and Save reloads the app.
`language.test.ts` requires every file to cover the same texts. It also reads the
fixed texts of the TV screens (element text and labelled props, see
`libs/tv/testing/language-texts.ts`) and fails when one has no entry. A new or
reworded text needs an entry in every language file, or a line in
`libs/tv/testing/language-english-only.json` when it stays English. Texts built
in plain `.ts` code are not covered by that check. `tvDisplayTitle` and `asName`
mark provider titles and other names so they are never translated.
