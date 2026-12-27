# Source-sync pair qualification (WIP only)

Run 52156309464 completed 36/36 source-sync tests in 609.55s, with
563.24s of test durations. Exact ordinary discovery and new two-way file
partition match 36 IDs once: shard 1 has 12 tests / 294.00 historical seconds,
shard 2 has 24 tests / 269.24 historical seconds. This gives a modeled
5.7–6.5 minute E2E window under measured Electron contention versus
10.18 minutes, not yet a real source-sync measurement.

Only the exact existing WIP PR uses the new child config, after the same
Chromium installation. The original dev server is started once by the
supervisor and kept on the original origin. Browser contexts, backend
storage and ports, provider mocks, HOME/TMP/XDG/DBus/Xvfb, report output
and Playwright child processes are independent. The already downloaded
Chromium binaries are shared read-only. A shared three-final-failure
budget stops both child processes without weakening their existing
per-test retries. Discovery and actual outcomes are checked per shard,
and missing/failed/interrupted reports fail the same required job.
No cache saves or additional hosted runner are introduced.

The front-end development server and independent source-sync child
processes have not been validated together on Linux yet. This is a
temporary WIP qualification candidate, not an enabled general change.
