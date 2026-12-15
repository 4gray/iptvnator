import { test } from '@playwright/test';

import { runElectronNodeScript } from '../performance/electron-node-script';
import { startJourneyMockRequestLedger } from '../performance/journey-mock-request-ledger';
import type { JourneyIterationRecord } from '../performance/journey-summary';
import {
    xtreamPlaylistDocument,
    xtreamPlaylistId,
} from '../performance/large-library-profile';
import {
    OPEN_SOURCE_JOURNEY_UNAVAILABLE_COUNTERS,
    toOpenSourceIterationRecord,
} from '../performance/open-source-journey-record';
import {
    JOURNEY_MEASURED_ITERATIONS,
    JOURNEY_WARMUP_ITERATIONS,
    logJourneyIteration,
    writeJourneyRunEntry,
} from './journey-run';
import {
    LAUNCH_JOURNEY_MOCK_ORIGIN,
    runLaunchJourney,
} from './launch-journey-app';
import {
    LAUNCH_LARGE_ITERATION_TIMEOUT_MS,
    removeLaunchLargeTemplate,
    seedLaunchLargeTemplate,
} from './launch-large-journey-app';
import { measureOpenSourceJourney } from './open-source-journey-app';

/**
 * J2 "Open a source" on the large-library profile: the same click as
 * `open-source.journey.ts`, on a portal with 20,000 saved items (4,000
 * live, 12,000 movies, 4,000 series). J2's own profile holds a few hundred,
 * so it cannot see what reading the saved catalog costs. The profile's
 * portals refuse every connection, which would open the cached-offline
 * view; the first portal is pointed at the mock so the app takes the path
 * of an active account. Off unless `IPTVNATOR_JOURNEY_OPEN_SOURCE_LARGE=1`
 * (the `journeys-open-source-large` target sets it). Contract:
 * docs/architecture/performance-journeys.md.
 */
export const OPEN_SOURCE_LARGE_JOURNEY_ID = 'open-source-large';
export const OPEN_SOURCE_LARGE_JOURNEY_ENV =
    'IPTVNATOR_JOURNEY_OPEN_SOURCE_LARGE';
const SEED_SCRIPT =
    'apps/electron-backend-e2e/src/performance/open-source-large-seed.ts';

test.describe.configure({ mode: 'serial' });

test('J2 open a source on a large library', async () => {
    test.skip(
        process.env[OPEN_SOURCE_LARGE_JOURNEY_ENV] !== '1',
        `set ${OPEN_SOURCE_LARGE_JOURNEY_ENV}=1 to open a large source`
    );
    const ledger = await startJourneyMockRequestLedger(
        LAUNCH_JOURNEY_MOCK_ORIGIN
    );
    const iterations: JourneyIterationRecord[] = [];
    let electronVersion = 'unknown';
    try {
        const seed = await seedLaunchLargeTemplate();
        try {
            await runElectronNodeScript(
                SEED_SCRIPT,
                [seed.templateDirectory, xtreamPlaylistId(0), ledger.origin],
                'open-source-large-seed-failed'
            );
            const portalName = String(xtreamPlaylistDocument(0)['title']);
            const total =
                JOURNEY_WARMUP_ITERATIONS + JOURNEY_MEASURED_ITERATIONS;
            for (let index = 0; index < total; index += 1) {
                const warmup = index < JOURNEY_WARMUP_ITERATIONS;
                const spawnLedgerMark = ledger.mark();
                const { continuation, launch } = await runLaunchJourney(
                    seed.templateDirectory,
                    LAUNCH_LARGE_ITERATION_TIMEOUT_MS,
                    { idleWindowMs: null, mainCounters: false },
                    (session) =>
                        measureOpenSourceJourney(
                            session,
                            ledger,
                            spawnLedgerMark,
                            LAUNCH_LARGE_ITERATION_TIMEOUT_MS,
                            portalName
                        )
                );
                electronVersion = launch.electronVersion;
                const record = toOpenSourceIterationRecord(
                    index,
                    warmup,
                    continuation
                );
                iterations.push(record);
                logJourneyIteration(OPEN_SOURCE_LARGE_JOURNEY_ID, record);
            }
        } finally {
            await removeLaunchLargeTemplate(seed.templateDirectory);
        }
    } finally {
        await ledger.close();
    }

    await writeJourneyRunEntry(
        OPEN_SOURCE_LARGE_JOURNEY_ID,
        iterations,
        OPEN_SOURCE_JOURNEY_UNAVAILABLE_COUNTERS,
        electronVersion
    );
});
