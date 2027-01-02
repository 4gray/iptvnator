# PWA Self-hosted Architecture

This document describes the browser PWA and self-hosted Docker path.

## Ownership

- `apps/web` owns the Angular browser UI and PWA service worker configuration.
- `apps/web-backend` owns the browser-only backend proxy for remote playlist,
  Xtream, and Stalker requests.
- `docker/` owns the production self-hosted image that bundles the PWA and
  `web-backend` into one container.

The old external `4gray/iptvnator-backend` repository is not required for the
default self-hosted deployment. Sync behavior from that repository only when a
change intentionally restores or imports missing backend capabilities.

## Runtime Security Updates

Development and CI use Node 24.22.1 from `.nvmrc`; the three main Docker
stages pin the same patch through `NODE_VERSION`. This version includes the
October 2026 Brotli, TLS, DNS and HTTP fixes. Keep `body-parser` at 2.4.0 or
newer for its separate compressed-request crash fix: updating Node alone does
not fix that dependency.

Rebuild and recreate deployed containers after runtime updates. Rebuilding
JavaScript or pulling an image without recreating the container leaves the
running Node process unchanged. The optional TV container validates its base
runtime; follow [its build instructions](../../docker/tv/README.md) to supply
a patched base rather than reusing the older published digest.

## Desktop-hosted server

In **Settings → Connectivity**, choose a mode, enter its settings, then click
**Start server**. Each mode serves the bundled browser app and API under
`/api` from one Electron utility process. They share the same instance ID,
device records and SQLite database at `hosted-server/databases/iptvnator.db`.
Each mode retains the configuration used the last time it started successfully.
Switching modes also retains unsaved edits for the current app session. Custom
HTTPS has its own network interface selection, which defaults to loopback.
If the saved Home network address is unavailable at startup, the library runs
on this computer only. The app retries the saved address on its next launch.

| Mode              | Listener                                                                       | Client address                                    |
| ----------------- | ------------------------------------------------------------------------------ | ------------------------------------------------- |
| Home network      | HTTP on the selected private IPv4 interface or loopback for this computer only | The selected LAN address and port 4334            |
| Custom HTTPS      | TLS on the selected interface and configured port (443 by default)             | The HTTPS origin                                  |
| Cloudflare Tunnel | HTTP on `127.0.0.1:4335`                                                       | The public HTTPS origin through Cloudflare Access |

For native HTTPS, enter absolute paths to the PEM certificate chain and matching
private key. The hostname must resolve to the host from the client and match a
certificate the client trusts. If a selected win-acme leaf certificate ends in
`-crt.pem`, Custom HTTPS can use the adjacent `-chain.pem` when it contains the
same leaf and its ordered issuer chain. An older External HTTPS proxy profile is left
stopped on upgrade. Its saved Custom HTTPS, Cloudflare Tunnel and Home network
profiles remain available to start manually. Each hosted listener checks its
Host and Origin before processing browser requests. Home network also checks
the peer's subnet. Standalone Docker uses its own listener and configuration.

The running desktop server shows its active mode and device address. If it is
running for this computer only, open **Share on home network**, select an
address, and choose **Restart and share** to require pairing on that network. Use
**Pair a device** to open an invitation QR in Home network and HTTPS modes.
On Android, open **Settings → Connectivity → Scan QR code**, then compare the
matching code after the request appears and approve on the PC. The invitation
expires and the hosted database retains only the digest of each issued device
credential. In a regular browser, open the invitation, choose **Pair this
browser**, and compare and approve the code on the PC. The browser remembers
its own device credential. **Revoke access** removes that device's access.
Home network requires pairing, including for hosts upgraded from open LAN
access.

For a TV without a camera, open **Pair with server** in the Android library
settings. Approve on the PC, or pair a phone and enable **Allow this device
to approve pairing** before using **Scan TV QR**. The phone and TV use the
same active server endpoint. A regular QR reader can open the TV approval
page over HTTPS if the owner has set a separate **Phone approval password**
under **Approve TVs from your phone** on the desktop.
The short-lived browser session uses a Secure, HttpOnly cookie. The approval tab
keeps the public request ID in its history entry so a refresh can resume the
pending request. The TV keeps the claim secret needed to retrieve its device
credential.

In **Paired devices**, **Revoke all paired devices** cancels invitations,
pending approvals and existing device access across all connection modes.
Hosting continues. **Reset connection setup** also stops the server, disables
automatic startup and clears the local access code, phone approval password,
saved network settings and local connector credential. The library, profiles
and server identity stay in place. The reset does not delete the remote tunnel.

The desktop stops the worker and any pending sign-in before resetting the
connection. It clears credentials inside a SQLite transaction and keeps a
`.connection-reset-pending` directory in the hosted data directory until file
and settings cleanup and the transaction commit finish. A failed cleanup
rolls back database changes, but files already removed cannot be restored.
If setup is interrupted, correct any file access problem and choose **Reset
connection setup** again. Hosting stays off until the retry succeeds, including
after restarting the desktop app.

### Cloudflare Tunnel

Under **Settings → Connectivity**, select **Cloudflare Tunnel**. Builds
without the browser setup CLI open the manual form directly. In other
builds, choose **Use advanced/manual setup** to open that form.
With **Use my own Cloudflare connector**, run the connector on the same
computer and keep its token outside IPTVnator. For a bundled connector,
paste its token or a supported `cloudflared service install` or
`cloudflared tunnel run --token` command. The app extracts the token and
never executes the pasted command. Confirm that Access protects the hostname.

On builds that include the setup CLI, **Sign in to Cloudflare** lets you
select an existing remotely managed tunnel. On Linux this requires
`secret-tool` in a system directory and a working Secret Service in your
desktop session. If the helper is missing, use the manual form. The wizard
reads all pages of accounts, tunnels and Access applications before offering
choices. Each list supports up to 1,000 entries. For longer lists use manual
setup. The temporary session reads account and Access configuration and
requests cloudflared write permission
to [retrieve the tunnel token](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/remote-tunnel-permissions/).
IPTVnator does not provision resources. Check the hostname before starting.
The app checks the selected route again, closes the temporary CLI profile
and then starts hosting. The sign-in expires after ten minutes. If a
cleanup error appears, check the instructions before retrying.

For the bundled connector the desktop waits for a complete console or JSON
record announcing the metrics port on `127.0.0.1` from its own process.
Until that announcement, the connector shows as starting. A successful
local `/ready` probe requires HTTP 200. A failed probe reports an error.
This local check is separate from verifying the public Access route.

Publish an HTTP upstream of `http://127.0.0.1:4335` and preserve the public Host header. Cloudflare provides the public TLS endpoint. Existing saved configurations with origin certificates continue to use TLS. Enter the public HTTPS origin, Zero Trust
team name and Access application AUD tag in IPTVnator.

Protect the public hostname with Access and enable Managed OAuth with dynamic
client registration. Add the exact redirect
`org.tvshell.iptvnator://oauth/callback` to the allowed URIs. Configure the
Access policy for the intended viewers. The origin verifies Cloudflare's
signed application assertion on protected requests. The only optional public
pairing paths are described below. The browser web player uses
its Access session. Android opens **Sign in with Cloudflare Access** from the
in-app QR scan and uses the returned OAuth session for its bundled player.
While the browser is open, Android keeps one pending sign-in in its encrypted
credential store for up to ten minutes. A recreated activity can accept the
matching browser result or callback link once. Canceling or starting another
pairing invalidates the pending sign-in.
In Cloudflare mode the host creates a one-time invitation under **Connect a
device**. After Access sign-in, Android registers a device key from its encrypted
credential store. Open a separate invitation in a browser and choose **Connect
this browser** to register it. This also reopens the host's library after a
voluntary disconnect. The host closes the QR panel when that invitation is used.

The host caches Cloudflare signing keys for five minutes. An unfamiliar key ID
triggers a shared refresh. After the initial download, further refreshes are
limited to one per 30 seconds. Assertions with unverified keys are rejected.

Cloudflare library API requests require both Access and a registered device.
The host stores only key digests. Revocation blocks the device until it signs
in through Cloudflare and uses a fresh invitation from the host. Android
clears the configured server and switches to the local library when it receives
the revocation. Manually disconnecting also clears the server address.
Existing Cloudflare clients need one fresh invitation after upgrading the host.
The host can enable **Allow this device to approve pairing** for a paired
Cloudflare device. Its Android **Pair a device** action creates a short-lived,
single-use QR. The recipient still signs in through Access. Removing permission
or revoking the issuing device invalidates its outstanding invitations.

#### Optional TV approval through Cloudflare

A new TV has no Access session. With only the hostname-wide policy, Access
challenges its first request before it reaches IPTVnator. If you want TV
approval, keep the hostname protected and add two more specific
[Access application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
on the same host. Apply the [Bypass policy](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)
only to these two paths, without wildcards.

- `/api/v1/device-pairing/tv-oauth/start` creates a short-lived request.
- `/api/v1/device-pairing/tv-oauth/claim` checks the TV's private proof.

These two paths accept unauthenticated POSTs. Anyone who can reach the host
can request a pairing code. Keep the parent path, `/approve-tv`, its script,
the callback, approval and all library routes behind Access. For a webOS
client, let [CORS preflight requests reach the origin](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/cors/)
so the host checks the requesting origin and method. The real API requests
still require Access and device registration.

If the tunnel connector also enforces Access, a separate pair of exact
ingress rules for the two paths must precede its protected host rule. Keep
the same upstream, Host header and certificate verification. Leave Access
validation enabled on the host rule. For clients that return to HTTPS, add
the exact redirect `https://library.example.test/api/v1/device-pairing/tv-oauth/callback`
with your own hostname to the Managed OAuth allowlist. Android uses the
native redirect above. IPTVnator does not change these settings. A green
public route check alone does not confirm TV pairing is configured.

For a TV that offers phone approval, scan its QR on a phone paired with
the same library. The approval link carries a short-lived request ID. The
phone gets the sign-in URL from its paired server and asks for confirmation.
The TV keeps the private claim proof and the PKCE verifier. Only the matching
proof can collect the authorization code and invitation, once, after approval
and sign-in. Removing the phone's approval permission also cancels pending
handoffs it approved. The server discards pending requests on restart.

#### Connector and route status

Desktop builds with `IPTVNATOR_BUNDLE_CLOUDFLARED=1` include the connector.
The official Windows x64 packaging job enables this flag and verifies the
packaged connector against the pinned release digest before uploading.
Native Windows x64, macOS x64/arm64, and glibc Linux x64/arm64 builds with this
flag also include the pinned browser-setup CLI and its Node runtime. The
packaging hook checks the official Node distribution digest and restores the
locked npm graph without lifecycle scripts or Cloudflare sign-in. Cross-platform
or unsupported builds retain Advanced setup; no runtime downloads are needed.
Managed mode starts the connector after the local listener and stores its token
using OS-backed encryption. Worker, connector and public Access route status
are shown separately. **Pair a device** stays visible while the public route
check verifies the OAuth challenge. The button becomes available when the
challenge is detected and the managed connector, if selected, reports an active
edge connection. If the connector exits, retry with its saved credential
without restarting the local library. A successful public route test shows
that Access responded. Check sign-in separately in a browser.

**Settings > Connectivity** reads the server and connector status every three
seconds, and the device list every two seconds while the list or a Cloudflare
invitation is open. In Cloudflare mode each server status read also starts the
public route check, unless one is already running. A hidden window skips these
reads; the first status read, which fills the form, and the local invitation
expiry check still run. The section reads once as soon as the window is visible
again. `localStorage['settings:hosted-hidden-poll-pause'] = 'off'` restores
reads in a hidden window (remove by 0.29.0).

The hosted web player leaves Cloudflare authorization and discovery paths to
the edge. Android requests an isolated browser session for sign-in and bypasses
older service workers when opening the same-origin authorization endpoint.

Android keeps the source ID encoded as a single URL parameter for hosted
source, playlist, activity, favorites, history and playlist user-state requests.
This preserves existing IDs containing repeated dots or slashes when the server looks them up.
Each main-frame document owns the bridge requests it starts. Reloading cancels
its pending transfers. Navigation within the same document keeps them running.

For hosted API uploads, the Android bridge hands OkHttp one 64 KiB slice at a
time. The WebView keeps a replayable blob until response headers arrive so a
Cloudflare token renewal can retry the request. The bridge accepts up to
64 MiB per serialized request, including JSON fields and escaping. The hosted
worker applies its own document limit, which defaults to 64 MiB.

The Android bridge streams hosted API responses in bounded chunks, with an
inactivity timeout of 310 seconds for `/api/parse` and 45 seconds for other API
requests. The playlist timeout allows the backend to download and parse the file
before sending response headers. Cloudflare OAuth calls keep a separate
deadline. In Cloudflare mode, the worker sends JSON whitespace every ten seconds
while it prepares an Xtream catalog or an opted-in M3U response. The provider
socket retains its own inactivity timeout. Android skips the leading newlines
only for `/api/parse` replies marked with `X-IPTVnator-JSON-Heartbeat`, up to
128 bytes and 15 minutes after the bridge starts reading the reply. Playlist JSON
keeps its full 64 MiB response budget and uses the same encoding with or without
a heartbeat. Xtream heartbeats count toward the normal response budget and
retain the inactivity timeout. Closing the M3U URL import dialog aborts the
bridge's download.

Android callback, token renewal and playback still require a live Access
application for end-to-end validation.

Owner operations and **Use this server** use private Electron-to-worker IPC.
Desktop source sync checks the stored instance ID before using that transport
for an existing loopback profile. Server transitions are serialized. Stopping
the server closes its listener and any bundled connector. Existing autostart
settings migrate to Home network with pairing, and an explicitly selected
mode is remembered for subsequent autostart. The worker clears the desktop
profile and test-directory overrides to keep its database separate.

The desktop package includes `web-backend:build` and `web:build-hosted`.
The hosted browser app is a separate build from the desktop renderer and
standalone Docker PWA.

## Runtime Backend Configuration

The PWA reads `window.__IPTVNATOR_CONFIG__.BACKEND_URL` through
`apps/web/src/app/services/runtime-config.ts`. The static placeholder lives at
`apps/web/src/assets/app-config.js` and keeps hosted builds working without
Docker-specific values.

The Docker entrypoint rewrites `assets/app-config.js` at container startup.
`ngsw-config.json` explicitly excludes this file from Angular service worker
asset hashing so a runtime rewrite does not break cache validation.

## Player-loading rollback

The renderer warms the M3U player route and the configured web engine after the
first route settles and a saved source is available. An empty workspace waits
for a source. Each web engine also loads on demand when playback needs it.
The PWA service worker can fetch the same assets independently for offline use.

## Service Worker Build

The hosted pairing pages and the TV OAuth callback are server routes.
Keep `/approve-tv` and `/api/v1/device-pairing/tv-oauth/callback` outside
Angular service worker navigation so an installed PWA does not serve the
player in place of the approval page or consume the browser callback.

Use the PWA build configuration for browser deployments:

```bash
pnpm nx build web --configuration=pwa
```

The build must emit these files in `dist/apps/web`:

- `ngsw-worker.js`
- `ngsw.json`
- `safety-worker.js`
- `worker-basic.min.js`

Angular also emits hashed font and media assets under `dist/apps/web/media/`.
Keep `/media/**` in `ngsw-config.json` so the PWA service worker can cache
bundled fonts, including Material Icons.

The Angular service worker is a browser/PWA feature only. Packaged Electron
loads the same Angular production bundle from `file://.../app.asar/web`, but it
must not register `ngsw-worker.js`; otherwise a desktop update can leave the
first Electron window controlled by a stale file-origin service worker and serve
old chunks from Electron `userData`. Electron clears legacy `serviceworkers` and
`cachestorage` storage from its default session before loading the packaged
renderer so existing desktop installs recover on the next startup without
clearing unrelated app storage.

`web:serve-static` serves `dist/apps/web` and builds with `web:build:pwa`, so it
exercises the same output layout as Docker. If Nx daemon state returns stale
service worker outputs while changing build options, run:

```bash
pnpm nx reset
pnpm nx build web --configuration=pwa --skip-nx-cache
```

## Application updates and offline recovery

The global update panel and Settings → About share one `PwaUpdateService`.
It checks when a worker first controls the visible, online page, when the
page returns to the foreground, and when the browser returns online. About
checks the app's origin on demand and reports the result in the version card.
Either `VERSION_READY` or a successful `checkForUpdate()` returning true marks
the new build ready. A manifest fetch failure resolves false without a version
event, so the explicit check offers Retry. `NO_NEW_VERSION_DETECTED` clears
an obsolete failure notice while preserving pending reloads. Refresh is
explicit, warns that playback stops, and retains the browser's unsaved-settings
beforeunload confirmation. Later check or candidate failures retain an already
pending Refresh action. The deferred card uses the desktop notification's
bottom-right layout and respects the bottom safe area. It moves up while an
unsaved-settings bar, connection notice or snackbar is present, so both sets of controls remain
reachable. Dismiss hides a failed or ready notice until the status changes or
the page is loaded again. Background checks continue, and About keeps the
current status and update action. Unrecoverable cache errors keep the recovery
notice visible and request a reload without claiming a new version is ready.
Notifications use the normal translation pipeline;
the English fallback dictionary is prefetched with the app shell so a first
offline reload retains readable recovery controls. The app shell also caches
the offline profile picker illustration so it appears even on the first
offline visit. Other mascot images load on demand. Electron uses its desktop
updater, and the Android TV Shell updates the web bundle with its APK. Both
runtimes disable the browser updater. The Android shell applies this in Touch and
TV layouts, including when it opens a hosted library. A hosted library opened
in a regular browser uses the PWA updater.

Docker serves `/ngsw.json` and `/ngsw-worker.js` without HTTP caching or the
SPA fallback. A missing manifest returns 503 so a temporary deployment
problem preserves Angular's existing worker and cache.

Angular service worker 22.3.4 is pinned with
`patches/@angular__service-worker@22.3.4.patch`. A failed candidate download
previously moved the driver to `EXISTING_CLIENTS_ONLY`, making a subsequent
offline navigation return an empty 504 even though the installed version was
healthy. The patch retains the previous driver state after a failed candidate;
it does not change candidate hash verification, initial installation or the
degradation of a corrupt installed version. Explicit checks can also report a
cached version as ready when it is newer than the requesting page's version.
This recovers when a page misses the original ready event. Retire the patch
when an upstream worker passes the same regressions without it.

`pnpm nx run web-e2e:test-service-worker` exercises the installed Driver methods.
`pnpm nx run web-e2e:pwa-updates` builds the production PWA and uses its real
worker, with isolated HTTP fixtures for manifest/candidate 503 and hash mismatch,
offline reload, successful retry, persisted sources/theme and unsaved-settings
cancellation.
The normal dev-server E2E suite is not a substitute for this worker check.

## Xtream request cancellation

Xtream import signals travel as a separate, renderer-local argument to
`DataService.sendIpcEvent`, never inside an IPC or HTTP payload. The PWA's
on-demand `pwa-xtream-request.ts` transport unsubscribes the caller's pending
target-registration wait or catalog GET when aborted. A category failure can
therefore settle sibling requests before releasing the import's busy hold.
The Xtream proxy also cancels the provider GET when the browser disconnects,
so an abandoned guide row or import does not keep an upstream socket busy.
Xtream uses the same bounded `ProviderTargetClient` as M3U and Stalker, so its
one missing-target recovery attempt is covered by the same abort subscription.
Provider-target registrations remain shared between independent callers;
cancelling one reader does not cancel another. Registration POSTs have a 30-second HTTP timeout so an unresponsive backend cannot
retain an unbounded registration promise. Catalog GETs rely on the backend
inactivity timeout and caller cancellation, with no browser wall-clock deadline
that could cut off a healthy large transfer. Cancelled imports do not show error
toasts.

## Web Backend

The current self-hosted PWA uses these `apps/web-backend` routes:

- `GET /health`
- `GET /config.js`
- `POST /provider-targets` with `{ "url": "<provider-url>" }`
- `GET /parse?targetId=<id>`
- `GET /xtream?targetId=<id>&username=<u>&password=<p>&action=<action>`
- `GET /stalker?targetId=<id>&macAddress=<mac>&action=<action>`
- `GET /stream/audio/status`, `POST /stream/audio/tickets` and
  `GET /stream/audio/play/<ticket>`: see [Audio conversion](#audio-conversion)

Source synchronization adds `background=1` to `/parse` so each provider hop
uses the 30-second background idle timeout. On-demand downloads use 120 seconds.
Current browser, Android and TV clients send `keepAlive=1` to accept a streamed
JSON response through Cloudflare. Registration failures and provider errors that
arrive before the first heartbeat retain their HTTP status. After a heartbeat,
the client reads the error status and code from the JSON body. Clients using the
default request continue to receive the HTTP status with the final JSON.
The playlist route sets the JSON media type, `nosniff`, and a sandboxed content
security policy before streaming any bytes. The heartbeat changes only the
leading whitespace, so it preserves the Android bridge's JSON byte budget.

The route semantics that do not depend on Express live in shared, framework-free
entries, so another transport of these routes (the TV app's webOS service and
its direct gateway) answers identically and supplies only its HTTP client,
target registry and, where it applies one, host guard.
`@iptvnator/shared/interfaces/provider-gateway` normalizes the query, builds the
Xtream and Stalker provider requests and success replies, and owns the request
timeouts and the `PROVIDER_TARGET_NOT_FOUND` body.
`@iptvnator/shared/m3u-utils/url-playlist` builds the `/parse` playlist. Neither
uses a Node built-in. A runtime without the `URL` and `TextEncoder` globals
(Node 8, for example) must install them before loading either entry; the
playlist builder also needs `crypto.getRandomValues`, and `atob` or `globalThis`
to decode Base64 ClearKey keys.

Server storage adds versioned routes under `/v1`. Source synchronization uses
the source-specific routes below; the older whole-document/user-state routes
remain compatible but do not enable viewing-activity synchronization:

- `GET /v1/instance` (always public): `{ service, apiVersion, instanceId,
storage: 'server' | 'none', auth: 'none' | 'token' }`
- `GET /v1/instance/status`: playlist count, database size and path
- `GET /v1/playlists[?view=meta]`, `GET|PUT|DELETE /v1/playlists/:id`,
  `DELETE /v1/playlists`: whole playlist documents; `GET` sends an `ETag`
  and answers `304` to a matching `If-None-Match`, and
  `PUT ...?keepPayload=1` keeps the stored `playlist`, `items` and
  `header` fields (`409 payload_missing` without a stored row); every `PUT`
  answers with the new `ETag` and `X-Replaced-ETag`, the version it
  replaced, and one with `If-Match` answers `412 conflict` when another
  write replaced that version, one with `If-None-Match: *` when the
  playlist exists already
- `GET /v1/user-state`, `PUT|DELETE /v1/user-state/:namespace/:playlistId`:
  Xtream favorites, recently viewed, collection snapshots and playback
  positions, one JSON value per namespace and playlist; `GET` adds a
  content tag per entry (`tags`), and a write with `If-Match: "<tag>"` or
  `If-None-Match: *` answers `412` with the current value and tag when the
  entry changed since, and a `PUT` for a playlist the server does not have
  answers `404 playlist_missing` (the client drops that edit), so an edit
  queued on another device cannot bring a deleted playlist's state back
- `GET|PUT /v1/app-state/:key`

- `GET /v1/sources`: portable source definitions and revisions, without uploaded
  M3U bodies; collection `ETag` and conditional `304` reads
- `GET /v1/sources/:id`: complete definition, including uploaded M3U text
- `PUT /v1/sources/:id`: create with `If-None-Match: *`; matching source
  fingerprints return the existing source and its ID. M3U URL imports preserve
  path slashes and fragments. Clients reject an older server's remap to a
  different M3U URL before merging local activity. Persisted activity
  fingerprints retain their original format.
- `PATCH|DELETE /v1/sources/:id`: require the current `If-Match` revision;
  stale edits return `412`, missing revisions `428`
- `DELETE /v1/sources`: requires the collection revision
- Source `If-Match` checks compare weakly, so the `W/"…"` form that nginx's
  gzip gives a response ETag still matches its revision; `If-Match: *`
  returns `412`, because it names no revision

Instances with server storage advertise the additive `sources-v1` capability.
Source mutations and legacy document mutations invalidate the same revisions.
Revision checks and writes run synchronously in one server turn. A source
update never upserts a deleted record. Source operations project only portable
connection fields; embedded user/session fields in existing documents survive.
Clients send `X-IPTVnator-Instance-Id`; a different database identity returns
`409 instance_changed` and requires reconnecting before source mutations.
Whole-document reads materialize raw M3U uploads for existing clients such as
TV; lightweight metadata and source inventories still exclude those bodies.
Those reads use the canonical channel normalizer and deterministic per-source
channel IDs, including distinct IDs for duplicate URLs. An established browser
can therefore adopt an upload without retaining channels that lack lookup IDs.

Server storage lives in `apps/web-backend/src/app/storage/`. With
`IPTVNATOR_STORAGE=server`, `main.ts` opens the shared database through
`initDatabase()` (path from `IPTVNATOR_DATA_DIR`), so the server has the same
schema and migrations as the desktop app and writes playlists with the
shared row codec. It adds two server-only tables: `server_user_state` for
Xtream user data, and `server_playlist_meta`, a copy of each document
without its M3U payload fields that metadata reads use instead of walking
the payload blobs (filled once on open for rows written without it). ETags
come from an in-memory revision counter; the server is the only writer of
its database. Storage errors are logged by error name and code only, because
Drizzle messages can carry bound values such as portal credentials. With
`IPTVNATOR_ACCESS_TOKEN`, every route except `/`, `/health`, `/config.js`
and `/v1/instance` requires `Authorization: Bearer <token>`, the proxy
routes included. The PWA supplies this token only to the configured backend
origin and API path. Browser app state written through
`/v1/app-state` is stored under a `client:` key prefix, apart from
server-owned keys such as the instance id.

`pnpm nx run web-backend:serve` starts the backend by hand on port 3333 with
`TSX_TSCONFIG_PATH=tsconfig.base.json`, which `tsx` needs for the
`@iptvnator/*` path aliases. `apps/web-e2e/playwright.config.ts` does not use
that target: it launches `node --import tsx apps/web-backend/src/main.ts` with
an `env` that mirrors the target's. Nx `run-commands` starts its command in a
detached process group, and Playwright stops a `webServer` with a
process-group `SIGKILL` (`taskkill /T /F` on Windows). The kill therefore
reached only `pnpm`/`nx`, and the orphaned server kept port 3333 after the run.
`apps/web-backend/src/app/project-config.spec.ts` fails if a Playwright config
launches the backend through Nx or its `env` drifts from the `serve` target.
`WEB_BACKEND_PORT` (default 3333) relocates the E2E backend and the
`self-hosted.e2e.ts` URLs, like `MOCK_PORT` does for the mocks. Use it when
another worktree holds 3333. `server-storage.e2e.ts` talks to a second
backend from the same config, launched with `IPTVNATOR_STORAGE=server` on
`STORAGE_BACKEND_PORT` (default 3334) and a data directory named after the
Playwright process, so every run starts with an empty store. `profiles.e2e.ts`
has a third one (`PROFILES_BACKEND_PORT`, default 3335): turning household
profiles on makes every page of a server ask "who's watching", so those
specs cannot share the server the others run against in parallel. The `web:serve` entry can stay on Nx:
`@angular/build:dev-server` runs inside the Nx process, so the group kill
stops it. Playwright launches that command itself even outside CI: the
web-e2e targets carry no Nx `serve` dependency, because Nx refuses a
non-parallel task with a continuous dependency. The mock servers follow the
same rule; see [Xtream mock Playwright integration](xtream-mock-server.md#playwright-integration).

The PWA continues to use `PwaService`. A selected source server also supplies
its backend base URL for browser provider proxy calls. Electron provider
requests remain owned by the Electron backend and preload bridge.

Stalker authentication also supports LAN HTTP origins without `crypto.subtle`:
its SHA-1 prehash and optional MAC-derived SHA-256 device IDs use the shared
protocol hash fallback described in [Stalker contracts](stalker-portal.md).
HTTPS retains native Web Crypto. This compatibility path does not encrypt
HTTP or enable browser features that require a secure context, such as service
worker registration.

### Audio conversion

Browsers other than Safari do not decode AC-3, E-AC-3 or DTS, so such a stream
plays without sound. `GET /stream/audio/play/<ticket>` relays a registered
provider stream through FFmpeg: the picture is copied, the first sound track
becomes stereo AAC at 192 kbit/s, and the reply is a continuous MPEG transport
stream (`video/mp2t`). This is the only route that carries media through the
server; every other playback reads the provider directly.

- The provider is read by the backend's validated client and piped into
  FFmpeg's standard input. FFmpeg never opens a URL, so the provider URL
  policy, address pinning and redirect checks hold for every hop.
- `POST /stream/audio/tickets` with `{ "targetId": "<id>" }` (an id from
  `POST /provider-targets`, never a raw URL) sits behind the access guard and
  answers `{ "ticket": "<random>" }`. A ticket expires 30 minutes after
  its last conversion ended, never while one runs, so a player's own
  reconnects keep working. With every conversion taken the ticket route
  answers `429 audio_conversion_busy` as well. The play route is the one route the access guard lets through
  without a token, because a media element cannot send an `Authorization`
  header; the ticket is its credential. In Cloudflare Tunnel mode the device
  check still refuses it, so conversion does not work there yet.
- `IPTVNATOR_AUDIO_CONVERSIONS` limits conversions at once (default 2, `0`
  turns the route off). A request beyond the limit answers `429
  audio_conversion_busy`.
- `IPTVNATOR_FFMPEG_PATH` names the program (default `ffmpeg` on `PATH`). The
  Docker image installs it. Without a working program the route answers `503
  audio_conversion_unavailable`, and `GET /stream/audio/status` answers
  `{ "available": false, "maxConversions": <n> }`.
- A converter that produces nothing, a provider that cannot be opened and a
  provider that sends nothing for 30 seconds end the relay; before the first
  byte the answer is `502 audio_conversion_failed`.
- When the client disconnects, the provider connection is closed and FFmpeg is
  killed, so the provider sees one connection for one viewer.
- The reply sets `X-Accel-Buffering: no` so the bundled nginx passes the
  stream on as it arrives. Neither the URL nor FFmpeg's output is logged.

The input container is probed, so a transport stream and a progressive
Matroska file both convert. There is no seeking: the relay plays from where
the provider starts.

The client is the "Sound converted on the server" lab (`serverAudio`, web
version only; see [labs.md](labs.md)). `PwaAudioRelay` (the `AUDIO_RELAY`
token, `null` in the desktop app) asks the status route, registers the stream
as a provider target, takes a ticket and returns the play address.
`WebPlayerAudioRelay` is the web player view's last stage before the engine:
once the viewer chooses "Turn on sound" in the silent-audio notice, the view
plays the relay address as MPEG-TS (mpegts.js) for this video only. It is
offered for a live stream that is MPEG-TS, or an Xtream live playlist with an
MPEG-TS twin (`liveAutoTsUrl`); a plain HLS or DASH address, a protected
stream and a film are not relayed. A relay that fails before its first picture returns the view to the provider's stream with a notice; after that a failure is an ordinary playback issue.

## Shared source library

The self-hosted PWA discovers the runtime `BACKEND_URL` before Angular bootstrap.
A stateless backend reporting `storage: none` retains standalone behavior.
An older stateless proxy answering discovery with HTTP 404 also retains the
original library; pending discovery can recover the same way. Confirmed server
profiles retain their cache and recovery controls on discovery failure. If
initial discovery was unavailable, a temporary `pending:` selection resolves
back to the original local library after a valid stateless response. It reloads
without disabling future discovery or overwriting a newer selection from another
tab. Promoting a pending selection to a confirmed instance also checks that the
saved selection still matches; a newer connect or disconnect wins. The initial
runtime discovery probe preserves choices made by another tab while it waits.
Confirmed source-server profiles never use the stateless fallback.
Once a server is selected, network/authentication/compatibility errors do not
silently select local storage. The recovery banner remains available even when
the initial source inventory cannot load. When the server rejects credentials,
the banner links to Settings → Connectivity to update the access token. If a new
probe fails because the server is unavailable, the banner offers **Retry
connection**, even after an earlier credential rejection. Malformed saved
connection data or unavailable browser storage does not prevent Angular
bootstrap. A recovery alert links directly to the Server settings without
discarding the saved data.
An unreadable native `source-server.json` selects a separate recovery database
and browser-storage namespace. Inventory reads fail closed while Server settings
allow explicit reconnection or disconnection; the standalone library and prior
server projections remain intact. Native configuration saves use a flushed
private temporary file followed by an atomic rename.

Settings → Connectivity connects a desktop or browser client, refreshes the
library, previews/imports original local sources, and disconnects. Connection
help links to the [client connection guide](../../docker/README.md#connect-your-clients).
On Android phones and tablets, **Connect** checks the server address, including
any reverse-proxy path. For a NAS, the APK loads the bundled player and connects
to the selected API through Android. The Docker image's default `CLIENT_URL`
works for both open and token-protected libraries. From a connected desktop
library, enter the next desktop's address and confirm it on the device to begin
pairing or reconnect. To start a new Cloudflare Access
connection, choose **Scan QR code** and scan the host's device invitation.
**Advanced → Open hosted web player** opens the server’s own web app. The
optional HTTPS address under **Advanced** is for approving a pairing request.
Rechecking the selected endpoint keeps its saved token when the password field
is empty. Renewing credentials for the same endpoint and instance does not
reload either client. Switching an endpoint or server instance still requires
the native profile restart; disconnecting returns to the retained local profile.
In the desktop and browser **Connection on this device** list, **Add server**
verifies and saves a library without activating it. **Connect** also selects it.
**Edit** keeps the current selection, restarting only for a changed active endpoint.
**Use local library** disables automatic discovery and retains all saved servers.
**Remove** forgets the device record and its credential. Removing the active
server explicitly confirms the return to local. No source deletion is sent.
Android pairing and the legacy recovery form keep their own controls.

**Find on network** (desktop app only) looks for servers when the person asks,
never in the background. `source-server-discovery.ts` in the main process reads
`GET /api/v1/instance` without credentials, redirects or a proxy on ports 4333
(Docker) and 4334 (desktop-hosted) of each private IPv4 network, limited to the
256 addresses around this computer, plus `localhost:4333`. Tunnel and container
interfaces are skipped. A server that answers on several addresses is listed
once by instance ID, with its reverse DNS name when the network provides one. An
open server connects directly; a protected one fills in the address and waits
for the token. A desktop-hosted server is listed without a connect action,
because its guard accepts paired device credentials only and the desktop client
has no pairing flow. When a saved server stops answering and its instance ID
appears at another address, the row offers to edit the saved address. The saved
token is not sent there, because the public instance ID does not prove identity.
A browser cannot enumerate its network, so the PWA has no search. On macOS the
first search can trigger the Local Network prompt and fail until it is allowed.

A pre-existing selected or disconnected server is included without a startup
migration. Electron keeps the selected or last disconnected record at the root
of `source-server.json` and other disconnected records in `others`, with tokens
protected individually. The browser stores names and identities in
`iptvnator:source-libraries` and continues using the original active and
disabled keys. Manual tokens stay in tab storage. Credentials are reused only
for the same API base after an anonymous instance check. Selection also requires
a valid source inventory. A failed attempt leaves the previous selection intact.

Opening the list probes inactive servers read-only for their source counts.
The selected server uses the synchronized source IDs. Standalone counts come
from IndexedDB or the worker's read-only SQLite count. These totals include
M3U, Stalker and Xtream definitions. Failed checks show an unknown count.
Device storage, remote storage and shared caches do not give a reliable
per-library size. Import remains a separate preview and confirmation.
Connection and activity status share a compact summary with timestamps formatted
in the selected UI language.
The form validates full HTTP(S) app addresses before either runtime is called;
the API suffix is normalized centrally. Pending connections announce their
state and make the fields read-only. Failed attempts retain the address and
token for retry; tokens are cleared after successful configuration. Format
errors are associated with the address field, while authentication,
compatibility and connection failures use the live status region.
Connection changes restart/reload the app. Before a forced native restart, the shared
shutdown handler stops managed MPV/VLC and embedded-player sessions and shuts
down the database worker; `app.exit()` itself does not emit `will-quit`.
The original local library is retained. Imports
send definitions only and match M3U URL/raw-text, Xtream endpoint + username,
or Stalker endpoint + MAC fingerprints. Repeating a partial import is safe.

`@iptvnator/services/source-sync` owns connection state, HTTP operations,
conditional source writes and local projections. Startup loads the sync service
only when a server is selected; the always-mounted status host defers its
Material view until a connection or recovery notice is present. A native
settings button remains available if that view chunk fails to load.
The status host sits below the app viewport in both Electron and PWA, so
connection notices use the same bottom position during startup and browsing.
`PlaylistStorageBackend` wraps the selected local store with `SyncedPlaylistStore`; local activity writes stay
local. Source comparisons use SQLite's trimmed/nonempty representation for
projected string columns, so normalized empty headers cannot turn offline
activity into a source PATCH. Raw M3U and payload-only Stalker identity are
compared verbatim. Nullable optional form fields are omitted from source
definitions and compared as absent; the source API still rejects null input.
Remote deletions run the shared cleanup hooks on both runtimes, including
native parental-lock JSON/in-memory state in addition to SQL-owned sidecars.
Per-source markers in profile-scoped localStorage are written before cache
deletion. Failed hooks remain retryable after the row is gone and after restart;
refreshes and source mutations finish this work before reusing an ID. Each ID
has its own marker so one tab cannot overwrite another deletion's pending work.
Bootstrap waits only for local profile readiness, then starts network
refresh in the background. Slow URL providers cannot hold the app behind its
splash: cached sources and settings remain accessible. An uninitialized cache
defers its first inventory read until refresh settles. Electron and the web
backend use a 30-second provider idle timeout per hop when synchronization
downloads a missing or pending URL playlist. Before awaiting cleanup
hooks, an incomplete profile releases the initialization wait so settings/EPG
reconciliation cannot deadlock parental cleanup. The store's ready flag keeps
rejecting incomplete inventory after a failed projection, preserving the loading
error instead of exposing a false empty library. Server
settings bypass the source-loading screen and remain reachable through the
connection banner. Once a local source inventory is ready, a connectivity
notice can be hidden for the current app session without changing profiles or
stopping background retries. Settings → Connectivity can still check the connection
and shows the result there. A missing inventory, rejected token, or server
identity error keeps its recovery controls visible. The status panel uses
**Retry connection** as a secondary action and offers an icon-only dismiss
action for a cached outage. During an outage that blocks startup, retry is
the primary action. For rejected credentials, the primary action opens
Server settings. Removing a saved server uses the destructive tint. A successful projection
publishes its inventory change to refresh mounted views. Its collection
revision advances only after the local
initialization receipt is persisted, so a failed write retries the inventory
instead of accepting HTTP 304 with an unreadable cache. Electron Xtream metadata
paths in `DatabaseService` use the same wrapper.
Accepted connection or uploaded-body edits materialize the writing client's
projection before storing the new revision. URL fetch failures keep the row
pending and force a later inventory retry; title-only edits retain concurrent
channel refreshes and local activity.
Accepted Stalker edits retain their newly negotiated session only when its
canonical fingerprint matches the accepted full-portal connection. Remote
connection edits still clear obsolete session/account/watchdog metadata. The
shared fingerprint check loads lazily with source-session reconciliation.
Changed inventories are revalidated after capturing local IDs/revisions and
before materialization. Pruning considers only that snapshot, so a sibling
tab's later create or replacement cannot be removed by the older response.
Browser pruning checks the revision and marks/deletes in one IndexedDB write
transaction. Profile-local markers block projection writes until cleanup has
finished; conditional retry markers cannot remove a newer revision. Existing
unconditional cleanup markers remain compatible. Ordinary HTTP 304 polls do
not read the cached payloads. Inventory reconciliation loads lazily.
`SourceSyncService.inventory` keeps the ID, title and provider-login flag of
each accepted source in memory, never its connection. It is `null` before the
first accepted inventory (including an offline start) and between a mutation
accepted from this window and the next successful refresh; callers then read the
stored rows.
Browser cleanup operations also claim one profile-wide owner across tabs,
including without Web Locks. A separate empty IndexedDB database grants
ownership only to a version upgrader; its open connection blocks the next
upgrade until every hook settles. Same-version openers retry at a newer version.
Closing/crashing the owner tab releases the connection, so retries do not need
an expiring lease and cannot overtake a slow hook. Source/settings databases
stay accessible while hooks run. Native cleanup retains its exclusive owner.
This follows IndexedDB's [connection queue and upgrade ordering](https://w3c.github.io/IndexedDB/).
Manual and batch M3U refreshes cannot mutate shared definitions. They retain
their captured request URL/User-Agent and discard superseded responses, keeping
the current name, baseline and revision. State reducers reject stale content;
effects republish the canonical persisted row and use its current EPG inputs.
Source IDs are the server's IDs in every local projection. Inventory views reuse
the native payload-free metadata API. Browser metadata omits parsed/raw M3U
and source baselines; opening a shared editor loads one complete local row
before enabling edits and captures its revision. A visible client
polls every 15 seconds and also refreshes on focus, reconnect, visibility and
Electron resume. Failures back off to two minutes; rejected tokens wait for
sign-in. Browser credentials and provider-proxy requests are held until an
anonymous instance probe verifies the selected identity. A mismatched or failed
refresh or an instance-change rejection from a source mutation revokes that
verification before propagating the error; cached sources remain readable, and
requests resume only after a successful verification or explicit reconnection.
Network and gateway outages from either browser provider transport also revoke
verification. The next proxy request waits for a deduplicated anonymous,
uncached instance probe. An outage generation prevents a late response from an
older probe from restoring authorization after a newer failure. The proxy guard
and inventory/view subscriptions load only for a selected server or recovery.
Browser token entries are bound to both the API address and instance ID; a
selection changed by another tab cannot reuse the prior instance's token.
Source API failures, including direct imports, revoke authorization at the
transport boundary for network/parse errors, server 5xx, rejected tokens and
instance-change responses. Namespace discovery alone does not grant access;
the deferred authorization module requires a current successful identity probe.
Unbound legacy entries are never forwarded automatically.
Accepted source mutations schedule an immediate inventory refresh.
Uploaded M3U text is fetched only for changed revisions and parsed locally;
URL M3U snapshots are fetched through the runtime's provider transport.
Source conversion retains channels and raw header EPG URLs from both nested
and legacy top-level parsed M3U documents; stored raw M3U remains authoritative.
Failed URL materialization is marked in the local row and retried even when
the server revision has not changed, including after restart. Successful
projection refreshes an open M3U channel list without publishing it back.
Detected M3U EPG URLs are projected locally while manual/disabled choices
remain device-local. Delayed activity writes retain the latest parsed source.
Authoritative inventory replacement retains only parsed payloads, so removing
a connection field cannot revive its previous value. Active Stalker routes
reconcile changed connections against their persisted rows and restart the
session/catalog only when connection fields differ. A title-only update refreshes
the active source label while retaining its session and catalog. Xtream title
updates likewise refresh the active source label without reimporting content. Backup restore follows
the server's canonical source ID, including local activity and parental locks
when a source added since the last poll deduplicates during import.
Browser profile writes coordinate through an instance-scoped Web Lock when
available. IndexedDB projection and activity commits also read/modify/write
atomically, preserving activity changed by another tab during a download even
without Web Locks. A projection captures the row's presence, source revision
and pending state before materialization, then checks them inside its final
write transaction. An already completed projection of the same revision is
reused; a different revision or deletion rejects the obsolete download without
advancing the collection revision. The next refresh retries against the current
inventory. Activity-only changes still merge into the result.
Single-source deletion captures the cached source revision before its server
request; shared "delete all" captures cached IDs/revisions. Both use the same
conditional per-source pruning and cleanup. Sources created
or replaced by a sibling after the server accepts the deletion retain their
local activity and locks. Settings does not follow this scoped deletion with
an unconditional lock reset. `PlaylistsService` leaves server-mode cleanup to
this queue, so it cannot run unconditional hooks against a replacement row.
Browser reads carry a local metadata snapshot: a stale
activity write raises `PlaylistWriteConflict`, and the existing playlist mutation
retry re-reads and reapplies the edit. Source edits retain concurrent activity
that the caller did not change. Title-only edits also retain a concurrent
channel/EPG projection refresh unless the caller explicitly replaces its parsed
payload. Accepted source metadata is reloaded after every
mutation, so later edits retain their original server revision. Each client
also notifies its views when its collection revision changes, even if a sibling
tab has already updated or removed the shared IndexedDB projection.

Browser source caches use IndexedDB `iptvnator-server:<instanceId>` and prefix
Xtream local user-data keys with that profile. On upgrade, each activity
namespace adopts this browser's existing `iptvnator-server:cache:<instanceId>`
value once if the new profile has no value. Per-namespace migration markers
preserve newer values and prevent cleared activity from being resurrected;
the old cache remains intact. Parked Xtream restore archives adopt the matching
legacy browser instance in the same way: strict reads verify both the scoped
copy and its migration receipt, newer profile values win, and consumption
cannot resurrect the original unprefixed archive. Unverified browsers and native
profiles keep their original archives isolated. Native pending-favorites
conversion enumerates and reads the same selected profile namespace, including
collection-wide reads; it never falls back to standalone archives.
This Xtream migration reads no server user-state
and uploads nothing. An established browser with evidence of having used the
selected instance also adopts legacy M3U/Stalker favorites, recent items,
hidden groups, ordering and curated EPG selections once from `/v1/playlists`, before projecting source definitions. It validates
the instance again before committing, preserves existing local rows and records
a receipt only after success. New clients skip that adoption, and later activity
changes remain local. Browser PIN and category locks are similarly adopted from
the original device keys before the first profile read; migration errors keep
the lock closed. Desktop databases live at
`<data-root>/server-profiles/<sha256(instanceId)>/databases/iptvnator.db`;
the original standalone database is unchanged. Profile selection is cleared
on disconnect and on startup without a saved connection, including environment
inherited by an Electron relaunch. Legacy automatic source recovery does not
run through the server document-store wrapper. Desktop
EPG ownership reconciliation uses the successful local
`source-sync-initialized` receipt in a selected server profile, rather than a
legacy IndexedDB migration receipt. Ordinary standalone profiles still require
the original migration barrier. Offline clients
retain a previously synchronized local projection; shared writes require the
server. There is no offline mutation queue.

Only source definitions synchronize: names, provider endpoints/credentials,
configured request headers, Stalker connection identity and uploaded M3U text.
Absolute file paths, catalog caches, Stalker session tokens, favorites,
recently viewed, viewing progress, EPG data/settings and device preferences
remain local. Stalker identity is retained; provider restrictions on concurrent
sessions still apply. Synchronization does not proxy desktop media through NAS.
Uploaded M3U shares the playlist text, not media files referenced by it. Streams
and relative paths must remain reachable from the receiving runtime.

Browser access tokens live in sessionStorage for that tab and survive a
disconnect and reload in the same tab. Electron encrypts
tokens with OS-protected `safeStorage` when available; Linux `basic_text` is
not treated as protected storage. Otherwise the token lasts for the process
and must be entered again after restart. Electron exposes saved connection
metadata and token availability to settings. The main process reuses the token
for the saved endpoint without returning it to the renderer. Source-sync IPC accepts named
operations, never arbitrary request paths or headers, and refuses redirects.
The main process verifies the configured instance anonymously before sending
tokens or source bodies. Identity, authentication and transport failures revoke
that proof, including direct imports from an already-open preview. Recovery
requires a fresh successful probe; an older in-flight response cannot restore
authorization after a newer failure or profile change.

Renderer code that needs to branch by runtime should use
`RuntimeCapabilitiesService` from `@iptvnator/services` instead of adding new
direct `window.electron` or `DataService.getAppEnvironment()` checks. Keep
feature decisions expressed as capabilities such as `supportsEpg`,
`supportsSqlite`, `supportsXtreamSqliteDataSource`, `supportsDownloads`, or
`supportsManagedExternalPlayers` so PWA and Electron behavior stays auditable
from one shared boundary. `supportsSqlite` requires the complete playlist
storage preload API surface used by `PlaylistsService`, `supportsDownloads`
requires the complete downloads preload API surface used by `DownloadsService`,
and EPG renderer code should use `EpgRuntimeBridgeService` from
`@iptvnator/epg/data-access` instead of calling `window.electron` directly.
Playback-position renderer code should use `PlaybackPositionRuntimeBridgeService`
from `@iptvnator/services` for Electron SQLite persistence and external-player
position update events; `supportsPlaybackPositionStorage` and
`supportsPlaybackPositionUpdates` describe those surfaces independently so PWA
and partial Electron bridges can degrade without direct preload checks.
`supportsEpg` remains the aggregate full EPG capability, while narrower runtime
capabilities cover individual EPG surfaces: import/progress, current-program
lookup, optional current-program batch reads, optional channel metadata,
freshness checks, clear/force-fetch management, channel browsing, and program
search; all of them describe XMLTV. `supportsProviderEpg` is separate: Xtream
and Stalker provider EPG needs only the portal transport, so it is true in the
PWA (`PwaService` forwards `XTREAM_REQUEST` and `STALKER_REQUEST` to the
`/xtream` and `/stalker` proxy routes) and in Electron when both the
`xtreamRequest` and `stalkerRequest` preload methods exist. Gate portal guides
on it and keep the XMLTV parts of portal views (the Xtream XMLTV fallback,
manual EPG mapping) on the XMLTV capabilities. `supportsPlaylistRefresh`
requires the native playlist
refresh/cancel/progress bridge, `supportsXtreamSectionNavigation` is available
in PWA and in Electron when either the SQLite Xtream data source or the Xtream
API transport is available, `supportsDesktopFileSave` requires both
`saveFileDialog` and `writeFile`, `supportsManagedExternalPlayers` requires the
MPV and VLC preload launch methods (`openInMpv` and `openInVlc`), and
`supportsExternalPlayerPathSettings` requires the path-setting methods
(`setMpvPlayerPath` and `setVlcPlayerPath`); a partial Electron bridge must not
expose desktop-only actions in the PWA/shared UI.

## Optional stored Xtream catalogue API

See [server category selection](category-selection.md) for the authenticated
preference resource and scoped catalogue queries. A server with this feature
filters ordinary requests by the shared Default selection when no scope is
specified. Exact-ID artwork lookups remain independent of visibility settings.

A backend with server storage advertises `xtream-catalogue-v1` in
`GET /v1/instance`. Existing clients are unchanged, and a stateless proxy does
not advertise the capability. The optional `GET /v1/playlists/:id/catalog`
requires the same server access policy as the library and the exact verified
`x-iptvnator-instance-id` and an exact `If-Match` playlist ETag obtained from
`GET /v1/playlists/:id`. Wildcards and lists are not accepted. The server checks
that monotonic source generation before and after querying, returning it as
`sourceEtag`; source edits that revert the same credentials cannot publish
under an older generation. It accepts a stored Xtream source ID only, never a
caller-supplied provider URL or credentials. The validated provider HTTP transport
and host circuit breaker enforce the present network policy and response limits.

The query accepts `kind` (`movie`, `series`, `live`), `sort` (`recent`, `title`,
`provider`), zero-based `page`, `limit` (default 40, maximum 100), `category`, `q`
(up to 200 characters) and explicit `refresh=1`. Query terms are bounded,
parameterized Unicode FTS5 token-prefix matches (case/diacritic insensitive);
metadata and category filters never become SQL. Recency and title-rank indexes
serve sorted unfiltered pages without re-sorting the full list. A page contains slim display rows,
total, page, limit, categories and a revision shared by pages of the same index.
Direct playback URLs, provider credentials and unrelated detail fields are not
part of the page. Playback and details continue through existing provider paths.

Indexes are process-local, not persisted catalogue migrations. A source's
existing incarnation plus exact connection fingerprint fences cache reuse;
repoint/deletion/recreation or credentials changing during a download cannot
publish the old index. Concurrent requests for the same generation share a
bounded build, and a superseding request aborts the previous fetch or index
worker. A cold build fetches one title list and one category list, sends bounded
scalar batches to a short-lived worker, and transfers the in-memory SQLite
index back. The server publishes it only after the worker exits and its source
generation is rechecked.
No catalogue file or credentials are written to temporary storage; title sort
and index creation do not block the backend request thread. The hosted desktop
package includes the worker as an unpacked CommonJS resource alongside its
already-unpacked native SQLite module. At most two builds
run at once (including worker cancellation); each worker has a 512 MiB JS heap
limit;
indexes cap rows at 500,000, category rows at 10,000 and SQLite pages at 128 MiB
per index. The retained cache is LRU, at most six indexes and 256 MiB total.
The validated transport independently bounds each upstream response. Successful
indexes expire after six hours, and an explicit refresh can update sooner. A
failed refresh may return the last exact-source index with `stale: true`, never
another account's data. A disconnected request does not cancel a shared build;
it has a bounded deadline and other requests can still use its index. The TV
client's opt-in browsing mode is separate from this backend API.

With authenticated server storage, `xtream-linked-provider-meta-v1` adds
`GET /v1/playlists/:id/provider-meta`. Callers supply the instance header,
an exact source ETag in `If-Match` and an allowed Xtream action. Movie and
series details and short guides take one positive numeric `mediaId`.
The guide limit is 12. Category actions take no ID. The server resolves the
stored account, checks authorization and source revision again after the
provider responds, and limits the JSON reply to 16 MiB. It filters credential
fields and signed metadata URLs. A signed direct playback address is allowed
only on the requested movie record with a matching stream ID.

The separate `xtream-catalogue-fenced-v1` capability indicates that the
catalogue endpoint rechecks device access and source revision after indexing
and before releasing a page. An Access deployment with enrolled devices
requires an active device at both checks. The legacy Access listener still
supports verified browser requests without a device token.

Servers advertising `xtream-catalogue-warm-artwork-v1` also accept
`cacheOnly=1` with an exact `ids` list, page zero and a limit covering all IDs.
Search, category filters and refresh are incompatible with this option.
The usual device and source checks apply. Missing or expired indexes
return `uncached: true`, `lookup: true`, revision zero and an empty page
without starting or waiting for a full provider fetch. Item availability
remains unknown in that response.

## Server Storage Mode

The sections below describe the legacy whole-document PWA integration and its
reusable API clients. The current bootstrap does not install these providers:
PWA and Electron now use the [shared source library](#shared-source-library).
Viewing activity is local by default; the separate
[activity synchronization](#viewing-activity-synchronization) consent enables
progress and watched marks. The existing user-state API remains compatible
for explicit consumers. The app-side provider set (`provideServerStorage()`)
and its startup migration prompt and dialog were removed as unreachable
code; do not bring back automatic activity uploads alongside source sync.
The paragraphs below describe the removed bootstrap for historical context.

`main.ts` probes `GET /v1/instance` before bootstrapping, and only when the
deployment wrote a runtime `BACKEND_URL` into `window.__IPTVNATOR_CONFIG__`
(the Docker entrypoint does; hosted builds and Electron never probe). On
`storage: 'server'` it imports `apps/web/src/app/server-storage/` lazily and
merges `provideServerStorage()` into the app config, and remembers the
instance under `iptvnator-server:instance`. When the probe gets no answer
(network error, timeout, a 5xx such as nginx's 502 while the backend
restarts, or a refusal other than 404, such as a proxy's 429), a browser that remembers this backend still starts in server
mode, offline, and reloads once the server answers; it never falls back to
an empty browser library. Until that reload it sends no writes
(`holdWrites`) and no token anywhere (`ServerStorageStatusService.accessToken()`
is null for an unverified instance): the address may lead to another
server or database by then, which the reload's probe finds out. An answer without server storage, or a 404 from
an older backend, forgets it (`server-storage-start.ts`). Everything else of the
client lives behind the `@iptvnator/shared/server-storage` sub-entry, so
other builds never load it; `ServerStorageStatusService` and the token
helpers stay in the main `@iptvnator/services` barrel because the rail,
settings and guards read them in every build.

- **Playlists.** `ServerStorageSession.start()` (an app initializer) plugs
  `ServerPlaylistDocumentStore` into `PlaylistStorageBackend` (kinds
  `electron`, `server`, `indexeddb`). The store caches full documents by
  ETag and uploads a document whose payload it served unchanged with
  `keepPayload=1`, so a favorite or a rename does not resend a large M3U.
  A mutation carries `If-Match` with the version it was read at (of its
  payload, else of the served copy it was built from, as for portal
  documents): when
  another device wrote in between, the server answers `412`, the store
  throws `PlaylistWriteConflict`, and `PlaylistsService`'s per-playlist
  write queue runs the mutation again on a fresh read (a retry on the same,
  unread copy writes unconditionally, as before). Imports and start-up
  migrations (`dbUpsertAppPlaylists`) write unconditionally, and the store
  refuses a document without an id. "Remove all" first lets queued
  playlist writes land, and writes issued meanwhile wait until it is done.
  An M3U favorite
  toggle or reorder goes through `transformPlaylistFavorites`: a toggle adds
  or removes that one channel, a reorder applies its order, on the
  favorites read at write time. After a write the store
  keeps its copy only when `X-Replaced-ETag` names the version its payload
  came from.
- **Xtream user data.** `USER_DATA_STORAGE` becomes `ServerUserDataStorage`:
  the four synced namespaces are cached per server instance, under
  `iptvnator-server:cache:<instanceId>:<namespace>` (the legacy unprefixed
  keys are never written in server mode; a tab still open on another
  server never writes over this one's cache) and
  each change sends only the playlist entries that differ, debounced, with a
  `keepalive` flush when the page hides. A change is compared with the map
  the caller read: when the cache changed since (another tab, a re-read),
  only the entries the caller changed are applied to it. Batches go out one after another
  (the page-hide flush waits for a batch still travelling, and a flush
  scheduled before it waits for the page-hide batch it sent at once), a failed write,
  including a refused `keepalive` one or one the server took and never
  answered (it ends after the request timeout), stays queued for the next
  flush (a write saved whose answer was cut off counts as saved on an
  unknown version: only later edits replay on the next conflict), and
  every unconfirmed write (queued or travelling) is saved in `localStorage`
  per page load (`iptvnator-server:unsent-writes:<instanceId>:<page>`). The
  tab remembers its page load in `sessionStorage`, so a reload takes its
  writes over and sends them first (the old copy goes only once the new one
  is saved, at the latest with this page's next saved copy; until then the
  tab's pointer names the kept page loads too, oldest first also when a
  duplicate adopted them, so another reload finds them even without their
  registry records and replays them in order; a duplicate of a tab that
  still runs leaves them, like that tab's page load, to it). A page marks
  its record closed on `pagehide`, and it stays closed when a page-hide
  write failing afterwards rewrites it (not into the back-forward cache, where
  its record goes stale, as in a background tab the browser suspends;
  restored or shown again after another tab adopted it, the page reloads
  rather than send those writes again, and until then it neither sends nor
  saves them, also when its retry timer runs first), and
  only a closed, stale or missing record is taken over: a duplicated tab,
  which copies `sessionStorage`, leaves the running tab its writes. A page
  load that still looked live (or whose close flag storage refused) is
  checked again every 30 s and, once it does not, adopted like a closed
  tab's: its edits go ahead of this page's newer ones, and without a
  server version this page read they are sent so that they conflict and
  replay; the writes of a tab closed before it
  could send them are queued, ahead of its own, by another tab once that
  tab's record has gone stale (at its next re-read, or its 30 s check when
  it has nothing to sync and never re-reads); the result replays the
  closed tab's edits first and this tab's newer ones last. An adopted edit
  changes only what is still as its page saw it (`EditStep.yields`), also
  at every later conflict: an item or key changed since, by this tab or
  another device, keeps its newer value. Tabs never clear each other's.
  Cache and saved writes belong to one server database
  (`iptvnator-server:cache-owner`); another one behind the same address
  starts clean. Startup waits for the first read only a few seconds;
  `UserDataStorage.ready()` waits for a first read in flight (it starts
  none, so an offline page is not held up) and tells whether one
  succeeded. The Xtream data source's favorites, favorite checks, history
  and position reads wait for it, so a new device does not show empty
  lists or start playback without its resume position. A backup export or
  restore (also its replay when the playlist opens) reads the server again
  first (`ready(true)`: another device may have changed the lists since) and
  fails when that read does not succeed: unread maps would export as empty lists, and a restore's lists
  would merge into the server's instead of replacing them (the restore
  stays parked). A restore also replaces nothing while this page's own
  writes for the playlist are unsent (they would join the replacement) and
  counts only once the server took its lists (`UserDataStorage.flushed`)
  as they are: a conflict that merged another device's edit in leaves it
  parked to run again on a fresh read. Replayed edits keep recently viewed lists newest first,
  as the app cuts them at their limit from the end. Also,
  re-reads run one at a time and keep entries edited while they were in
  flight or not yet saved, and entries another tab saved meanwhile or had
  unconfirmed when the read went out (the answer predates them; their next
  write here conflicts and replays). A response body cut off after its headers counts
  as offline. Each write is sent on the tag of the entry it was made
  against (`UserDataWriteQueue`); after a `412` the edit (before → after) is
  replayed on the server's current value, so another device's change to the
  same playlist's entry is kept. A queued write keeps its edits as steps
  (before → after, also in the saved writes): an edit continuing the last
  one joins it; one made behind a travelling write, after a write whose
  answer was lost, or on another tab's change is kept apart; and a
  conflict replays them in order. So a lost
  write is not dropped, and adding and then removing an item still removes
  it when the addition landed. When two tabs edit one entry before either
  write lands, a removal of the other tab's unsent item holds if that tab's
  write lands first, as it does when a tab is left (its writes go out on
  hide); otherwise the item can come back. An edit made on another tab's unsent change, and an entry a
  re-read keeps from the cache, are sent on a version no entry has
  (`UNKNOWN_TAG`), so they conflict and are replayed too. Page-hide writes report their
  new tag or conflict like any other, and one behind a travelling write is
  taken from the queue only when that one is answered. While a playlist is
  being deleted its edits wait; the delete drops them only when it
  succeeds, and a re-read sent before it skips the deleted playlist. Edits made before the first successful read
  are held as before → after and applied to the server's value once it
  arrives (`applyEdit`): a new device or a stale cache adds its favorite
  instead of replacing the server's list. On this tab's recovered unsent
  write they are kept as their own steps after it. They are saved per page load too
  (`iptvnator-server:deferred-edits:<instanceId>:<page>`). Records in
  `localStorage` (`iptvnator-server:unconfirmed:<instanceId>:<page>`, one
  key per page load so tabs never overwrite each other's, renewed every
  30 s while it has unsent writes, stale after ten minutes) let a re-read
  in one tab keep the cache values another tab is still sending, and a
  stale record marks a closed tab whose writes another tab adopts (the
  storage adapter lists its keys for this). Saved writes without any record
  are left to the tab's own reload: that tab may still run. A value too big for `localStorage`, or any
  value when the browser refuses storage access, stays readable from
  memory, so callers and the diff baseline agree. A re-read
  updates the cache; views already open show another device's changes on
  their next load (no live push). Start-up waits
  up to 3 s for the first read.
- **Connection state.** `ServerStorageStatusService` is `online`, `offline`
  (a request did not reach the server, or a proxy answered 502, 503 or 504
  for it; retried every 30 s and when the tab returns, as are writes the
  server refused and a first read that failed while it is `online`) or
  `unauthorized` (a 401 clears the stored token; only a reload after a new
  token leaves it, so a late answer cannot undo sign-out). The rail shows a status
  shortcut, an offline banner sits above the workspace content, and failed
  writes raise a snackbar (`SERVER_STORAGE.WRITE_FAILED`, or `TOO_LARGE` for
  a 413), the same one at most every five minutes.
- **Access token.** With `IPTVNATOR_ACCESS_TOKEN` the instance reports
  `auth: 'token'` (the backend refuses a token without server storage: the
  PWA has no sign-in flow for a stateless backend); without a stored token, or after a 401, the guards route to
  `/server-sign-in` (the start-up screen lets it through although the
  playlists could not load), which checks the token against `/v1/instance/status`
  before it stores it under `iptvnator-server:access-token` and reloads (a
  browser that refuses to store it is told so instead). The token is stored
  with the instance id it was given for, and a page sends it only to that
  instance: a tab still open on the old backend after `BACKEND_URL` changed
  does not send the new server's token there, and goes to sign-in instead.
  `ServerAccessTokenInterceptor` adds the header to `HttpClient` calls to the
  backend, and `PwaService` adds it to its two raw `fetch` calls only while
  server mode runs on a verified instance and only when the URL resolves
  to the backend (`isBackendUrl`); it joins paths to the backend URL
  without its trailing slashes, so `BACKEND_URL=/` never yields a
  protocol-relative `//…` URL that names another host. The browser forgets the token
  when the backend answers without server storage, or as another server or
  database (backend URL or instance id) than the one it remembers; sign-in
  therefore remembers the server along with the token, or reports storage
  trouble. A page started from memory first checks that the instance at the
  address is the remembered one (`ensureVerified`), and reloads if not
  (a reload after a server answered late gives the next start probe as
  long as requests take, once, so a slow server does not reload forever),
  before sign-in sends the token. So does a page that went offline (any
  backend call can tell: the storage API with its page-hide `keepalive`
  writes, `HttpClient` calls through the interceptor and `PwaService`'s raw
  fetches report no answer, or a
  gateway's 502/503/504 that is not the backend's own JSON, as offline)
  before its next read: until then it sends neither the token nor writes (a
  replaced volume at the same address is another database), and it checks
  the instance as soon as it goes offline, so a blip costs no retry
  interval (only the instance, and once per retry interval: a read or a
  check that keeps failing waits for the retry; the retry also runs while a
  late answer set an unchecked page online). Sign-out always navigates to sign-in, also when a guard kept the
  page the first time. Both turn
  the guard's 401 (`isServerAccessChallenge`) into `reportAccessDenied()`,
  as the storage API client does with any 401, so a token changed on the
  server sends an open page back to sign-in; a late 401 for a token
  replaced since (a new sign-in) changes nothing, nor does one for a page
  that holds its token back until the instance is checked.
- **Moving browser data.** `ServerMigrationService` offers, once per server
  instance (marker `iptvnator-server:migration:<instanceId>`), to move the
  playlists this browser kept in IndexedDB (`planServerMigration`), Stalker
  rows from before the portal-mode flag normalized first (server rows get
  the same Stalker metadata migration once per server, as a desktop
  database copied there can predate it: each row read again and written as
  a conditional mutation, a conflict retried at the next start). A
  playlist the server already has, by id or by source (Xtream server and
  user, Stalker portal and MAC, M3U URL), merges into the server's copy; the
  others upload with their ids, create-only (`If-None-Match: *`): one that
  another tab or device moved first is merged into instead of overwritten. A merged playlist gains the browser
  document's favorites and history (M3U favorites name channels by stream
  URL, as the app looks them up; older ones by a channel id that is random
  per import, which becomes its URL on both sides; history entries keep
  their URL id and get the server's channel id as `channel_id`; recently viewed newest first by `added_at`,
  one per item with its newest view; Stalker items by id, category and series
  flag, since one provider category can hold a movie and a series of one
  id; nothing is dropped), and the legacy Xtream maps follow under
  the server id; each copy's bare legacy Xtream ids are typed from its own
  snapshots first (`typeLegacyXtreamRefs`; snapshots keep their bare key as
  an alias), then `combineUserData` unions
  lists (playback positions by content type and Xtream id, renamed to the
  server playlist; recently viewed items newest first and one per item,
  its newest view, since the app cuts history from the end) and merges
  maps, the server's value winning on a
  conflict. Parental locks stay in the browser but move to the server
  playlist id with it; while the lock store or a browser user-data map
  cannot be read the move counts as failed. A parked Xtream restore (a
  browser backup import that could not finish) is copied to the server
  playlist id it merged into, unless that one has its own. Browser data is never
  deleted, the move does not start while user-data writes are unsent, and
  the marker is written only when nothing failed, so Settings → Connectivity
  keeps offering a partial move.

What stays per device: settings, parental lock PINs and locked groups,
the global favorites order and other UI preferences in browser storage.

## Runtime Limitations

The self-hosted build is the browser PWA, not the Electron desktop app. Keep
these limitations explicit in UI, troubleshooting, and release notes:

- XMLTV is not supported in the PWA yet. That rules out M3U guides, the
  XMLTV part of Settings → EPG (sources, refresh and clear, the Xtream XMLTV
  preference), the programme guide and its search, the Xtream XMLTV fallback
  and manual EPG mapping. Gate those flows on the XMLTV capabilities
  (`supportsEpg` and its narrower flags), which are false in browser/PWA mode,
  and do not use EPG as the readiness signal for Docker. Xtream and Stalker
  provider EPG (channel-row programme lines, the live EPG panel, favorites,
  recent and dashboard previews) works through the `/xtream` and `/stalker`
  proxy routes and is gated on `supportsProviderEpg`. The display settings of
  Settings → EPG (view mode, time offset) render wherever a guide exists
  (`SettingsFormFacade.supportsEpgDisplay`), so the PWA shows them; they are
  stored per browser like other settings. Live favorites/recent playback does
  not wait for provider EPG; the guide hydrates afterwards under the current
  selection's ownership. Collection and dashboard guides use source- and
  playlist-scoped channel keys, and failed background Stalker EPG requests
  remain silent in both runtimes. [Xtream catch-up](xtream-portal-compatibility.md#provider-epg)
  is experimental on the web. `ProviderCatchUpService` checks the saved
  `webXtreamCatchUp` setting (off by default) separately from Electron's
  native capability. Enabling it leaves download support unchanged.
- The PWA does not use the Electron SQLite database or DB worker. Playlist
  metadata uses `PlaylistsService` with IndexedDB (a profile-specific local
  projection when connected to a source server); Xtream
  favorites, recently viewed items, playback positions, and cached collection
  snapshots use `PwaXtreamDataSource` browser storage. In
  [server storage mode](#server-storage-mode) both live on the server
  instead.
- Browser playlist deletion must go through `PlaylistsService`, not
  `DatabaseService`. `PlaylistsService.deletePlaylist()` runs registered
  cleanup hooks such as the PWA Xtream cleanup so localStorage sidecar data does
  not survive after the source is removed.
- The Docker/PWA runtime cannot launch MPV, VLC, IINA, Embedded MPV, download
  manager flows, or Electron remote-control features. If inline browser
  playback fails, the supported browser fallback is copying the stream URL and
  opening it manually in an external player.

Provider URLs are registered before proxy calls so the proxy endpoints do not
accept raw target URLs in query strings. Registration validates the target URL
before any outbound request:

- only `http:` and `https:` provider URLs are accepted
- URL credentials are rejected
- loopback, private, link-local, and reserved network targets are blocked by
  default
- `IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS=1` explicitly enables trusted
  local/LAN targets for development, mock servers, or private deployments

### Provider registration and response limits

Registrations are process-local and capped at 1024 URLs. The registry evicts
the least recently used entry at capacity and lazily expires entries after
30 minutes without use. Restarted, expired or evicted targets return HTTP 404
with `code: 'PROVIDER_TARGET_NOT_FOUND'`, before any provider request goes out.
The browser keeps at most 256 registrations and re-registers a missing target
once, sharing concurrent registration attempts. M3U, Xtream and Stalker keep
their request credentials and headers on that retry. Ordinary provider 404s,
authorization failures and network errors do not trigger this retry. The older
backend's exact `Provider target not found` message remains compatible.

Final provider response bodies are limited to 64 MiB by default; configure
`IPTVNATOR_MAX_PROVIDER_RESPONSE_MB` to change the limit. It applies to decoded
HTTP response chunks and, separately, to decompressed `.gz` XMLTV output.
Overflow destroys the body stream and returns a size error with status 413 and
`code: 'PROVIDER_RESPONSE_TOO_LARGE'`; portal routes retain their HTTP 200 error
envelope. This is not a host-connectivity failure. The limit is per response;
it is not a total process-memory or concurrent-request budget.

When this error blocks an Xtream import, the browser identifies the response
limit as the cause and explains how to raise it on the server before retrying.

### Provider redirects and connection policy

`ValidatedHttpClient` applies the registration URL policy again before every
outbound request on `/xtream`, `/stalker`, `/parse`, and `/parse-xml`, including
the initial request. Axios automatic redirects are disabled (`maxRedirects: 0`);
301, 302, 303, 307 and 308 are followed manually, with at most five redirects.
Relative `Location` values resolve against the URL actually sent, including its
query. Missing/malformed locations, repeated URLs (ignoring fragments), and an
exhausted redirect budget fail without dispatching another request. Intermediate
bodies are destroyed at headers; malformed or endless redirect bodies do not
block following an otherwise valid location. Final bodies retain a native socket
inactivity timer: axios stream mode stops its own timeout handling at headers,
so `provider-response.ts` keeps that timer active until consumption finishes.
A body failure preserves received HTTP status evidence; cancellation remains
inconclusive before any redirect.

Every DNS answer must be a valid permitted IP. Mixed public/private answers
fail closed. The strict policy rejects private/reserved IPv4, IPv4-mapped private
IPv6, and IPv6 outside global unicast `2000::/3`, plus protocol-assignment,
documentation and 6to4 ranges within it. These deliberately conservative ranges
follow the [IANA IPv6 address space](https://www.iana.org/assignments/ipv6-address-space/)
and [special-purpose registry](https://www.iana.org/assignments/iana-ipv6-special-registry/).
The LAN opt-in applies to the whole
chain; it still requires HTTP(S), no URL userinfo and concrete DNS addresses.

Fresh HTTP/HTTPS agents pin socket lookup to the exact validated IPv4/IPv6
answer set for that hop. No second DNS query or pooled connection may substitute
an unvalidated address. The default axios transport uses a fixed logical hostname (`provider.invalid`)
so its connection authority cannot come from user-controlled URL metadata;
the pinned lookup alone selects an IP. Its native request-options adapter sets
`path` separately, so even `//host/path` cannot replace the connection authority.
It also owns the deadline from dispatch through response headers, since axios's
built-in connection timer only covers its own native transport objects. The original provider host and port are
explicitly preserved in Host, TLS SNI and certificate identity checks (literal
IPs omit SNI but still verify the original IP). Axios proxies and Node environment proxies
are disabled for these requests so a proxy cannot independently resolve the
origin. Deployments that require an outbound HTTP proxy must use a different
network arrangement; setting `HTTP_PROXY`/`HTTPS_PROXY` does not route provider
requests through it. This guarantee concerns address selection in the Node
transport, not routing/NAT performed outside the process. Private-network
opt-in intentionally relaxes address restrictions.

Original axios `params` are applied only to the initial request. Subsequent
queries come from `Location` resolution, without appending the original
credentials again. Authorization, Cookie, Proxy-Authorization and Stalker SN
headers are retained only on the same origin; changes of host, port or scheme
(including HTTPS downgrades) strip them for the rest of the chain. User-Agent
and other non-secret protocol headers survive. Providers can explicitly put
query values in `Location`; the backend does not rewrite provider-issued URLs.

Policy errors contain fixed messages/statuses without URLs, DNS exceptions or
transport objects. Portal routes keep HTTP 200 with a `{ message, status }`
error envelope; playlist/XMLTV routes use the actual error status. Registration
continues to use real HTTP error statuses. See
[host connectivity guard](host-connectivity-guard.md) for chain ownership and
failure attribution.

Do not disable TLS certificate validation in the backend proxy. For private
certificate authorities, configure Node with `NODE_EXTRA_CA_CERTS`.

## PWA Portal User Data

Xtream favorites and recently viewed items use the browser-side
`PwaXtreamDataSource` when Electron DB preload APIs are unavailable. The
`XTREAM_DATA_SOURCE` provider chooses the Electron SQLite-backed source only
when `RuntimeCapabilitiesService.supportsXtreamSqliteDataSource` is true; a
browser PWA or partial preload bridge must fall back to the PWA source and run
the browser cleanup hook on playlist deletion. The PWA stores this user activity
and sidecar state in localStorage:

- `xtream-collection-items`
- `xtream-favorites`
- `xtream-recent-items`
- `xtream-playlists`
- `xtream-playback-positions`

`PwaXtreamDataSource` and `PwaCollectionStorage` reach these keys through the
`USER_DATA_STORAGE` token from `@iptvnator/services` (default:
`localStorage`), never through `localStorage` directly, so server storage
mode can substitute `ServerUserDataStorage`. The key names are shared as
`XTREAM_USER_DATA_KEYS` with the playlist backup, which exports and restores
the favorites, recent items, positions and snapshots through the same token
(`PwaXtreamBackupStateService`; see
[backup/restore](./playlist-backup-restore.md#browser-runtime)).

Entries should include a content snapshot when the item is added. Global
collection routes and the dashboard can then restore titles, posters, content
type, and category IDs after navigation or a page reload without relying on the
Electron SQLite content table.

Shared collection services that need Xtream favorites or recent data should use
`XTREAM_DATA_SOURCE` from `@iptvnator/portal/xtream/data-access` from a
`type:data-access` or `type:feature` boundary. UI libraries in the M3U domain
must not import Xtream data-access directly; use `PlaylistsService` for source
metadata changes and let app-level cleanup providers handle portal-specific
browser sidecar data.

## Docker Runtime

The Docker image has two stages:

1. Build stage installs dependencies and runs `web:pwa` plus `web-backend`.
   pnpm is installed globally at the exact `packageManager` version rather than
   through Corepack, which Node 25 unbundled, so the base-image major stays
   free to move.
2. Runtime stage uses `node:24-alpine` with nginx installed. nginx serves
   `dist/apps/web` and proxies `/api/*` to the local Express backend.
   The entrypoint renders the nginx config from a `${PORT}` template, starts the
   backend, waits for `/health`, and then starts nginx. If either process exits
   after startup, the entrypoint exits the container so the compose restart
   policy can recover the service.

Default runtime values:

- `BACKEND_URL=/api`
- `CLIENT_URL=http://localhost:4333`
- `PORT=3000`
- `IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS=0`
- `NODE_EXTRA_CA_CERTS` unset
- `IPTVNATOR_STORAGE=server`, `IPTVNATOR_DATA_DIR=/data` (a `VOLUME`)
- `IPTVNATOR_ACCESS_TOKEN` unset (optional shared token), `IPTVNATOR_MAX_DOCUMENT_MB=64`
- `IPTVNATOR_AUDIO_CONVERSIONS=2`, `IPTVNATOR_FFMPEG_PATH` unset (the image's
  `ffmpeg`); see [Audio conversion](#audio-conversion)
- `IPTVNATOR_BACKEND_START_TIMEOUT=300`: seconds the entrypoint waits for
  `/health`; the backend migrates its database before it listens

better-sqlite3 is a native addon, so the Dockerfile builds it in a separate
`native` stage that is not pinned to `$BUILDPLATFORM`; multi-arch builds
produce it for each target platform. nginx raises `client_max_body_size` to
64 MB for `/api/` and gzips JSON responses. Static text files (HTML, JavaScript,
CSS, JSON, SVG) of 1 KB and more are gzipped too; the service worker hashes the
decoded content, so its precache checks are unaffected.

The bundled nginx uses a 300-second read timeout for `/api/parse` and 120
seconds for other API routes. The playlist route sends its first response bytes
after the provider download and parsing finish. The backend allows up to 120
seconds of provider inactivity per HTTP hop, so the proxy needs room for the
rest of the transfer and parsing.

The bundled nginx (also `docker/tv/nginx.conf`) writes no access log and sends
only `crit` and worse errors to `/dev/stderr`: `/api/xtream` carries the provider
login in its query string, nginx prints the request line with every
request-bound error, and nothing rotates files in the container. Configuration
and bind errors still reach the container log. A `crit` error bound to a request,
such as a full disk while buffering, still includes its URL.

When hosting behind another domain, set `CLIENT_URL` to the browser origin and
keep `BACKEND_URL=/api` unless the reverse proxy exposes the backend elsewhere.
Only set `IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS=1` when the self-hosted
instance is restricted to trusted users and intentionally needs private network
IPTV targets. For providers using private certificate authorities, mount the CA
bundle into the container and set `NODE_EXTRA_CA_CERTS` to that mounted path.

## TV phone setup routes

The backend ships the `tv-setup` Nx application's assets beside `main.cjs`.
`/tv/setup` serves a phone form; a reverse proxy prefix such as `/api` is retained
by relative asset and API URLs. `/tv/connection` is a public, credential-free
protocol discovery response. `/tv/connection/check` and session creation require
the configured server access token and permitted TV Origin.

The TV session router precedes the storage access guard because phone/TV polling
uses separate short-lived capabilities, not the global server token. Every
session operation checks the correct role capability. It does not expose storage
or provider routes. Drafts live only in bounded backend memory until TV
confirmation, cancellation or five-minute expiry. The
[TV architecture](tv-application.md#backend-discovery-and-phone-setup) owns the
session, receipt, discovery and local persistence contract.

## Validation

Use the narrow validation ladder for self-hosted changes:

```bash
pnpm nx test web-backend
pnpm nx test web-backend --testPathPatterns=storage
pnpm nx test web --runTestsByPath apps/web/src/app/services/runtime-config.spec.ts
pnpm nx build web --configuration=pwa --skip-nx-cache
pnpm nx build web-backend
pnpm nx run web-e2e:e2e -- --project=chromium --grep @self-hosted
pnpm nx run electron-backend-e2e:source-sync
docker compose -f docker/docker-compose.yml config
```

Run `docker build -t iptvnator:self-hosted-test -f docker/Dockerfile .` when a
Docker daemon is available.

Provider fixtures that use `page.route` must block Service Workers and select
their mocked backend before navigation. An explicit runtime `BACKEND_URL`
starts server discovery, so a stateless mock must answer `/v1/instance` with
`storage: 'none'`. Wait for a prefilled editor to finish hydration before
typing, and for the write acknowledgement before a hard reload. Keep the
real-Service-Worker stylesheet test separate from these routed fixtures.

For manual Docker smoke testing, run the Xtream and Stalker mock servers plus a
small M3U fixture, then verify in the browser that M3U, Xtream, and Stalker can
add sources, play an item, toggle favorites, populate global favorites,
populate recently viewed, and appear on the dashboard rails, and that Xtream
and Stalker live channels show their provider's programme guide.

## Viewing activity synchronization

Connecting a source server synchronizes sources only. Settings → Connectivity offers
an independent, disabled-by-default consent for progress and watched marks.
The UI explains that the server holds **one shared household activity**: anyone
with access sees and changes the same activity. Favorites and Recently Viewed each have an independent opt-in. EPG stays
local. There are no per-person accounts or cross-provider content matching.

Enabling receives server activity and uploads new actions. It never scans and
uploads older local activity automatically. A separate preview counts local
entries and sources before explicit import; existing server entries become
conflicts rather than being overwritten. Episodes without a verified provider
identity stay local. Open the series to register its aliases, then retry import.
Disabling retains local and remote data, mirrors the current projection into
local playback storage and parks pending intent. Named profiles continue reading
that scoped local projection after opt-out, without server requests or household
fallbacks; disabling sync does not remove their Resume or Continue Watching data.
It first persists a pending
opt-out and pauses delivery while keeping shared reads active. Only acknowledged
local writes complete the disabled state. Failed writes or an interrupted app
restart retry the mirror on startup, focus, online and the visible-page timer;
new playback changes during this pause stay local and take precedence over the
mirror. Acknowledged local snapshots retain their latest token for delayed-write
repair until a confirmed shared action retires ownership. Completed snapshots
are not replayed as pending work; a failed repair becomes pending again. Consent changes are serialized within the runtime, and stale completion
cannot overwrite another window's newer consent or a different profile. Native mirror writes require a
confirmed acknowledgement before pending intent can be discarded. A new consent
generation cannot send an older queue until the user chooses to send it or keep
it local. A pending import keeps its local projection even when the conflicting
server state is a reset, so disabling or keeping the queue local preserves it.
Queue actions use the current source incarnation and leave retired records parked.
Successful delivery determines readiness from current-incarnation, current-consent
operations; parked historical queues do not preserve an obsolete offline status.
Explicit import preserves these zero-position, zero-duration episode rows as
null resume state with identity metadata, rather than creating resume activity.
Stalker episode resets keep exact zero rows in series reads and local mirrors;
compatible legacy aliases cannot promote old progress over that reset.

The implementation uses narrow entry points, outside the eager main barrels:

- `@iptvnator/shared/interfaces/activity-sync`: portable addresses, wire parsing,
  session/reset rules and local transactions;
- `@iptvnator/shared/database/activity-sync`: SQLite local state/outbox and
  server state/idempotency receipts;
- `@iptvnator/shared/sync/activity`: client delivery, IndexedDB and Electron
  local-store adapters;
- `@iptvnator/services/activity-events`: explicit playback begin/checkpoint and
  Stalker alias registration; a no-op without consent.

The NAS advertises `activity-v1` alongside `sources-v1`. Authenticated `/v1/activity`
routes require the verified `X-IPTVnator-Instance-Id`, bounded JSON and canonical
provider addresses: reset operations retain resolved tracking/season hints even
before shared activity exists. `GET /sources/:id` returns the source incarnation,
`GET /sources/:id/items?cursor=…` returns pages of 100 rows, `POST /read` reads one
address, and `POST /operations` applies one operation. Responses are not cached.

Hosts advertising `activity-resume-preview-v1` also offer a display-only
`GET /v1/activity/sources/:id/resume-preview?scope=...&limit=...&cursor=...`
route. The explicit authorized profile scope and verified source `If-Match`
are required. The server walks only that source/incarnation/scope key range,
selects the latest activity per series (or exact movie), and omits reset,
watched and zero-position winners. Pages contain at most 32 resume entries;
the cursor is tied to a digest of the exact scoped snapshot including resets,
and stale cursors return 409. The server verifies the source revision before
initializing its activity incarnation, as on a full read. The preview does
not persist pages or change viewing progress.
It does not establish selected-profile authorization or replace full activity
synchronization, pending/conflict reconciliation or local consent enforcement.
Clients without the capability keep the existing full sync.
A persisted source fingerprint determines its incarnation; password rotation
retains it, while a new account/endpoint or deletion/recreation retires it.
The source repository invalidates a changed fingerprint inside its upsert
transaction, so an account/endpoint change followed by a return to the original
identity still retires old queues even if activity never observed the intermediate
identity. Canonically equivalent URLs and metadata/password edits keep their scope.
Pending operations never move automatically to another incarnation or instance.
Activity metadata omits nullable SQLite series, season and episode fields before
wire validation, so historical native VOD rows remain deliverable.

The local consent reader accepts the original boolean records and normalizes
`enabled: 2` as a retryable pending disable: projection remains enabled but the
client has no delivery consent. This compact value fits in the existing record
when storage is full; final persistence failure keeps the retryable pause. The
settings show that activity is being saved locally while synchronization is
paused. A local pause retains its profile and consent generation. Superseding it
in another window cancels the old retry, including when a storage read only
recovers on a later refresh. Same-generation storage failures remain retryable.
The local value never travels to the NAS.

PWA delivery uses the verified source HTTP client and a separate versioned
IndexedDB database per instance. Electron uses the same verified native source
transport and `DB_ACTIVITY_LOCAL` IPC; only the database worker owns SQLite.
That IPC accepts fixed read/list/pending/compare-and-swap operations, not SQL or
callbacks, and main verifies the selected instance. Renderer retries preserve a
sibling window's writes. Native storage errors remain visible/retryable.

The source data-source decorator preserves local behavior while disabled. With
consent it projects the shared state through existing Xtream/Stalker position
APIs. Web players begin explicit sessions and save during playback, on completion
and on teardown; existing native position reports retain session metadata.
The consented activity runtime starts from the lazy source-server initializer;
standalone startup keeps the optional client outside the initial bundle. Players
ignore transient pre-seek ticks until the initial resume position is reached,
then accept deliberate rewinds. The same guard filters the emitted time updates
before legacy episode writers receive them, so those writers cannot upload a
transient pre-seek position. If an explicit launch cannot commit its source
context, its later checkpoints stay on the local persistence path, including
when connectivity returns. Failed-launch ownership is persisted before the begin
promise rejects, so an external player remains local if the renderer reloads
before its first checkpoint. Unknown or non-finite player durations normalize to an omitted
value before local persistence. Per-position local-only flags in the selected instance's
renderer storage keep those raw rows ahead of downloaded server projections and
out of disable-time mirroring, including after renderer recreation. The flags
are bound to the verified source incarnation. The first verified context binds
previously unbound fallback data; subsequent account/endpoint changes retire the
old ownership, including after restart. Bootstrap bindings persist before the
new context cache is published. Development flags without verified identity are
not applied to a verified source.

Opt-out drains local shared mutations already started in the renderer before
mirroring. A checkpoint committed after another window pauses consent also
returns through the local persistence path, preserving that acknowledged point.
A launch completing after consent pauses cannot clear newer local ownership.
A failure after consent changes preserves an existing local snapshot or reset;
its callback creates fallback ownership only when no newer local record exists.
An explicit begin, watched/reset action, import or conflict resolution supersedes
older launches for the same item. Their delayed context responses and failures
cannot reclaim fallback ownership or accept an obsolete source context. Every
compare-and-swap attempt checks the explicit-action fence again, including
watched/reset, import and conflict resolution mutations. Reset/import context
lookups also reject obsolete responses before updating the source cache. Command acknowledgements
clear local ownership only while their action and consent are still current.
Reset invocation captures its per-item action before reading local positions. If a
sibling finishes opt-out before the reset commits, its guarded local-clear result
updates the raw store without replacing a newer local action. A server-profile
change cancels that fallback. Sibling opt-out also stops polling and clears the
previous ready status.
Confirmed commands retire failed fallback owners by content identity even before
their first local checkpoint. A local conflict choice may reacquire its own player
session. Context reads retain their request order: older replies may reuse the
same incarnation, but cannot replace a newer accepted incarnation or recreate a
removed source. Superseded work settles without changing connection status.
Transferring fallback ownership to a new launch retains any unfinished raw snapshot
and its acknowledgement token until the raw writer succeeds.
A delayed shared-save completion may fall back locally only while its original
write is still the latest invocation for that item; later checkpoints or resets
supersede it before awaiting storage. Checkpoints also capture a per-session
invocation token: a superseded snapshot cannot rebase itself to a higher sequence
after an Electron compare-and-swap retry, including when the newer point is a
rewind. The data-source proxy keeps an already loaded runtime informed after consent is disabled; a client that never enabled activity
keeps its direct local path. Imported positions persist their computed watched
flag separately from a conflicting server mark, so keeping them local preserves
the imported progress.

Before a raw fallback write, a minimal position snapshot is saved locally without
titles or stream addresses. A failed raw write keeps this snapshot readable and
retryable. Raw writes are ordered per item; acknowledgements remove only their
own snapshot, and disabling drains writes and replays remaining snapshots before
completing. An unbound source also uses this durable local-clear path when its context cannot
be fetched; the reset retires its fallback player session before clearing storage.
Local clears retain an explicit deletion intent in this journal and
use the same per-item queue, so a failed deletion retries after restart and an
older save cannot complete after it. Pending deletions hide the old raw point
until the main store acknowledges removal. Acknowledged snapshots become ownership flags again so later ordinary
local writes can advance normally. These records never travel to the server. A committed explicit launch, watched/reset action, import
or conflict choice can clear the corresponding flag; keeping a parked queue local
retains it. A protected missing raw row is an authoritative local reset, not
permission to restore the server row. Series reads retain a zero Stalker row so
legacy aliases cannot promote cleared progress. Superseded fallback callbacks cannot reclaim a cleared flag. A new
explicit launch may acquire shared ownership.
Durable local snapshots get a fresh save timestamp for offline episode ordering
and retain the reducer's watched state.
Refresh on focus/online and a visible-page five-second poll deliver changes;
local invalidation refreshes open detail views and position caches, including
Dashboard Continue Watching and the Stalker catalog.
An idle poll is cheap by contract: each source's refresh compares the server
listing with one local `entries` snapshot and reads or writes a record only
when the server revision is ahead and no local intent is queued, and a delivery
pass with nothing to send is silent. The client's `changed` callback, and with
it the summary reload and local invalidation, therefore fires only when a
refresh applied an entry (including one committed before a later page of the
same pull failed), a delivery was attempted or a source was retired — never
once per poll. The favorites, history and activity polls and the activity
summary take their source IDs from `SourceSyncService.inventory` instead of
`getAllPlaylists()`, which in a browser deserializes every playlist with its
channels (`localStorage['sync-poll:source-list'] = 'off'` restores that read;
temporary, removed within two releases). Favorites and history read it after
their own `sources.refresh()`. Activity does not refresh sources, so a source
that a sibling tab added or deleted reaches it with this window's next inventory
refresh: up to 5 seconds with favorites or history sync on, up to 15 otherwise.
Imports, parked queues and the opt-out mirror still read the stored rows.
Because a window no longer re-announces on every poll, the
local invalidation is also posted on a same-origin `BroadcastChannel`, so
sibling tabs sharing the store reload their views; a receiving tab dispatches
it locally and never re-posts it.
The favorites refresh follows the same contract with its own skip rule: it reads
the source's local rows once, on the first listed entry, and calls `mutate` only
when mirroring the server entry would change the record. It compares whole
records, not revisions: an edit made while opted out keeps the server revision
and must still be replaced once favorites sync is on again. Consent and source
incarnation are rechecked after that read and for every entry, including the
skipped ones, and a write recomputes the record inside `mutate`, so a stale
snapshot never decides what is stored.
Consumers remove their listeners on destruction; catalog reads reject superseded
responses and rows belonging to a cleared playlist.

An address contains the instance, shared activity scope, source ID, source
incarnation and a typed provider identity. Episode identities include their
parent; Stalker episodes additionally retain their mode, season key and episode
number. The serialized key is a tuple, not a numeric tracking hash. Runtime
adapters establish the source incarnation and preserve guarded legacy aliases. Stream URLs, credentials,
local SQL row IDs and content snapshots are not identity inputs.

`begin` and explicit manual actions require the current revision. A successful
begin advances the ownership generation. Checkpoints require that generation,
the owning device/session and an increasing sequence; a deliberate rewind is
valid. Android checkpoint recovery compares capture times against both saved
positions and in-flight writes. Copying shared progress to local storage when
sync is disabled preserves capture ordering. A begin acknowledgement establishes
ownership without recording a playback capture. If a write is displaced before it commits,
Android keeps its checkpoint for retry. The recovery payload omits the title.
The client carries the title forward from the persisted activity record.
If an older server omits the capture time from a checkpoint acknowledgement,
the client keeps the time from its queued checkpoint through same-revision refreshes.
Choosing Keep local for an Activity Sync conflict also carries the selected
position's capture time into the replacement checkpoint.
Checkpoints, local conflict choices and explicit imports share whole-second
normalization of player snapshots; unknown or sub-second durations stay omitted.
Completion retains the portal's rounded 90% threshold when duration is
known. Manual watched state does not manufacture a duration. A checkpoint does
not silently unmark an already watched item. `reset` clears resume and watched
and advances the generation, retaining the empty row as a barrier to old ticks.
Marking watched also retires the old session. Dashboard watched commands carry
the same explicit activity intent as portal toggles. A remote ownership change does
not command a running player to seek or stop. A surviving external player can
recover its durable session after renderer recreation; a checkpoint never
manufactures a new begin, including when a reset or another owner is cached.

The server SQLite store receives a synchronous authorization callback that must
verify instance and current source incarnation in the mutation transaction.
State and the immutable operation receipt commit together. Reusing an operation
ID for another address/body is rejected; an exact retry returns its original
result without applying the mutation again. Retries of receipts created before
the server recorded capture times match the original command fields and return
the original result. Conflict receipts also remain immutable: a user-approved
retry on a new base needs a new operation ID. Reset
rows and receipts have no automatic TTL. The HTTP boundary additionally checks
authentication, source existence and bounded request shapes; the store does not
replace that access-control boundary.

Both local stores commit a projection and its ordered pending operations in one
transaction. They bind reads and writes to their instance and expose indexed
pending-intent discovery for restart recovery. Each intent retains its original
address and consent generation. The sender filters consent and pauses
parked generations; recovering an intent does not authorize uploading it. Fresh
operations also carry a local-only delivery lease owned by their originating
client. Live holders renew it every five seconds; it expires after fifteen
seconds without renewal. Each sender claims the queue head transactionally, and
response handling checks the current lease rather than a request-time snapshot.
A queue is bounded per playback: a new checkpoint replaces the trailing queued
checkpoint of the same session, device, generation and consent generation
instead of following it, because the server keeps only the last resume point.
The queue head is never replaced (a delivery may hold it), a checkpoint that
crossed the 90% watched threshold survives a later rewind, an intent under
another window's live lease is left alone, and begin, reset, mark and import
intents keep their place. Each client applies the same rule once to queues
recorded before this bound existed, before its first delivery pass; that pass
drops only checkpoints the rule would have replaced and a storage failure
there retries on the next pass without reporting the server offline.
Every operation advances the server revision by one, so a replaced checkpoint
must not count: queueing keeps the optimistic local revision unchanged when it
replaces one, and the one-time pass lowers that revision and the
`expectedRevision` of each later queued command by the checkpoints dropped
before it. A recorded queue whose revisions do not form that chain is left
as it is.
`localStorage['activity-sync:outbox-coalescing'] = 'off'` is the temporary
rollback switch for both the replacement and the one-time pass; it is removed
within two releases.
Sibling tabs wait for live holders. Expired/released claims are recoverable, but
never grant permission to rebase an offline intent. Disabling consent stops
renewal and releases held claims; explicitly sending a parked generation drops
old leases. These fields are not sent to the NAS and require neither Web Locks
nor schema changes.

Acknowledgements must remove only the confirmed operation inside `mutate`,
preserving a sibling tab's later intents. Mutators are synchronous and must not
perform network I/O. The IndexedDB store uses its own versioned database and
transaction ordering, without relying on Web Locks or changing existing source
databases. The Electron SQLite store runs in the database worker.

Tests cover session fences, stale/offline bases, reset barriers, retry identity,
real SQLite rollback/reopen and preservation of populated historical schemas,
plus two real Chromium tabs sharing IndexedDB with Web Locks unavailable.
Client tests cover live ownership transfer, lost responses/restart, offline
conflict choices, parked consent, explicit import and all three Stalker episode
modes. Mixed-runtime Playwright coverage lives in `activity-sync.e2e.ts`, using
real HTTP, SQLite IPC and decoded media; run it through the source-sync config.
The latest explicit online begin owns shared resume. Superseded online players
keep playing and their background checkpoints are retired. A competing offline
queue requires an explicit local/server choice; reconnect never silently elects
an old session. Resolving a conflict retires discarded local sessions, including
when keeping a local reset or watched mark, so their later ticks cannot recreate
the conflict. Keeping local playback preserves its chosen session for subsequent
checkpoints. If chosen local playback is unwatched, resolution clears a competing
server watched mark before reacquiring ownership and resuming checkpoints.
Reset/unwatch clears both progress and watched state in this MVP.

## Service factory and build bases

`DataService` in `libs/services/src/lib/data.service.ts` is the renderer service
contract. `DataFactory()` in `apps/web/src/app/app.config.ts` chooses
`ElectronService` for the desktop bridge and `PwaService` for browser HTTP and
IndexedDB work. This environment-level selection is not evidence for an
individual capability: Xtream data-source selection requires its complete
SQLite bridge, and feature visibility follows `RuntimeCapabilitiesService`.
The same workspace route tree is used in both runtimes.

Desktop relational data uses the canonical schema/connection in
`libs/shared/database`; the SQLite path is `~/.iptvnator/databases/iptvnator.db`.
Desktop Chromium settings/storage still exist alongside SQLite. PWA data uses
browser IndexedDB (with browser quotas); its structure is not the SQL schema.
Browser-selected file uploads remain possible even though native filesystem
access is Electron-only.

Web development and PWA use `baseHref="/"`; packaged Electron frontend uses
`baseHref="./"` so file URLs resolve. In `apps/web/project.json`, `production`
is the Electron frontend build, `pwa` is the web build, and `development` uses
the index base. Do not ship the Electron frontend build as a PWA deployment.

## Favorites synchronization

Settings → Connectivity provides an independent, disabled-by-default favorites consent.
Connecting a server or enabling progress does not read/upload favorites. One shared
library per profile belongs to the server (see [Household profiles](#household-profiles));
there are no cross-provider matches. Membership is scoped by instance, profile, source ID, persisted source incarnation
and a typed portable reference. Collection order remains device-local; Recently
Viewed has its own independent consent below.

`favorites-v1` advertises authenticated, uncached `/v1/favorites` routes matching
the activity transport shape: source context, paginated source items, one-address
read and per-item operations. The verified instance header is mandatory. Per-item
revisions and idempotency receipts commit with state in SQLite. Removed memberships
remain stored as negative states; retrying an acknowledged old add returns its
original receipt and cannot resurrect a later removal. Stale same-item edits
require an explicit choice; independent keys do not replace a collection map.
Legacy playlist and user-state writes cannot erase the new membership tables.

M3U v1 references contain the SHA-256 digest of the exact URL bytes. Duplicate
URLs retain one membership. SubtleCrypto is used where available, with a byte-identical
SHA-256 fallback for HTTP LAN origins; IDs use the shared HTTP-compatible UUID helper.
Clients resolve legacy IDs only through their local
catalog; title and tvg-id never establish identity. Raw stream URLs stay in local
catalogs, outside the favorites wire reference. Changed URLs and ambiguous legacy
IDs remain unresolved rather than matching by title. Xtream references carry the
provider ID and normalized live/movie/series kind, never a SQLite row ID. Stalker
also preserves radio and regular/embedded/lazy series origins. Allowlisted display
snapshots contain title, optional metadata and embedded episode numbers, without
cmd, media URLs, credentials, session tokens or full provider objects. Display
snapshots do not bypass known catalog identity conflicts.
Local display titles replace control characters with spaces and are capped at
512 characters when creating a shared snapshot; the retained archive is unchanged.
Incoming wire snapshots still use strict validation.
Playlist membership actions capture source incarnation, profile and consent before
projection or URL hashing. Prepare an uncached source context before its first
action; a transport outage creates a durable local namespace until verification.
Recheck before each shared/local write, archive save,
order update and final publication; enabling sync never authorizes an earlier
local action. Playlist and Xtream adapters share this ownership guard.
The favorites and history adapters each keep one URL/hash index per source
(`m3u-channel-url-index.ts`) and reuse it only when the row's channel URLs match
the indexed ones in number and order. Row metadata never decides that: on desktop
a full playlist row carries `sourceSyncRevision` and an inventory row does not, and
channels can change under an unchanged revision, date and count. The index stores
channel positions, so URLs, names and logos always come from the projected row;
the last channel with a duplicate URL wins. Concurrent reads of the same URLs
share one build, and failed builds are retried.
Server favorite authorization reads payload-free source metadata. Text-M3U sources
read the full payload only to establish a missing lifecycle context; source writes
retire changed identities inside their existing transaction, including A → B → A.

First enable receives server state without uploading the older local archive.
For matching keys, shared state projects over local favorites; local-only entries
stay local. Explicit preview/import reports source and unresolved counts. Import
uses conditional per-item adds and presents existing server choices as conflicts.
Absence from a local archive is never a remove operation.

Projection and intent commit together in a separate instance-scoped IndexedDB
store or the Electron database worker. SQLite uses fixed `DB_FAVORITES_LOCAL`
read/list/pending/CAS operations; renderer CAS retries recheck consent and source
ownership. IndexedDB uses readwrite transactions and does not require Web Locks.
Offline intents survive restart. Profiles and source incarnations never inherit
old pending work. The source lifecycle shared with activity now covers M3U too;
activity itself remains limited to its existing supported provider types.
Batch refresh receives every source's context and memberships before flushing the
global outbox, so a retired intent for a later source cannot block its discovery.
Source projection invalidates persisted and live favorite contexts before a
changed connection becomes locally writable, even while favorites sync is off.
Metadata-only edits retain the context. Runtime and cross-tab retirement notices
invalidate memory without rewriting another tab's context cache; old durable
records remain retained. An unverified replacement uses ordinary local favorites
until its new context is verified.
Notices identify the retired incarnation, so delayed delivery cannot remove an
already verified replacement. A retirement also expires the old runtime client's
in-flight work. Only a client with current ownership can restore a verified context to the cache;
observers preserve those links, including a reverified unchanged incarnation.
History cache retirement checks each profile independently: malformed JSON or a
non-array sibling cache cannot block a source replacement or retirement of healthy
contexts. Damaged payloads and unrelated rows remain retained.
Retirement follows the guarded merge: rejected stale writes and reuse of a
sibling's completed projection do not invalidate its valid context. Repeated
identical imports already queued in the current consent generation are no-ops;
their first delivery cannot conflict with a duplicate from the same import.
Network failures and HTTP 5xx queue edits even before a source context has been
cached. The client persists an explicitly unverified local namespace and commits
membership and intent together in the existing local store. After restart these
rows remain visible. Successful context verification records the server incarnation
alongside the local namespace; rows and operation IDs stay in place, so interrupted
recovery cannot duplicate or resurrect an edit. Only outgoing wire addresses use
the verified server incarnation, and received memberships map back to the same
local rows. Unverified addresses are never sent. Ordinary edits and outbox flushes
leave them local; the inventory-first refresh verifies the namespace after retiring
changed or deleted sources. A failed inventory refresh leaves binding and delivery
blocked even if native IPC can independently reach favorites again; the runtime
requires the source service's reconciled `connected` state before automatic
refresh or manual import can proceed.
Allocation and verification update the shared context
cache inside a short IndexedDB read/write transaction, rechecking it after acquiring
the transaction so concurrent renderers cannot allocate competing namespaces.
The transaction does not order `localStorage`, whose writes reach other tabs a
moment later. Each change of the contexts therefore takes the next revision,
stored with the lock and, after the contexts, in `localStorage`
(`<contexts key>:revision`). A tab that holds the lock but does not see its
revision yet releases it and retries, for up to one second.
Network requests stay outside this critical section; Web Locks are not required.
A known source replacement retires this mapping and leaves its old queue parked;
profile and consent changes keep their existing fences. Access/source refusals and
malformed responses do not authorize a new offline namespace. Existing server
choices still use the ordinary revision/conflict protocol rather than being
silently overwritten. Older local favorites are not implicitly imported.
Independent overlapping offline edits can share the verified context. Starting
another request does not retire it; a newer accepted context or explicit forget
still fences older fallback attempts.
The browser transport retains known 401/403, incompatible-discovery and instance
refusals for the selected connection until successful instance verification. An
unchecked retry or malformed access-error body cannot turn that refusal into an
offline edit; a genuine network outage remains eligible for the verified-context queue.
Normal `SourceSyncService.refresh()` discovery uses that same verifier, including
HTTP-200 identity/incompatibility failures. The request refusal gate runs before
choosing browser fetch or Electron IPC, so neither transport bypasses a recorded rejection.
Native IPC refusal codes and HTTP access/identity responses retain the same gate;
ordinary transport outages still allow cached-context offline edits.
Malformed successful discovery and HTTP client-error discovery responses are
incompatibility/refusal evidence too; network failures and HTTP 5xx remain outages.
The small playlist mutation bridge is available with the initial application;
portal favorite reads load their companion removal logic before publishing data.
On HTTP, prepare the SHA-256 fallback before enabling sync or projecting the
retained library, so a first offline edit does not depend on a new script fetch.

Global collection ordering accepts an old Stalker provider-ID key only when it
identifies exactly one current item. Exact typed keys take precedence. Reading
does not rewrite saved ordering; ambiguous IDs do not transfer a position to another kind.

Opt-out stops delivery and remote application, retaining the durable local
projection and server state. Subsequent local edits remain local. Re-enable uses
a fresh consent generation: earlier queued changes need an explicit Send or Keep
local choice. Keeping an intent local preserves its local membership without
sending it to the server. Late responses cannot acknowledge a newer generation
or overwrite a local action made after opt-out. Settings exposes queue, conflict,
incompatible and storage/network failure states independently of progress sync.

The narrow entries are `@iptvnator/shared/interfaces/favorites-sync`,
`@iptvnator/shared/database/favorites-sync`, `@iptvnator/services/favorites-sync`
and the lightweight `@iptvnator/services/favorites-events` composition token.
Existing source documents remain the retained local archive; only explicit
favorites APIs enqueue membership changes. Catalog refresh and source edits do
not infer favorites operations from whole documents.

Favorite Retry and reconnect refresh the source lifecycle first, restoring the
anonymous instance verification revoked by a transport outage before reading or
sending favorite payloads. Backup export projects the durable visible favorite
copy; restoring an archive stays local until explicit favorites preview/import.
Stalker embedded snapshots keep VOD routing and episode arrays, regular snapshots
keep the series route, and lazy snapshots keep the VOD origin plus series marker.

Open favorite detail controls and collections re-read the durable projection on
renderer invalidation; a server update therefore changes the active heart without
navigation. Stalker removals carry the content kind and series origin, and live
controls acknowledge membership only after local persistence. Xtream collection
ordering remains in device-local app state (browser storage in PWA), outside the
shared membership protocol. Browser global and playlist ordering use the existing
profile-bound `USER_DATA_STORAGE`; server profiles never read or overwrite another
profile's order. The unscoped standalone order is retained without being adopted
by a server profile. Native ordering keeps its existing profile-scoped app state.
Unified Stalker collection reads warm the existing playlist-favorites action
module before publishing rows, so a first offline removal needs no late script
request on HTTP/LAN clients without service-worker caching.

Background collection refreshes use the page's guarded content-type selection.
Receiving the first movie or series on an empty favorites page selects its type
even when the single-type toggle is hidden; an open inline detail retains its tab.
Delivery failures retain durable intents and report network/authentication errors
even when context and list reads succeed. Stalker live refreshes discard results
superseded by another read or an acknowledged local membership change.

Favorite completion updates in the Stalker store and unified M3U collection
are UI-only metadata actions:
the membership/archive owner has already persisted the write. Projected shared
favorites must never be written back into the retained source archive. After
opt-out, a newly added source without a verified favorites context keeps using
ordinary local favorite storage and makes no favorites requests. Recent Stalker
rows keep their own UIDs; collection checks normalize typed favorite membership
without changing recent history or ordering. Xtream status and removal honor the
requested identity hints against the retained favorite, including provider ID reuse.

The HTTP SHA-256 fallback is a static dependency of the favorites code, so the
first offline favorite action does not depend on fetching an additional chunk.
Stalker bulk clear/reorder retains unresolved local values outside the selected
typed memberships.

Conflict cards show the item title (or typed identity), source, and separate local
and server membership values before either resolution action. Native Xtream
hearts use the data source's explicit portable-favorites capability when a
received favorite has no local catalog row; ordinary local SQL IDs retain their
existing meaning. Received Stalker commands are resolved locally as described
in the [Stalker contract](stalker-portal.md#optional-shared-favorites).

Open Xtream live lists reload their complete typed favorite map on shared
invalidation and local mark changes, canceling older loads and disposing the
listener with the list. Dashboard cards for received Xtream snapshots without
local SQL/favorite row IDs use kind plus provider ID as their stable fallback;
existing local IDs retain their previous card identities.

Local ordering applies even when the shared library has no membership entries.
Polling advances a recorded conflict to the newest known server revision before
showing or resolving either choice. Sparse Xtream additions retain known TMDB
identity hints even without a local catalog row. Dashboard M3U/Stalker removals
use explicit membership APIs and publish metadata with `persist: false`; the M3U
favorite cache is invalidated after a successful removal.

Both applied and conflict receipts are compared with the newest locally known
server revision. Replaying an older persisted conflict receipt cannot roll back
a later polling result; either conflict choice starts from that newest copy.

Xtream backup projection overlays shared identity and conflict metadata on
existing typed archive entries too, preserving local order and timestamps.
The same identity-compatibility helper guards both visible projection and export.

## Recently Viewed synchronization

Settings → Connectivity → Recently viewed enables `history-v1` separately from sources,
favorites and progress/watched. All clients of an instance share one history
per profile within each shared source (see [Household profiles](#household-profiles));
there are no cross-provider matches. Connecting or enabling another domain does not authorize history reads
or uploads. Initial enable reads shared history and retains the original local
archive. Older local rows enter the queue only through explicit preview/import.

`HistorySyncClient` owns a source-scoped projection and ordered outbox. The browser
uses a separate `iptvnator-history-v1:<instance>` IndexedDB database; Electron uses
fixed `DB_HISTORY_LOCAL` read/CAS operations in the database worker. State and
intent commit together. Native CAS captures its expected bytes before invoking
a mutator, so in-place changes cannot cause a permanent retry conflict. Source
incarnations reuse the delivered favorites/source lifecycle contract; a source
retirement invalidates its offline context and pending playback confirmations.
Verified in-flight writes check that source's retirement epoch; retiring an
unrelated source does not discard or park its confirmed playback. Runtime renewal
still prevents stale context lists from overwriting a retirement.
Source/profile changes fence delayed requests and storage retries. IndexedDB
transaction ordering and worker CAS provide correctness without Web Locks.

`GET /v1/history/sources/:id` returns the verified scope and current history.
`POST /v1/history/operations` accepts a confirmed touch, a removal or an explicit
source clear, with a stable operation/device ID and observed revision. Authentication,
instance identity and current source incarnation are checked before writes.
Server state and the immutable receipt decision commit in one SQLite transaction.
Exact retries never repeat a touch; another body under the same ID is rejected.
Receipt responses include the latest state, and clients never replace a newer
polled base with an older acknowledgement. Receipts retain decisions and revisions,
not a complete historical snapshot for every watch.

A monotonic source revision assigns acceptance order. A persisted instance-wide
server clock supplies UI timestamps and orders touches across sources even within
one millisecond or after clock rollback. Clock, state and receipt changes commit
together; existing source timestamps seed a missing clock once. Pending
commands project optimistically above the known server base; local-only choices
retain their recorded viewing times as that base advances. A newer shared watch
of the same item can advance its time; removals and clears cannot. Removal
revisions and a source clear barrier prevent obsolete offline touches from
recreating deleted history. A same-device predecessor permits an intentional
remove-then-watch queue; only a same-item removal or a source clear can advance
its observed barrier. Unrelated or rejected predecessors cannot grant a fresh
revision.
Rejected stale watches remain local and can be explicitly previewed/imported.
No absence-based deletion, automatic pruning or receipt TTL is introduced.
The native Xtream browsing cap remains 100; archival storage is retained.

History continues to use `PlaybackHistoryGate`: confirmed inline progress or the
first successful transition of an external launch records a start. Idle updates
and restored external sessions do not confirm another start. Downloaded progress,
watched marks, opening a detail view and provider link resolution never manufacture
history. Xtream collections retain their existing parent-series history; Stalker
keeps regular, embedded and lazy series modes. Portable references reuse favorites:
exact M3U URL hashes and typed provider IDs, with safe display hints. Stream URLs,
commands, session tokens, credentials and artwork URLs are not sent as history
metadata. M3U rows resolve only through URL membership in that shared source.

Raw playlist/SQLite history remains the device archive. Projection overlays only
known shared keys, so a remote clear cannot erase unrelated pre-enable local rows.
An explicit clear on this device also hides its local archive. Local touches,
removals and clears remain available for explicit import, preserving local order.
The existing current-tab clear continues removing exactly its displayed rows;
it does not silently clear other content types or sources.

Disable persists new consent before asynchronous work and stops delivery/remote
application. Delivery rechecks consent and source/profile ownership after reading
the pending queue and immediately before sending. Existing sidecars remain
readable; new local actions cannot be replaced by late acknowledgements. A new
enable never replays the prior consent's
queue automatically: settings offer send or keep-local. A keep-local choice affects
only earlier-consent work, preserving authorized current queues in this and other
sources. Unsent successors lose references to predecessors kept local.
Disabled/new sources with no verified history context retain ordinary local persistence. Preview captures
instance, consent and source incarnation, rechecking each imported action. Import
is explicit and places imported rows above shared history in their prior order.
Import sorts rows across all selected sources and awaits each receipt before
submitting the next row, preserving global order with server acceptance times.
Before queuing any imported row, it requires earlier-consent queues in every
selected source to be resolved through send or keep-local.
Delivery failure stops the import with the failed row queued; raw archives remain
available for a new preview and retry.
Playlist archive transformations and Xtream recent-item operations load on first
use. Their write queues and source/profile guards remain in the owning services.
Source/history readiness warms those helpers before user actions, so a later UI
host outage cannot cancel the first local history edit. M3U/Stalker collection
reads project the latest sidecar state directly; they do not wait for an
asynchronous inventory metadata reload after the history event.

Global collections and Dashboard use the same history projection in both runtimes;
explicit native reads/deletes do not bypass it. Completion notifications update
UI metadata with `persist: false`, preserving the raw archive. Native import
preview and projection read all archived rows before applying the browsing limit.
Projection filters locked categories first; archival import stays complete.
History refresh first reuses the source service to verify transport after startup
or an outage. Verified contexts are persisted in canonical source-ID order, so
unchanged polling cannot trigger reciprocal storage-event refreshes between tabs
with different context insertion orders. An idle history poll does not write: it
reads the stored record and commits only when the record is missing or the server
state is not older and differs from the stored base. Consent, profile and source
incarnation are rechecked after that read, and a commit decides again on the
record it replaces, so queued and local work survives. History invalidation reuses the
collection page's guarded reload, retaining nested detail/player ownership.
Mixed-runtime tests are in `history-sync.e2e.ts` and `history-provider-sync.e2e.ts`
under the isolated source-sync Playwright configuration. Protocol, real multi-tab
IDB, native CAS and populated historical SQLite schemas have focused regressions.

## Household profiles

`profiles-v1` adds people to a household (#2224). Playlists and sources stay
shared; personal state is scoped per profile. Phase 1 is the server contract; the
clients choose a profile with the start-up picker and the rail switcher (phase 2,
below).

The activity and favorites addresses carry `scope`, and history scopes carry an
optional `personalScope`: `'shared'` is the Default profile and `profile:<uuid>`
is any other. Records written before profiles existed keep their keys byte for
byte, because `'shared'` was already part of the activity and favorites keys, and
history adds the scope to its key only for profiles other than Default. No data
migration runs.

The server-only `server_profiles` table holds the profiles, with `household_id`
fixed to `default` for now so a household level can be added above profiles later.
Its key is `(household_id, id)`, so each household can have its own Default row;
the per-household switch and list revision live in `server_profile_households`.
The Default profile (`id` `default`) gets a row only once it is renamed,
recoloured or given a PIN. A household has at most 12 profiles.

Profiles are one household-wide switch, off by default, so every device agrees.
`GET /v1/profiles` returns `{ enabled, revision, profiles }` and
`PATCH /v1/profiles` with `{ enabled }` turns them on or off. Turning them on
makes the existing data the Default profile; turning them off deletes nothing.
While they are off the server accepts only `'shared'` and answers a `profile:`
scope with `409 profiles_disabled`, so a device that has not caught up cannot
write into a profile. Profiles can still be created and edited while the switch
is off. Whether a device asks who is watching on start-up or reuses the last
profile is a per-device setting and never syncs. `revision` moves on every change
to the list or the switch, persists across restarts, and is sent as the `ETag`
(`"profiles-<revision>"`); a `GET` with a matching `If-None-Match` gets `304`, so
clients can poll cheaply for renames and new profiles.

Authenticated, uncached `/v1/profiles` routes require the verified instance header:
`GET` lists the Default profile first; `POST` creates one; `PATCH /:id` renames,
recolours, or sets or clears (`pin: null`) a PIN; `PUT /order` takes every profile
id once in the new order (Default stays first and may lead the list or be left out;
`409 profile_order_mismatch` if the list is out of date); `DELETE /:id` removes a profile
and its activity, favorites and history states and receipts in one transaction;
`POST /:id/unlock` checks a PIN. PINs are 4 to 8 digits, stored as scrypt hashes
and never returned. Changing or removing a PIN (`PATCH` with `pin`) and deleting a
PIN-protected profile take the current PIN as `currentPin` (`403 pin_required` or
`403 wrong_pin` otherwise). Every wrong PIN, on any of these routes, counts towards
the same lock: five within 15 minutes lock the profile for 30 seconds
(`429 pin_locked`), and older failures stop counting. A client can try at most 30
PINs a minute across all profiles. A new profile is placed last (`sortOrder` is the
highest plus one) and, unless it picks a colour, gets the first colour no other
profile uses.

Each profile has a `#rrggbb` colour and may have an `emoji`: a single grapheme
that contains an emoji, checked on the server with `Intl.Segmenter`
(`400 invalid_profile_emoji` otherwise; `emoji: null` removes it). There are no
image uploads.

A profile can be a kids profile (`kids: true`). The server only stores the flag;
the contract for clients (phase 2) is that while a kids profile is active the app's
existing parental lock is always on, and leaving the profile asks for the parental
PIN. A kids profile cannot also have a profile PIN (`400 kids_profile_pin`), so
there is one lock to explain; the optional profile PIN is for adult profiles. The
Default profile cannot be a kids profile (`400 default_profile_kids`): it holds the
shared data that older clients show, and locking it would surprise people on those
devices.

The PIN is a light lock. It keeps someone from picking another person's profile by
accident, nothing more: anyone with the server access token can read and write
every scope, and the server cannot tell which client is in which profile. A kids
profile is therefore only as strong as the client that enforces it. The access
token remains the security boundary.

Every activity, favorites and history read or write checks that a `profile:`
scope names an existing profile, answering `409 profile_missing` otherwise. The
source item lists and `GET /v1/history/sources/:id` take `?scope=`; without it
they return the Default profile, as earlier clients expect. The scope is part of
the activity and favorites `address_key`, so a list reads one key range of the
source's index rather than the scope out of every stored address.

Two older shared stores do not know about profiles yet:

- `/v1/user-state`: Xtream favorites, recently viewed, collection snapshots and
  playback positions, one value per namespace and playlist.
- The whole playlist documents (`/v1/playlists`), which carry the M3U and Stalker
  `favorites` and `recentlyViewed` arrays.

Both stay household-wide whichever profile is active. Current clients use the three
sync domains above for this state, so the server leaves these stores as they are;
what clients do with these fields once profiles are on is an open item for phase 2,
so that no part of the app quietly stays shared.

### Client contract (phase 2, PR A)

Phase 2 adds the Angular client (web, PWA, Electron, Android `tv-shell/`; the React
`apps/tv` client is out of scope). The first slice, PR A, is Settings > Profiles
and the "Who's watching?" picker. It does not yet scope any per-profile state, so
the profile state itself arrived in PR B1 (below).

**Transport.** `SourceServerRequest` is a closed union, so a caller cannot supply
a path or header. The operations are `profiles-list` (its `revision` becomes
`If-None-Match`, and a `304` means unchanged), `profiles-set-enabled`,
`profiles-order`, `profile-create`, `profile-update`, `profile-delete` and
`profile-unlock`. The browser routes them in `source-api.ts`; Electron validates
every one in the main process (`source-sync-profile-route.ts`) before it reaches
the network. `ProfilesClient` (`@iptvnator/services/profiles`) makes exactly one
request per call, checks the response body and returns `{ ok, value }` or
`{ ok: false, error }`, with the server's error codes as a small union plus
`unavailable`, `offline` and `invalid_response`. Import profile types from
`@iptvnator/shared/interfaces/profiles`, not the main barrel, to keep
`initialBytes` down.

**Errors that do not revoke the connection.** `403 pin_required` and
`403 wrong_pin` are answers about a PIN, not about the access token, so they
never mark the verified connection as lost. Every other `403` still does. A
failed request carries no body or message to callers, only the code. `429
pin_locked` and `pin_rate_limited` carry `retryAfter` in seconds (from the
`Retry-After` header, `null` when it is missing or invalid), and the UI counts
down from it. The server lists `Retry-After` in `Access-Control-Expose-Headers`
on `/v1/profiles`, so a browser on another origin can read it. A `204` (delete)
has no body and is a success, not a broken response. `5xx` and network errors map to `offline`.

**Per-device preferences.** `localStorage` keys per server instance, never
synced and removed with the site data:
`iptvnator-server:<instanceId>:profiles-start-v1` (`'ask'` or `'last'`; a stored
choice always wins, and without one the default is `'ask'` on the Android TV shell
(`isAndroidShellRuntime()`) and `'last'` on desktop and web) and `iptvnator-server:<instanceId>:active-profile-v1` (a profile id). B2 adds
a third, `iptvnator-server:<instanceId>:kids-last-v1` (`'1'` while this device's last
profile was a kids profile; see "Slow start" below).
A stored id that is not in the current list, or any id while profiles are off,
resolves to Default. Blocked storage costs only the next launch's last profile: a
choice still applies for the session.

**Start-up guard.** `profilePickerGuard` runs on `workspace` after
`serverAccessGuard`. The source connection is restored in `main.ts` before
Angular bootstraps, so it is known when the guard runs. The guard routes to
`/profile-picker?returnUrl=...` only when `needsPicker` is true: a server is connected, the server has `profiles-v1`, profiles are enabled,
there is more than one profile, and the device is on `'ask'` (or on `'last'` with
no valid last profile, or a last profile that has a PIN). It asks once per session.
It never blocks: an error, an offline server or no answer within 1.5 seconds
(`PROFILES_GUARD_TIMEOUT_MS`) lets the user in as Default. The runtime loads lazily
and only for a device with a connected server, so the static code on the start-up
path stays small. `/profile-picker` itself needs a connected server. On a direct visit
or reload, its route guard applies the remembered kids lock synchronously and the
picker creates `ProfilesKidsLock` before a profile can be chosen. Restored kids
profiles therefore require the parental PIN to leave even when the ordinary lock
setting is off or the remembered kids flag is missing. A server that has no profiles
shows the picker's "continue" state rather than a spinner.
Settings > Profiles waits for the server's answer before a direct visit to its
URL can be redirected away: the section counts as available while a connected
server has not answered.

**No switch.** The profiles UI has no feature flag any more (B2 removed
`PROFILES_UI_ENABLED` and its token). Availability is still lazy and gated on a
connected source server (`sourceConnection()`): without one nothing loads and no
`/v1/profiles` request is made.
`web-e2e/src/profiles.e2e.ts` runs the picker, the switcher, per-profile favorites and
the kids rules against a real server, and
`electron-backend-e2e/src/profiles-ipc.e2e.ts` drives every operation through the
desktop IPC route.

**Kids rules.** Leaving a kids profile (choosing another one in the picker) asks
for the parental PIN. In Settings, clearing the kids flag and deleting a kids
profile ask for it too, before the request is sent. The PIN is asked even when a
parent has already unlocked the app (`ParentalLockService.confirmPin`), and the
unlock state stays as it was. Forcing the parental lock on while a kids profile is
active is PR B2 (below).

**The PIN is a light lock.** A profile PIN is checked by the server before it is
changed or removed and before the profile is deleted, and the picker asks for it
before it opens a profile that has one. It keeps a person from opening another
person's profile by accident. It is not security: anyone with the access token can
read every scope. The copy in Settings says so.

### Client contract (phase 2, PR B1: per-profile state)

PR B1 scopes the client's activity, favorites and history to the active profile.
A device on the Default profile, or without a connected server, stays on `'shared'`
and behaves as before: the same keys, no extra request, no extra DOM. Tests set the
scope with `setActivePersonalScope`.

**Active scope.** `activePersonalScope()` and `setActivePersonalScope()`
(`@iptvnator/services/profiles`, `active-scope.ts`) hold the scope as one module
value, like `sourceConnection()`, so the sync libraries can read it without
importing the app. `ProfilesRuntime.scope()` derives it from the active profile and
is `'shared'` for the Default profile. `ProfileSwitchService` is the only caller
that moves it.

**Transport.** `SourceServerRequest.scope` is sent as `?scope=` (with `cursor`) on
`favorites-list`, `activity-list` and `history-read`, by both route files (browser
`source-request-route.ts`, Electron `source-sync-request-route.ts`, which validates
it with `parsePersonalScope`). A Default-profile request carries no `scope`, so it is
byte for byte what it was. A response entry or history scope whose scope differs
from the client's is refused.

**Clients.** Each client (`ActivitySyncClient`, `FavoritesSyncClient`,
`HistorySyncClient`) is built for one scope and keeps it for life: it addresses
writes to it, lists only it, and filters `positions()`, `entries()` and the history
context by it. When the active scope moves, the old client reports itself
superseded (through `profileActive`, `consent` or `active`) and the runtime builds
a new one on next use. Activity and favorites clients bind their activity and consent callbacks
to the captured profile generation, so even a disabled-sync local edit cannot revive
after switching away and back. An old client's late write therefore fails instead of landing
in the new profile. Playlist favorite and history edits also capture their profile before
entering the per-playlist write queue and check its generation before using the
sync client, including lazy action loading and a switch away and back.

**No leaks into the household's stores.** Three stores predate profiles and stay the
Default profile's: the playlist document's `favorites` and `recentlyViewed`, the raw
Xtream favorites, recents and playback positions, and the device's legacy
local-only flags. For another profile:

- reads start from an empty base (no legacy fallback), so the household's data never
  shows in a profile;
- writes never fall through to them. `mutateFavoritePlaylist`,
  `mutatePlaylistHistory`, the favorites `persistLocal`, the unverified-source
  fallback of the history and favorites Xtream adapters and the Xtream favorites
  fallback without consent throw `ProfileStateUnavailableError`;
- activity raw writes, `keepLocal`, the consent `mirror` and the import of device
  positions, favorites and history use the Default profile's data only. Disabling
  activity sync on the device mirrors Default's cached positions even when another
  profile makes the choice. Other profiles keep local positions in their own records.

**Per-device keys.** `activity-local-only-v1`, `favorites-order`, the unified
favorites display order (`global-favorites-channel-order-v1`) and
`history-contexts-v1` gain the scope for any profile other than Default. The old key
is read as the Default's, so nothing is migrated. No SQLite or IndexedDB schema
changes: the stores already key by scope, and the populated-schema storage tests now
also write a profile scope beside the Default (fixtures v0.17.1 to v0.22.0).

**Delivery.** A client delivers every scope's queue it finds locally, not only its
own, within the captured server instance. A `409 profile_missing` for one scope
drops all its pending intents, including other sources, old incarnations, older
consent generations and conflicted records. Activity delivery leases are settled
for every dropped intent. The authoritative deletion also applies after a client
retires during the request. A `409 profiles_disabled` leaves the scope queued;
both refusals allow delivery to continue for other scopes
(activity no longer aborts the pass; favorites no longer retries forever). History
delivers only the client's own scope, so a switch flushes the old scope first, and a
deleted profile's history queues for every cached source are dropped on
`profile_missing`, without clearing another profile's records. A temporary
`profiles_disabled` refusal retains history's verified source contexts as well as
their records, so later delivery or deletion cleanup can still address them.
A confirmed `profile_missing` response also cleans a retired client's queues and
context key for its captured instance and profile; it does not require that profile
to remain selected, and never clears Default or another server's records. Cleanup
unions its in-memory contexts with the latest persisted contexts for that captured
key, so a source queued by another browser tab is included before the key is removed.
In activity settings, the pending count and the choices to send or keep parked
progress local apply
only to the active profile.

**Switching.** `ProfileSwitchService.apply(scope)` runs one switch at a time: it waits
out running refreshes, flushes the old scope (activity `stopDelivery`, favorites,
history), sets the scope, fires `iptvnator-profile-switched`, re-lists every source in
each runtime, reloads the shared playlists and projects the open playlist again, then
fires the history, favorites and activity change events. Moving the scope immediately
clears favorites and history from the shared playlist metadata and cancels any pending
inventory load. Re-enabling profiles restores the remembered profile only when its
scope commits; a destination removed during the drain is refused.
A server-driven fallback already shown as Default moves the scope and clears
mounted state immediately, even when old refreshes hang; undelivered work stays
queued under its original owner. Incoming cached playlist projections and the
history, favorites and activity notifications start at scope commit, independently
of outgoing network refreshes; a fresh remote result can update them afterwards.
Manual choices still drain before publication.
Rehydrating an open playlist uses the same scoped history and
favorites as opening the playlist. The source selection and catalog stay available. The Dashboard drops its
history, favorites and positions on `iptvnator-profile-switched`, ignores a load that
began before it, and gives Continue Watching a fresh episode-lookup timeout. Sync
settings clear the previous profile’s counts, conflicts and last-sync timestamp
even while offline. Conflict choices apply only to their owning profile and server.
A mounted Favorites or Recent page discards its rows and pending reads when the
scope moves. Stalker movie catalog hosts also close the outgoing inline player and
retire its pending-start gate immediately, even when the same movie stays selected.
Collection detail and live handoff entries in browser history retain
their creating profile; Back/Forward cannot restore a foreign item or series Resume.
Legacy unstamped entries belong to Default. Playlist projections and playback-position reads belong to the
profile that started them. An open M3U route retries an interrupted read for
the new profile. An open Xtream source clears
and reloads its recent items and favorite indicator on a profile switch. Mounted
Xtream and Stalker catalogs and movie/series details clear their cached positions
and invalidate pending position reads immediately when the scope moves, before any
network refresh finishes. Late movie Reset progress completions cannot clear the
incoming profile's position, invalidate its read or publish feedback, including a
switch away and back. Xtream external episode bookkeeping checks ownership before
saving a resolved fallback launch and handles a refusal while that save waits.
The source's history listener stays attached across profile changes until the source
itself is replaced.
Only Default uses SQLite's retained live favorites and deferred live history,
including recording and removing channels from unified collections. Delayed playback
confirmations carry the scope (`captureHistoryOwner`, the activity runtime's session
scopes) even if activity sync is turned off before an external player returns.
Deferred history captures the profile generation, so switching away and back
cannot revive a retired playback confirmation. Multiview companions capture their
history owner when accepted; a confirmation
after a profile, source or history-consent change cannot write into the new owner.
Queued Stalker watched edits retain their original profile, including each step of
legacy-position cleanup and lazy season hydration; a scope change refuses the
remaining writes and any episode start held by that batch, even after returning
to the original profile. The outgoing batch's UI gate and held choice retire at
the switch, so incoming Play and watched edits can start immediately; its eventual
completion cannot clear a newer batch or that batch's held episode.
Inline checkpoint writers handle refused saves and publish Resume only after an
acknowledged asynchronous save, still owned by the same playback and profile.
Inline progress writers retire in the capture phase of the profile-switch event,
before mounted views can flush during teardown. Old held positions and later
ticks cannot persist or refill Resume caches; a fresh launch resets ownership.
The event precedes the NgRx personal-state reset, whose synchronous subscribers
may also tear down a player.
A synchronous destination refusal restores the original scope without advancing
its generation, so reads and starts already owned by that unchanged profile remain
valid. A successful commit advances it before publishing switch events.

Mounted Xtream details close the outgoing inline player before reloading progress.
M3U membership is unknown after a profile reset until that source's
`hydrateFavorites` or the scope-verified authoritative inventory arrives. Hearts and favorite reorders stay disabled in the
sidebar/fullscreen list, and reducers/effects reject edits while unknown. The
catalog and playback stay available. Readiness is transient and source-specific;
ordinary Default startup retains its existing behavior.
M3U catalog refreshes keep the current projected history instead of publishing
Default's raw `recentlyViewed` from the persisted playlist; hydration still accepts
the new profile's projection. Post-save hydration and bulk refreshes are
catalog-only and retain both personal collections already projected in the store.
Remote shared-source changes hydrate through `getProjectedPlaylist`, never the raw
household row. Their final promise callback rechecks the profile generation before
publishing, including a switch away and back. Refused optimistic M3U favorite edits restore that profile's durable
projection, report the existing favorites error and leave the effect listening;
late refusal feedback cannot overwrite the next profile's view. Successful writes
also publish their durable favorites. Only the latest edit for a playlist can
hydrate its membership, so an older completion or recovery read cannot replace
a newer optimistic toggle or reorder. Pinned alternate-copy Resume lookups clear and reload on a profile
switch, retiring pending lookups even when the pinned copy stays the same.
Xtream forced episode launch chains, pending gates and queued choices also belong
to a profile generation. Incoming Play never waits for an outgoing launch; its late
completion cannot release the incoming gate or discard its queued choice.
An in-flight multiview picker retains its opening profile generation through lazy
loading, stream resolution and audio handoff. Its result cannot carry an outgoing
Resume into an incoming companion, even after switching away and back with the
same primary live player; a switch also closes the old dialog and releases its
editing gate immediately. The old completion cannot clear a newly opened picker.
A new picker captures the incoming profile.
Pending Xtream and Stalker VOD starts, including Stalker Search and explicit menu
launches, refuse a stream or external-close result
after the launching profile changes. Episode stream resolution, forced external
launch queues and watched-edit cache publication also retain their originating
profile generation, including a switch away and back. Mounted Stalker Search clears
its selected Resume row and inline session immediately, then reloads the same movie
for the incoming profile; favorite resources also invalidate on that event. Movie
watched toggles retain the same profile fence before applying a result, refreshing
badges or publishing feedback. A refused Xtream history confirmation ends
only that write, leaving the store's listener available for later playback. M3U
favorite recovery skips a playlist removed during the write and keeps accepting
other source edits.
Native external launches carry their non-Default personal scope through checkpoint
metadata. The renderer bridge rejects foreign updates before notifying mounted
views, and strict/raw save paths reject a checkpoint owned by another profile.
Default keeps its old payload; snapshots strip this transient launch ownership.
An Android checkpoint stores its scope in the session content and is
accepted only by that scope; a launch from before profiles has none and belongs to
the Default. Android compares pending checkpoint timestamps within each profile.
On a profile switch, the WebView releases the previous player session, stops a
pending native launch, and asks the Android shell to replay pending
checkpoints. `finishNative` preserves the old checkpoint only on shells that advertise
scoped-checkpoint support; older shells receive their existing `stopNative` command
when Default playback retires. Named profiles stay on the web engine on those hosts.
Only Default consults reset markers in the household playback store.

**Household-wide, by design.** These do not follow the profile:

- sources, playlists, credentials, catalogs and the playlist documents themselves;
- `/v1/user-state` (legacy Xtream favorites, recents, collection snapshots and
  positions);
- backups and restores, which export the household's playlists with the active
  profile's overlay on top;
- settings, the parental lock and PIN, themes and every other preference.

**Without sync consent.** Default keeps its local favorites and history. Other
profiles show empty collections when sync has never been enabled, including in
the Dashboard and unified views. Edits that would write the household's stores
fail with `ProfileStateUnavailableError`. PR B2 adds the one-click offer that
turns the three syncs on when profiles are turned on, and a prompt when a write is
refused.

### Client contract (phase 2, PR B2: switcher, kids lock, consent offer)

B2 makes the profiles UI visible.

**Switcher.** A rail-footer avatar button with a `mat-menu` in
`WorkspaceShellRailComponent`. It sits after the `serverState() !== 'inactive'`
block, not inside it: the web app shows it with a connected server even where
no server-storage status is shown. A host without a connected server renders no
extra DOM, because the provider builds nothing until a server is connected
(`launch/renderer.domMutationsToFirstCard` has no slack). It shows only when profiles are enabled, the server supports them, and at least two
profiles exist (Default plus one more), matching the picker, which skips a lone Default. It
is a `nav-item` button of 44 px with an `aria-label` naming the active profile and
`app-region: no-drag`; the phone's sticky footer fits it at 375 px. The menu lists
the other profiles and "Manage profiles" (Settings > Profiles). The shell library
cannot import the app, so the app provides `PROFILE_SWITCHER`
(`@iptvnator/services`, `profile-switcher.token.ts`) from
`profile-switcher.ts`; without a provider the token is `null` and the rail renders
nothing. The menu is a `mat-menu`, so Arrow keys, Enter and Back (Escape) work with the
Android TV shell's D-pad; the rail's order does not change while profiles are off.

**One way to choose.** `ProfileChoiceService` (`profiles/profile-choice.service.ts`)
holds what `ProfilePickerComponent.choose()` used to do: the parental PIN to leave a
kids profile, the profile's own PIN, the kids rule below, `ProfilesRuntime.select()`,
and `ProfileSwitchService.apply()`, awaited before it reports `selected`. The picker
and the switcher both call it, so leaving a kids profile from the switcher asks for
the parental PIN exactly as the picker does.

**Kids PIN rule.** A parental PIN is set up only in Settings, when creating a kids
profile or editing one to kids, with the existing `ParentalLockService.setupPin()`.
Cancelling it aborts the create or edit. Entering a kids profile (picker or switcher)
on a device with no parental PIN is blocked with "a parent needs to set a parental PIN
on this device first", and the message carries a button (a link in the picker, the action of
the toast in the switcher) to Settings > Parental lock. The kid stays blocked; the button
only opens Settings. PIN setup never runs at profile-choice time: whoever sets the
first PIN owns the lock, and a child choosing a profile must not become that person
(the only recovery is resetting the app's data, see [Parental lock](parental-lock.md)).
This does not change a pre-existing gap: anyone can set the first PIN in Settings >
Parental lock.
If another device changes the active adult profile to kids, the runtime checks the
local parental PIN again, including after an explicit profile choice. Without a readable
PIN it moves to Default with its personal data scope; with a PIN it keeps the kids
profile and applies the forced lock.
A pending choice checks the latest destination again before moving and at the
selection commit. If it became kids without a readable local parental PIN while
loading the switch or draining the old scope, the choice is refused and the previous
profile, saved choice and personal data scope remain in place.

**Forced lock.** `ParentalLockService.setForced(boolean)` is a signal-backed input that
`enabled` ORs in. Going on calls `lock()` and, in Electron, reports the locked state to
the worker at once, before the settings have loaded (the first catalog read is filtered).
It is never persisted and never mirrored into the settings or electron-conf. While it is
on, Settings > Parental lock disables the switch with an explanation, replacing the PIN
needs the current one (`setupPin` verifies it), and turning the lock off still needs the
PIN. `ProfilesKidsLock` (`libs/workspace/runtime/data-access/src/lib/profiles-kids-lock.ts`) drives it: forced while the
active profile is kids, or while the device cannot tell yet.

**Slow start.** The device remembers per server instance that the last profile was kids
(`kids-last-v1`). `profilePickerGuard` forces the lock from that flag before it awaits
anything, including after the picker was answered this session. The lock stays forced
until the runtime has an answer (`ready` or `unsupported`) and start-up has not given up:
that covers the guard's 1.5 s timeout and its `holdDefault()` path, so a kid cannot get
Default's library by waiting. A choice in the picker or switcher ends the hold. Offline
keeps the lock forced, never lifts it.

**Consent offer.** Settings > Profiles shows which parts are separate per profile
(favorites, recently watched, playback progress), from each sync's consent on this
device, and while any is off it offers one button that turns on the three syncs through
their existing `setEnabled(true)` functions. It never runs by itself. In a profile other
than Default, a write refused for lack of its sync (`refuseProfileState()`, which throws
`ProfileStateUnavailableError`) shows a translated prompt with a "Turn on sync" action,
at most one per 15 seconds.
