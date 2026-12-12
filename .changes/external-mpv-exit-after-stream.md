---
type: fix
area: external-player
issues: [1736]
---

With "Reuse MPV instance" off, external MPV now quits when its stream ends or fails instead of staying in the background without a window. IPTVnator also reports a failed stream again, because it now sees the player exit.
