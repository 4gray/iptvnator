---
type: feature
area: m3u
---

M3U catch-up now understands archive templates in `catchup-source`, the way Kodi and Flussonic playlists write them: `${start}`, `${end}`, `${duration}`, `${timestamp}`, `${offset}`, `{utc}`, `{utcend}`, `{lutc}`, `{duration:60}`, `{offset:1}`, date parts like `{Y}-{m}-{d}` and formats like `{utc:YmdHM}`. Channels with `catchup="append"` add the template to the stream address, and `catchup="flussonic"` or `"fs"` builds the Flussonic archive address from the live one. Playlists without placeholders work as before.
