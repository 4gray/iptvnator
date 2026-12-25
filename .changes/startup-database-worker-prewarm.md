---
type: perf
area: startup
---

The dashboard fills in sooner after launch, about 0.1 s in our measurements: the database worker now starts while the window is still loading instead of with the first read.
