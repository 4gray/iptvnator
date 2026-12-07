---
type: fix
area: epg
---

Refreshing an XMLTV guide waits for other database writes and replaces outdated listings where the incoming schedule covers the same time. Saved programmes and channel names stay available in gaps in the new guide, and name lookups prefer active channels. Equivalent timestamp formats now show as one listing per slot.
