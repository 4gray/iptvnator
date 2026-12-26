import { execFileSync } from 'node:child_process';
import { withRuntimeCoverage } from '@iptvnator/shared/testing/runtime-coverage';

// Use the same original-TypeScript coverage map for the native bridge and real
// browser adapter. Direct Jest imports downlevel async functions before
// instrumentation, producing incompatible counters for this shared source file.
async function runNativeHistoryTest(scenario: string) {
    return withRuntimeCoverage((coverageFile) =>
        execFileSync(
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
                const bundle = (await build({
                    stdin: {
                        contents: 'export { ElectronHistoryStore, IndexedDbHistoryStore, HistorySyncClient } from "@iptvnator/shared/sync/history"; export { emptyHistoryRecord } from "@iptvnator/shared/interfaces/history-sync";',
                        resolveDir: process.cwd(), loader: 'ts',
                    },
                    bundle: true, write: false, format: 'iife', globalName: 'historyTest', platform: 'node',
                    tsconfig: 'tsconfig.base.json', plugins: [runtimeCoveragePlugin(/history-local[.]ts$/)],
                })).outputFiles[0].text;
                const { ElectronHistoryStore, IndexedDbHistoryStore, HistorySyncClient, emptyHistoryRecord } = new Function(bundle + '\\nreturn historyTest;')();
                const scope = { instanceId: 'nas', sourceId: 'source', sourceIncarnation: 'first', provider: 'xtream' };
                ${scenario}
                writeRuntimeCoverage(process.env.IPTVNATOR_TEST_COVERAGE_FILE, [globalThis.__coverage__ ?? {}]);
                process.stdout.write('native history verified');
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
        )
    );
}

describe('atomic history local stores', () => {
    it('exposes the history sync client and stores through the public entry', async () => {
        expect(
            await runNativeHistoryTest(`
            assert.equal(typeof HistorySyncClient, 'function');
            assert.equal(typeof IndexedDbHistoryStore, 'function');
            assert.equal(typeof ElectronHistoryStore, 'function');
        `)
        ).toBe('native history verified');
    }, 65_000);

    it('retries native CAS against a sibling write without dropping its intent', async () => {
        expect(
            await runNativeHistoryTest(`
            let value = null, raced = false;
            const bridge = async request => {
                if (request.operation === 'read') return value === null ? null : JSON.parse(JSON.stringify(value));
                if (!raced) {
                    raced = true;
                    value = { ...emptyHistoryRecord(), local: [{ operationId: 'sibling', deviceId: 'device', kind: 'clear', baseRevision: 0, viewedAt: 1 }] };
                    return { conflict: true };
                }
                value = request.value;
                return { value };
            };
            const native = new ElectronHistoryStore(bridge);
            await native.mutate(scope, current => ({ ...current, pending: [...(current?.pending ?? []), {
                consent: 'consent', operation: { operationId: 'own', deviceId: 'device', kind: 'clear', baseRevision: 0, viewedAt: 2 },
            }] }));
            assert.equal((await native.read(scope)).local.length, 1);
            assert.equal((await native.read(scope)).pending.length, 1);
            await assert.rejects(new ElectronHistoryStore(async () => ({ conflict: true })).mutate(scope, () => emptyHistoryRecord()), /busy/);
        `)
        ).toBe('native history verified');
    }, 65_000);

    it('captures the native CAS baseline before a mutator changes its input', async () => {
        expect(
            await runNativeHistoryTest(`
            const expected = JSON.stringify(emptyHistoryRecord());
            let calls = 0;
            const bridge = async request => {
                calls++;
                if (request.operation === 'read') return JSON.parse(expected);
                assert.equal(request.expected, expected);
                return { value: request.value };
            };
            await new ElectronHistoryStore(bridge).mutate(scope, current => {
                current.archive = [{ kind: 'clear', operationId: 'own', deviceId: 'device', baseRevision: 0, viewedAt: 1 }];
                return current;
            });
            assert.equal(calls, 2);
        `)
        ).toBe('native history verified');
    }, 65_000);
    it(
        'serializes two real IDB tabs without Web Locks, rolls back and survives reload',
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
            import {build} from 'esbuild';
            import {chromium} from '@playwright/test';
            import { launchTestChromium } from '@iptvnator/shared/testing/real-browser';
            import {runtimeCoveragePlugin,writeRuntimeCoverage} from '@iptvnator/shared/testing/runtime-coverage';
            const bundle=(await build({stdin:{contents:"export {IndexedDbHistoryStore} from './libs/shared/sync/src/lib/history/history-local';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'iife',globalName:'historyTest',tsconfig:'tsconfig.base.json',platform:'browser',plugins:[runtimeCoveragePlugin(/history-local[.]ts$/)]})).outputFiles[0].text;
            const browser=await launchTestChromium(chromium);
            try {
                const context=await browser.newContext();const pages=[await context.newPage(),await context.newPage()];
                for(const page of pages){await page.route('http://history.test/**',route=>route.fulfill({contentType:'text/html',body:'Synthetic history test'}));await page.goto('http://history.test');await page.evaluate(()=>Object.defineProperty(navigator,'locks',{value:undefined}));await page.addScriptTag({content:bundle});}
                const scope={instanceId:'nas',sourceId:'source',sourceIncarnation:'first',provider:'xtream'};
                await Promise.all(pages.map((page,tab)=>page.evaluate(async({scope,tab})=>{
                    const store=new window.historyTest.IndexedDbHistoryStore('nas');
                    for(let i=0;i<20;i++)await store.mutate(scope,current=>({base:current?.base??{revision:0,cleared:0,items:[]},local:[],pending:[...(current?.pending??[]),{consent:'consent',operation:{kind:'clear',operationId:'op-'+tab+'-'+i,deviceId:'device',baseRevision:0,viewedAt:i}}]}));
                },{scope,tab})));
                const before=await pages[0].evaluate(async scope=>new window.historyTest.IndexedDbHistoryStore('nas').read(scope),scope);assert.equal(before.pending.length,40);
                const checked=await pages[0].evaluate(async scope=>{const store=new window.historyTest.IndexedDbHistoryStore('nas');let failures=0;try{await store.mutate(scope,current=>{current.pending=[];throw new Error('synthetic rollback');});}catch{failures++;}try{await store.read({...scope,instanceId:'other'});}catch{failures++;}return {value:await store.read(scope),failures};},scope);
                assert.deepEqual(checked.value,before);assert.equal(checked.failures,2);
                const isolated = await pages[0].evaluate(async ({scope, before}) => {
                    const Store = window.historyTest.IndexedDbHistoryStore;
                    const rejected = async run => {
                        try { await run(); return ''; }
                        catch (error) { return error.message; }
                    };
                    let revoked = false, staleMutatorCalled = false;
                    const binding = {
                        namespace: 'synthetic-viewer',
                        assertScope(candidate) {
                            if (candidate.sourceIncarnation !== scope.sourceIncarnation)
                                throw new Error('synthetic scope refused');
                        },
                        assertRecord(_scope, record) {
                            if (revoked || record.pending.length)
                                throw new Error('synthetic consent refused');
                        },
                    };
                    const store = new Store('nas', binding);
                    const sibling = new Store('nas', { ...binding, namespace: 'synthetic-sibling' });
                    const clean = { ...before, pending: [] };
                    const initiallyEmpty = await store.read(scope);
                    await store.mutate(scope, () => clean);
                    const siblingEmpty = await sibling.read(scope);
                    const wrongScope = await rejected(() => store.read({ ...scope, sourceIncarnation: 'retired' }));
                    const writeRefused = await rejected(() => store.mutate(scope, () => before));
                    revoked = true;
                    const readRefused = await rejected(() => store.read(scope));
                    const staleRefused = await rejected(() => store.mutate(scope, current => {
                        staleMutatorCalled = true;
                        return current;
                    }));
                    revoked = false;
                    return {
                        initiallyEmpty, siblingEmpty, wrongScope, writeRefused,
                        readRefused, staleRefused, staleMutatorCalled,
                        saved: await new Store('nas', binding).read(scope),
                        legacy: await new Store('nas').read(scope),
                    };
                }, {scope, before});
                assert.equal(isolated.initiallyEmpty, null);
                assert.equal(isolated.siblingEmpty, null);
                assert.equal(isolated.wrongScope, 'synthetic scope refused');
                assert.equal(isolated.writeRefused, 'synthetic consent refused');
                assert.equal(isolated.readRefused, 'synthetic consent refused');
                assert.equal(isolated.staleRefused, 'synthetic consent refused');
                assert.equal(isolated.staleMutatorCalled, false);
                assert.deepEqual(isolated.saved, { ...before, pending: [] });
                assert.deepEqual(isolated.legacy, before);
                const snapshots=await Promise.all(pages.map(page=>page.evaluate(()=>globalThis.__coverage__??{})));
                await pages[1].reload();await pages[1].addScriptTag({content:bundle});assert.deepEqual(await pages[1].evaluate(async scope=>new window.historyTest.IndexedDbHistoryStore('nas').read(scope),scope),before);
                snapshots.push(await pages[1].evaluate(()=>globalThis.__coverage__??{}));writeRuntimeCoverage(process.env.IPTVNATOR_TEST_COVERAGE_FILE,snapshots);await context.close();process.stdout.write('history IDB verified');
            } finally {await browser.close();}
        `,
                    ],
                    {
                        cwd: process.cwd(),
                        encoding: 'utf8',
                        timeout: 60000,
                        env: {
                            ...process.env,
                            TSX_TSCONFIG_PATH: 'tsconfig.base.json',
                            IPTVNATOR_TEST_COVERAGE_FILE: coverageFile,
                        },
                    }
                );
                expect(result).toBe('history IDB verified');
            }),
        70000
    );
});
