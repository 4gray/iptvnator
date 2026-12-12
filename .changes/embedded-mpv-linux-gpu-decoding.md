---
type: perf
area: embedded-mpv
issues: [1740]
---

Embedded MPV on Linux now uses GPU video decoding when the system supports it, as it already did on Windows and macOS. HD and 50 fps channels need less CPU, run cooler and drain the battery less. You can still set your own `hwdec` value in "Extra embedded MPV options".
