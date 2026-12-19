---
type: feature
area: embedded-mpv
issues: [1743, 1577]
highlight: Embedded MPV draws inside the app by default
---

Embedded MPV now draws video inside the app window by default on macOS (Apple Silicon), Windows and Linux x64, so the shared player controls, menus and dialogs sit on top of the picture and fullscreen fills the screen. The earlier separate-layer rendering stays available as "Embedded MPV: compatibility mode" in Settings > Playback for machines where the picture stays black or stutters.
