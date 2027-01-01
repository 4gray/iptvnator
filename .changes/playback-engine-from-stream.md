---
type: fix
area: playback
issues: [1959, 2429]
---

The built-in players now play streams whose address hides the real format, such as HLS behind an address with no extension or a `.htm` page, and Dispatcharr channels with `output_format=mp4` or `m3u8`. If the first attempt fails before the picture appears, IPTVnator reads the start of the stream once and retries with the right engine.
