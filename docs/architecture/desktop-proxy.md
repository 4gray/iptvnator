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
| Renderer: web players, logos | `session.setProxy` in `services/proxy-session.service.ts` |

A manual proxy resolves hostnames itself (`socks5h`), so DNS pinning applies
only to direct requests. **System** follows the OS in the renderer and the
`HTTP_PROXY` / `HTTPS_PROXY` variables in Node. **Off** ignores both.

Not covered yet: external mpv and VLC, Embedded MPV, SOCKS5 authentication in
the renderer, the User-Agent probe before an external player starts, the update
check and the hosted server.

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
`proxy-config.spec.ts`, `proxy-session.service.spec.ts`.
