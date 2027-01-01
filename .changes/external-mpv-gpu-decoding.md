---
type: perf
area: external-player
---

External MPV now uses GPU video decoding when the system supports it, so HD channels need less CPU and drain the battery less. A `hwdec` value in your MPV arguments or in your `mpv.conf` still takes precedence.
