# Temporary WIP-only Electron concurrency pilot (do not merge)

This experiment is scoped to **upstream PR #2932 only**:
`4gray/iptvnator`, `pull_request`, head `keodime/iptvnator:review/ci-parallel-gates`,
base `4gray/iptvnator:master`, checkout `refs/pull/2932/merge`. It is a single
additional standard `ubuntu-latest` runner behind successful fast gates. No
existing job depends on the pilot, and the existing CI/reusable E2E gates,
status names, test scopes, and cache policy are unchanged. It does consume a
runner slot during this WIP test, so it can contend for the shared runner pool;
there is no change to any other PR's normal job selection.

The pilot is deliberately temporary. **Revert this experimental commit after
collecting its evidence, before the WIP is considered for merge.** Keep the
separate early-E2E-start/Web shard weighting proposal separate so measured
serial/concurrent results are not confused with another optimization.

No Actions setting or billing changes, no cache saves, no release or deployment,
no Codecov/external result upload and no explicit secret passed to the runner.
The only optional cache access is restoring an existing exact pnpm archive key;
checkout does not persist credentials and job permissions are contents-read.
The public standard runner is free under GitHub's published hosted-runner policy.
One-day artifacts contain only synthetic JSON, pair provenance and timings,
not HTML, videos or traces. Timeout: 50 minutes. The normal PR failure budget
is unchanged; this independent pilot runs complete qualification with unlimited
failure count and does not replace the real existing E2E checks.

Both the shell and runtime prove the actual tested GitHub merge SHA and ordered
parents (event base SHA first, exact fork head SHA second), plus repo/branch/PR,
run ID and attempt. The pilot builds once, verifies the full eight-way Linux
**discovery** ID partition, and tests only identical pair 2 (shards 3/8 and
4/8) serial then concurrently, with fresh Xvfb/DBus/HOME/TMP/XDG and isolated
mock servers. Existing fixture changes make mock account info advertise its
actual local socket and place screenshots in per-test output paths, preserving
assertions. The pilot compares exact IDs within each subshard, expected skips,
outcomes, retry counts and successful same-merge/head/base/run/attempt provenance;
it checks mock ports and X display sockets released and captures `/usr/bin/time
-v` metrics. Host free-memory samples are not aggregate process-tree RSS.

One passing pair establishes **pilot evidence only**, not full eight-shard
stability, final time savings or readiness to replace the normal CI. Expected
serial work ~15m plus concurrent ~9–12m if useful, setup/build/discovery ~2–6m,
plus queue; a cold cache could add time. The ordinary WIP run remains intact.
