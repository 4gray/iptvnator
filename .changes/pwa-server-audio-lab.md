---
type: feature
area: pwa
highlight: Sound for Dolby and DTS channels in the browser
---

New lab for the self-hosted web version: when a live channel plays without
sound because the browser cannot decode Dolby or DTS, the player offers to
turn the sound on. Your server then converts only the sound with FFmpeg and
leaves the picture untouched. The Docker image now includes FFmpeg.
