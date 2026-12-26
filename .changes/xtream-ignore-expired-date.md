---
type: fix
area: xtream
issues: [2889]
---

Xtream accounts that authenticate successfully stay active even when the provider reports a past expiration date or an `Expired` status, and no longer show a false Expired badge on the dashboard.
