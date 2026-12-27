import { test } from '@playwright/test';

/** Opt-in timings appear as nested steps in existing HTML/JSON reports. */
export function measureE2EPhase<T>(
    name: string,
    work: () => Promise<T>
): Promise<T> {
    if (process.env['IPTVNATOR_E2E_PHASE_TIMINGS'] !== '1') return work();
    try {
        test.info();
    } catch (error) {
        // Shared fixture functions also run in Node's lifecycle unit tests.
        // Only the known missing Playwright context permits the fallback.
        if (
            !(error instanceof Error) ||
            error.message !==
                'test.info() can only be called while test is running'
        )
            throw error;
        return work();
    }
    // Never catch a failing phase or rerun its work.
    return test.step(`phase: ${name}`, work);
}
