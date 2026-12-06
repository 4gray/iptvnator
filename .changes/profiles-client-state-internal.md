---
type: internal
area: profiles
issues: [2224]
---

Household profiles retain separate activity, favorites and history while their UI
stays hidden. Profile changes retire queued playback and edits, disable stale hearts
and preserve native Resume; Resume stays local after opt-out. Damaged sibling caches
cannot block source updates, and unavailable favorite preloads no longer block M3U
playback. Paused writes deduplicate until saved.
