# TV development and validation

Use `.nvmrc` (Node 24.22.1) and the repository pnpm version. Install frozen
worktree dependencies before Nx discovery. The [TV architecture](../architecture/tv-application.md)
is the canonical runtime/provider/persistence contract.

```sh
pnpm nx serve tv
pnpm nx build tv-setup # needed before launching backend source directly
CLIENT_URL=http://localhost:4310 PORT=3333 IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS=1 TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx apps/web-backend/src/main.ts
pnpm nx run tv-setup:typecheck
pnpm nx run tv:typecheck
pnpm nx run tv-tests:typecheck
pnpm nx run tv-e2e:typecheck
pnpm nx run tv-webos-service:typecheck
pnpm nx test tv
pnpm nx test tv-webos-service
pnpm nx run-many -t lint -p tv,tv-setup,tv-feature,tv-ui,tv-data-access,tv-util,tv-tests,tv-e2e,tv-webos-service,web-backend
pnpm nx e2e tv-e2e
pnpm nx run tv:package
```

The app serves on port 4310. Without a backend URL, the browser uses the
direct gateway: Xtream and M3U providers must then send CORS headers (the local
mocks do), and Stalker needs a backend. To develop against a home server,
configure the backend origin explicitly; the
existing backend development target permits localhost:4200 by default, so for
TV development set `CLIENT_URL=http://localhost:4310` (or the exact origin used
on your LAN) when starting the backend process. The URL entered on the TV must
name a host reachable from the TV; `localhost` means the television itself.
LAN/private targets require the backend's documented private-network opt-in.

For continuous TV use, host the matching backend on an always-on machine rather
than an interactive agent/terminal process. A temporary detached process can
survive terminal exit but is not a supervised service: it does not restart after
a crash/reboot and is unavailable while the Mac sleeps. Do not silently install
boot/login services.

The [self-hosted container](../../docker/README.md) includes this web backend
under `/api`: with the default port mapping, enter `http://<NAS-IP>:4333/api`
on TV. Build the matching TV branch until its backend changes are published;
verify `/api/tv/connection` reports protocol 1 and pairing support, and include
`file://com.iptvnator.tv.prototype-webos` alongside the NAS web origin in
`CLIENT_URL`. The existing Compose restart policy is `unless-stopped`.
TV favorites/progress remain local. Sources can optionally connect through
Settings → Server library, independently from the provider backend URL. See the
[server source library contract](../architecture/tv-application.md#optional-server-source-library)
and [companion container instructions](../../docker/tv/README.md).

### Follow-up TODO

- [x] Deploy the matching TV backend alongside the existing Synology PWA.
  The companion on port 4335 is healthy, uses automatic restart and supplies TV
  CORS. The real LG now uses its provider backend and server-library gateway;
  catalog requests, QR session creation/cancellation and app relaunch pass.
  The existing PWA on port 4333 and its data volume remain unchanged. See the
  [deployment verification](tv-library-validation.md#real-lg).
- [x] Add optional TV server sources: M3U/Xtream/Stalker, explicit copy of a
  local source, cached reads, refresh/status, instance checks and identity-safe
  disconnect. See the server library contract above for conflict/deletion rules.
- [ ] Add shared favorites, history and resume, with provider-specific mapping
  and conflict/offline tests; these remain local on TV.

Server sources and NAS deployment are verified in 0.1.9. Cross-device viewing
state remains a separate follow-up.

After a temporary backend failure, the TV retries an idle failed connection
four times with increasing delays. Retry connection starts a new budget. An
expired, disabled or refused Xtream account is named and gets no timed retries,
as does a list over the home server's or the TV service's size limit.
Connected is a backend health/auth check, not proof that the portal has
reconnected. See the architecture contract for retry and playback ownership.

`tv-e2e` owns isolated ports 4311, 3433, 3434, 3420 and 3421.
Concurrent worktrees can set `TV_E2E_PORT_OFFSET=10000` to move these servers
and the shared test helpers together without stopping an existing run. It starts the built TV
client, actual web backend, and existing Stalker/Xtream mocks. Its explicit Nx
dependencies include these projects and the phone setup application. Provider catalog/auth/EPG requests go
through the actual backend. `standalone.e2e.ts` saves sources without a backend:
Xtream and M3U requests go directly to the mocks, and a stubbed Luna bus points
the device gateway at the test backend, which serves the same provider routes
as the webOS service. The isolated test backend also permits the `null`
Origin for the packaged `file://` connection test; a real deployment must allow
the actual TV app Origin explicitly. Synthetic media is local WebM, redirected from
mock stream addresses. These tests verify application behavior and native
HTML-video lifecycle in modern Playwright Chromium. They do not validate the
BX's Chromium 68 engine, native HLS, transport stream decoding or MAG headers.
`tv-playlist.m3u` and `tv-test-media.webm` are local mock-server fixtures only.

The package target produces
`dist/tv-package/com.iptvnator.tv.prototype_<version>_all.ipk` with the pinned webOS
CLI. It contains the app and its provider service
(`com.iptvnator.tv.prototype.service`). Inspect it with:

```sh
pnpm exec ares-package -i dist/tv-package/com.iptvnator.tv.prototype_$(node -p "require('./package.json').version")_all.ipk
pnpm exec ares-setup-device --list
```

To exercise the separate LG Nightly package locally, use a synthetic version:

```sh
TV_NIGHTLY_VERSION=0.26.1-nightly.20261201.1234 pnpm nx run tv:package
```

This produces `com.iptvnator.tv.nightly_0.26.1234_all.ipk` and its own service.
Leave the variable unset for Stable. See the [Homebrew Channel instructions](../../apps/tv/README.md#install-with-homebrew-channel)
for both public catalogs.

To install a test build with a custom ID, copy `dist/apps/tv` and
`dist/apps/tv-webos-service`, give the copies a new app ID (`id`, and a
distinguishable `title`, in _appinfo.json_) and the matching `<app ID>.service`
(`name` in the service's _package.json_; `id` and `services[].name` in
_services.json_), then package both copies with `ares-package`. The app and its
service read their Luna IDs from these files. Older webOS releases can share
file-origin browser storage across app IDs. For an isolated server client,
set `TV_NIGHTLY_SERVER_CLIENT=1` together with `TV_NIGHTLY_VERSION` when
running `pnpm nx run tv:package`. A server with a restricted `CLIENT_URL` must allow
`file://<app ID>-webos`.

### webOS provider service

`pnpm nx test tv-webos-service` runs the service's source tests, builds the
Node 8 bundle and starts it in a child Node process with a stand-in
`webos-service` module, then checks Luna `start`, the token and the provider
routes against a local provider. The child runs with a 64 MiB JavaScript heap,
like a TV with little memory: it relays a 45 MiB synthetic movie list and
converts a 100,000-entry playlist, which only fit when neither is held whole.
It also checks that a provider body cut off partway never reaches the app as
complete. To run that check on the TV's runtime, point `WEBOS_NODE` at a
Node 8.12.0 binary from `nodejs.org/dist/v8.12.0/` (verify its
`SHASUMS256.txt` entry):

```sh
pnpm nx build tv-webos-service
WEBOS_NODE=/path/to/node-v8.12.0/bin/node node apps/tv-webos-service/verify-runtime.mjs
```

The LG webOS TV Emulator 5.0 runs the same Node 8.12 service runtime. In the
emulator, the host computer is `10.0.2.2`; start the mocks with a host-reachable
bind address and add sources without a backend URL. The emulator decodes the
WebM test media but not HLS or MPEG-TS, and it does not prove Chromium 68
behavior on a TV.

The webOS TV 22–26 Simulators run the app and its service. Copy
`dist/apps/tv-webos-service` to a folder under your home directory, add it with
**File › Add Service**, then launch `dist/apps/tv`. A Simulator runs the service
on its own Node with a no-op activity manager and does not enforce ACG, so it
checks the app–service handshake, not Node 8 or access control.

Only after the user supplies an enabled Developer Mode target and pairing:

```sh
pnpm exec ares-install --device <configured-device> dist/tv-package/com.iptvnator.tv.prototype_$(node -p "require('./package.json').version")_all.ipk
pnpm exec ares-launch --device <configured-device> com.iptvnator.tv.prototype
```

Do not root, wake, reconfigure or pair a television without appropriate scope.
Do not copy unrelated credentials into fixtures or diagnostic scripts.

## Temporary Homebrew Channel repository

For an already-rooted LG with Homebrew Channel, follow the
[TV installation guide](../../apps/tv/README.md#install-with-homebrew-channel).
This example serves a single local build to the TV. Use a trusted LAN because
any device on it can request the package. Keep LG's Developer Mode app off
rooted TVs, as explained in the [webOS Brew setup guide](https://www.webosbrew.org/pages/sdk-configuration.html).

Run `pnpm nx run tv:package` from the desired Git checkout. In the same
repository root, replace `192.0.2.10` below with the computer's LAN IPv4
address reachable from the TV. Use a POSIX shell and the project's Node
version. The server reads the app metadata and IPK from that build, computes
its SHA-256 and serves only the catalog, icon and package.

```sh
node --input-type=module - 192.0.2.10 <<'NODE'
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const host = process.argv[2];
const base = `http://${host}:18765`;
const { id, title, version, type, icon } = JSON.parse(
    readFileSync('dist/apps/tv/appinfo.json', 'utf8')
);
const ipk = readFileSync(`dist/tv-package/${id}_${version}_all.ipk`);
const iconUri = `${base}/icon.png`;
const manifest = {
    id, title, version, type, iconUri,
    appDescription: 'Local build of IPTVnator TV',
    sourceUrl: 'https://github.com/4gray/iptvnator',
    rootRequired: false,
    ipkUrl: `${base}/app.ipk`,
    ipkHash: { sha256: createHash('sha256').update(ipk).digest('hex') }
};
const catalog = JSON.stringify({
    paging: { page: 1, count: 1, maxPage: 1, itemsTotal: 1 },
    packages: [{ id, title, iconUri, manifest }]
});
const files = new Map([
    ['/repo.json', ['application/json', Buffer.from(catalog)]],
    ['/icon.png', ['image/png', readFileSync(`dist/apps/tv/${icon}`)]],
    ['/app.ipk', ['application/octet-stream', ipk]]
]);
createServer((request, response) => {
    const file = files.get(request.url.split('?')[0]);
    if (!file || request.method !== 'GET') {
        response.writeHead(404).end();
        return;
    }
    const [contentType, body] = file;
    response.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
        'Content-Type': contentType,
        'Content-Length': body.length
    });
    response.end(body);
}).listen(18765, host, () => console.log(`${base}/repo.json`));
NODE
```

Use the printed URL in **Add repository**. To avoid typing it with the remote,
an already paired webOS controller can launch `org.webosbrew.hbchannel` with
the following parameters. Substitute the printed URL and confirm on the TV.

```json
{"launchMode":"addRepository","url":"http://repo.home.test:18765/repo.json"}
```

Restart the server after each rebuild because it reads the files at startup.
For a same-version build, use **5 → Reinstall** in the app details, then
[verify the revision](../../apps/tv/README.md#verify-the-build-and-connect-your-sources).
Remove the temporary repository and stop the server after use.

See the [Homebrew Channel repository example](https://github.com/webosbrew/docs/blob/main/test/repo.json)
and [remote launch parameters](https://github.com/webosbrew/webos-homebrew-channel#repository-management).

## Samsung Tizen TV

Minimum: Tizen TV 5.5 (2020, Chromium 69), the first Samsung engine above the
shared Chromium 68 build floor. See the [engine table](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html).
No Samsung TV is certified yet; use the [acceptance checklist](tv-tizen-validation.md).
Owners sign and install it themselves in Developer Mode: [Samsung TV guide](../../apps/tv/tizen/README.md).

Install Tizen Studio CLI, Samsung TV Extension and Samsung Certificate Extension
separately. Put `tizen` (`tizen.bat` on Windows) and `sdb` on PATH. Create a
Samsung TV certificate profile locally using Certificate Manager and authorize
the intended Developer Mode device. Keep certificates, profiles and DUIDs out
of this repository. The maintainer owns signing/distribution and may change the
neutral widget/package/application IDs in `apps/tv/tizen/config.xml` first.

Build and verify without a TV or signing profile:

```sh
corepack pnpm nx run tv:verify-build
```

This leaves LG input in `dist/apps/tv` and verified Samsung input in
`dist/tv-tizen-input`. The latter reuses `icon.png` and the TV version from
`appinfo.json`, excludes the LG manifest/large icon, and receives `config.xml`.
The LG `package` target packs `dist/apps/tv` with the webOS provider service;
Samsung input never contains that service.

Sign and package with an existing local profile (replace the placeholder):

```sh
TIZEN_SIGNING_PROFILE='<local-profile>' corepack pnpm nx run tv:package-tizen
```

On PowerShell set `$env:TIZEN_SIGNING_PROFILE = '<local-profile>'` before running
that Nx target. It runs `tizen package -t wgt -s <profile> -- dist/tv-tizen-input`.
The CLI emits its signed WGT in the staging directory, named after the widget;
the target copies it to `dist/tv-tizen-package/IPTVnatorT.TV_<version>.wgt`
because `tizen install` cannot take a file name with a space.
No profile is selected implicitly; a missing profile stops packaging. The external
CLI must be installed; it is not an npm dependency. Inspect the emitted WGT as a
ZIP, including its config/version/icon and absence of `appinfo.json`.

Only with an owner-authorized Developer Mode target and matching certificate:

```sh
sdb connect <device-host>:26101
sdb devices
tizen install -s <device-serial> -n IPTVnatorT.TV_<version>.wgt -- dist/tv-tizen-package
tizen run -s <device-serial> -p IPTVnatorT.TV
```

Use the serial printed by `sdb devices`. Samsung
TV `run -p` takes the application ID. See the [Samsung CLI guide](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html)
and [certificate guide](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html).

The Samsung TV emulator also needs a Samsung certificate profile; add the DUID
from `sdb -s <serial> shell 0 getduid` to its distributor certificate. If
`tizen install` fails without a reason, install a copy of the WGT whose file name
has no spaces. `sdb -s <serial> shell 0 debug IPTVnatorT.TV` starts the app with
a DevTools port to forward with `sdb forward`. The emulator could not play the
repository's synthetic media; see the [emulator check](tv-tizen-validation.md#emulator-check).

Configure the backend's `CLIENT_URL` for the actual packaged Samsung Origin;
do not assume the webOS Origin applies. Without the webOS network-service API,
Tizen discovery can probe the existing hostname but cannot derive a subnet;
manual entry and phone setup remain available. Video remains the shared HTML
`<video>` adapter; HLS/TS/audio, seek/resume, IME and exit persistence need device
acceptance. Root Back exits immediately like LG; Store submission's confirmation
policy is a maintainer follow-up in the checklist.

## Synthetic screenshots

Update to the intended source revision and install frozen dependencies before
capturing. The presentation scenario starts isolated TV/backend/mock servers,
adds the fictional marketing source, enables TMDB with a synthetic key and
intercepts TMDB API/image requests using the mock server's
[fictional TMDB API](../architecture/xtream-mock-server.md#fictional-tmdb-api).
The initial Home checks twelve movies, twelve series and twelve channels.
The personalized Home adds eight in-progress items, twelve recent channels,
eight favorite channels, twelve saved movies and eight saved series. Checks
cover distinct images, visible artwork, resume progress, detail chips, credits
and a fictional filmography. No real provider account or TMDB key is used.

```sh
TV_E2E_PORT_OFFSET=12000 pnpm nx e2e tv-e2e --grep='cinema/showcase' --skip-nx-cache
```

English 1920×1080 PNGs are written to `dist/tv-verification/cinema-home.png`,
`cinema-detail.png`, `cinema-series.png` and `showcase-home.png`. The port offset
moves all fixture ports together. Inspected WebP documentation copies are in
`apps/tv/docs/screenshots/`: [Home](../../apps/tv/docs/screenshots/home.webp),
[movie details](../../apps/tv/docs/screenshots/movie-details.webp) and
[series details](../../apps/tv/docs/screenshots/series-details.webp).
These are browser captures, not real-LG certification. All displayed content
and portraits are fictional demo assets.

## Design review screens

The design review uses 24 fixed screens (first launch, settings, Home, catalog,
details, Live, players, guide, Favorites, History and Search) with the same
fictional catalog. Capture them at 1920×1080 before and after a visual change:

```sh
TV_DESIGN_REVIEW=1 TV_DESIGN_REVIEW_DIR=dist/tv-design-review/after \
  pnpm nx e2e tv-e2e --grep='design review' --skip-nx-cache
```

Without `TV_DESIGN_REVIEW=1` the scenario is skipped. The default directory is
`dist/tv-design-review/`; files are named after the review's screen numbers.

## Add sources from a phone

Install the matching TV and backend builds. `pnpm nx build web-backend` first
builds `tv-setup` and copies its assets into `dist/apps/web-backend/tv-setup`;
ship that directory alongside `main.cjs`. Nx serve/test targets also build the
phone assets. Direct `node --import tsx` launches need the explicit build above.
For a packaged TV, include the appropriate origin in `CLIENT_URL`. Stable uses
`file://com.iptvnator.tv.prototype-webos`, Nightly uses
`file://com.iptvnator.tv.nightly-webos` and Nightly Server Client uses
`file://com.iptvnator.tv.nightly.serverclient-webos`.
Desktop-hosted LAN/HTTPS listeners admit these exact webOS origins for API
requests while retaining Host, network and API authentication checks.
The packaged TV apps hide Library & sync > Pair with phone for now: a real webOS
4.5 TV sends `Origin: null`, which these listeners refuse. In a browser, the
button is available. Pairing uses a revocable device credential, not the
shared token. If its approval address differs from the API origin, the TV
checks the public server instance ID and asks the viewer to confirm the
configured HTTPS origin before displaying a QR code; the ID itself is not
authentication. Standalone/Docker device pairing is separate.

During first setup (no backend and no sources), Sources automatically looks for
a backend. Settings and Sources
also expose Find backend, manual URL/token entry, Stop using home server and a
verified connection
indicator. A Docker/reverse-proxy address can include `/api`; QR form assets and
requests resolve relative to that backend prefix. See the architecture contract
for discovery limits. Discovery does not start or install a backend.

After connection, select Add from phone, scan the QR on the same home network,
choose M3U/Xtream/Stalker, and submit. Confirm Add source on the TV. The phone
reports success only after TV storage commits. Closing the TV setup cancels the
link; expired links require a fresh QR. Reloading the phone page also requires
rescanning because its temporary capability is held only in memory.

Settings > Set up from phone opens a separate QR form for TMDB, metadata
language, home layout and EPG. Paste a new key or leave it blank to keep the
TV's saved key, then choose Apply settings on TV. Existing keys never appear on
the phone. Saving requires a committed TV write; declining changes nothing.

## TMDB setup

In Settings > Metadata · TMDB, enable metadata, enter your own v3 API key or
v4 read access token, choose a language, optionally check the key, then save.
No real key is bundled or needed by automated tests. Home's featured title and
movie/series details gain artwork, descriptions and available cast/directors or
creators. The selected season also gains available episode stills/descriptions
and non-generic names. Catalog rows, live channels, episode identity and commands
remain provider-owned. Errors leave provider content usable. Key validation does
not enable metadata: save the opt-in switch and check its saved state message.
The TV browser must reach `api.themoviedb.org` and `image.tmdb.org` directly.
The [TMDB enrichment and series-title verification](tv-tmdb-enrichment-validation.md)
records real API observations, regression checks and the separate 0.1.16 device gate.
The 0.1.19 follow-up adds circular people controls, complete filmographies and
on-demand title availability searches within the active source.

## Hardware update on 2026-10-25

The user enabled Developer Mode and supplied the pairing passphrase. The CLI
target `iptvnator-lg-bx` now connects to `192.168.178.44:9922` as `prisoner`.
System information confirms OLED55BX9LB, SDK 5.6.2 and firmware 04.64.00.
Prototype 0.1.1 (revision `845dd7af3bfe59391fc885d9e715cd13320cdb3e`) installed
and launched successfully. Its IPK SHA-256 is
`271ec54220bd99cb2c4ab3464c3d961a5d6418892aeed408d48c2a660aca8a93`.

The actual TV debugger reports Chrome 68.0.3440.106, a 1920×1080 viewport,
rendered Sources/Add a source headings, one native video element and zero
visible alert elements. The first-launch screenshot was visually inspected
and saved locally at `dist/tv-verification/lg-first-launch.png`. Several menu
Unicode icons show missing-glyph squares on this device; this remains a UI
follow-up, resolved by SVG icons in the [0.1.2 report](tv-phone-validation.md).
No provider credentials or backend were configured during this
installation. This verifies installation and first-screen rendering, not
physical remote operation, provider/media playback, cold relaunch persistence
or TMDB connectivity. The remaining checklist below still applies.

## Hardware status on 2026-10-21

Device: LG OLED55BX9LB, firmware 04.64.00, previously discovered at
`lgwebostv.fritz.box` / `192.168.178.44`. Read-only TCP checks for ports 9922,
9998, 3000 and 3001 all timed out. `ares-setup-device --list` contains only the
standard local emulator, with no paired TV. No install, launch, pairing, power
or settings operation was attempted. Hardware verification remains pending.

Record device firmware, tested local commit and results for each of:

- IPK installation and cold launch from the normal launcher.
- Real remote arrows/OK/461 Back and Magic Remote pointer, focus and page
  restoration, text entry and root Back returning to the system launcher.
- Xtream/Stalker/M3U direct catalog probes independently from media probes.
- Real Live HLS and MPEG-TS: picture, audio, channel changes and preview/fullscreen.
- Movie and each series mode: picture/audio, seek, pause/resume and Back.
- Same-host gated Stalker media and tokenized foreign-host links; distinguish
  unsupported header requirements from authentication or codec failures.
- Source/favorite/position persistence after closing and cold relaunching the app.
- Network loss, unavailable backend, invalid/expired credentials, empty catalogs,
  unsupported streams and local storage exhaustion.

Product completion and device readiness must be reported separately. XMLTV,
DRM, downloads, synchronization, autostart, Home takeover and transcoding
are outside the approved MVP.

## Implementation verification

The [Stalker Live investigation](tv-live-playback-investigation.md) compares TV
and Electron link resolution and records the still-open signed-HLS hardware gate.

The [dated verification report](tv-validation.md) records completed local checks,
the remaining Angular Stalker Escape failure, and the separate hardware gate.

The [backdrop and TMDB follow-up report](tv-metadata-validation.md) records the
0.1.1 package checks separately from the original MVP and real LG validation.

The [phone setup and discovery report](tv-phone-validation.md) records the
0.1.2 package checks and their separate real-device results.

The [browsing, artwork and phone settings report](tv-browsing-validation.md)
records the 0.1.3 follow-up, screenshots and hardware checks.

[TV catalog sorting validation](tv-sort-validation.md) records the 0.1.4 sorting,
persistence, browser and separate real-LG checks. Movies and Series each have a
Sort by selector; Recently added is the default. Their saved choices are separate.

[TV visual refinement validation](tv-visual-validation.md) records the 0.1.5
compact headers, resume artwork, typed favorites and channel fallback checks.

[TV resume validation](tv-resume-validation.md) records the 0.1.6 native seek
retry, saved-position protection and separate real-LG playback checks.

[TV Home feature validation](tv-home-validation.md) records the 0.1.7 manual
unfinished-title hero, retained resume rail and separate real-LG checks.

[TV Live browsing validation](tv-live-validation.md) records the 0.1.8 category
browser, full-height lists and stable preview/guide checks.

[TV server source library validation](tv-library-validation.md) records the 0.1.9
checks and the separate NAS administrator installation step.

[TV Live overlay validation](tv-overlay-validation.md) records the 0.1.10 channel
drawer and expanded single-channel guide checks, separately from hardware results.

[TV multi-channel guide validation](tv-grid-validation.md) records the 0.1.11
grid, shared EPG geometry and provider-cache checks, separately from LG results.

[TV stabilization validation](tv-stabilization-validation.md) records the 0.1.12
master integration, storage protection, recovery and home-server onboarding,
with the unresolved native playback checks kept separate.


[TV Settings categories validation](tv-settings-validation.md) records the category
layout, draft/save isolation, focus restoration, phone modal and local package
checks, including the rebased 0.1.15 installation on the real LG.
