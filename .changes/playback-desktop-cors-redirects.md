---
type: fix
area: playback
issues: [622]
---

On desktop, live channels whose server redirects the stream or omits CORS headers now play in Video.js, ArtPlayer and HTML5 instead of failing with "The media could not be loaded". The self-hosted web version still follows the browser's rules.
