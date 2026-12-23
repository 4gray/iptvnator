---
type: perf
area: embedded-mpv
---

The frame-copy engine of Embedded MPV now renders video without subtitles at the video's own resolution and lets the display scale it to the window, which cuts the app's processor energy during HD playback on large windows by about two thirds. With subtitles on it renders at screen resolution to keep them sharp. Settings > Playback can always use screen resolution.
