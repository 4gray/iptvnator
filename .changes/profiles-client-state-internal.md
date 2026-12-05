---
type: internal
area: profiles
issues: [2224]
---

Activity, favorites and history retain household profile ownership while the
profiles UI stays hidden. Profile changes retire pending playback and checkpoints,
clear Resume caches and fence watched edits. M3U refreshes preserve scoped state;
refused favorite edits reconcile from that profile, and Default fallback clears
outgoing state immediately.
