import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    DataService,
    DatabaseService,
    PlaybackPositionRuntimeBridgeService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import { PORTAL_PLAYER } from '@iptvnator/portal/shared/util';
import {
    PlaybackPositionData,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import {
    XTREAM_DATA_SOURCE,
    XtreamPlaylistData,
} from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import {
    resolveXtreamVodPlaybackSource,
    type XtreamVodPlaybackItem,
} from '../services/xtream-vod-playback-source';
import { XtreamUrlService } from '../services/xtream-url.service';
import { XtreamXmltvFallbackService } from '../services/xtream-xmltv-fallback.service';
import { XtreamStore } from './xtream.store';

const PLAYLIST: XtreamPlaylistData = {
    id: 'playlist-b',
    name: 'Portal B',
    serverUrl: 'http://portal-b.example',
    username: 'demo',
    password: 'secret',
    type: 'xtream',
};

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, reject, resolve };
}

async function waitForCondition(
    predicate: () => boolean,
    attempts = 20
): Promise<void> {
    for (let index = 0; index < attempts; index += 1) {
        if (predicate()) {
            return;
        }
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    throw new Error('Timed out waiting for test condition');
}

function configureStore(
    xtreamApiService: {
        getSeriesInfo?: jest.Mock;
        getVodInfo: jest.Mock;
        getVodStream: jest.Mock;
    },
    dataSource = {
        getAllCategories: jest
            .fn()
            .mockResolvedValue([{ id: 7, xtream_id: 701 }]),
        getCategories: jest.fn().mockResolvedValue([]),
    },
    tmdbEnrichment = { isEnabled: jest.fn(() => false) }
) {
    TestBed.configureTestingModule({
        providers: [
            XtreamStore,
            { provide: MatSnackBar, useValue: { open: jest.fn() } },
            {
                provide: TranslateService,
                useValue: { instant: (key: string) => key },
            },
            { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
            { provide: XtreamApiService, useValue: xtreamApiService },
            { provide: DatabaseService, useValue: {} },
            { provide: PlaylistsService, useValue: {} },
            {
                provide: PlaybackPositionRuntimeBridgeService,
                useValue: {
                    onPlaybackPositionUpdate: jest.fn(() => jest.fn()),
                },
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsProviderEpg: false },
            },
            {
                provide: SettingsStore,
                useValue: {
                    preferUploadedEpgOverXtream: jest.fn(() => false),
                },
            },
            { provide: TmdbEnrichmentService, useValue: tmdbEnrichment },
            { provide: XtreamPendingRestoreService, useValue: {} },
            { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
            { provide: XtreamUrlService, useValue: {} },
            { provide: XtreamXmltvFallbackService, useValue: {} },
            { provide: PORTAL_PLAYER, useValue: {} },
        ],
    });

    const store = TestBed.inject(XtreamStore);
    store.setCurrentPlaylist(PLAYLIST);
    return store;
}

describe('XtreamStore source status', () => {
    it('keeps catalog limits and cancellation separate from source failures', () => {
        const store = configureStore({
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        });
        expect(store.isSourceSignalBlocked()).toBe(false);
        store.setContentInitBlockReason('error');
        expect(store.isSourceSignalBlocked()).toBe(true);
        store.setContentInitBlockReason('movie-list-too-large');
        expect(store.isSourceSignalBlocked()).toBe(false);
        store.setContentInitBlockReason('response-too-large');
        expect(store.isSourceSignalBlocked()).toBe(false);
        store.setContentInitBlockReason('cancelled');
        expect(store.isSourceSignalBlocked()).toBe(false);
    });
});

describe('XtreamStore VOD details recovery', () => {
    it('clears mounted progress and rejects old reads as soon as the profile moves', async () => {
        const row: PlaybackPositionData = {
            playlistId: PLAYLIST.id,
            contentXtreamId: 42,
            contentType: 'episode',
            seriesXtreamId: 7,
            positionSeconds: 100,
            durationSeconds: 100,
        };
        const oldRead = createDeferred<PlaybackPositionData[]>();
        const nextRead = createDeferred<PlaybackPositionData[]>();
        const getAllPlaybackPositions = jest
            .fn()
            .mockResolvedValueOnce([row])
            .mockReturnValueOnce(oldRead.promise)
            .mockReturnValueOnce(nextRead.promise);
        const dataSource = {
            getAllCategories: jest.fn(),
            getCategories: jest.fn(),
            getAllPlaybackPositions,
        };
        const store = configureStore(
            { getVodInfo: jest.fn(), getVodStream: jest.fn() },
            dataSource
        );
        await store.loadAllPositions(PLAYLIST.id);
        expect(store.isWatched(42, 'episode')).toBe(true);
        const pending = store.loadAllPositions(PLAYLIST.id);

        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(store.playbackPositions().size).toBe(0);
        expect(store.seriesPositions().size).toBe(0);
        expect(store.isWatched(42, 'episode')).toBe(false);
        expect(getAllPlaybackPositions).toHaveBeenCalledTimes(3);

        oldRead.resolve([row]);
        await pending;
        expect(store.playbackPositions().size).toBe(0);
        const next = { ...row, positionSeconds: 20 };
        nextRead.resolve([next]);
        await nextRead.promise;
        await Promise.resolve();
        expect(store.playbackPositions().get('episode_42')).toEqual(next);
        expect(store.currentPlaylist()?.id).toBe(PLAYLIST.id);
    });

    afterEach(() => TestBed.resetTestingModule());

    it.each(['cancel', 'reset', 'playlist', 'newer'] as const)(
        'drops the provider result when %s takes ownership while detail helpers load',
        async (change) => {
            const info = createDeferred<{ info: [] }>();
            const api = {
                getVodInfo: jest.fn((_credentials: unknown, id: string) =>
                    id === '42'
                        ? info.promise
                        : Promise.resolve({
                              info: [],
                              stream_id: 99,
                              container_extension: 'mp4',
                          })
                ),
                getVodStream: jest.fn().mockResolvedValue(null),
            };
            const dataSource = {
                getAllCategories: jest.fn().mockResolvedValue([]),
                getCategories: jest.fn().mockResolvedValue([]),
            };
            const store = configureStore(api, dataSource);
            store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
            info.resolve({ info: [] });
            // Let the provider-response callback start loading detail helpers.
            await Promise.resolve();
            if (change === 'cancel') store.cancelDetailsRequest();
            else if (change === 'reset') store.resetStore();
            else if (change === 'playlist') {
                store.setCurrentPlaylist({
                    ...PLAYLIST,
                    id: 'synthetic-next-source',
                });
                store.setIsLoadingDetails(false);
            } else
                store.fetchVodDetailsWithMetadata({
                    categoryId: 9,
                    vodId: '99',
                });
            await waitForCondition(() => !store.isLoadingDetails());
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(dataSource.getAllCategories).not.toHaveBeenCalled();
            expect(api.getVodStream).not.toHaveBeenCalled();
            expect(store.detailsError()).toBeNull();
            if (change === 'newer') {
                expect(store.selectedItem()?.stream_id).toBe(99);
            } else {
                expect(store.selectedItem()).toBeNull();
            }
        }
    );

    it('keeps provider details usable when optional TMDB enrichment rejects', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        try {
            const tmdbEnrichment = {
                isEnabled: jest.fn(() => true),
                getMatches: jest
                    .fn()
                    .mockRejectedValue(new Error('TMDB unavailable')),
            };
            const store = configureStore(
                {
                    getVodInfo: jest.fn().mockResolvedValue({ info: [] }),
                    getVodStream: jest.fn().mockResolvedValue(null),
                },
                undefined,
                tmdbEnrichment
            );
            store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
            await waitForCondition(() => warn.mock.calls.length > 0);
            expect(tmdbEnrichment.getMatches).toHaveBeenCalledTimes(1);
            expect(store.selectedItem()?.stream_id).toBe(42);
            expect(store.detailsError()).toBeNull();
            expect(warn).toHaveBeenCalledWith(
                '[XtreamStore]',
                'TMDB unavailable',
                expect.anything()
            );
        } finally {
            warn.mockRestore();
        }
    });

    it('publishes sparse details before upgrading them from the catalog', async () => {
        const catalogItem = createDeferred<XtreamVodStream | null>();
        const xtreamApiService = {
            getVodInfo: jest.fn().mockResolvedValue({ info: [] }),
            getVodStream: jest.fn(() => catalogItem.promise),
        };
        const store = configureStore(xtreamApiService);
        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });

        await waitForCondition(
            () => xtreamApiService.getVodStream.mock.calls.length === 1
        );

        expect(store.selectedItem()).toEqual(
            expect.objectContaining({
                info: [],
                stream_id: 42,
                container_extension: null,
            })
        );
        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);

        const publishedSelection = store.selectedItem();
        if (!publishedSelection) {
            throw new Error('Expected the sparse selection to be published');
        }
        store.setSelectedItem({
            ...publishedSelection,
            info: { name: 'Enriched while recovery was pending' },
        });
        catalogItem.resolve({
            stream_id: 42,
            container_extension: 'mkv',
        } as XtreamVodStream);
        await waitForCondition(
            () =>
                resolveXtreamVodPlaybackSource(
                    store.selectedItem() as XtreamVodPlaybackItem | null
                )?.containerExtension === 'mkv'
        );

        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toEqual({
            streamId: 42,
            containerExtension: 'mkv',
        });
        expect(store.selectedItem()?.info).toEqual({
            name: 'Enriched while recovery was pending',
        });
    });

    it('drops a catalog upgrade after a newer detail request starts', async () => {
        const firstCatalogItem = createDeferred<XtreamVodStream | null>();
        const xtreamApiService = {
            getVodInfo: jest.fn((_credentials: unknown, vodId: string) =>
                Promise.resolve(
                    vodId === '42'
                        ? { info: [] }
                        : {
                              info: [],
                              stream_id: 99,
                              container_extension: 'mp4',
                          }
                )
            ),
            getVodStream: jest.fn(() => firstCatalogItem.promise),
        };
        const store = configureStore(xtreamApiService);

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });
        await waitForCondition(
            () => xtreamApiService.getVodStream.mock.calls.length === 1
        );

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '99',
        });
        await waitForCondition(
            () =>
                resolveXtreamVodPlaybackSource(
                    store.selectedItem() as XtreamVodPlaybackItem | null
                )?.streamId === 99
        );

        firstCatalogItem.resolve({
            stream_id: 42,
            container_extension: 'mkv',
        } as XtreamVodStream);
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toEqual({
            streamId: 99,
            containerExtension: 'mp4',
        });
    });

    it('keeps the fallback usable as a page when catalog recovery fails', async () => {
        const catalogItem = createDeferred<XtreamVodStream | null>();
        const xtreamApiService = {
            getVodInfo: jest.fn().mockResolvedValue({ info: [] }),
            getVodStream: jest.fn(() => catalogItem.promise),
        };
        const store = configureStore(xtreamApiService);

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });
        await waitForCondition(
            () => xtreamApiService.getVodStream.mock.calls.length === 1
        );
        catalogItem.reject(new Error('Catalog unavailable'));
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(store.selectedItem()).toEqual(
            expect.objectContaining({
                info: [],
                stream_id: 42,
                container_extension: null,
            })
        );
        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('clears the previous movie while a reused-route request is pending or fails', async () => {
        const nextDetails = createDeferred<never>();
        const xtreamApiService = {
            getVodInfo: jest.fn(() => nextDetails.promise),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        store.setSelectedItem({
            info: { name: 'Movie A' },
            stream_id: 42,
            xtream_id: 42,
        });

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '99',
        });

        expect(store.selectedItem()).toBeNull();

        nextDetails.reject(new Error('Movie B unavailable'));
        await waitForCondition(
            () => store.detailsError() === 'Movie B unavailable'
        );

        expect(store.selectedItem()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('keeps the newer movie authoritative when an older base request resolves late', async () => {
        const firstDetails = createDeferred<{
            container_extension: string;
            info: { name: string };
            stream_id: number;
        }>();
        const xtreamApiService = {
            getVodInfo: jest.fn((_credentials: unknown, vodId: string) =>
                vodId === '42'
                    ? firstDetails.promise
                    : Promise.resolve({
                          info: { name: 'Movie B' },
                          stream_id: 99,
                          container_extension: 'mp4',
                      })
            ),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });
        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '99',
        });
        await waitForCondition(
            () =>
                resolveXtreamVodPlaybackSource(
                    store.selectedItem() as XtreamVodPlaybackItem | null
                )?.streamId === 99
        );

        firstDetails.resolve({
            info: { name: 'Movie A' },
            stream_id: 42,
            container_extension: 'mkv',
        });
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toEqual({
            streamId: 99,
            containerExtension: 'mp4',
        });
        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('publishes series details without provider stand-ins', async () => {
        const xtreamApiService = {
            getSeriesInfo: jest.fn().mockResolvedValue({
                info: {
                    name: 'Placeholder Series',
                    plot: 'N/A',
                    rating: '0',
                    releaseDate: 'N/A',
                },
                seasons: [],
                episodes: {},
            }),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);

        store.fetchSerialDetailsWithMetadata({
            categoryId: 7,
            serialId: '99',
        });
        await waitForCondition(() => store.selectedItem() !== null);

        expect(
            (store.selectedItem() as { info: Record<string, unknown> }).info
        ).toEqual({
            name: 'Placeholder Series',
            plot: '',
            rating: '',
            releaseDate: '',
        });
    });

    it('clears the previous series while a reused-route request is pending or fails', async () => {
        const nextDetails = createDeferred<never>();
        const xtreamApiService = {
            getSeriesInfo: jest.fn(() => nextDetails.promise),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        store.setSelectedItem({
            info: { name: 'Series A' },
            series_id: 42,
        });

        store.fetchSerialDetailsWithMetadata({
            categoryId: 7,
            serialId: '99',
        });

        expect(store.selectedItem()).toBeNull();

        nextDetails.reject(new Error('Series B unavailable'));
        await waitForCondition(
            () => store.detailsError() === 'Series B unavailable'
        );

        expect(store.selectedItem()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });
});
