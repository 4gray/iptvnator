---
type: fix
area: xtream
---

In the web version, Xtream catch-up now uses the provider's HLS archive when
it has one, so you can seek anywhere in a past programme instead of only a few
minutes ahead. The archive is only used when its video segments actually load
in the browser; otherwise the previous stream plays as before.
