---
type: fix
area: m3u
issues: [2429]
---

A live channel whose address ends in a movie file extension — such as an Xtream-style `/live/.../1234.mp4` URL, or one that declares a container through a query parameter — is no longer mistaken for a movie. It keeps its TV guide and live behavior instead of switching to the film-details view.
