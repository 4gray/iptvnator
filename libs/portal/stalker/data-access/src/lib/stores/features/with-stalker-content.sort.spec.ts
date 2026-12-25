import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { DataService, ParentalLockService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { StalkerItvCacheService } from '../../stalker-itv-cache.service';
import { StalkerSessionService } from '../../stalker-session.service';
import { withStalkerContent } from './with-stalker-content.feature';
import { StalkerCatalogSortMode } from './with-stalker-selection.feature';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

const PLAYLIST = {
    _id: 'playlist-1',
    title: 'Demo Stalker',
    count: 0,
    autoRefresh: false,
    importDate: '2026-04-14T00:00:00.000Z',
    portalUrl: 'http://demo.example/stalker_portal/server/load.php',
    macAddress: '00:1A:79:00:00:01',
    isFullStalkerPortal: false,
} as PlaylistMeta;

const TestContentStore = signalStore(
    { protectedState: false },
    withState({
        currentPlaylist: undefined as PlaylistMeta | undefined,
        selectedContentType: 'vod' as 'vod' | 'series' | 'itv' | 'radio',
        selectedCategoryId: undefined as string | null | undefined,
        searchPhrase: '',
        contentSortMode: 'date-desc' as StalkerCatalogSortMode,
        page: 0,
    }),
    withMethods((store) => ({
        setPage(page: number) {
            patchState(store, { page });
        },
    })),
    withStalkerContent()
);

interface StalkerIpcRequest {
    params?: Record<string, string | number | undefined>;
}

async function waitFor(predicate: () => boolean): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt += 1) {
        if (predicate()) return;
        TestBed.flushEffects();
        await Promise.resolve();
        await Promise.resolve();
    }
    throw new Error('Timed out waiting for resource activity');
}

describe('withStalkerContent catalog order', () => {
    let store: InstanceType<typeof TestContentStore>;
    let sendIpcEvent: jest.Mock<
        Promise<unknown>,
        [event: string, request: StalkerIpcRequest]
    >;

    beforeEach(() => {
        sendIpcEvent = jest.fn((_event, payload) => {
            const sort = String(payload.params?.['sortby'] ?? 'provider');
            const page = Number(payload.params?.['p'] ?? 1);
            return Promise.resolve({
                js: {
                    data: [
                        {
                            id: `${sort}-${page}`,
                            name: `${sort} page ${page}`,
                            category_id: '5',
                        },
                    ],
                    total_items: 2,
                },
            });
        });

        TestBed.configureTestingModule({
            providers: [
                TestContentStore,
                { provide: DataService, useValue: { sendIpcEvent } },
                {
                    provide: ParentalLockService,
                    useValue: {
                        active: () => false,
                        version: signal(0),
                        lockedStalkerIds: () => [],
                    },
                },
                {
                    provide: StalkerItvCacheService,
                    useValue: {
                        versionFor: () => 0,
                        getChannels: () => null,
                        isUnsupported: () => false,
                        ensureLoaded: jest.fn().mockResolvedValue(undefined),
                    },
                },
                {
                    provide: StalkerSessionService,
                    useValue: {
                        makeAuthenticatedRequest: jest.fn(),
                        ensureToken: jest.fn().mockResolvedValue({
                            token: null,
                        }),
                    },
                },
            ],
        });
        store = TestBed.inject(TestContentStore);
    });

    function openCategory(type: 'vod' | 'series'): void {
        patchState(store, {
            selectedContentType: type,
            currentPlaylist: PLAYLIST,
        });
        store.setCategories(type, [{ category_id: '5', category_name: 'A' }]);
        patchState(store, { selectedCategoryId: '5' });
        void store.isPaginatedContentLoading();
    }
    const names = () => store.getPaginatedContent().map((item) => item.name);
    const lastParams = () => sendIpcEvent.mock.calls.at(-1)?.[1].params;

    it('sends the order as sortby and restarts the list when it changes', async () => {
        openCategory('series');
        await waitFor(() => names().length === 1);
        store.setPage(1);
        await waitFor(() => names().length === 2);
        expect(names()).toEqual(['added page 1', 'added page 2']);

        patchState(store, { contentSortMode: 'name-asc', page: 0 });
        await waitFor(() => names()[0] === 'name page 1');
        expect(names()).toEqual(['name page 1']);
        expect(lastParams()).toMatchObject({ sortby: 'name', p: 1 });

        patchState(store, { contentSortMode: 'provider', page: 0 });
        await waitFor(() => names()[0] === 'provider page 1');
        expect(lastParams()).not.toHaveProperty('sortby');
        expect(lastParams()).toMatchObject({
            type: 'series',
            category: '5',
            p: 1,
        });
    });

    it('reads the list again from its first page on request', async () => {
        openCategory('vod');
        await waitFor(() => names().length === 1);
        store.setPage(1);
        await waitFor(() => names().length === 2);
        const asked = sendIpcEvent.mock.calls.length;

        store.reloadContent();

        await waitFor(() => sendIpcEvent.mock.calls.length > asked);
        await waitFor(() => names().length === 1);
        expect(names()).toEqual(['added page 1']);
        expect(lastParams()).toMatchObject({ p: 1 });
    });

    it('reads an unchanged first page again on request', async () => {
        openCategory('vod');
        await waitFor(() => names().length === 1);
        const asked = sendIpcEvent.mock.calls.length;
        // The source gained a title while the list stayed on screen.
        sendIpcEvent.mockImplementation(() =>
            Promise.resolve({
                js: {
                    data: [{ id: 'new', name: 'New title', category_id: '5' }],
                    total_items: 1,
                },
            })
        );

        store.reloadContent();

        await waitFor(() => names()[0] === 'New title');
        expect(sendIpcEvent.mock.calls.length).toBe(asked + 1);
        expect(lastParams()).toMatchObject({ p: 1 });
    });

    it('keeps the movie genre and category with the chosen order', async () => {
        patchState(store, { contentSortMode: 'name-asc' });
        openCategory('vod');
        await waitFor(() => names().length === 1);
        expect(lastParams()).toMatchObject({
            type: 'vod',
            genre: '0',
            category: '5',
            sortby: 'name',
        });
    });
});
