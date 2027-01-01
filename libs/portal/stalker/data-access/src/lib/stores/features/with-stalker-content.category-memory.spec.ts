import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type { StalkerCategoryItem } from '../../models';
import { executeStalkerRequest } from '../utils';
import { loadStalkerCategories } from './with-stalker-content.categories';
import { STALKER_CATEGORY_MEMORY_STORAGE_KEY } from './with-stalker-content.category-memory';
import type { StalkerContentRuntime } from './with-stalker-content.runtime';

jest.mock('@ngrx/signals', () => ({
    ...jest.requireActual('@ngrx/signals'),
    patchState: (store: { patch: (value: object) => void }, value: object) =>
        store.patch(value),
}));
jest.mock('../utils', () => ({
    ...jest.requireActual('../utils'),
    executeStalkerRequest: jest.fn(),
}));

const portalRequest = executeStalkerRequest as jest.Mock;
const playlist = {
    _id: 'portal',
    portalUrl: 'http://portal.test/c/',
    macAddress: '00:1A:79:00:00:01',
} as PlaylistMeta;
const GENRES = {
    js: [
        { id: '*', title: 'All' },
        { id: 7, title: 'Drama' },
    ],
};

type ElectronWindow = {
    electron?: { dbGetStalkerCatalogState?: jest.Mock };
};

describe('remembered Stalker categories', () => {
    let enabled: boolean;
    let state: Record<string, unknown>;
    let copyState: jest.Mock;
    let runtime: StalkerContentRuntime;

    const load = (contentType: 'vod' | 'series' | 'itv' = 'vod') =>
        loadStalkerCategories(
            runtime,
            { contentType, currentPlaylist: playlist },
            new AbortController().signal
        );
    /** A new session: nothing held in the store, the memory survives. */
    const restart = () => {
        state = { categoryPlaylistKey: null };
    };
    const names = (list: StalkerCategoryItem[]) =>
        list.map((category) => category.category_name);

    beforeEach(() => {
        localStorage.clear();
        portalRequest.mockReset();
        enabled = true;
        restart();
        copyState = jest
            .fn()
            .mockResolvedValue([{ type: 'vod', completedAt: 1 }]);
        (window as unknown as ElectronWindow).electron = {
            dbGetStalkerCatalogState: copyState,
        };
        const read = (key: string) => () => state[key] ?? [];
        runtime = {
            store: {
                patch: (value: object) => Object.assign(state, value),
                categoryPlaylistKey: () => state['categoryPlaylistKey'],
                currentPlaylist: () => playlist,
                vodCategories: read('vodCategories'),
                seriesCategories: read('seriesCategories'),
                itvCategories: read('itvCategories'),
                radioCategories: read('radioCategories'),
            },
            logger: { warn: jest.fn() },
            requestDeps: {},
            localCatalog: () => enabled,
            rememberedCategorySections: new Set<string>(),
        } as unknown as StalkerContentRuntime;
    });

    afterEach(() => {
        delete (window as unknown as ElectronWindow).electron;
    });

    it('draws the rail from the last list when the portal is away', async () => {
        portalRequest.mockResolvedValueOnce(GENRES);
        expect(names(await load())).toEqual(['All', 'Drama']);

        restart();
        portalRequest.mockRejectedValueOnce(new Error('offline'));

        expect(names(await load())).toEqual(['All', 'Drama']);
        expect(state['categoryError']).toBeNull();
        expect(copyState).toHaveBeenCalledWith('portal');
        // The rail and the "all titles" page read the store's slice.
        expect(names(state['vodCategories'] as StalkerCategoryItem[])).toEqual([
            'All',
            'Drama',
        ]);
    });

    it('asks the portal again on the next load and takes its list', async () => {
        portalRequest.mockResolvedValueOnce(GENRES);
        await load();
        restart();
        portalRequest.mockRejectedValueOnce(new Error('offline'));
        await load();
        portalRequest.mockResolvedValueOnce({
            js: [{ id: 9, title: 'Comedy' }],
        });

        expect(names(await load())).toContain('Comedy');
        expect(portalRequest).toHaveBeenCalledTimes(3);

        // The portal's own list is the session's again: no further request.
        expect(names(await load())).toContain('Comedy');
        expect(portalRequest).toHaveBeenCalledTimes(3);
    });

    it('keeps the remembered rail while the portal stays away', async () => {
        portalRequest.mockResolvedValueOnce(GENRES);
        await load();
        restart();
        portalRequest.mockRejectedValue(new Error('offline'));
        await load();

        expect(names(await load())).toEqual(['All', 'Drama']);
        expect(state['categoryError']).toBeNull();
    });

    it('keeps the error when the section has no finished copy', async () => {
        portalRequest.mockResolvedValueOnce(GENRES);
        await load();
        restart();
        copyState.mockResolvedValue([{ type: 'vod', completedAt: null }]);
        const failure = new Error('offline');
        portalRequest.mockRejectedValueOnce(failure);

        expect(await load()).toEqual([]);
        expect(state['categoryError']).toBe(failure);
    });

    it('keeps the error for a section that was never listed', async () => {
        portalRequest.mockResolvedValueOnce(GENRES);
        await load('vod');
        restart();
        copyState.mockResolvedValue([{ type: 'series', completedAt: 1 }]);
        portalRequest.mockRejectedValueOnce(new Error('offline'));

        expect(await load('series')).toEqual([]);
        expect(state['categoryError']).toBeInstanceOf(Error);
    });

    it('remembers nothing while the experiment is off', async () => {
        enabled = false;
        portalRequest.mockResolvedValueOnce(GENRES);
        await load();

        expect(
            localStorage.getItem(STALKER_CATEGORY_MEMORY_STORAGE_KEY)
        ).toBeNull();

        restart();
        enabled = true;
        portalRequest.mockRejectedValueOnce(new Error('offline'));
        expect(await load()).toEqual([]);
    });

    it('leaves live TV to the portal', async () => {
        portalRequest.mockResolvedValueOnce(GENRES);
        await load('itv');

        expect(
            localStorage.getItem(STALKER_CATEGORY_MEMORY_STORAGE_KEY)
        ).toBeNull();
    });

    it('survives a damaged store', async () => {
        localStorage.setItem(STALKER_CATEGORY_MEMORY_STORAGE_KEY, '{oops');
        const failure = new Error('offline');
        portalRequest.mockRejectedValueOnce(failure);

        expect(await load()).toEqual([]);
        expect(state['categoryError']).toBe(failure);
    });
});
