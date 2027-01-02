---
type: fix
area: xtream
issues: [2924]
---

On Xtream catalogs, the movie genre bar now appears. Movie lists carry no per-item genre, so a movie card with no genre of its own now takes its genre for the bar from its category name, but only when that name maps to a known genre (for example "VOD | Action"). This is display-time only: stored data and the detail page are unchanged.
