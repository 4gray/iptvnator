import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { launchTestChromium } from '@iptvnator/shared/testing/real-browser';
import {
    runtimeCoveragePlugin,
    withRuntimeCoverage,
    writeRuntimeCoverage,
} from '@iptvnator/shared/testing/runtime-coverage';

// The instrumented bundle supplies this global only inside Chromium.
declare const syncStorage: typeof import('./indexeddb-sync-record-store');

type Address = { instanceId: string; sourceId: string };
type Row = { pending: string[] };

async function exerciseStore() {
    const address = { instanceId: 'first', sourceId: 'source-a' };
    // Seed the original on-disk layout independently of the current writer.
    await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('synthetic-sync:first', 1);
        request.onupgradeneeded = () => {
            const records = request.result.createObjectStore('records');
            records.createIndex('pending', 'pendingCount');
            records.createIndex('source', 'sourceId');
            records.add(
                {
                    address,
                    sourceId: 'source-a',
                    record: { pending: ['saved'] },
                    pendingCount: 1,
                },
                'source-a'
            );
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            request.result.close();
            resolve();
        };
    });

    const open = (id: string) =>
        new syncStorage.IndexedDbSyncRecordStore<Address, Row, string>(id, {
            databasePrefix: 'synthetic-sync',
            label: 'Synthetic',
            addressKey: (key) => key.sourceId,
            assertRecord: (_, row) => {
                if (row.pending.includes('invalid')) throw new Error('refused');
            },
        });
    const store = open('first');
    const original = await store.read(address);
    const append = (row: Row | null) => ({
        pending: [...(row?.pending ?? []), 'new'],
    });
    await Promise.all([
        store.mutate(address, append),
        open('first').mutate(address, append),
    ]);
    const refusal = await store
        .mutate(address, () => ({ pending: ['invalid'] }))
        .catch((error: Error) => error.message);
    await store.mutate({ ...address, sourceId: 'source-b' }, () => ({
        pending: [],
    }));
    const pending = await store.pending();
    const entries = await store.entries('source-a');
    const isolated = await open('second').read({
        ...address,
        instanceId: 'second',
    });
    await store.mutate(address, () => ({ pending: [] }));
    const databases = await indexedDB.databases();
    return {
        original,
        refusal,
        pending,
        entries,
        isolated,
        remaining: await store.pending(),
        version: databases.find((db) => db.name === 'synthetic-sync:first')
            ?.version,
    };
}

it('preserves v1 records, serializes writes and isolates instances and sources', async () => {
    await withRuntimeCoverage(async (file) => {
        const bundle = await build({
            stdin: {
                contents: "export * from '@iptvnator/shared/sync-storage';",
                resolveDir: process.cwd(),
            },
            tsconfig: 'tsconfig.base.json',
            bundle: true,
            write: false,
            format: 'iife',
            globalName: 'syncStorage',
            plugins: [
                runtimeCoveragePlugin(/indexeddb-sync-record-store\.ts$/),
            ],
        });
        const browser = await launchTestChromium(chromium);
        try {
            const page = await browser.newPage();
            await page.route('https://sync.test/**', (route) =>
                route.fulfill({
                    contentType: 'text/html',
                    body: '<html></html>',
                })
            );
            await page.goto('https://sync.test/');
            await page.addScriptTag({ content: bundle.outputFiles[0].text });
            const result = await page.evaluate(exerciseStore);
            const pending = ['saved', 'new', 'new'];
            expect(result).toEqual({
                original: { pending: ['saved'] },
                refusal: 'refused',
                pending,
                entries: [
                    {
                        address: { instanceId: 'first', sourceId: 'source-a' },
                        record: { pending },
                    },
                ],
                isolated: null,
                remaining: [],
                version: 1,
            });
            writeRuntimeCoverage(file, [
                await page.evaluate(() =>
                    Reflect.get(globalThis, '__coverage__')
                ),
            ]);
        } finally {
            await browser.close();
        }
    });
}, 60_000);
