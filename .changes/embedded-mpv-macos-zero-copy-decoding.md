---
type: perf
area: embedded-mpv
issues: [1740]
---

Embedded MPV on macOS now hands hardware-decoded video straight to the renderer instead of copying every frame through system memory. 4K and 50 fps channels use much less CPU and drain the battery less.
