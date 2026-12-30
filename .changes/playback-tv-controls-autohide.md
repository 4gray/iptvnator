---
type: fix
area: playback
---
Auto-hide the player controls on Android TV when the video is maximized. The bar stayed on screen because D-pad focus rests on a control or the menu button, which pinned it open. On no-hover remotes a focused control or menu button no longer pins the bar, so it hides after a short idle and the first remote press only brings it back without triggering it. An open menu still keeps them visible.
