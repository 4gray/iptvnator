---
type: fix
area: electron
---

Linked category choices now constrain the fast first page of the desktop catalogue as well as the full list. Refreshing the provider catalogue retains stable row IDs without reusing an ambiguous or changed exact category identity, and provisional pages are discarded when profile, source or category policy changes.
