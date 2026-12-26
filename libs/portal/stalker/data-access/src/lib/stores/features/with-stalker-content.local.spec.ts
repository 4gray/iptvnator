import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { executeStalkerRequest } from '../utils';
import {
    requestStalkerContentPage,
    STALKER_LOCAL_CATALOG_PAGE_SIZE,
} from './with-stalker-content.local';
import type { StalkerContentParams } from './with-stalker-content.page';
import type { StalkerContentRuntime } from './with-stalker-content.runtime';

jest.mock('../utils', () => ({
    ...jest.requireActual('../utils'),
    executeStalkerRequest: jest.fn(),
}));

const portalRequest = executeStalkerRequest as jest.Mock;
const PORTAL_PAGE = { js: { data: [{ id: 'p1' }], total_items: 40 } };
const playlist = {
    _id: 'portal',
    portalUrl: 'http://portal.test/c/',
    macAddress: '00:1A:79:00:00:01',
} as PlaylistMeta;
const QUERY = { action: 'get_ordered_list' };

type ElectronWindow = { electron?: { dbSearchStalkerCatalog?: jest.Mock } };

describe('requestStalkerContentPage', () => {
    let copy: jest.Mock;
    let enabled: boolean;
    let current: boolean;
    let runtime: StalkerContentRuntime;
    let setPage: jest.Mock;

    const params = (
        overrides: Partial<StalkerContentParams> = {}
    ): StalkerContentParams =>
        ({
            contentType: 'vod',
            category: '7',
            search: '',
            sortBy: 'added',
            pageIndex: 1,
            currentPlaylist: playlist,
            ...overrides,
        }) as StalkerContentParams;

    const request = (overrides: Partial<StalkerContentParams> = {}) => {
        const asked = params(overrides);
        return requestStalkerContentPage(
            runtime,
            playlist,
            asked,
            asked.category || '*',
            QUERY,
            () => current
        );
    };

    beforeEach(() => {
        enabled = true;
        current = true;
        setPage = jest.fn();
        copy = jest.fn().mockResolvedValue({
            items: [{ id: 'c1' }, null, 'broken'],
            total: 250,
        });
        (window as unknown as ElectronWindow).electron = {
            dbSearchStalkerCatalog: copy,
        };
        portalRequest.mockReset().mockResolvedValue(PORTAL_PAGE);
        runtime = {
            requestDeps: {},
            localCatalog: () => enabled,
            catalogPageSources: new Map(),
            store: { setPage },
        } as unknown as StalkerContentRuntime;
    });

    afterEach(() => {
        delete (window as unknown as ElectronWindow).electron;
    });

    it('asks only the portal while the experiment is off', async () => {
        enabled = false;
        expect(await request()).toBe(PORTAL_PAGE);
        expect(copy).not.toHaveBeenCalled();
        expect(portalRequest).toHaveBeenCalledWith({}, playlist, QUERY);
    });

    it('reads a category page from the copy in the portal response shape', async () => {
        expect(await request({ search: 'alien', sortBy: 'name' })).toEqual({
            js: { data: [{ id: 'c1' }], total_items: 250 },
        });
        expect(copy).toHaveBeenCalledWith('portal', {
            type: 'vod',
            term: 'alien',
            page: 1,
            pageSize: STALKER_LOCAL_CATALOG_PAGE_SIZE,
            listing: { categoryId: '7', sortBy: 'name' },
        });
        expect(portalRequest).not.toHaveBeenCalled();
    });

    it.each([
        ['live TV', { contentType: 'itv' }],
        ['radio', { contentType: 'radio' }],
        ['the provider order', { sortBy: null }],
        ['a source without an id', { currentPlaylist: undefined }],
    ] as Array<[string, Partial<StalkerContentParams>]>)(
        'leaves %s to the portal',
        async (_name, overrides) => {
            expect(await request(overrides)).toBe(PORTAL_PAGE);
            expect(copy).not.toHaveBeenCalled();
        }
    );

    it.each([
        ['has no answer', () => copy.mockResolvedValue(null)],
        ['answers nonsense', () => copy.mockResolvedValue({ items: 1 })],
        ['fails', () => copy.mockRejectedValue(new Error('db'))],
        [
            'is not there',
            () => delete (window as unknown as ElectronWindow).electron,
        ],
    ])('falls back to the portal when the copy %s', async (_name, arrange) => {
        arrange();
        expect(await request()).toBe(PORTAL_PAGE);
    });

    it('reads the new titles from the copy alone, without withheld categories', async () => {
        runtime = {
            ...runtime,
            parentalLock: { active: () => false },
        } as unknown as StalkerContentRuntime;
        const withHidden = {
            ...playlist,
            hiddenStalkerCategories: { vod: ['9'] },
        } as PlaylistMeta;
        const asked = params({
            category: '@new',
            sortBy: null,
            currentPlaylist: withHidden,
        });
        const answer = () =>
            requestStalkerContentPage(
                runtime,
                withHidden,
                asked,
                '@new',
                QUERY,
                () => current
            );

        expect(await answer()).toEqual({
            js: { data: [{ id: 'c1' }], total_items: 250 },
        });
        expect(copy).toHaveBeenCalledWith('portal', {
            type: 'vod',
            term: '',
            page: 1,
            pageSize: STALKER_LOCAL_CATALOG_PAGE_SIZE,
            listing: {
                categoryId: '@new',
                sortBy: 'added',
                excludeCategoryIds: ['9'],
            },
        });

        // Neither the experiment off nor a copy without an answer asks
        // the portal for a category it does not have.
        copy.mockResolvedValue(null);
        await expect(answer()).rejects.toThrow();
        enabled = false;
        await expect(answer()).rejects.toThrow();
        expect(portalRequest).not.toHaveBeenCalled();
    });

    it('keeps later pages with the side that answered page 1', async () => {
        await request();
        await request({ pageIndex: 2 });
        expect(copy).toHaveBeenCalledTimes(2);
        expect(portalRequest).not.toHaveBeenCalled();

        // Another list started at the portal: a copy finishing meanwhile
        // must not take over its page 2.
        copy.mockResolvedValueOnce(null);
        await request({ category: '8' });
        expect(await request({ category: '8', pageIndex: 2 })).toBe(
            PORTAL_PAGE
        );
        expect(copy).toHaveBeenCalledTimes(3);
    });

    it('restarts a list whose copy stopped answering between pages', async () => {
        await request();
        copy.mockResolvedValue(null);

        await expect(request({ pageIndex: 2 })).rejects.toThrow(
            'stopped answering'
        );
        expect(setPage).toHaveBeenCalledWith(0);
        expect(portalRequest).not.toHaveBeenCalled();

        // The restarted list is the portal's from page 1 on.
        expect(await request()).toBe(PORTAL_PAGE);
        expect(await request({ pageIndex: 2 })).toBe(PORTAL_PAGE);
    });

    it('does not restart the list on screen for a list the user has left', async () => {
        await request();
        copy.mockResolvedValue(null);
        current = false;

        await expect(request({ pageIndex: 2 })).rejects.toThrow(
            'stopped answering'
        );
        expect(setPage).not.toHaveBeenCalled();
    });

    it('remembers a bounded number of lists', async () => {
        for (let index = 0; index < 20; index += 1) {
            await request({ category: String(index) });
        }
        expect(runtime.catalogPageSources.size).toBe(16);
        expect([...runtime.catalogPageSources.keys()][0]).toContain('"4"');
    });
});
