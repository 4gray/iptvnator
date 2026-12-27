# Optional E2E phase timing

Set `IPTVNATOR_E2E_PHASE_TIMINGS=1` when invoking the normal Playwright
command, for example (after the usual test build):

```sh
IPTVNATOR_E2E_PHASE_TIMINGS=1 pnpm exec playwright test \
  --config=apps/electron-backend-e2e/playwright.config.ts \
  xtream-live-format.e2e.ts
```

The existing HTML and JSON reporters include named `phase:` steps for Electron
process launch, renderer readiness, window/probe setup, process close and the
Xtream live media playing assertion in both Web and Electron. The steps measure
elapsed wall time, including the actual wait for playback; they do not shorten
recovery, alter polling or change assertions. The flag defaults off. No extra
reporter, job, artifact, timing threshold or test retry is introduced. Compare
like-for-like runs and use the phase timings to investigate bottlenecks; avoid
inferring elapsed CI savings from isolated CPU measurements.
