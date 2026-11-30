---
type: fix
area: tv
---

Delayed channel-list updates preserve native activation on dialog buttons. Closing a channel browser or guide cancels its queued focus changes, so Space and Enter keep the intended action without interrupting playback. The guide can reopen immediately when live preview returns. Shared favorite cards retain focus as missing metadata fills in.
