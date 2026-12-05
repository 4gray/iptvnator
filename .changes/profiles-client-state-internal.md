---
type: internal
area: profiles
issues: [2224]
---

Activity, favorites and history keep profile ownership while the profiles UI stays
hidden. Switching profiles retires pending playback and watched edits, reloads
cached Default views and clears mounted membership. Refused history writes keep
later reads and confirmations usable. Deleted-profile queues are cleaned across
sources; native checkpoints retain their launch scope.
