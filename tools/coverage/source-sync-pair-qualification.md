# Source-sync pair qualification

[Run 52156309464](https://github.com/4gray/iptvnator/actions/runs/52156309464)
completed 36 source-sync tests in 609.55 seconds. In the
[paired Linux run](https://github.com/4gray/iptvnator/actions/runs/52206827657/job/161442237659)
the supervisor verified the same 36 test identities in two groups of 12
and 24. The pair took 384.66 seconds. The whole job including setup took
461 seconds. Queue and runner load can change those timings.

The Linux source-sync job for pull requests targeting upstream master uses
the paired configuration after installing Chromium. Pushes and manual runs
keep the ordinary configuration. The original dev server is started once by the
supervisor and kept on the original origin. Browser contexts, backend
storage and ports, provider mocks, HOME/TMP/XDG/DBus/Xvfb, report output
and Playwright child processes are independent. The already downloaded
Chromium binaries are shared read-only. A shared three-final-failure
budget stops both child processes without weakening their existing
per-test retries. Discovery and actual outcomes are checked per shard,
and missing/failed/interrupted reports fail the same required job.
No cache saves or additional hosted runner are introduced.
