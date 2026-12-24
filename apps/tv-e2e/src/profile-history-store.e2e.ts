import { expect, test } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';
import { build } from 'esbuild';
import type { tvHistoryStore as createStore } from '@iptvnator/tv/data-access';
import type { IndexedDbHistoryStore as SharedStore } from '@iptvnator/shared/sync/history';
import type {
    emptyHistoryRecord as createRecord,
    HistoryScope,
    HistoryRecord,
} from '@iptvnator/shared/interfaces/history-sync';

test('native history store keeps same source, different profile, library and consent physically isolated', async ({
    page,
}) => {
    const bundle = await build({
        stdin: {
            contents:
                'import {tvHistoryStore} from "@iptvnator/tv/data-access"; import {IndexedDbHistoryStore} from "@iptvnator/shared/sync/history"; import {emptyHistoryRecord} from "@iptvnator/shared/interfaces/history-sync"; window.historyStorageTest={tvHistoryStore,IndexedDbHistoryStore,emptyHistoryRecord};',
            resolveDir: workspaceRoot,
            loader: 'ts',
        },
        absWorkingDir: workspaceRoot,
        tsconfig: 'tsconfig.base.json',
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
    });
    await page.route('https://history-storage.test/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    );
    await page.goto('https://history-storage.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const results = await page.evaluate(async () => {
        const { tvHistoryStore, IndexedDbHistoryStore, emptyHistoryRecord } = (
            window as unknown as {
                historyStorageTest: {
                    tvHistoryStore: typeof createStore;
                    IndexedDbHistoryStore: typeof SharedStore;
                    emptyHistoryRecord: typeof createRecord;
                };
            }
        ).historyStorageTest;
        const a = 'profile:11111111-2222-4333-8444-555555555555' as const,
            b = 'profile:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' as const;
        const consent = {
            url: 'https://library.test/api',
            instanceId: 'instance',
            scope: a,
            generation: 'first',
            mode: 'write' as const,
        };
        const address: HistoryScope = {
            instanceId: 'instance',
            personalScope: a,
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            provider: 'xtream',
        };
        const record: HistoryRecord = {
            ...emptyHistoryRecord(),
            pending: [
                {
                    consent: 'first',
                    operation: {
                        operationId: 'operation',
                        deviceId: 'device',
                        kind: 'touch',
                        reference: {
                            provider: 'xtream',
                            kind: 'movie',
                            id: '101',
                        },
                        baseRevision: 0,
                        viewedAt: 10,
                    },
                },
            ],
        };
        const legacy = new IndexedDbHistoryStore('instance');
        await legacy.mutate(address, () => emptyHistoryRecord());
        const store = tvHistoryStore(consent);
        await store.mutate(address, () => record);
        const sibling = tvHistoryStore({ ...consent, scope: b }),
            newConsent = tvHistoryStore({ ...consent, generation: 'second' }),
            otherUrl = tvHistoryStore({
                ...consent,
                url: 'https://other.test/api',
            });
        let wrongScope = false,
            wrongConsent = false;
        try {
            await sibling.read(address);
        } catch {
            wrongScope = true;
        }
        try {
            await newConsent.mutate(address, () => record);
        } catch {
            wrongConsent = true;
        }
        return {
            reopened: (await tvHistoryStore(consent).read(address))?.pending
                .length,
            legacy: (await legacy.read(address))?.pending.length,
            sibling: await sibling.read({ ...address, personalScope: b }),
            newConsent: await newConsent.read(address),
            otherUrl: await otherUrl.read(address),
            wrongScope,
            wrongConsent,
        };
    });
    expect(results).toEqual({
        reopened: 1,
        legacy: 0,
        sibling: null,
        newConsent: null,
        otherUrl: null,
        wrongScope: true,
        wrongConsent: true,
    });
});
