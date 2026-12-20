---
type: feature
area: m3u
---

M3U catch-up now understands TiviMate-style date templates like
`${(b)yyyyMMddHHmmss}` and `${(e)yyyyMMddHHmmss}` (including optional timezone
suffixes such as `|UTC`), inherits `catchup` defaults from the `#EXTM3U`
header, and enables replay when `catchup-source` is set without `catchup-days`.
