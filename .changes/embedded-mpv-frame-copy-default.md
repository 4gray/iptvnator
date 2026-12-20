---
type: feature
area: embedded-mpv
issues: [1743, 1577]
highlight: Embedded MPV draws inside the app by default
---

Embedded MPV now draws video inside the app window by default on macOS (Apple Silicon), Windows and Linux x64, so the shared controls, menus and dialogs sit on top of the picture. Unless the frame-copy engine was already on, restart the app once after updating or first selecting Embedded MPV. The earlier rendering stays in Settings > Playback as "Embedded MPV: compatibility mode".
