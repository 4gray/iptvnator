# WIP-only full Electron pair qualification

The earlier PR #2932 comparison ran identical shards serial then concurrently,
detecting one increased retry. A second counterbalanced comparison passed
strict identity/outcome/retry verification on 153 tests, with 839.087 seconds
serial and 488.675 seconds concurrent (350.412 seconds saved, 41.8%).

This next stage removes the standalone extra runner. Only upstream PR #2932
from keodime/iptvnator review/ci-parallel-gates to 4gray/iptvnator master
opts into the eight-way Linux partition on the existing four runner jobs.
Other PRs, master, dispatches, macOS and Windows retain their normal
invocations. The required matrix job names, fail-fast policy and semantic
summary stay unchanged. The existing bundle build publishes exact eight-way
discovery with SHA, and the existing report artifacts carry the actual eight
JSON shard reports from the four runners. The summary verifies each exact
identity and subshard, final outcome and retry bounds, per-pair provenance
and genuine upstream ancestry; missing, mixed, failed, or incomplete runs
fail closed. Runtime capability skips must have an explicit skip annotation.
A partial rerun mixing run attempts is not qualification; rerun all jobs.

Children use the previously qualified separate Xvfb/DBus/HOME/TMP/XDG/mock
ports and isolated output. Each child retains Playwright's PR cap of three
terminal unexpected failures, and a shared per-runner marker budget promptly
signals both children after the third terminal failure (successful retries
do not count). No additional tests are intentionally scheduled after the
stop; concurrent in-flight completions may finish simultaneously. Any
failure, stop, missing output, or mixed evidence fails the required job,
not a partial success. Keep ordinary failure diagnostics available in the
existing seven-day artifacts. No paid runner or new cache key is introduced.

This is **qualification only**, not a general enable recommendation. Measure
the maximum duration across all four runners, PR queue and setup costs,
and compare complete results against the earlier ordinary serial run.
Remove the WIP-only guard only after full validation and maintainer review.
