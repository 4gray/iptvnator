---
type: fix
area: embedded-mpv
issues: [1688]
---

Embedded MPV plays HLS channels behind a redirect again, such as playlists that link to a short redirect address instead of the stream itself. They failed with "loading failed" since 0.24.
