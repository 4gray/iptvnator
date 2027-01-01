import type { IndexedDbActivityLocalStore as SharedActivityStore } from '@iptvnator/shared/sync/activity';
import { expect, test } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';
import { build } from 'esbuild';
import type { tvActivityStore as createStore } from '@iptvnator/tv/data-access';
import type {
    emptyActivityState as createState,
    ActivityAddress,
    ActivityLocalRecord,
} from '@iptvnator/shared/interfaces/activity-sync';

test('native IndexedDB activity records isolate URL, scope, consent and the same media identity', async ({
    page,
}) => {
    const bundle = await build({
        stdin: {
            contents:
                'import { tvActivityStore } from "@iptvnator/tv/data-access"; import { emptyActivityState } from "@iptvnator/shared/interfaces/activity-sync"; import { IndexedDbActivityLocalStore } from "@iptvnator/shared/sync/activity"; window.activityStorageTest = { tvActivityStore, emptyActivityState, IndexedDbActivityLocalStore };',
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
    await page.route('https://activity-storage.test/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    );
    await page.goto('https://activity-storage.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const results = await page.evaluate(async () => {
        const {
            tvActivityStore,
            emptyActivityState,
            IndexedDbActivityLocalStore,
        } = (
            window as unknown as {
                activityStorageTest: {
                    tvActivityStore: typeof createStore;
                    emptyActivityState: typeof createState;
                    IndexedDbActivityLocalStore: typeof SharedActivityStore;
                };
            }
        ).activityStorageTest;
        const a = 'profile:11111111-2222-4333-8444-555555555555';
        const b = 'profile:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
        const consent = {
            url: 'https://library.test/api',
            instanceId: 'instance',
            scope: a,
            generation: 'consent-a',
            mode: 'write' as const,
        };
        const address: ActivityAddress = {
            instanceId: 'instance',
            scope: a,
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            content: { provider: 'xtream', kind: 'vod', id: '101' },
        };
        const state = emptyActivityState();
        const record: ActivityLocalRecord = {
            state,
            pending: [
                {
                    address,
                    consentGeneration: consent.generation,
                    operation: {
                        kind: 'begin',
                        operationId: 'synthetic-begin',
                        deviceId: 'synthetic-device',
                        expectedRevision: 0,
                        sessionId: 'synthetic-session',
                    },
                },
            ],
        };
        const legacyAddress = { ...address, scope: 'shared' as const };
        const legacyStore = new IndexedDbActivityLocalStore('instance');
        await legacyStore.mutate(legacyAddress, () => ({ state, pending: [] }));
        const store = tvActivityStore(consent);
        await store.mutate(address, () => record);
        const reopened = tvActivityStore(consent);
        const sibling = tvActivityStore({ ...consent, scope: b });
        const otherUrl = tvActivityStore({
            ...consent,
            url: 'https://other.test/api',
        });
        const newConsent = tvActivityStore({
            ...consent,
            generation: 'consent-new',
        });
        let rejectsForeign = false;
        try {
            await sibling.mutate(address, () => record);
        } catch {
            rejectsForeign = true;
        }
        return {
            legacyUnchanged:
                (
                    await new IndexedDbActivityLocalStore('instance').read(
                        legacyAddress
                    )
                )?.state.revision === 0,
            legacyName: (await indexedDB.databases()).some(
                (database) => database.name === 'iptvnator-activity-v1:instance'
            ),
            reopened: (await reopened.pending()).length,
            sibling: (await sibling.pending()).length,
            otherUrl: (await otherUrl.pending()).length,
            newConsent: (await newConsent.pending()).length,
            rejectsForeign,
            sameMediaSibling: await sibling.read({ ...address, scope: b }),
            sameMediaOtherUrl: await otherUrl.read(address),
            sameMediaNewConsent: await newConsent.read(address),
        };
    });
    expect(results).toEqual({
        legacyUnchanged: true,
        legacyName: true,
        reopened: 1,
        sibling: 0,
        otherUrl: 0,
        newConsent: 0,
        rejectsForeign: true,
        sameMediaSibling: null,
        sameMediaOtherUrl: null,
        sameMediaNewConsent: null,
    });
});
