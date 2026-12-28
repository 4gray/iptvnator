# IPTVnator TV for LG webOS and Samsung Tizen

An experimental TV edition of [IPTVnator](../../README.md) for watching your own
live TV, movies and series with a remote. The same client is packaged separately
for LG webOS and Samsung Tizen. It supports M3U playlists, Xtream Codes and
Stalker / Ministra portals, phone-assisted setup and a shared source library with
self-hosted IPTVnator.

IPTVnator is a player: it does not provide channels, playlists or subscriptions.

![IPTVnator TV home with a featured movie and poster rail](docs/screenshots/home.webp)

_Screenshots use fictional demo content, generated artwork and illustrated
portraits. They are browser captures of the TV interface._

[Compatibility](#compatibility) · [Installation](#installation) ·
[Phone setup](#add-playlists-from-your-phone) ·
[Synchronization](#sync-sources-with-self-hosted-iptvnator) ·
[Screenshots](#screenshots)

## Features

- Live TV, channel categories and programme guides from Xtream and Stalker.
- Movie and series catalogs with posters, seasons and episode browsing.
- Remote arrows, OK and Back navigation, plus Magic Remote pointer support on LG.
- Local and global favorites, watch history and continue watching on the TV.
- Add M3U URLs, Xtream accounts and Stalker sources from a phone using a QR code.
- Share source definitions with a self-hosted IPTVnator library.
- Optional TMDB artwork, descriptions, metadata chips, cast and filmographies
  using your own API key or read access token.
- Native TV video playback, including live preview and fullscreen viewing.
- Embedded subtitles and audio tracks on LG webOS, with subtitle size, colour,
  background, position and timing in the player. Subtitles were
  confirmed on a 2026 LG QNED70B (webOS TV 26).

## Compatibility

| Platform                          | Status                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LG webOS 5.x / Chromium 68        | Compatibility target. Hardware validation uses an LG BX (2020).                                                                                                                        |
| Later LG webOS versions           | Hardware testing pending.                                                                                                                                                              |
| LG webOS 4.x and earlier          | Below the current compatibility target.                                                                                                                                                |
| Samsung Tizen 5.5+                | Experimental build target. Community tested on Samsung Q60C (2023) with Tizen 9.0. See the [device test results](../../docs/development/tv-tizen-validation.md#community-device-test). |
| Android TV and other TV platforms | No package available.                                                                                                                                                                  |

The build targets Chromium 68. LG lists the engine used by each platform in its
[webOS compatibility table](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine).
Stream formats, codecs, audio and seeking depend on the TV and provider; a
successful browser test does not establish native playback compatibility.

**No home server is needed for your sources.** On LG webOS, a provider service
packaged with the app connects Xtream, Stalker and M3U sources from the TV.
Samsung Tizen connects Xtream accounts and M3U playlists directly. Its web
runtime cannot send the MAG cookie and User-Agent that Stalker portals expect,
so Stalker on Samsung needs a home server. A matching IPTVnator web backend
(home server) stays optional: it adds phone setup and the shared server library,
and when configured it carries all provider requests. Streams always play
directly on the TV.

## Installation

For Samsung, follow the [Tizen guide](tizen/README.md) to build, sign and install
a `.wgt` package in Developer Mode. The steps below cover LG webOS. Stable TV
builds use the IPTVnator version from the [workspace package](../../package.json).

IPTVnator runs on LG webOS without root. Choose the installation method that
matches your TV. You are responsible for changes to your device and for the
packages you install. Use only software and repositories you trust.

- **Standard LG TV** — follow steps 2–4 below to use LG Developer Mode.
- **Already-rooted LG with Homebrew Channel** — skip steps 2–4 and follow
  [Install with Homebrew Channel](#install-with-homebrew-channel).
  webOS Brew warns that installing LG's Developer Mode app on a rooted TV
  can break the setup and may require a factory reset.
  [webOS Brew setup guidance](https://www.webosbrew.org/pages/sdk-configuration.html)

### 1. Optional: prepare the backend

Skip this step unless you want phone setup, the server source library, or
Stalker portals on a Samsung TV. The
[self-hosted Docker setup](../../docker/README.md) includes the backend,
phone setup page and server source library. Build it from the same checkout as
the TV app; an older backend may lack the required TV APIs.

In [`docker/docker-compose.yml`](../../docker/docker-compose.yml), include
your web origin and the packaged TV origins you use in `CLIENT_URL`:

```yaml
services:
    iptvnator:
        environment:
            CLIENT_URL: 'http://iptvnator.home.test:4333,file://com.iptvnator.tv.prototype-webos,file://com.iptvnator.tv.nightly-webos'
```

This is an environment excerpt; keep the rest of the Compose configuration.
Replace `iptvnator.home.test` with your server's hostname or IP address. Use
that same address from the TV and phone; `localhost` on the TV means the TV
itself. For a reverse proxy, allow its actual web origin instead.

From the repository root, start the matching self-hosted build:

```sh
docker compose -f docker/docker-compose.yml up --build -d
```

With the example address above, the backend URL to enter on the TV is
`http://iptvnator.home.test:4333/api`. If server access is protected, enter its
access token on the TV too. Keep the backend on a trusted network; enable
`IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS` only when your provider endpoints
intentionally use private network addresses, as described in the Docker guide.

For an existing self-hosted installation that needs a separate TV backend, see
the [optional companion deployment](../../docker/tv/README.md).

### 2. Build the TV package

Clone the repository, then run these commands from its root. Use the Node
version in [`.nvmrc`](../../.nvmrc) and the pnpm version in
[`package.json`](../../package.json); the pinned webOS CLI is installed with
the project dependencies.

```sh
nvm install
nvm use
corepack enable
pnpm install --frozen-lockfile
pnpm nx run tv:package
```

The command builds and verifies the TV app and its webOS provider service, then
writes both to `dist/tv-package/com.iptvnator.tv.prototype_<version>_all.ipk`.

### 3. Enable Developer Mode and connect your TV

Follow LG's [Developer Mode setup guide](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app):

1. Install **Developer Mode** from LG Apps on the TV and sign in with an
   LG Developer account.
2. Enable **Dev Mode Status** and let the TV restart. Keep your computer and TV
   on the same network.
3. On your computer, run `pnpm exec ares-setup-device` and choose **add**. Use
   a device name such as `living-room-tv`, the address shown on your TV,
   port `9922` and SSH user `prisoner`.
4. Enable **Key Server** in the TV's Developer Mode app, then retrieve the key:

```sh
pnpm exec ares-novacom --device living-room-tv --getkey
```

Enter the passphrase shown on your TV when prompted. The example device name
`living-room-tv` must match the one you added.

### 4. Install and launch

From the repository root, install the generated package and launch it:

```sh
pnpm exec ares-install --device living-room-tv dist/tv-package/com.iptvnator.tv.prototype_$(node -p "require('./package.json').version")_all.ipk
pnpm exec ares-launch --device living-room-tv com.iptvnator.tv.prototype
```

Developer Mode has a session timer. Use **EXTEND** in LG's Developer Mode app
before it expires; LG removes developer-installed apps when Developer Mode is
disabled. See the LG guide above for the session lifecycle.

### Install with Homebrew Channel

On an already-rooted LG with Homebrew Channel, you can install Stable,
Nightly or both directly from the TV. No SSH, NAS or local build is needed.
Remove any temporary IPTVnator repository first to avoid duplicate entries.

#### Stable

1. Open **Homebrew Channel → Settings → Add repository**. Enter this URL
   once and confirm:

    ```text
    https://4gray.github.io/iptvnator/webos/repo.json
    ```

2. Return to the app list, choose **IPTVnator TV → Install**, then **Launch**.
3. After a new stable release, reopen Homebrew Channel and choose
   **IPTVnator TV → Update**. Leave the repository configured. Drafts,
   prereleases and nightly builds are excluded.

**If Update is greyed out**, check **Settings → About** in IPTVnator TV.
The IPK published with v0.26.0 still reports TV version 0.1.25. If your
local build has the same version, you can leave it installed and wait for the
next release. To deliberately replace it with the published build, press **5**
on the app details screen and choose **Reinstall**. This can replace newer
development changes with older code.

#### Nightly

1. Open **Homebrew Channel → Settings → Add repository**. Add the following
   URL once. Keep the Stable repository if you use it.

    ```text
    https://4gray.github.io/iptvnator/webos/nightly/repo.json
    ```

2. Select **IPTVnator TV Nightly → Install → Launch**. Set up sources again
   or connect to your home server. Local settings, playlists and history
   are separate. Changes to a shared server library can affect both apps.
3. After a new [Nightly build](https://github.com/4gray/iptvnator-nightly/releases)
   from `master` is published, reopen Homebrew Channel and select
   **IPTVnator TV Nightly → Update**. In **Settings → About**, compare the
   **IPTVnator release** with the nightly tag and **Revision** with the source
   commit in the release notes. The final number in **TV app version** is
   the build number.

Nightly can have regressions. Open **IPTVnator TV** to switch back to Stable.
Older nightly IPKs used the Stable application ID. Installing the separate
Nightly app leaves that existing installation and its local data in place.

#### Local builds

For an unreleased build, [build an IPK](#2-build-the-tv-package) and
[serve a temporary repository](../../docs/development/tv-development.md#temporary-homebrew-channel-repository)
on your computer. Use the temporary URL in place of Stable for that test.

If your computer already has authorized SSH access to the TV, you can skip
the repository and install the IPK directly with
[webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop).
Choose the rooted TV connection, select **Apps → Install** and open the IPK.

### Verify the build and connect your sources

Open **Settings → About** in IPTVnator TV. For a build from a clean Git checkout,
compare **Revision** with the first 12 characters of `git rev-parse HEAD` in
the checkout used for the build. Different commits can share a TV app version.
**Built · UTC** shows the build time.

On first launch, add your sources under **Sources**. Leave the backend URL empty
to connect from the TV itself. To use a home server, choose **Find backend** or
enter the backend URL and access token under **Sources** or
**Settings → Connection**, and wait for **Connected**. Discovery covers only a
limited set of local addresses and ports; manual entry remains available for
custom deployments. **Stop using home server** returns saved sources to
connecting from the TV.

## Add playlists from your phone

1. Connect the TV to your backend and put the phone on the same home network.
2. On the TV, open **Sources → Add from phone** and scan the QR code.
3. On the phone, choose **M3U**, **Xtream** or **Stalker**, then enter the source
   URL or account details and submit.
4. Review the source on the TV and choose **Add source**. The phone reports
   success after the TV saves it.

QR links expire after five minutes; closing the TV setup cancels the link.
If the link expires or you reload the phone page, scan a fresh QR code. Phone
source entry accepts M3U URLs; to share an uploaded M3U file, import it in the
self-hosted PWA and connect its source library below.

**Settings → Set up from phone** also lets you enter a TMDB key, metadata
language, home layout and programme-guide preferences. Confirm **Apply settings**
on the TV to save the changes. An empty TMDB key field keeps the saved key.

## Sync sources with self-hosted IPTVnator

The TV can connect to the source library of your self-hosted IPTVnator. If your
selected backend offers it, choose **Use this server’s sources**. To enter a
separate address or token:

1. Open **Settings → Library & sync → Server library**.
2. Enter the **Library server URL** and optional **Library access token**.
   For the bundled Docker deployment, use the same backend base URL as above,
   for example `http://iptvnator.home.test:4333/api`.
3. Choose **Connect library**. Manage shared source definitions in the PWA.

| Data                                                                            | TV behavior                                                                                 |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| M3U URLs and uploaded/pasted M3U content, Xtream and Stalker source definitions | Read from the connected server library.                                                     |
| Source edits and removals made in the PWA                                       | Applied to linked TV entries on refresh.                                                    |
| A source entered locally on the TV                                              | Uploaded only when you select **Copy source to server**.                                    |
| Favorites, watch history and resume positions                                   | Favorites optionally sync with the server’s Default profile; history and resume stay local. |
| TV settings and TMDB preferences                                                | Stay local to the TV.                                                                       |

Sources refresh on launch, when returning to the app and every minute while
the app is visible and not playing. **Refresh library now** requests an update
manually. **Disconnect library** keeps downloaded sources as local copies and
preserves local viewing data. This feature shares sources; it does not relay
video or synchronize TV viewing activity with the desktop/PWA.

## Optional TMDB metadata

Open **Settings → Metadata · TMDB**, enable **Use TMDB metadata**, enter your own
v3 API key or v4 read access token, choose a metadata language and save. Checking
the key alone does not enable or save metadata. You can also enter the key
through phone setup.

When available, metadata adds artwork, descriptions, year/genre/country chips,
duration, ratings, cast, filmographies and episode details. Provider sources
remain authoritative for playback. The TV needs direct access to TMDB's API
and image servers; metadata failures leave provider content usable.

## Screenshots

| Movie details with metadata and cast                                                                 | Series details with creator and cast                                                    |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| ![Movie details with genre, country, duration, rating and cast](docs/screenshots/movie-details.webp) | ![Series details with metadata, creator and cast](docs/screenshots/series-details.webp) |

All screenshots use the local synthetic demo catalog. The
[capture instructions](../../docs/development/tv-development.md#synthetic-screenshots)
describe how to reproduce them without provider accounts or real TMDB keys.

## Current limitations

- Experimental device support; provider and native playback compatibility
  still require testing on your TV.
- Programme guides come from Xtream and Stalker; M3U XMLTV and archive/catch-up
  playback are not included.
- No DRM, downloads, transcoding or desktop MPV/VLC integrations.
- Native video cannot attach arbitrary provider headers such as MAG cookies
  or custom User-Agent/Referer values. Some streams therefore need capabilities
  outside this client.
- Without a home server, Samsung TVs cannot use Stalker portals or apply a
  playlist's custom User-Agent.

## Development and troubleshooting

- [TV development guide](../../docs/development/tv-development.md) — local runs,
  backend configuration, packaging and device validation.
- [TV architecture](../../docs/architecture/tv-application.md) — provider,
  playback, storage and synchronization contracts.
- [Docker guide](../../docker/README.md) — self-hosting, tokens and networking.
- [TV companion backend](../../docker/tv/README.md) — a separate deployment
  alongside an existing server library.

When reporting a problem, include the app build and device information shown
in **Settings → About**, your TV's OS version and source type. Do not include
provider credentials, access tokens or private stream URLs.
