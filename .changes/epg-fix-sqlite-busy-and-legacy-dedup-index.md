---
type: fix
area: epg
---

EPG imports now drop any leftover legacy unique index even when the newer
source-aware index is already present, preventing repeated `UNIQUE constraint`
failures on startup, apply WAL cache tuning, skip redundant updates for
unchanged archive programmes, and keep the inactivity timeout alive while
committing large guides to SQLite.
