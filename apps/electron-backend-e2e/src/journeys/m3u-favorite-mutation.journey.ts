import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, cpus, totalmem, release, loadavg } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import {
    electronMainPath,
    launchElectronApp,
    importM3uPlaylistFromNativeDialog,
    waitForM3uCatalog,
    closeElectronAppAndConfirmExit,
    openSources,
    sourceRowByTitle,
} from '../electron-test-fixtures';
import { createSyntheticM3uFixture } from '../performance/synthetic-m3u';
import {
    capturePath,
    control,
    database,
    measureMutation,
    walDiagnostic,
} from '../performance/m3u-favorites-probe';
import type { JourneyIterationRecord } from '../performance/journey-summary';
import { disableGenericElectronFixtureProbes } from '../performance/xtream-benchmark-runtime';
import {
    JOURNEY_MEASURED_ITERATIONS,
    JOURNEY_WARMUP_ITERATIONS,
    logJourneyIteration,
    writeJourneyRunEntry,
} from './journey-run';

const baseMain = process.env['IPTVNATOR_M3U_FAVORITES_BASE_MAIN'];
if (baseMain && !isAbsolute(baseMain))
    throw new Error('Baseline main path must be absolute');
const variants = (
    baseMain
        ? [
              { id: 'base', entryPoint: baseMain },
              { id: 'candidate', entryPoint: electronMainPath },
          ]
        : [{ id: 'candidate', entryPoint: electronMainPath }]
).map((variant) => ({
    ...variant,
    artifactSha256: createHash('sha256')
        .update(readFileSync(variant.entryPoint))
        .digest('hex'),
}));
const journeyId = (
    size: number,
    action: string,
    variant: (typeof variants)[number]
) =>
    `m3u-favorite-mutation-${size}-${action}${baseMain ? '-' + variant.id : ''}`;
const launch = (directory: string, variant = variants[0]) =>
    launchElectronApp(directory, {
        args: ['-r', capturePath],
        entryPoint: variant.entryPoint,
        environmentInheritance: 'runtime-only',
        env: {
            IPTVNATOR_TRACE_IPC: '1',
            IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES:
                process.env['IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES'] ?? '0',
            // For an A/B run with M3U documents kept in the playlists row.
            IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE:
                process.env['IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE'] ?? '0',
            IPTVNATOR_TRACE_RENDERER_CONSOLE: '0',
        },
    });
const sizes = [1000, 10000, 50000, 100000];
const requestedSize = process.env['IPTVNATOR_M3U_FAVORITES_SIZE'];
if (requestedSize && !sizes.includes(Number(requestedSize)))
    throw new Error('Unsupported M3U favorites size');

for (const size of sizes.filter(
    (value) => !requestedSize || value === Number(requestedSize)
)) {
    test(`m3u-favorite-mutation-${size}`, async () => {
        test.skip(
            process.env['IPTVNATOR_JOURNEY_M3U_FAVORITES'] !== '1',
            'Explicit performance target only'
        );
        const root = await mkdtemp(join(tmpdir(), 'iptvnator-m3u-favorites-'));
        const template = join(root, 'seed');
        // The small control is a prefix of the existing deterministic 10k fixture.
        const source = createSyntheticM3uFixture(Math.max(10000, size));
        const body =
            size === 1000
                ? source.body.split('\n').slice(0, 2001).join('\n') + '\n'
                : source.body;
        const fixture = {
            size,
            bytes: Buffer.byteLength(body),
            sha256: createHash('sha256').update(body).digest('hex'),
        };
        const file = join(root, 'Synthetic Favorites.m3u');
        await writeFile(file, body);
        const machine = {
            cpu: cpus()[0]?.model,
            logicalCpus: cpus().length,
            ramBytes: totalmem(),
            osRelease: release(),
            loadAverageBefore: loadavg(),
        };
        const results: Record<
            string,
            Record<'add' | 'remove', JourneyIterationRecord[]>
        > = Object.fromEntries(
            variants.map((variant) => [variant.id, { add: [], remove: [] }])
        );
        let electronVersion = '';
        try {
            const seed = await launch(template);
            try {
                await disableGenericElectronFixtureProbes(seed.mainWindow);
                await importM3uPlaylistFromNativeDialog(seed, file);
                await waitForM3uCatalog(seed.mainWindow);
                const neighbor = seed.mainWindow
                    .getByTestId('channel-item')
                    .nth(1);
                await expect
                    .poll(() => control(seed.electronApp, 'idle'))
                    .toBe(true);
                const seedPath = join(template, 'databases/iptvnator.db');
                const seeded = await database(seed.electronApp, seedPath);
                await neighbor.hover();
                // Confirm the seed write before opening the diagnostic connection.
                // Concurrent seed polling can race SQLite WAL/mmap work on macOS.
                await measureMutation(
                    seed.electronApp,
                    seed.mainWindow,
                    neighbor.locator('.favorite-button'),
                    seeded.id,
                    'add'
                );
                assert.equal(
                    (await database(seed.electronApp, seedPath)).favorites.length,
                    1
                );
            } finally {
                await closeElectronAppAndConfirmExit(seed);
            }
            for (
                let index = 0;
                index < JOURNEY_WARMUP_ITERATIONS + JOURNEY_MEASURED_ITERATIONS;
                index++
            ) {
                // Alternate order between rounds to avoid always giving one build the warm cache.
                for (const variant of index % 2
                    ? [...variants].reverse()
                    : variants) {
                    const records = results[variant.id];
                    const directory = join(
                        root,
                        `iteration-${index}-${variant.id}`
                    );
                    await cp(template, directory, { recursive: true });
                    const app = await launch(directory, variant);
                    const dbPath = join(directory, 'databases/iptvnator.db');
                    try {
                        electronVersion = await app.electronApp.evaluate(
                            () => process.versions.electron
                        );
                        await disableGenericElectronFixtureProbes(
                            app.mainWindow
                        );
                        await openSources(app.mainWindow);
                        await sourceRowByTitle(
                            app.mainWindow,
                            'Synthetic Favorites'
                        )
                            .first()
                            .click();
                        await waitForM3uCatalog(app.mainWindow);
                        await expect
                            .poll(() => control(app.electronApp, 'idle'), {
                                timeout: 30000,
                            })
                            .toBe(true);
                        const before = await database(app.electronApp, dbPath);
                        assert.equal(before.itemCount, size);
                        assert.equal(before.favorites.length, 1);
                        const item = app.mainWindow
                            .getByTestId('channel-item')
                            .first();
                        await item.hover();
                        const button = item.locator('.favorite-button');
                        for (const action of ['add', 'remove'] as const) {
                            const measurement = await measureMutation(
                                app.electronApp,
                                app.mainWindow,
                                button,
                                before.id,
                                action
                            );
                            const after = await database(
                                app.electronApp,
                                dbPath
                            );
                            assert.equal(after.itemsHash, before.itemsHash);
                            assert.equal(after.history, before.history);
                            assert.deepEqual(
                                after.favorites,
                                action === 'add'
                                    ? [
                                          ...before.favorites,
                                          'http://127.0.0.1/stream/240724/1',
                                      ]
                                    : before.favorites
                            );
                            const record: JourneyIterationRecord = {
                                index,
                                warmup: index < JOURNEY_WARMUP_ITERATIONS,
                                pid: app.electronApp.process().pid!,
                                ...measurement,
                                evidence: {
                                    ...measurement.evidence,
                                    fixture,
                                    variant,
                                    killSwitch:
                                        process.env[
                                            'IPTVNATOR_DISABLE_COMPACT_M3U_FAVORITES'
                                        ] === '1',
                                    // False: M3U documents in playlist_payloads.
                                    payloadTableKillSwitch:
                                        process.env[
                                            'IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE'
                                        ] === '1',
                                    machine,
                                    before,
                                    after,
                                },
                            };
                            records[action].push(record);
                            logJourneyIteration(
                                journeyId(size, action, variant),
                                record
                            );
                        }
                        if (
                            index ===
                            JOURNEY_WARMUP_ITERATIONS +
                                JOURNEY_MEASURED_ITERATIONS -
                                1
                        ) {
                            const diagnostic = await walDiagnostic(
                                app.electronApp,
                                dbPath,
                                join(root, `wal-diagnostic-${variant.id}.db`)
                            );
                            await test
                                .info()
                                .attach(
                                    `wal-diagnostic-${size}-${variant.id}`,
                                    {
                                        body: JSON.stringify(
                                            diagnostic,
                                            null,
                                            2
                                        ),
                                        contentType: 'application/json',
                                    }
                                );
                            (
                                records.remove.at(-1)!.evidence as Record<
                                    string,
                                    unknown
                                >
                            )['walDiagnostic'] = diagnostic;
                        }
                    } finally {
                        await closeElectronAppAndConfirmExit(app);
                    }
                    // A fresh process verifies durable removal and preservation of the neighbor.
                    const restarted = await launch(directory, variant);
                    try {
                        const persisted = await database(
                            restarted.electronApp,
                            dbPath
                        );
                        assert.deepEqual(
                            persisted.favorites,
                            (
                                records.remove.at(-1)!.evidence['before'] as {
                                    favorites: string[];
                                }
                            ).favorites
                        );
                        assert.equal(persisted.itemCount, size);
                        assert.equal(
                            persisted.itemsHash,
                            (
                                records.remove.at(-1)!.evidence['before'] as {
                                    itemsHash: string;
                                }
                            ).itemsHash
                        );
                    } finally {
                        await closeElectronAppAndConfirmExit(restarted);
                    }
                    await rm(directory, { recursive: true, force: true });
                }
            }
            for (const variant of variants)
                for (const action of ['add', 'remove'] as const) {
                    const records = results[variant.id];
                    await writeJourneyRunEntry(
                        journeyId(size, action, variant),
                        records[action],
                        {
                            workerQueueMs:
                                'Not instrumented: main handler duration includes queue and worker work.',
                            rendererPeakRss:
                                'No renderer RSS sampling; main RSS is a 10 ms sample, not an exact peak.',
                            walBytesWritten:
                                'Normal-app WAL allocation is evidence only; isolated UPDATE diagnostic uses a copied database and explicit checkpoint settings.',
                        },
                        electronVersion
                    );
                }
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
}
