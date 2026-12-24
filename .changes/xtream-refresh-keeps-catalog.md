---
type: fix
area: xtream
---

Refreshing an Xtream source no longer leaves it empty when the server is down
or the account has expired. The new catalog is downloaded first and replaces
the saved one only after every section arrived. If the server answers with an
empty catalog, the saved one stays and a message says so.
