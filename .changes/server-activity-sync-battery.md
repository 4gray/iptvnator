---
type: perf
area: server
---

Viewing activity synchronization no longer piles up one queued update per five seconds of playback while the server is unreachable, and stops rewriting and reloading every saved position when nothing changed. Existing backlogs are compacted on the next start. Background CPU use and battery drain drop noticeably while watching.
