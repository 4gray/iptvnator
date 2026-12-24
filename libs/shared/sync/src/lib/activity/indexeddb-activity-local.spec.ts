import { execFileSync } from 'node:child_process';
import { withRuntimeCoverage } from '@iptvnator/shared/testing/runtime-coverage';

describe('activity outbox in real browser IndexedDB', () => {
    it(
        'serializes two tabs without Web Locks and survives rollback, reload and profile changes',
        async () =>
            withRuntimeCoverage((coverageFile) => {
                // A child Node process avoids jsdom shims; the adapter itself runs in
                // two real Chromium pages sharing one origin and IndexedDB connection queue.
                const result = execFileSync(
                    process.execPath,
                    [
                        '--import',
                        'tsx',
                        '--input-type=module',
                        '-e',
                        `
            import assert from 'node:assert/strict';
            import { build } from 'esbuild';
            import { runtimeCoveragePlugin, writeRuntimeCoverage } from '@iptvnator/shared/testing/runtime-coverage';
            import { chromium } from '@playwright/test';
            import { launchTestChromium } from '@iptvnator/shared/testing/real-browser';
            const bundle = (await build({
                stdin: {
                    contents: 'import { IndexedDbActivityLocalStore } from "@iptvnator/shared/sync/activity"; import { appendActivityIntent, emptyActivityState } from "@iptvnator/shared/interfaces/activity-sync"; window.activityTest = { IndexedDbActivityLocalStore, appendActivityIntent, emptyActivityState };',
                    resolveDir: process.cwd(), loader: 'ts',
                },
                bundle: true, write: false, format: 'iife', platform: 'browser', tsconfig: 'tsconfig.base.json', plugins: [runtimeCoveragePlugin(/indexeddb-(activity-local|sync-record-store)[.]ts$/)],
            })).outputFiles[0].text;
            const snapshots = [];
            const capture = async page => snapshots.push(await page.evaluate(() => globalThis.__coverage__ ?? {}));
            const browser = await launchTestChromium(chromium);
            try {
                const context = await browser.newContext();
                await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
                await context.route('http://activity.test/**', route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }));
                const pages = await Promise.all([context.newPage(), context.newPage()]);
                for (const page of pages) {
                    await page.goto('http://activity.test/');
                    await page.addScriptTag({ content: bundle });
                }
                const address = {
                    instanceId: 'nas', scope: 'shared', sourceId: 'source', sourceIncarnation: 'first',
                    content: { provider: 'xtream', kind: 'vod', id: '42' },
                };
                await Promise.all(pages.map((page, tab) => page.evaluate(async ({ address, tab }) => {
                    const { IndexedDbActivityLocalStore, appendActivityIntent, emptyActivityState } = window.activityTest;
                    const store = new IndexedDbActivityLocalStore('nas');
                    for (let index = 0; index < 20; index++) {
                        await store.mutate(address, current => appendActivityIntent(current, {
                            ...emptyActivityState(), revision: (current?.state.revision ?? 0) + 1,
                        }, {
                            address, consentGeneration: 'consent-1',
                            operation: { kind: 'reset', expectedRevision: 0, deviceId: 'tab-' + tab, operationId: 'op-' + index },
                        }));
                    }
                }, { address, tab })));
                const saved = await pages[0].evaluate(async address => {
                    const store = new window.activityTest.IndexedDbActivityLocalStore('nas');
                    return { record: await store.read(address), pending: await store.pending() };
                }, address);
                assert.equal(saved.record.state.revision, 40);
                assert.equal(saved.record.pending.length, 40);
                assert.equal(saved.pending.length, 40);
                // A namespace is an independent storage boundary, not just an address label.
                const isolated = await pages[0].evaluate(async ({ address, record }) => {
                    const Store = window.activityTest.IndexedDbActivityLocalStore;
                    const rejected = async run => {
                        try { await run(); return ''; }
                        catch (error) { return error.message; }
                    };
                    const binding = {
                        namespace: 'synthetic-viewer',
                        assertAddress(candidate) {
                            if (candidate.sourceIncarnation !== address.sourceIncarnation)
                                throw new Error('synthetic address refused');
                        },
                        assertRecord(_address, candidate) {
                            if (candidate.pending.length)
                                throw new Error('synthetic consent refused');
                        },
                    };
                    const guarded = new Store('nas', binding);
                    const optional = new Store('nas', { namespace: 'synthetic-other' });
                    const clean = { ...record, pending: [] };
                    const initiallyEmpty = await guarded.read(address);
                    await guarded.mutate(address, () => clean);
                    const otherBefore = await optional.read(address);
                    await optional.mutate(address, () => record);
                    const addressRefused = await rejected(() => guarded.read({ ...address, sourceIncarnation: 'retired' }));
                    const consentRefused = await rejected(() => guarded.mutate(address, () => record));
                    const invalidNamespace = await rejected(() => new Store('nas', { namespace: '' }));
                    return {
                        initiallyEmpty, otherBefore, addressRefused, consentRefused, invalidNamespace,
                        guarded: await new Store('nas', binding).read(address),
                        optional: await optional.read(address),
                        legacy: await new Store('nas').read(address),
                    };
                }, { address, record: saved.record });
                assert.equal(isolated.initiallyEmpty, null);
                assert.equal(isolated.otherBefore, null);
                assert.equal(isolated.addressRefused, 'synthetic address refused');
                assert.equal(isolated.consentRefused, 'synthetic consent refused');
                assert.equal(isolated.invalidNamespace, 'Invalid activity identifier');
                assert.deepEqual(isolated.guarded, { ...saved.record, pending: [] });
                assert.deepEqual(isolated.optional, saved.record);
                assert.deepEqual(isolated.legacy, saved.record);
                const rollback = await pages[1].evaluate(async address => {
                    const store = new window.activityTest.IndexedDbActivityLocalStore('nas');
                    const before = await store.read(address);
                    let rejected = false;
                    try { await store.mutate(address, current => {
                        current.pending.length = 0;
                        throw new Error('simulated failure');
                    }); } catch { rejected = true; }
                    let profileRejected = false;
                    try { await store.read({ ...address, instanceId: 'other' }); }
                    catch { profileRejected = true; }
                    let cloneRejected = false;
                    try { await store.mutate(address, current => ({ ...current, uncloneable: () => {} })); }
                    catch { cloneRejected = true; }
                    return { before, after: await store.read(address), rejected, profileRejected, cloneRejected };
                }, address);
                assert.equal(rollback.rejected, true);
                assert.equal(rollback.profileRejected, true);
                assert.equal(rollback.cloneRejected, true);
                assert.deepEqual(rollback.after, rollback.before);
                await capture(pages[0]);
                await pages[0].reload();
                await pages[0].addScriptTag({ content: bundle });
                const reopened = await pages[0].evaluate(async address => {
                    const store = new window.activityTest.IndexedDbActivityLocalStore('nas');
                    const other = new window.activityTest.IndexedDbActivityLocalStore('other');
                    return { saved: await store.read(address), pending: await store.pending(), other: await other.read({ ...address, instanceId: 'other' }) };
                }, address);
                assert.deepEqual(reopened.saved, saved.record);
                assert.deepEqual(reopened.pending, saved.pending);
                assert.equal(reopened.other, null);
                const acknowledged = await pages[1].evaluate(async address => {
                    const store = new window.activityTest.IndexedDbActivityLocalStore('nas');
                    await store.mutate(address, current => ({ ...current, pending: [] }));
                    return { record: await store.read(address), pending: await store.pending() };
                }, address);
                assert.deepEqual(acknowledged.pending, []);
                assert.deepEqual(acknowledged.record.state, saved.record.state);
                for (const page of pages.filter(page => !page.isClosed())) await capture(page);
                writeRuntimeCoverage(process.env.IPTVNATOR_TEST_COVERAGE_FILE, snapshots);
                await context.close();
                process.stdout.write('activity IndexedDB verified');
            } finally { await browser.close(); }
        `,
                    ],
                    {
                        cwd: process.cwd(),
                        encoding: 'utf8',
                        timeout: 60_000,
                        env: {
                            ...process.env,
                            TSX_TSCONFIG_PATH: 'tsconfig.base.json',
                            IPTVNATOR_TEST_COVERAGE_FILE: coverageFile,
                        },
                    }
                );
                expect(result).toBe('activity IndexedDB verified');
            }),
        65_000
    );
});
