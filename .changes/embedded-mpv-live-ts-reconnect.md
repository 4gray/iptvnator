---
type: fix
area: embedded-mpv
issues: [2749]
---

Live MPEG-TS channels in the Embedded MPV player no longer stop every few seconds when the provider closes the connection early. The player now reconnects on its own instead of reloading the channel.
