---
type: fix
area: xtream
---

Shared Xtream favorites treat zero TMDB IDs and zero years as missing metadata on TV, Electron and PWA. Positive IDs with leading zeros keep their canonical identity on TV. Verified details take priority over sparse catalog URLs. Current provider details and retained backups keep valid identity hints.
