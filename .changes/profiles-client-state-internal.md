---
type: internal
area: profiles
issues: [2224]
---

Household profiles keep activity, favorites and history separate, including M3U
dashboard favorites, while their UI stays hidden. Profile changes retire queued
playback and edits, disable stale hearts and preserve native Resume. Resume stays
local after opt-out. Damaged sibling caches and failed favorite preloads no longer
block playback or source updates. Paused writes deduplicate until saved.
