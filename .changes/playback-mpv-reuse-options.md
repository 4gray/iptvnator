---
type: fix
area: playback
issues: [1737]
---

External MPV instance reuse no longer carries a previous stream's HTTP headers into the next stream, and titles containing commas or opening brackets load correctly.
