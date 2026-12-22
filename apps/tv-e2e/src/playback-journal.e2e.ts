import { expect, test } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';
import { build } from 'esbuild';
import type {
    UserDataStorage as StorageClass,
    UserDataRepository as RepositoryClass,
    ProfileRuntime as RuntimeClass,
} from '@iptvnator/tv/data-access';
import type {
    initialData as createInitialData,
    Media,
    Progress,
} from '@iptvnator/tv/util';
import type { ServerProfile } from '@iptvnator/shared/interfaces/profiles';

for (const named of [false, true]) {
    test(`TV ${named ? 'named' : 'Default'} playback recovers after a real IndexedDB transaction abort`, async ({
        page,
    }) => {
        // Run actual storage and profile-runtime implementations in Chromium.
        // The error is synthetic; the transaction rollback, journal commit,
        // independent connection read and later atomic fold are real IndexedDB.
        const bundle = await build({
            stdin: {
                contents: `import { UserDataStorage, UserDataRepository, ProfileRuntime } from '@iptvnator/tv/data-access';
                    import { initialData } from '@iptvnator/tv/util';
                    window.checkpointTest = { UserDataStorage, UserDataRepository, ProfileRuntime, initialData };`,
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
        const origin = 'https://profile-quota.test';
        const household: ServerProfile = {
            id: 'default',
            scope: 'shared',
            name: 'Household',
            colour: '#123456',
            hasPin: false,
            kids: false,
            sortOrder: 0,
        };
        const robinId = '11111111-2222-4333-8444-555555555555';
        const taylorId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
        const robin: ServerProfile = {
            ...household,
            id: robinId,
            scope: `profile:${robinId}`,
            name: 'Robin',
            sortOrder: 1,
        };
        const taylor: ServerProfile = {
            ...household,
            id: taylorId,
            scope: `profile:${taylorId}`,
            name: 'Taylor',
            sortOrder: 2,
        };
        await page.route(origin + '/**', (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path === '/v1/instance')
                return route.fulfill({
                    json: {
                        service: 'iptvnator',
                        apiVersion: 1,
                        storage: 'server',
                        instanceId: 'synthetic-instance',
                        auth: 'none',
                        capabilities: ['profiles-v1'],
                    },
                });
            if (path === '/v1/profiles')
                return route.fulfill({
                    json: {
                        enabled: true,
                        revision: 1,
                        profiles: [household, robin, taylor],
                    },
                });
            return route.fulfill({
                contentType: 'text/html',
                body: '<html></html>',
            });
        });
        await page.goto(origin);
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const result = await page.evaluate(
            async ({ named, robin, taylor, origin }) => {
                const {
                    UserDataStorage,
                    UserDataRepository,
                    ProfileRuntime,
                    initialData,
                } = (
                    window as unknown as {
                        checkpointTest: {
                            UserDataStorage: typeof StorageClass;
                            UserDataRepository: typeof RepositoryClass;
                            ProfileRuntime: typeof RuntimeClass;
                            initialData: typeof createInitialData;
                        };
                    }
                ).checkpointTest;
                const library = {
                    url: origin,
                    instanceId: 'synthetic-instance',
                    token: '',
                    lastSync: 0,
                    originals: {},
                };
                const source = {
                    id: 'source-1',
                    provider: 'xtream' as const,
                    url: 'https://provider.test/',
                    name: 'Synthetic Source',
                };
                const movie: Media = {
                    id: 'movie-1',
                    sourceId: source.id,
                    providerId: '101',
                    kind: 'movie',
                    title: 'Synthetic Movie',
                    raw: {},
                };
                const checkpoint: Progress = {
                    item: movie,
                    seconds: 25,
                    duration: 100,
                    updated: 100,
                    activityLocalModifiedAt: 100,
                    revision: 3,
                };
                const siblingFavorite = { ...movie, title: 'Taylor Favorite' };
                let evictions = 0,
                    syncs = 0,
                    aborts = 0;
                const storage = new UserDataStorage(async () => {
                    evictions++;
                    return false;
                });
                await storage.write({
                    ...initialData(),
                    library,
                    sources: [source],
                    activeId: source.id,
                    favorites: [{ ...movie, title: 'Default Favorite' }],
                });
                await storage.updateProfileState(library, robin, (state) => ({
                    ...state,
                    favorites: [{ ...movie, title: 'Robin Favorite' }],
                }));
                await storage.updateProfileState(library, taylor, (state) => ({
                    ...state,
                    favorites: [siblingFavorite],
                }));
                const repo = new UserDataRepository(storage, () => undefined);
                await repo.load();
                const runtime = new ProfileRuntime(
                    repo,
                    { stop: () => undefined, clearDiagnostic: () => undefined },
                    () => undefined
                );
                if (named)
                    await runtime.activate(
                        robin.id,
                        '',
                        new AbortController().signal
                    );
                const capture = runtime.capture();
                const primaryKey = named
                    ? JSON.stringify([
                          'profile-personal-state',
                          library.url,
                          library.instanceId,
                          robin.scope,
                      ])
                    : 'user';
                const journalKey = JSON.stringify([
                    'playback-checkpoints',
                    primaryKey,
                ]);
                const rawRecords = () =>
                    new Promise<{ primary: unknown; journal: unknown }>(
                        (resolve, reject) => {
                            const open = indexedDB.open(
                                'iptvnator-tv-user-data',
                                1
                            );
                            open.onerror = () => reject(open.error);
                            open.onsuccess = () => {
                                const db = open.result;
                                const tx = db.transaction('state');
                                const store = tx.objectStore('state');
                                const primary = store.get(primaryKey),
                                    journal = store.get(journalKey);
                                tx.oncomplete = () => {
                                    db.close();
                                    resolve({
                                        primary: primary.result,
                                        journal: journal.result,
                                    });
                                };
                                tx.onabort = () => {
                                    db.close();
                                    reject(tx.error);
                                };
                            };
                        }
                    );
                const before = await rawRecords();
                const defaultBefore = await storage.read();
                const siblingBefore = await storage.readProfileState(
                    library,
                    taylor
                );
                const abortNextPrimary = (name: string) => {
                    const put = IDBObjectStore.prototype.put;
                    IDBObjectStore.prototype.put = function (value, key) {
                        const request = put.call(this, value, key);
                        if (key === primaryKey) {
                            IDBObjectStore.prototype.put = put;
                            const tx = this.transaction;
                            // This write really reaches IDB. Abort its actual
                            // transaction before commit, exposing the simulated
                            // browser quota reason only on that transaction.
                            request.addEventListener(
                                'success',
                                () => {
                                    Object.defineProperty(tx, 'error', {
                                        configurable: true,
                                        value: new DOMException(
                                            'Synthetic storage refusal',
                                            name
                                        ),
                                    });
                                    aborts++;
                                    tx.abort();
                                },
                                { once: true }
                            );
                        }
                        return request;
                    };
                };
                abortNextPrimary('QuotaExceededError');
                await capture.playback.save(checkpoint, async () => {
                    syncs++;
                });
                const first = await rawRecords();
                await capture.playback.save({
                    ...checkpoint,
                    seconds: 50,
                    updated: 150,
                    activityLocalModifiedAt: 150,
                });
                const coalesced = await rawRecords();
                const reopened = new UserDataStorage();
                const recovered = named
                    ? await reopened.readProfileState(library, robin)
                    : await reopened.read();
                reopened.close();
                abortNextPrimary('UnknownError');
                let refused = false;
                try {
                    await capture.update((data) => ({
                        ...data,
                        favoriteScope: 'current',
                    }));
                } catch {
                    refused = true;
                }
                const failedFold = await rawRecords();
                await capture.update((data) => ({
                    ...data,
                    favoriteScope: 'current',
                }));
                const folded = await rawRecords();
                storage.close();
                const final = new UserDataStorage();
                const restored = named
                    ? await final.readProfileState(library, robin)
                    : await final.read();
                const siblingAfter = await final.readProfileState(
                    library,
                    taylor
                );
                const defaultAfter = await final.read();
                final.close();
                return {
                    before,
                    first,
                    coalesced,
                    failedFold,
                    folded,
                    recovered,
                    restored,
                    siblingBefore,
                    siblingAfter,
                    defaultBefore,
                    defaultAfter,
                    evictions,
                    syncs,
                    aborts,
                    refused,
                    checkpoint,
                    journalKey,
                };
            },
            { named, robin, taylor, origin }
        );
        expect(result.aborts).toBe(2);
        expect(result.evictions).toBe(1);
        expect(result.syncs).toBe(1);
        expect(result.first.primary).toEqual(result.before.primary);
        expect(result.first.journal).toEqual([
            { fingerprint: expect.any(String), progress: result.checkpoint },
        ]);
        expect(result.coalesced.primary).toEqual(result.before.primary);
        expect(result.coalesced.journal).toEqual([
            {
                fingerprint: expect.any(String),
                progress: {
                    ...result.checkpoint,
                    seconds: 50,
                    updated: 150,
                    activityLocalModifiedAt: 150,
                },
            },
        ]);
        expect(
            result.recovered.positions[result.checkpoint.item.id]?.seconds
        ).toBe(50);
        expect(
            result.recovered.positions[result.checkpoint.item.id]
                ?.activityLocalModifiedAt
        ).toBe(150);
        expect(result.refused).toBe(true);
        expect(result.failedFold).toEqual(result.coalesced);
        expect(result.folded.journal).toBeUndefined();
        expect(
            result.restored.positions[result.checkpoint.item.id]?.seconds
        ).toBe(50);
        expect(
            result.restored.positions[result.checkpoint.item.id]
                ?.activityLocalModifiedAt
        ).toBe(150);
        expect(result.restored.favoriteScope).toBe('current');
        expect(result.siblingAfter).toEqual(result.siblingBefore);
        if (named) expect(result.defaultAfter).toEqual(result.defaultBefore);
    });
}
