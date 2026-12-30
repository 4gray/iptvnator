import { TestBed } from '@angular/core/testing';
import { ParentalLockService } from '@iptvnator/services';
import {
    activePersonalScope,
    setActivePersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import {
    credentials,
    setupElectronXtreamDataSource,
} from './electron-xtream-data-source.test-helpers';
import { waitForCondition } from '../stores/features/with-content.feature.spec-helpers';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

describe('Electron Xtream request ownership', () => {
    it.each(['categories', 'content'] as const)(
        'rejects a profile switch before the lazy %s runtime starts',
        async (kind) => {
            const { dataSource, dbService, apiService } =
                setupElectronXtreamDataSource();
            const original = activePersonalScope();
            const options = {
                onPhaseChange: () =>
                    setActivePersonalScope('profile:synthetic-other'),
            };
            try {
                const request =
                    kind === 'categories'
                        ? dataSource.getCategories(
                              'p',
                              credentials,
                              'vod',
                              options
                          )
                        : dataSource.getContent(
                              'p',
                              credentials,
                              'movie',
                              undefined,
                              undefined,
                              options
                          );
                await expect(request).rejects.toThrow(
                    'The profile has changed'
                );
                expect(dbService.getXtreamImportStatus).not.toHaveBeenCalled();
                expect(dbService.clearXtreamImportCache).not.toHaveBeenCalled();
                expect(apiService.getCategories).not.toHaveBeenCalled();
                expect(apiService.getStreams).not.toHaveBeenCalled();
            } finally {
                setActivePersonalScope(original);
            }
        }
    );

    it.each(['categories', 'content'] as const)(
        'rejects late %s provider response before writing any cache under a different profile',
        async (kind) => {
            const { dataSource, dbService, apiService } =
                setupElectronXtreamDataSource();
            const original = activePersonalScope();
            const pending = deferred<unknown[]>();
            apiService.getCategories.mockReturnValue(pending.promise);
            apiService.getStreams.mockReturnValue(pending.promise);
            const onTotal = jest.fn(),
                onProgress = jest.fn();
            try {
                const request =
                    kind === 'categories'
                        ? dataSource.getCategories('p', credentials, 'vod')
                        : dataSource.getContent(
                              'p',
                              credentials,
                              'movie',
                              onProgress,
                              onTotal
                          );
                const rejected = expect(request).rejects.toThrow(
                    'The profile has changed'
                );
                await waitForCondition(
                    () =>
                        (kind === 'categories'
                            ? apiService.getCategories
                            : apiService.getStreams
                        ).mock.calls.length === 1
                );
                setActivePersonalScope('profile:synthetic-other');
                pending.resolve(
                    kind === 'categories'
                        ? [{ category_id: '007', category_name: 'Synthetic' }]
                        : [
                              {
                                  stream_id: 1,
                                  category_id: '007',
                                  name: 'Synthetic',
                              },
                          ]
                );
                await rejected;
                expect(dbService.saveXtreamCategories).not.toHaveBeenCalled();
                expect(dbService.saveXtreamContent).not.toHaveBeenCalled();
                expect(onTotal).not.toHaveBeenCalled();
                expect(onProgress).not.toHaveBeenCalled();
            } finally {
                setActivePersonalScope(original);
            }
        }
    );

    it.each(['categories', 'content'] as const)(
        'withholds stale %s on relock without failing the bootstrap that owns the deferred reload',
        async (kind) => {
            const { dataSource, dbService, apiService } =
                setupElectronXtreamDataSource();
            let version = 1;
            Object.defineProperty(
                TestBed.inject(ParentalLockService),
                'version',
                {
                    configurable: true,
                    value: () => version,
                }
            );
            dbService.getXtreamImportStatus.mockResolvedValue('completed');
            const pending = deferred<unknown[]>();
            const read =
                kind === 'categories'
                    ? dbService.getXtreamCategories
                    : dbService.getXtreamContent;
            read.mockReturnValue(pending.promise);
            const load = (sessionId?: string) =>
                kind === 'categories'
                    ? dataSource.getCategories('p', credentials, 'vod', {
                          sessionId,
                      })
                    : dataSource.getContent(
                          'p',
                          credentials,
                          'movie',
                          undefined,
                          undefined,
                          { sessionId }
                      );
            const bootstrap = load('synthetic-import');
            const independent = load();
            await waitForCondition(() => read.mock.calls.length === 2);
            version++;
            pending.resolve(
                kind === 'categories'
                    ? [
                          {
                              id: 1,
                              name: 'Synthetic',
                              xtream_id: 1,
                              type: 'movies',
                          },
                      ]
                    : [
                          {
                              id: 1,
                              title: 'Synthetic',
                              xtream_id: 1,
                              type: 'movie',
                          },
                      ]
            );
            await Promise.all([
                expect(bootstrap).resolves.toEqual([]),
                expect(independent).rejects.toThrow('Catalog owner changed'),
            ]);
            expect(dbService.clearXtreamImportCache).not.toHaveBeenCalled();
            expect(apiService.getCategories).not.toHaveBeenCalled();
            expect(apiService.getStreams).not.toHaveBeenCalled();
        }
    );

    it.each(['abort', 'profile change'] as const)(
        'ignores late DB progress without throwing from the IPC listener after %s',
        async (reason) => {
            const { dataSource, dbService, apiService } =
                setupElectronXtreamDataSource();
            const original = activePersonalScope();
            const controller = new AbortController();
            const saving = deferred<number>();
            dbService.saveXtreamContent.mockReturnValue(saving.promise);
            apiService.getStreams.mockResolvedValue([
                { stream_id: 1, category_id: '007', name: 'Synthetic' },
            ]);
            const onProgress = jest.fn();
            const request = dataSource.getContent(
                'p',
                credentials,
                'movie',
                onProgress,
                undefined,
                { signal: controller.signal, sessionId: 'synthetic-import' }
            );
            try {
                await waitForCondition(
                    () => dbService.saveXtreamContent.mock.calls.length === 1
                );
                const progress = dbService.saveXtreamContent.mock.calls[0][3];
                if (reason === 'abort') controller.abort();
                else setActivePersonalScope('profile:synthetic-other');
                // This notification arrives independently of the save promise.
                expect(() => progress(1)).not.toThrow();
                expect(onProgress).not.toHaveBeenCalled();
                saving.resolve(1);
                if (reason === 'abort')
                    await expect(request).rejects.toMatchObject({
                        name: 'AbortError',
                    });
                else
                    await expect(request).rejects.toThrow(
                        'The profile has changed'
                    );
                expect(dbService.getXtreamContent).toHaveBeenCalledTimes(1);
            } finally {
                saving.resolve(1);
                await request.catch(() => undefined);
                setActivePersonalScope(original);
            }
        }
    );

    it('does not cancel an independent category reader when its concurrent import is cancelled', async () => {
        const { dataSource, dbService } = setupElectronXtreamDataSource();
        dbService.getXtreamImportStatus.mockResolvedValue('completed');
        const rows = [
            { id: 1, name: 'Synthetic', xtream_id: 1, type: 'movies' },
        ];
        const read = deferred<typeof rows>();
        dbService.getXtreamCategories.mockReturnValue(read.promise);
        const controller = new AbortController();
        const importing = dataSource.getCategories('p', credentials, 'vod', {
            sessionId: 'synthetic-import',
            signal: controller.signal,
        });
        const independent = dataSource.getCategories('p', credentials, 'vod');
        const stopped = expect(importing).rejects.toMatchObject({
            name: 'AbortError',
        });
        const retained = expect(independent).resolves.toEqual(rows);
        await waitForCondition(
            () => dbService.getXtreamCategories.mock.calls.length > 0
        );
        controller.abort();
        read.resolve(rows);
        await Promise.all([stopped, retained]);
    });

    it('does not cancel an independent content reader when its concurrent import is cancelled', async () => {
        const { dataSource, dbService } = setupElectronXtreamDataSource();
        dbService.getXtreamImportStatus.mockResolvedValue('completed');
        const rows = [
            { id: 1, title: 'Synthetic', xtream_id: 1, type: 'movie' },
        ];
        const read = deferred<typeof rows>();
        dbService.getXtreamContent.mockReturnValue(read.promise);
        const controller = new AbortController();
        const importing = dataSource.getContent(
            'p',
            credentials,
            'movie',
            undefined,
            undefined,
            {
                sessionId: 'synthetic-import',
                signal: controller.signal,
            }
        );
        const independent = dataSource.getContent('p', credentials, 'movie');
        const stopped = expect(importing).rejects.toMatchObject({
            name: 'AbortError',
        });
        const retained = expect(independent).resolves.toEqual(rows);
        await waitForCondition(
            () => dbService.getXtreamContent.mock.calls.length > 0
        );
        controller.abort();
        read.resolve(rows);
        await Promise.all([stopped, retained]);
    });

    it('does not treat an importing marker as permission for an independent category read to clear the cache', async () => {
        const { dataSource, dbService, apiService } =
            setupElectronXtreamDataSource();
        dbService.getXtreamImportStatus.mockResolvedValue('importing');
        const rows = [
            { id: 1, name: 'Synthetic', xtream_id: 1, type: 'movies' },
        ];
        dbService.getXtreamCategories.mockResolvedValue(rows);
        await expect(
            dataSource.getCategories('p', credentials, 'vod')
        ).resolves.toEqual(rows);
        expect(dbService.clearXtreamImportCache).not.toHaveBeenCalled();
        expect(apiService.getCategories).toHaveBeenCalledTimes(1);
    });
});
