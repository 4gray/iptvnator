# Electron pair fixed-port isolation audit

The exact run 52168385154 shard 8 failed its source-sync helper before any
test assertion. Three attempts at 20:52:14–20:52:20 overlapped shard 7's
accepted-connection source-sync backend from 20:51:56–20:52:48. Both used
the helper's ordinary fallback port 3347. The prior two successful pair
runs executed them at non-overlapping times. Both new Xvfb cleanup records
were successful; this is a distinct failure, not the cleanup race.

All eight full sublanes now explicitly receive 3341–3348 alongside their
distinct existing provider mocks 3320–3335. The source-sync helper refuses
a paired run without an assigned backend port, while the ordinary suite
retains its existing fallback. The pair supervisor probes all three ports
before and after each child, and its required aggregate checks the exact
port identities in each pair record, in addition to existing test outcomes.

Audit of top-level Electron E2E fixtures: direct HTTP listeners use port 0,
except the separately scoped hosted-server smoke (explicitly skipped by
the full config) and VLC ownership (uses the app's allocated RC port).
Remote-control tests allocate a free port; only the settings persistence
test uses the fixed 8877 and that is a single spec, not a shared suite
fixture. The dedicated source-sync run already has separated source-sync
ports and a single supervised dev frontend. No overlapping frontend
listener is introduced in the ordinary Electron full suite. Existing
mock reset state is isolated by provider port; temp/home/XDG/session
directories, report roots and displays are per lane. Native frame-copy
shared-memory diagnostics select by session ID, and large benchmarks run
under separate configs. No application listener behavior has changed.

Synthetic TCP test reproduces the bind conflict on an OS-assigned port,
then proves two distinct ports can coexist. No actual provider, device
or fixed user host port is opened by the regression test.
