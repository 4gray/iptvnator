---
type: perf
area: playback
---

A live channel paused for more than 30 seconds in the HTML5 or ArtPlayer player no longer keeps downloading in the background, which saves battery and data. A shorter pause still resumes exactly where you stopped; after a longer one, playback resumes from the pause if the stream still has it, otherwise from live.
