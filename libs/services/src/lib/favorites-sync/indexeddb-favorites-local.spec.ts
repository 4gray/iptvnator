import { execFileSync } from 'node:child_process';
import { withRuntimeCoverage } from '@iptvnator/shared/testing/runtime-coverage';

describe('favorites outbox in real browser IndexedDB', () => {
    it(
        'serializes tabs without Web Locks and retains state/outbox through rollback and reload',
        async () =>
            withRuntimeCoverage((coverageFile) => {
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
            import { chromium } from '@playwright/test';
            import { launchTestChromium } from '@iptvnator/shared/testing/real-browser';
            import { runtimeCoveragePlugin, writeRuntimeCoverage } from '@iptvnator/shared/testing/runtime-coverage';
            const options = { platform: 'browser', plugins: [runtimeCoveragePlugin(/indexeddb-(favorites-local|sync-record-store)[.]ts$/)] };
            const result = await build({ stdin: { contents: "export { IndexedDbFavoriteLocalStore } from './libs/services/src/lib/favorites-sync/indexeddb-favorites-local'; export { FavoritesSyncClient } from './libs/services/src/lib/favorites-sync/favorites-sync-client'; export { m3uFavoriteReference } from './libs/shared/interfaces/src/lib/favorites-sync/favorites-sync.reducer'; export { createRandomId } from './libs/shared/interfaces/src/lib/random-id.util';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'iife', globalName: 'favoritesTest', tsconfig: 'tsconfig.base.json', ...options });
            const bundle = result.outputFiles[0].text;
            const browser = await launchTestChromium(chromium);
            const snapshots = [];
            try {
                const context = await browser.newContext();
                await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
                await context.route('http://favorites.test/**', route => route.fulfill({ body: '<html></html>', contentType: 'text/html' }));
                const pages = await Promise.all([context.newPage(), context.newPage()]);
                for (const page of pages) { await page.goto('http://favorites.test'); await page.addScriptTag({ content: bundle }); }
                const http = await pages[0].evaluate(async () => {
                    const api = window.favoritesTest;
                    const source = { sourceId: 'source', sourceIncarnation: 'first', provider: 'xtream' };
                    const store = new api.IndexedDbFavoriteLocalStore('http-nas');
                    const client = new api.FavoritesSyncClient(store, { instanceId: 'http-nas', deviceId: api.createRandomId(), contexts: [source], consent: () => 'consent', request: async () => { throw new Error('offline'); }, remember: () => undefined, changed: () => undefined });
                    await client.set('source', { provider: 'xtream', kind: 'movie', id: '99' }, true);
                    return { secure: isSecureContext, subtle: typeof crypto.subtle, randomUUID: typeof crypto.randomUUID, hash: (await api.m3uFavoriteReference('https://synthetic.invalid/stream')).urlHash, pending: await store.pending() };
                });
                assert.equal(http.secure, false); assert.equal(http.subtle, 'undefined'); assert.equal(http.randomUUID, 'undefined');
                assert.equal(http.hash, '59936cfe563ba8f9672e4c077e3f9a8f7473db9bd9ce922aa97aa9081165d271'); assert.equal(http.pending.length, 1);
                assert.match(http.pending[0].operation.operationId, /^[a-f0-9-]{36}$/);
                const cold = async (page, tab) => page.evaluate(async tab => {
                    const api = window.favoritesTest;
                    const store = new api.IndexedDbFavoriteLocalStore('cold-nas');
                    const key = 'synthetic-contexts';
                    const readContexts = () => {
                        const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
                        // Widen the race between the shared read and write across renderers.
                        const until = performance.now() + 15;
                        while (performance.now() < until) {}
                        return saved;
                    };
                    const client = new api.FavoritesSyncClient(store, {instanceId: 'cold-nas', deviceId: 'device-' + tab, contexts: readContexts(), readContexts,
                        serializeContexts: change => store.serialize(change, key), consent: () => 'consent', request: async () => ({status:503}),
                        remember: values => localStorage.setItem(key, JSON.stringify(values)), changed: () => {}});
                    for (let i=0;i<8;i++) await client.set('cold-' + i, {provider:'xtream', kind:'movie', id:String(tab + 1)}, true);
                }, tab);
                await Promise.all(pages.map(cold));
                const coldSaved = await pages[0].evaluate(async () => {
                    const contexts = JSON.parse(localStorage.getItem('synthetic-contexts'));
                    const store = new window.favoritesTest.IndexedDbFavoriteLocalStore('cold-nas');
                    const rows = [];
                    for (let i=0;i<8;i++) rows.push(...await store.entries('cold-' + i));
                    return { contexts, rows, pending: await store.pending() };
                });
                assert.equal(coldSaved.contexts.length, 8);
                assert.equal(coldSaved.rows.length, 16);
                assert.equal(coldSaved.pending.length, 16);
                for (const row of coldSaved.rows) assert.equal(row.address.sourceIncarnation, coldSaved.contexts.find(c => c.sourceId === row.address.sourceId).sourceIncarnation);
                const stale = await pages[0].evaluate(async () => {
                    const store = new window.favoritesTest.IndexedDbFavoriteLocalStore('stale-nas');
                    const key = 'stale-contexts'; const revision = key + ':revision';
                    const seen = []; const see = () => { seen.push(localStorage.getItem(key)); };
                    await store.serialize(() => localStorage.setItem(key, 'written'), key);
                    const written = localStorage.getItem(revision);
                    await store.serialize(see, key);
                    const unchanged = localStorage.getItem(revision);
                    // What the next lock holder can see before the write reaches its renderer.
                    localStorage.setItem(key, 'old'); localStorage.removeItem(revision);
                    const waiting = store.serialize(see, key);
                    await new Promise(resolve => setTimeout(resolve, 100));
                    const ranEarly = seen.length > 1;
                    localStorage.setItem(key, 'written'); localStorage.setItem(revision, written);
                    await waiting;
                    // A write lost for good must not block the next change.
                    localStorage.removeItem(revision);
                    const started = performance.now();
                    await store.serialize(() => localStorage.setItem(key, 'after loss'), key);
                    return { written, unchanged, ranEarly, seen, waited: performance.now() - started, repaired: localStorage.getItem(revision) };
                });
                assert.equal(stale.written, '1'); assert.equal(stale.unchanged, '1');
                assert.equal(stale.ranEarly, false); assert.deepEqual(stale.seen, ['written', 'written']);
                assert.ok(stale.waited >= 900); assert.equal(stale.repaired, '2');
                const address = { instanceId: 'nas', scope: 'shared', sourceId: 'source', sourceIncarnation: 'first', content: { provider: 'xtream', kind: 'movie', id: '42' } };
                await Promise.all(pages.map((page, tab) => page.evaluate(async ({ address, tab }) => {
                    const store = new window.favoritesTest.IndexedDbFavoriteLocalStore('nas');
                    for (let i = 0; i < 20; i++) await store.mutate(address, current => ({
                        base: current?.base ?? { revision: 0, member: false },
                        state: { revision: (current?.state.revision ?? 0) + 1, member: tab === 0 },
                        pending: [...(current?.pending ?? []), { address, consentGeneration: 'consent-1', operation: {
                            operationId: 'op-' + tab + '-' + i, deviceId: 'device-' + tab, expectedRevision: current?.state.revision ?? 0, member: tab === 0,
                        } }],
                    }));
                }, { address, tab })));
                const saved = await pages[0].evaluate(async address => new window.favoritesTest.IndexedDbFavoriteLocalStore('nas').read(address), address);
                assert.equal(saved.state.revision, 40); assert.equal(saved.pending.length, 40);
                const checked = await pages[1].evaluate(async address => {
                    const store = new window.favoritesTest.IndexedDbFavoriteLocalStore('nas');
                    let rollback = false; let profile = false;
                    try { await store.mutate(address, current => { current.pending.length = 0; throw new Error('synthetic failure'); }); } catch { rollback = true; }
                    try { await store.read({ ...address, instanceId: 'other' }); } catch { profile = true; }
                    return { row: await store.read(address), pending: await store.pending(), rollback, profile };
                }, address);
                assert.deepEqual(checked.row, saved); assert.equal(checked.pending.length, 40); assert.ok(checked.rollback && checked.profile);
                snapshots.push(await pages[0].evaluate(() => globalThis.__coverage__ ?? {}));
                await pages[0].reload(); await pages[0].addScriptTag({ content: bundle });
                const reopened = await pages[0].evaluate(async address => new window.favoritesTest.IndexedDbFavoriteLocalStore('nas').read(address), address);
                assert.deepEqual(reopened, saved);
                for (const page of pages) snapshots.push(await page.evaluate(() => globalThis.__coverage__ ?? {}));
                writeRuntimeCoverage(process.env.IPTVNATOR_TEST_COVERAGE_FILE, snapshots);
                await context.close(); process.stdout.write('favorites IndexedDB verified');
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
                expect(result).toBe('favorites IndexedDB verified');
            }),
        65_000
    );
});
