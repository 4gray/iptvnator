# Unit coverage lanes

The required check remains **Unit Tests and Typechecks**. Its two prerequisite
jobs run on the existing standard Ubuntu runner class; only one additional
unit lane can execute concurrently. The join starts after both lanes and runs
the existing coverage merge, health gate and Codecov uploads. No Jest spec is
selected or skipped within a project: the existing Tier A runner executes the
whole project, with the same coverage options, instrumentation and thresholds.

`coverage-lanes.mjs` partitions the policy in stable policy order. Twelve
heavier projects run in the auxiliary lane along with the performance harness,
unused code, function size and console checks. The primary lane runs the
remaining projects, typechecks, tooling tests and Tier B/C validation. The assignment must match current policy. A new Tier A
project automatically belongs to primary; removal of a specifically assigned
auxiliary project fails closed until its assignment is updated. Both jobs use
the same scope decision. Failed, missing, corrupt, wrong-run, wrong-head or
overlapping artifacts cannot pass the required join. The existing merge and
health check validate the complete union. Lane bundles are temporary (three days);
if an expired artifact prevents a failed-job rerun, rerun all jobs. The merged
unit coverage and diagnostic JUnit artifacts retain the previous 14-day policy.

## Why split these projects?

A successful master run, [52134322883](https://github.com/4gray/iptvnator/actions/runs/52134322883),
reported 819 seconds for Tier A including tooling, 146 seconds for spec
typecheck and 110 seconds for Tier B/C. Standout projects taking 263, 173 and
161 seconds respectively were electron-backend, ui-playback and
portal-xtream-feature. They now run independently of the sequential primary
gates. Those observed timings motivate the split; runner queue delays,
cache warmth and artifact overhead vary. This is not a measured speedup or a
guarantee of elapsed time. A historical PR run 52059094649 showed 15–16 minute
Electron E2E shards with substantial queue delays. This proposal does not
increase E2E matrix concurrency.

## Storage and security

No added cache namespace, no additional cache save on either new runner, no
runner class change or paid service. The primary writes the existing run-scoped
Jest transform snapshot on trusted master only. The existing pruning policy
remains unchanged. The auxiliary and join restore the existing exact pnpm cache
without writing it; the auxiliary may restore the existing transform cache,
but intentionally never saves a second snapshot. Cache misses still use
the normal frozen dependency installation. Existing Docker publish-only cache
writes remain unchanged.

The read-only repository inventory on December 27 showed 180 active caches
and 10,970,451,410 bytes (about 10.22 GiB). A subsequent prefix sample showed
about 2.59 GiB BuildKit, 0.42 GiB Gradle, 0.40 GiB Jest, 1.22 GiB pnpm,
and 5.34 GiB other runtime caches. Inventory can change while it is read,
and this does not establish current billing or eviction settings. No cache was
deleted or budget changed. Avoid adding archived browser/runtime caches while
the repo is already near its usual threshold.

Temporary coverage artifacts are not Actions caches. Two locally collected
projects (portal-stalker-data-access plus shared-logging) produced 1,520,275
raw bytes of coverage JSON and JUnit, compressed to 190,793 bytes using ZIP.
The combined size of all 52 raw project reports is not measured; a simple
52-project extrapolation is about 5 MB per run but is not a ceiling because
larger projects differ. The previous full merged unit artifact was about
20.1 MB compressed (including generated reports). Until an actual complete
two-lane run measures the extra storage, retain transfer artifacts for three
days, not 14. Each pack logs its exact uncompressed size for future review.
Failed-job reruns after those artifacts expire require rerunning all jobs.


## Validation

Run `node --test tools/coverage/coverage-lanes.test.mjs`. These tests verify
exact policy partition, complete byte-preserving transfer, equivalent
overlapping Istanbul coverage counters, skip behavior and fail-closed artifact
identity/corruption/path cases. The aggregate also runs the original
`coverage:merge` and `coverage:health --require-report` on the collected union.

For local CI-equivalent sequential validation, the existing legacy command
`pnpm run coverage:ci` remains unchanged. To inspect the exact lane manifests:
`node tools/coverage/coverage-lanes.mjs projects primary` and
`node tools/coverage/coverage-lanes.mjs projects auxiliary`.
