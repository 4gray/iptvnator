---
type: fix
area: tv
---

Recover viewing checkpoints from TV storage quota failures using a compact,
profile-scoped durable journal. Repeated checkpoints coalesce without evicting
personal data or crossing profiles, and successful ordinary saves fold recovery
back into the existing database.
