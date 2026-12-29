# Self-hosted IPTVnator

User-facing overview with quick start, variables and FAQ:
<https://4gray.github.io/iptvnator/download/docker/>. This file is the
reference behind it.

The self-hosted image contains both pieces required for the browser PWA:

- Angular PWA static files served by nginx
- The monorepo `web-backend` Express app proxied under `/api`

The historical standalone `4gray/iptvnator-backend` image is no longer needed
for the default Docker deployment.

## PWA Limitations And Playback Troubleshooting

The Docker image runs the browser PWA, not the Electron desktop application.
That means:

- EPG/XMLTV panels and multi-EPG views are not available in the self-hosted PWA.
- With server storage enabled, source definitions are shared by connected PWA
  and Electron clients. Each browser retains a local IndexedDB projection and
  its own Xtream user data. Progress and watched marks synchronize only after
  enabling **Settings → Connectivity → Viewing activity synchronization** on each
  client. Favorites have a separate **Sync favorites with this server** opt-in,
  initially off. Everyone with server access shares the consented collections.
- Docker cannot launch local desktop players or Embedded MPV. If a stream does
  not play inline in the browser, use the in-app copy URL action and open the
  stream manually in an external player such as MPV, VLC, or IINA.
- Electron-only features such as the download manager, external-player process
  control, and remote-control integrations are outside this runtime.

## Run With Docker Compose

From the repository root:

```bash
docker compose -f docker/docker-compose.yml up --build -d
```

The ready-to-run compose file is [`docker-compose.yml`](./docker-compose.yml).
By default the app is available at <http://localhost:4333>. No additional
environment variables, backend repository checkout, or separate backend
container are required for the default local deployment.

## Build The Image

```bash
docker build -t 4gray/iptvnator -f docker/Dockerfile .
```

The image build runs:

```bash
pnpm nx build web --configuration=pwa
pnpm nx build web-backend
```

Those Nx builds generate platform-independent JS and static assets. In
multi-architecture CI builds, the Dockerfile runs this build stage on the native
BuildKit builder platform, then copies the generated output into each target
runtime image. That avoids running the Angular/Nx build through QEMU when
publishing `linux/amd64` and `linux/arm64` images.

## Published Docker Tags

Pull request builds validate the Dockerfile without pushing an image. Docker
Hub publishing happens only from trusted repository events.
Publishing requires the repository secrets `DOCKERHUB_USERNAME` and
`DOCKERHUB_TOKEN`; pull request builds and default manual runs do not use those
secrets.

| Tag pattern                | Published from           | Use case                                                                  |
| -------------------------- | ------------------------ | ------------------------------------------------------------------------- |
| `latest`                   | `master` pushes          | Default self-hosted image for users who want the newest merged PWA build. |
| `<version>-pwa`            | `master` pushes          | Latest PWA image for the current `package.json` version.                  |
| `<version>-pwa-<sha>`      | `master` pushes          | Immutable PWA image for a specific merged commit within a version.        |
| `sha-<sha>`                | `master` pushes          | Commit-addressable image, useful for rollback and support diagnostics.    |
| `<version>` / `v<version>` | `v*` release tags        | Release image aligned with a repository release tag.                      |
| `stable`                   | Stable `v*` release tags | Most recent non-prerelease tagged release image.                          |
| `manual-<sha>`             | Manual runs with `push`  | Explicit maintainer-triggered rebuilds outside normal publish events.     |

Use `latest` for the simplest self-hosted setup. Pin `sha-<sha>` or
`<version>-pwa-<sha>` when you need reproducible deployments. Use release tags
when you want the Docker image to track a tagged IPTVnator release rather than
every merge to `master`.

After pulling an updated image, recreate the container with that image. In
the installed PWA or browser, open **Settings → About → Check for updates**
to check the app's server. Select **Refresh** when the new build is ready.
An HTTPS deployment supports this on another device, such as an iPhone.

## Runtime Configuration

The container writes `/usr/share/nginx/html/assets/app-config.js` on startup.
That file sets `window.__IPTVNATOR_CONFIG__.BACKEND_URL`, which the PWA reads
before it creates `PwaService`.

These variables are supported by the Docker image. The compose file sets the
safe local defaults shown below.

| Variable                                 | Default                 | Purpose                                                                                                                                      |
| ---------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `BACKEND_URL`                            | `/api`                  | Browser-facing backend URL used by the PWA. Keep `/api` for the bundled nginx proxy.                                                         |
| `CLIENT_URL`                             | `http://localhost:4333` | Allowed browser origin for backend CORS. Use the public URL when hosting behind a reverse proxy. Multiple origins can be comma-separated.    |
| `PORT`                                   | `3000`                  | Internal Express backend port. nginx proxy config is rendered from the template to match it at startup.                                      |
| `IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS` | `0`                     | Set to `1` or `true` only for trusted local/LAN deployments that intentionally proxy private network IPTV or mock endpoints.                 |
| `NODE_EXTRA_CA_CERTS`                    | unset                   | Optional Node.js CA bundle path for providers using private certificate authorities. Mount the CA file into the container and set this path. |
| `IPTVNATOR_STORAGE`                      | `server` in the image   | `server` opens the server storage database under `IPTVNATOR_DATA_DIR` and its `/api/v1` routes; `none` keeps the backend stateless.          |
| `IPTVNATOR_DATA_DIR`                     | `/data` in the image    | Data root; the database is `<root>/databases/iptvnator.db`. Mount a volume here.                                                             |
| `IPTVNATOR_ACCESS_TOKEN`                 | unset                   | Optional shared access token. Enter it in the client connection UI; all non-public API and provider proxy routes require it. |
| `IPTVNATOR_MAX_DOCUMENT_MB`              | `64`                    | Largest playlist document the backend accepts. Keep the nginx `client_max_body_size` in step.                                                |
| `IPTVNATOR_MAX_PROVIDER_RESPONSE_MB`     | `64`                    | Maximum decoded size in MiB of each response the backend reads from a provider. |
| `IPTVNATOR_BACKEND_START_TIMEOUT`        | `300`                   | Seconds the entrypoint waits for the backend's `/health` before giving up. Database migrations run before the backend listens.              |

If an Xtream catalog exceeds the server's response limit, increase
`IPTVNATOR_MAX_PROVIDER_RESPONSE_MB` in the container environment. With the
bundled Compose file, set it under the service's `environment` and run
`docker compose -f docker/docker-compose.yml up -d` from the repository root.
Then retry the sync.

The web backend proxy accepts only `http` and `https` provider URLs. The PWA
first registers provider URLs through `/provider-targets`, then uses the
returned `targetId` for playlist, Xtream, and Stalker proxy calls. The backend
blocks loopback, private, link-local, and reserved network targets by default so
a publicly exposed instance cannot be used as a generic internal-network
fetcher. If you enable `IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS=1`, keep the
instance restricted to trusted users.

For providers that use private certificate authorities, keep TLS validation
enabled and pass the CA bundle to Node:

```yaml
services:
    iptvnator:
        volumes:
            - ./ca.pem:/etc/ssl/private/provider-ca.pem:ro
        environment:
            NODE_EXTRA_CA_CERTS: /etc/ssl/private/provider-ca.pem
```

The entrypoint renders the nginx config from `docker/nginx.conf`, starts the
backend, waits for `/health`, and only then starts nginx. The nginx config
serves the PWA gzipped with SPA fallback, avoids caching
`assets/app-config.js`, and proxies `/api/*` to the internal backend. The
Dockerfile and compose file both define a health check against `/api/health`.
If nginx or the backend exits after startup, the entrypoint exits the container
so Docker Compose can apply the `restart: unless-stopped` policy.

The bundled nginx requires Alpine package `1.30.7-r0` or later for
CVE-2026-123007 and CVE-2026-123633. The default configuration serves HTTP/1.1.
If a separate nginx reverse proxy terminates HTTP/2, update that proxy too.

### Request logs

The bundled nginx keeps no access log, because provider user names and passwords
are part of the `/api/` query string and nothing rotates log files inside the
container. Only critical nginx errors go to the container log (`docker logs`).
nginx adds the request URL to an error tied to a request, so a rare one, such as
a full disk, can still show it. Check a log before sharing it.

To get an access log back, copy `docker/nginx.conf`, add this line above
`server {`:

```nginx
log_format no_query '$remote_addr [$time_local] $request_method $uri $status $body_bytes_sent';
```

Then replace `access_log off;` with `access_log /dev/stdout no_query;` and mount
the copy at `/etc/nginx/http.d/default.conf.template`. This format leaves out the
query string; nginx's default format would log the credentials. The log then goes
to `docker logs`, whose size limit is a setting of your Docker logging driver.

## Run the server from the desktop app

Open **Settings → Connectivity**. Under **Server on this computer**, choose
**Home network**, **Custom HTTPS**, or **Cloudflare Tunnel**, enter the
settings, and click **Start server**. The app remembers the successful mode
for autostart. Choose **Stop server** to stop hosting or **Disable automatic
start** if the saved configuration fails at launch. The computer and app
must stay running to serve other devices.

For **Home network**, select your private network interface. Use **Pair a
device** to open a short-lived QR, scan it in IPTVnator on Android, and
approve the matching code on the PC. To enroll a browser, open the invitation
in that browser, choose **Pair this browser**, and approve its code on the PC.
Each browser or Android device has its own revocable credential.

Under **Connection on this device**, choose **Use this server** to connect
the desktop to its hosted library and preview or import its local sources.

## Optional HTTPS and Cloudflare Tunnel

- For direct TLS, select **Custom HTTPS**. Enter the HTTPS origin and the
  absolute paths to its PEM certificate chain and private key. Select the
  network interface clients can reach, and ensure they trust the certificate.
- For Cloudflare, select **Cloudflare Tunnel**. Publish the HTTP upstream
  `http://127.0.0.1:4335`, preserve the public Host header, and add an Access
  policy for the hostname. Cloudflare terminates public HTTPS.
  Existing tunnel profiles with an origin certificate continue to use TLS
  upstream and require the matching certificate name and trusted CA.
  Android also needs Managed OAuth with dynamic client registration and the
  exact redirect URI `org.tvshell.iptvnator://oauth/callback`.
  On first setup, IPTVnator guides you to the official dashboard to configure Access
  before publishing the hostname and enter the selected tunnel's token and Access
  settings. It accepts the bare connector token or the exact documented install/run
  command as text, extracts only the token, and never executes the pasted command.
  Dashboard sign-in alone does not authorize IPTVnator to configure your account;
  complete the Cloudflare steps yourself. Advanced/manual setup and existing saved
  tunnel profiles are still available.

For Custom HTTPS, choose **Pair a device** and approve the Android device on
the desktop. For Cloudflare Tunnel, choose **Connect device** after the public
route is verified. Scan the QR in IPTVnator on Android to start native sign-in.
To register a browser, open a separate invitation in that browser, sign in
through Cloudflare Access, then choose **Connect this browser**. Once
registered, the browser opens the library as long as its Access session is
valid and its device registration is active.

See the [desktop hosting details](../docs/architecture/pwa-self-hosted.md#desktop-hosted-server)
for certificate setup, Tunnel settings, TV approval and migration.

### Upgrade an existing server connection

The desktop host keeps the same shared library across hosting modes. Open
**Settings → Connectivity** on the host to manage the upgrade.

| Previous setup | After upgrading |
| --- | --- |
| Desktop Home network with an access code | Use **Pair a device** to pair each browser or Android device and approve the matching code on the host. If the saved network address is unavailable, choose **Share on home network**, select the current address, then choose **Restart and share**. |
| Desktop External HTTPS proxy from an older Nightly | The old mode stops on upgrade. Choose **Home network**, **Custom HTTPS**, or **Cloudflare Tunnel** and start the server manually. Any settings saved for those modes are available. |
| Desktop Cloudflare Tunnel set up before device registration | Use **Connect device** to create a fresh invitation for each client. Open it on that client and register through Cloudflare Access. |
| Standalone Docker on a NAS or another host | Keep the `/data` volume. Reconnect using the Docker installation's existing app address and any configured access token. |

If you used the host's LAN access code in the desktop app on another computer,
open the host's invitation in that computer's browser and use the web player
to access the shared library.

## Server Storage

The image opens a server storage database on the `/data` volume
(`IPTVNATOR_STORAGE=server`, `IPTVNATOR_DATA_DIR=/data`) and serves its API
under `/api/v1`. Source definitions are shared between devices connected to
that instance. Open the NAS web address on phones/tablets, or use
**Settings → Connectivity** in Electron to enter the same app address. Names,
connections and uploaded M3U text synchronize. Favorites and progress have
separate opt-ins. Recently Viewed has a separate opt-in with explicit
local-history import. EPG remains local. Visible source inventories refresh
within a 15-second polling interval.

Settings → Connectivity can preview and import the device's original local sources.
Matching connections are deduplicated; the original library is retained.
On desktop and in the browser, **Use local library** returns to the original
library. **Connect** checks a saved server before switching. **Edit** updates its
address, optional name or token. **Remove** forgets the connection on this
device and keeps all server data. The desktop app keeps the
token across restarts when protected storage is available. In the browser,
the token is kept in the current tab.
Connection changes restart/reload the client. A previously synchronized client
keeps its cached sources while offline; shared source edits require the server.

For Synology, mount a persistent folder or named volume at `/data`, retain its
write permissions, and expose the app port through your existing NAS network or
reverse proxy. Use a container-capable NAS and an image matching its CPU
architecture. Set `CLIENT_URL` to the actual browser origin. Keep an HTTPS
reverse proxy and a trusted certificate for browser installation/secure-context
features; plain HTTP LAN access is not equivalent to an installable PWA.
Manually entered client addresses accept the app's reverse-proxy subpath;
`https://nas.example/iptvnator` selects `/iptvnator/api`.

Provider credentials will be stored unencrypted in that database, as the
desktop app does. Protect externally accessible instances with the shared token
or reverse-proxy authentication. Browser tokens last for the tab; desktop uses
OS-protected storage where available and otherwise asks again after restart.
Back up the volume like any database: stop the container, or copy
`databases/iptvnator.db` together with its `-wal` file.

## Connect your clients

Under **Connection on this device**, connect to the IPTVnator server that
will hold your shared library. This can be the [server built into the desktop
app](#run-the-server-from-the-desktop-app) or a separate Docker installation
on a NAS or home server. The steps below use Docker.

1. Start the container with the [Compose instructions above](#run-with-docker-compose).
   Keep `IPTVNATOR_STORAGE=server` and a persistent volume mounted at `/data`.
2. Find the address that opens IPTVnator from another device, for example
   `http://192.168.1.20:4333`. Replace the example IP with your server's LAN
   address. `localhost` means the device you are currently using, so it is not
   the NAS address when entered on another computer or phone.
3. If you set `IPTVNATOR_ACCESS_TOKEN` in the container's environment, use that
   exact value as the access token. Otherwise leave the field empty. If someone
   else runs the server, ask them for its address and token. This is not your
   IPTV provider's password. Changing the environment requires recreating the
   container with `docker compose -f docker/docker-compose.yml up -d`.
4. In Electron, open **Settings → Connectivity**. Choose **Add server** if
   the form is hidden. Enter the app address, an optional name and any required
   token. **Add server** saves it for later. **Connect** saves it and selects
   the library. Use the address from step 2, not the container's
   internal backend port, `/api/v1`, a provider login URL or an address with
   query parameters. The client adds `/api` automatically; an existing `/api`
   suffix is also accepted. Connection changes restart/reload the application.
5. In the Android app on a phone or tablet, open **Settings → Connectivity**,
   enter the server address, and choose **Connect**. Enter the token from
   step 3 if prompted. The Android app works with the default Docker `CLIENT_URL`
   setting. Include the reverse-proxy path if the NAS is served under one.
   In a browser, open the same server address. The bundled
   PWA discovers its server automatically. If it asks for a token, open
   **Settings → Connectivity** and enter the same token there. A standalone PWA can
   also connect manually through that page.
6. After connecting, the page shows **Connected** and the last synchronization
   time. To copy the device's original sources, choose **Import local sources**,
   review the preview and confirm. Disconnecting returns to the retained local
   library; it does not delete the server's sources.

Connecting synchronizes source definitions: names, connection details and
uploaded M3U text. Enable **Viewing activity synchronization** separately on each
client to share Xtream and Stalker progress and watched marks within the same
source. Older local activity uploads only through the separate import preview;
enabling synchronization sends new actions and downloads server activity.
Enable **Sync favorites with this server** independently to share M3U, Xtream
and Stalker favorites. First enable downloads shared favorites; older local
entries upload only through preview/import. Offline changes stay queued, and
re-enabling requires a choice before sending an older queue. Turning it off
keeps local and server data. Recently viewed items, collection order, EPG and
device settings stay local. One server has one shared library, without separate
user accounts. Browser tokens last for the tab; desktop
uses protected storage when available. Keep the same token available for a
later browser session.

### If connecting fails

- **Invalid address:** enter a full `http://` or `https://` app address. Do not
  put credentials, query parameters or `#` fragments in the address field.
- **Server unavailable:** open the same address in a browser on this device.
  Check that the container is running, the host port is reachable, and VPN or
  firewall rules allow the connection. Check the container logs if it does not
  start. The form keeps your address and token so you can retry.
- **Access token rejected:** copy `IPTVNATOR_ACCESS_TOKEN` from the running
  container's configuration or ask its owner. A token-protected server requires
  it even though servers without a token can leave this field empty.
- **Incompatible server:** use a current IPTVnator image with
  `IPTVNATOR_STORAGE=server`. The old standalone backend and an IPTV provider's
  portal are not source-sync servers.
- **Works in Electron but not in a browser:** use HTTPS for an HTTPS PWA's
  server connection; browsers block mixed-content HTTP requests. Set
  `CLIENT_URL` to the actual PWA origin for CORS. Opening the bundled PWA at the
  server's own address is the simplest browser setup. The
  [runtime configuration reference](#runtime-configuration) covers origins and
  trusted certificates.

## IPv6, VPNs, And Connection Fallback

Node races IPv6 and IPv4 addresses when a provider hostname has both ("happy
eyeballs"), and its stock per-attempt budget of 250 ms is too short for many
VPN and container networks. The classic symptom is a provider that answers
`wget` from inside the container but fails in IPTVnator with
`Bad Gateway (ETIMEDOUT)` — typically behind an IPv4-only VPN namespace such
as Gluetun/WireGuard, where the IPv6 route is unreachable and the working
IPv4 handshake needs more than 250 ms.

The backend therefore raises the per-attempt connection budget to 2500 ms at
startup. This keeps the IPv6→IPv4 fallback fully automatic in both
directions. If you pass
`--network-family-autoselection-attempt-timeout` yourself through
`NODE_OPTIONS`, your value wins and the backend leaves it untouched.

If a provider still fails, check the container logs first: outbound provider
failures are logged with the target hostname and the underlying Node error
codes (`ETIMEDOUT`, `ENETUNREACH`, `ENOTFOUND`, ...), and the same code is
returned to the app in the error message. As a last resort you can pin the
legacy behavior entirely:

```yaml
services:
    iptvnator:
        environment:
            # Disables IPv6/IPv4 racing completely; only for networks where
            # IPv6 can never work. Breaks IPv6-only deployments.
            NODE_OPTIONS: '--dns-result-order=ipv4first --no-network-family-autoselection'
```

## Local Validation

```bash
pnpm nx test web-backend
pnpm nx build web --configuration=pwa --skip-nx-cache
pnpm nx build web-backend
pnpm nx run web-e2e:e2e -- --project=chromium --grep @self-hosted
docker compose -f docker/docker-compose.yml config
```
