# Qualified paired Electron PR execution

The earlier PR #2932 comparison ran identical shards serial then concurrently,
detecting one increased retry. A second counterbalanced comparison passed
strict identity/outcome/retry verification on 153 tests, with 839.087 seconds
serial and 488.675 seconds concurrent (350.412 seconds saved, 41.8%).

Following the measured qualification, upstream pull requests to master
use the eight-way Linux partition on the existing four runner jobs.
Master pushes, dispatches, macOS and Windows retain their normal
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

Only canonical upstream pull_request merge refs qualify; unsupported events
retain ordinary execution. The runtime verifies the actual checkout, exact
head and base parents, PR number, run attempt and upstream ancestry. No
privileged pull_request_target event or new secret, runner, or cache is used.
