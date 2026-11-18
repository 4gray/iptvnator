---
type: fix
area: tv
---

Delayed channel-list updates preserve native activation on dialog buttons. Closing a channel browser or guide cancels its queued focus changes and preserves later player selections, so Space and Enter keep the intended action without interrupting playback. Shared favorite cards retain focus as missing metadata fills in.
