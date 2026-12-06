---
type: fix
area: playback
issues: [2332]
---

External MPV now opens its player window for radio stations and other audio-only streams, so the volume and playback controls stay reachable. If you set `--force-window` (or `--no-force-window`) in the MPV arguments yourself, your choice is kept.
