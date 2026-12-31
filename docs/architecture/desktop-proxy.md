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
| External mpv and VLC, Embedded MPV | `services/proxy-bridge.service.ts`: a credential-free loopback HTTP proxy the players' single `http-proxy` setting points at, chained to the manual upstream (HTTP(S) or SOCKS5, with the password held in the main process) |

A manual proxy resolves hostnames itself (`socks5h`), so DNS pinning applies
only to direct requests. **System** follows the OS in the renderer and the
`HTTP_PROXY` / `HTTPS_PROXY` variables in Node. **Off** ignores both.

A reused external player keeps the `http-proxy` it launched with, so changing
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
- The renderer session is pointed at a dead loopback port.
- After each window load the renderer shows a toast that opens the Proxy page.
  It travels over the app menu channel, whose preload listener buffers it, so a
  normal start makes no extra IPC call.
- Saving any valid setting replaces the file and lifts the block. A missing
  file is not an error.

Coverage: `settings-proxy.e2e.ts` (Electron), `proxy-routing.spec.ts`,
`proxy-config.spec.ts`, `proxy-session.service.spec.ts`,
`proxy-bridge.service.spec.ts`.
