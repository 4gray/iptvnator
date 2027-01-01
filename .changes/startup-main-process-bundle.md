---
type: perf
area: startup
---

The app reads far fewer files on launch: the libraries of the main process are now built into the app's own files instead of being loaded one by one, so the window appears a little sooner, most of all on a slow disk.
