import { test } from '@playwright/test';

/** Opt-in timings appear as nested steps in existing HTML/JSON reports. */
export function measureE2EPhase<T>(
    name: string,
    work: () => Promise<T>
): Promise<T> {
    return process.env['IPTVNATOR_E2E_PHASE_TIMINGS'] === '1'
        ? test.step(`phase: ${name}`, work)
        : work();
}
