# Desktop proxy

The desktop app stores one device-local proxy setting (#153): **Off**,
**System** (default) or **Manual** (HTTP, HTTPS or SOCKS5).

## Storage

`proxy.json` under the data root holds the setting, separate from the synced
`Settings`, so it never reaches sync, backups or exports. The password is
encrypted with Electron `safeStorage` and is never sent back to the renderer.
`services/proxy-config.ts` owns reads and writes.

## Where it applies

| Traffic | How |
| --- | --- |
| Playlists, EPG, portals (main process) | `requestWithValidatedRedirects`; proxy choice in `util/validated-proxy.ts` |
| Playlist and EPG workers | Resolved proxy and mode passed in `workerData` at spawn |
| Renderer: web players, logos | `session.setProxy` in `services/proxy-session.service.ts`; a Manual SOCKS5 proxy with a username is given as `proxyRules` pointing at the local bridge below, so renderer SOCKS authentication works |
| External mpv and VLC, Embedded MPV | `services/proxy-bridge.service.ts`: a loopback HTTP proxy without credentials, chained to the manual upstream (HTTP(S) or SOCKS5). The password stays in the main process. mpv and Embedded MPV take it as `http-proxy`, VLC as below |

A manual proxy resolves hostnames itself (`socks5h`), so DNS pinning applies
only to direct requests. **System** follows the OS in the renderer and the
`HTTP_PROXY` / `HTTPS_PROXY` variables in Node. **Off** ignores both.

VLC 3 is told about the bridge in `events/vlc-proxy.ts`, per platform: `--http-proxy`
with a full URL on Windows, the `http_proxy` and `https_proxy` environment
variables on Linux (as `flatpak-spawn --env` options in Flatpak). On macOS VLC
has no such option and follows the system proxy only, so it is **not covered**
there, not even while `proxy.json` is unreadable. The settings page says so.

A reused external player keeps the proxy it launched with, so changing
the proxy setting replaces the retained mpv/VLC process on its next launch
rather than reusing one still bound to the old route.

Not covered yet: the User-Agent probe before an external player starts, the
update check and the hosted server.

## Unreadable `proxy.json`

A damaged file must not turn into a direct connection, because the user may
have chosen a proxy to hide their address or reach a blocked provider:

- `readProxyMode()` returns `blocked`; the request layer and both workers then
  fail every request that does not name its own proxy. The settings **Test**
  button does, so it keeps working.
- The renderer session and the players are pointed at a dead loopback port. The
  players also get it when a manual proxy is on but the bridge could not start.
- After each window load the renderer shows a toast that opens the Proxy page.
  It travels over the app menu channel, whose preload listener buffers it, so a
  normal start makes no extra IPC call.
- Saving any valid setting replaces the file and lifts the block. A missing
  file is not an error.

Coverage: `settings-proxy.e2e.ts` (Electron), `proxy-routing.spec.ts`,
`proxy-config.spec.ts`, `proxy-session.service.spec.ts`,
`proxy-bridge.service.spec.ts`, `vlc-proxy.spec.ts`,
`external-player-reuse-proxy-route.spec.ts`.
