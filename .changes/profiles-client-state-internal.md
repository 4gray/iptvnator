---
type: internal
area: profiles
issues: [2224]
---

Activity, favorites and history retain household profile ownership while the
profiles UI stays hidden. Profile changes retire pending playback, fence watched
edits and reload cached Default views promptly. Scoped recents ignore Default's
archive; deleted-profile queues are cleaned across sources without touching
Default. Native checkpoints retain their launch scope.
