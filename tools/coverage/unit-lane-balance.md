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
