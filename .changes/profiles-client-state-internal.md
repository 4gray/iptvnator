---
type: internal
area: profiles
issues: [2224]
---

Activity, favorites and history retain household profile ownership while the
profiles UI stays hidden. Profile changes retire pending playback, fence watched
edits and reload cached Default views promptly. M3U refreshes preserve scoped state;
refused favorite edits survive source removal, and deleted-profile queues are
cleaned without touching Default.
