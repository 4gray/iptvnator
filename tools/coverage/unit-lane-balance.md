# Balance existing CI unit runners

Measured run 52160251930:
- Primary: 14m26s (including 3m09s Jest-spec typecheck, 36s performance harness,
  5m11s Tier A coverage, 2m11s Tier B/C, other validation and setup).
- Auxiliary: 6m38s (including 5m09s Tier A coverage).
- Required aggregate: 1m06s.

Move the exact existing Jest-spec typecheck and performance-harness command
objects from primary to auxiliary, before its coverage-scope decision. Neither
command is a coverage-scoped test or emits a Tier A or Tier B/C JUnit artifact.
No gate, dependency, runner, test target, coverage lane, artifact, or cache key
is removed or added. The aggregate still requires both lanes to succeed.

Using measured durations, moving 225 seconds gives nominal primary 10m41s
and auxiliary 10m23s. The max-lane model improves ~3m45s without more runner
minutes, excluding queue/cold-cache fluctuation. Actual hosted measurement is
required; after this change, source-sync or other E2E jobs may set the overall
critical path until separately optimized.

## Rebalance from the latest measurement

Run 52168385154 changed the observed bottleneck. Primary finished in
495 seconds and auxiliary in 779 seconds. Auxiliary's spec typecheck was
189 seconds; the primary's unused-code, function-size and console checks
were 4, 14 and 14 seconds respectively. Move the exact spec typecheck
back to primary and the three independent validations to auxiliary.
All remain unconditional, before coverage scope, with unchanged commands.

The simple latest-run model becomes primary 652s / auxiliary 622s
(maximum 10m52s, approximately 2m07s shorter than the measured 12m59s).
Both lanes still wait for Fast gates and Lint, preserving master late-Lint
supersession behavior. Actual full-run critical path also includes
Electron's last summary, so this is not a promise of the same elapsed
pipeline improvement. No extra runners, test changes, or new caches.
