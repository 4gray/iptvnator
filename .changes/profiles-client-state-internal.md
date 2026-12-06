---
type: internal
area: profiles
issues: [2224]
---

Profiles retain ownership of activity, favorites and history while their UI stays
hidden. Switching profiles retires queued edits and playback, restores M3U readiness
and rejects foreign browser-history handoffs. Resume remains local after opt-out;
refused checkpoints never publish it. Deleted-profile cleanup includes other tabs.
