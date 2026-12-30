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
