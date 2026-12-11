---
type: fix
area: playback
issues: [1959, 2429]
---

The built-in players (HTML5, Video.js and ArtPlayer) now play streams whose address hides the real format: HLS behind an address with no extension or a `.htm` page, and Dispatcharr channels with `output_format=mp4` or `output_format=m3u8`. When the first attempt fails before the picture appears, IPTVnator reads the first bytes of the stream once and restarts with the matching player engine. Streams that already played are not affected.
