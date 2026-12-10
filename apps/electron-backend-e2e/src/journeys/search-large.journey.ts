import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { workspaceRoot } from '@nx/devkit';
import { test } from '@playwright/test';

import type { JourneyIterationRecord } from '../performance/journey-summary';
import {
    SEARCH_JOURNEY_UNAVAILABLE_COUNTERS,
    toSearchIterationRecord,
} from '../performance/search-journey-record';
import {
    JOURNEY_MEASURED_ITERATIONS,
    JOURNEY_WARMUP_ITERATIONS,
    logJourneyIteration,
    writeJourneyRunEntry,
} from './journey-run';
import { runLaunchJourney } from './launch-journey-app';
import {
    LAUNCH_LARGE_ITERATION_TIMEOUT_MS,
    removeLaunchLargeTemplate,
    seedLaunchLargeTemplate,
} from './launch-large-journey-app';
import { measureSearchJourney } from './search-journey-app';

/**
 * J4 "Search" on the large-library profile: the same typed search as
 * `search.journey.ts`, on a database with 40 M3U playlists (192,000
 * channels) next to the Xtream catalogs. J4's own profile has four M3U
 * channels, so it cannot see what the M3U arm of global search costs.
 * Off unless `IPTVNATOR_JOURNEY_SEARCH_LARGE=1` (the
 * `journeys-search-large` target sets it). Contract:
 * docs/architecture/performance-journeys.md.
 */
export const SEARCH_LARGE_JOURNEY_ID = 'search-large';
export const SEARCH_LARGE_JOURNEY_ENV = 'IPTVNATOR_JOURNEY_SEARCH_LARGE';
/**
 * Matches one channel in each of the four 30,000-channel playlists (their
 * names end in "<playlist>-<number>", see `m3uChannel`): few results, so
 * the scan cannot stop early at the 5,000-match limit, and no Xtream title
 * of the profile contains a five-digit number.
 */
export const SEARCH_LARGE_JOURNEY_QUERY = '29999';
const SEARCH_INDEX_KILL_SWITCH = 'IPTVNATOR_DISABLE_M3U_SEARCH_INDEX';
const SEED_SCRIPT =
    'apps/electron-backend-e2e/src/performance/search-large-index-seed.ts';
/** Literal of `SEARCH_LARGE_INDEX_SEED_PREFIX` in that script. */
const SEED_PREFIX = 'search-large-index-seed:';

test.describe.configure({ mode: 'serial' });

test('J4 search on a large library', async () => {
    test.skip(
        process.env[SEARCH_LARGE_JOURNEY_ENV] !== '1',
        `set ${SEARCH_LARGE_JOURNEY_ENV}=1 to run the large-library search`
    );
    const seed = await seedLaunchLargeTemplate();
    const searchIndex = await buildSearchIndex(seed.templateDirectory);
    console.log(
        `[journey:${SEARCH_LARGE_JOURNEY_ID}] search index ${JSON.stringify(searchIndex)}`
    );
    const iterations: JourneyIterationRecord[] = [];
    let electronVersion = 'unknown';
    try {
        const total = JOURNEY_WARMUP_ITERATIONS + JOURNEY_MEASURED_ITERATIONS;
        for (let index = 0; index < total; index += 1) {
            const warmup = index < JOURNEY_WARMUP_ITERATIONS;
            const { continuation, launch } = await runLaunchJourney(
                seed.templateDirectory,
                LAUNCH_LARGE_ITERATION_TIMEOUT_MS,
                { idleWindowMs: null, mainCounters: true },
                (session) =>
                    measureSearchJourney(
                        session,
                        LAUNCH_LARGE_ITERATION_TIMEOUT_MS,
                        SEARCH_LARGE_JOURNEY_QUERY
                    ).catch((failure: unknown) => {
                        throw new Error(
                            `iteration ${index}: ${String(failure)}`
                        );
                    })
            );
            electronVersion = launch.electronVersion;
            const record = toSearchIterationRecord(index, warmup, continuation);
            iterations.push(
                Object.freeze({
                    ...record,
                    evidence: Object.freeze({
                        ...record.evidence,
                        searchIndex,
                    }),
                })
            );
            logJourneyIteration(SEARCH_LARGE_JOURNEY_ID, record);
        }
    } finally {
        await removeLaunchLargeTemplate(seed.templateDirectory);
    }

    await writeJourneyRunEntry(
        SEARCH_LARGE_JOURNEY_ID,
        iterations,
        SEARCH_JOURNEY_UNAVAILABLE_COUNTERS,
        electronVersion
    );
});

interface SearchIndexSeed {
    readonly buildMs: number;
    readonly channels: number;
    readonly pending: number;
    readonly playlists: number;
    readonly steps: number;
}

/**
 * The state of the profile's M3U search index, kept as
 * `evidence.searchIndex` of every iteration: built with the app's builder
 * (see `search-large-index-seed.ts`), or `{ disabled: true }` when the run
 * has the index switched off and so measures the document scan.
 */
async function buildSearchIndex(
    profileDirectory: string
): Promise<SearchIndexSeed | { readonly disabled: true }> {
    if (process.env[SEARCH_INDEX_KILL_SWITCH] === '1') {
        return { disabled: true };
    }
    const electronPath = createRequire(join(workspaceRoot, 'package.json'))(
        'electron'
    ) as string;
    const stdout = await new Promise<string>((resolve, reject) => {
        execFile(
            electronPath,
            [
                '--import',
                'tsx',
                join(workspaceRoot, SEED_SCRIPT),
                workspaceRoot,
                profileDirectory,
            ],
            {
                cwd: workspaceRoot,
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: join(
                        workspaceRoot,
                        'tsconfig.base.json'
                    ),
                },
                timeout: 300_000,
            },
            (error, out, err) =>
                error
                    ? reject(
                          new Error(
                              `search-large-index-seed-failed: ${error.message}\n${err}`
                          )
                      )
                    : resolve(out)
        );
    });
    const line = stdout
        .split('\n')
        .reverse()
        .find((entry) => entry.startsWith(SEED_PREFIX));
    if (!line) {
        throw new Error('search-large-index-seed-no-result');
    }
    const result = JSON.parse(
        line.slice(SEED_PREFIX.length)
    ) as SearchIndexSeed;
    if (result.pending !== 0 || result.playlists === 0) {
        throw new Error(`search-large-index-seed-incomplete: ${line}`);
    }
    return result;
}
