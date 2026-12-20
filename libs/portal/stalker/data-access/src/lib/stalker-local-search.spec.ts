import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    searchStalkerCatalogPage,
    STALKER_LOCAL_SEARCH_PAGE_SIZE,
    type StalkerSearchDeps,
} from './stalker-local-search';

describe('searchStalkerCatalogPage', () => {
    const playlist: PlaylistMeta = {
        _id: 'portal-a',
        title: 'Fixture portal',
        count: 0,
        importDate: '',
        autoRefresh: false,
        portalUrl: 'https://portal.example.test/portal.php',
        macAddress: '02:00:00:00:00:01',
        isFullStalkerPortal: false,
    };
    const term = 'Fixture comet';
    const sendIpcEvent = jest.fn();
    const dbSearchStalkerCatalog = jest.fn();
    const enabled = jest.fn<boolean | undefined, []>();
    const deps = {
        dataService: { sendIpcEvent },
        stalkerSession: { ensureToken: jest.fn().mockResolvedValue({}) },
        localCatalog: enabled,
    } as unknown as StalkerSearchDeps;
    const portalPage = {
        js: { data: [{ id: '7', name: 'From the portal' }], total_items: 1 },
    };

    beforeEach(() => {
        sendIpcEvent.mockReset().mockResolvedValue(portalPage);
        dbSearchStalkerCatalog.mockReset();
        enabled.mockReset().mockReturnValue(true);
        (window as unknown as { electron: unknown }).electron = {
            dbSearchStalkerCatalog,
        };
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    const search = (page = 1) =>
        searchStalkerCatalogPage(deps, playlist, 'vod', term, page);

    it('answers from a finished local copy without asking the portal', async () => {
        dbSearchStalkerCatalog.mockResolvedValue({
            items: [
                { id: '42', name: term, screenshot_uri: '/poster.jpg' },
                null,
                'broken',
            ],
            total: 230,
        });

        await expect(search(3)).resolves.toEqual({
            rawItems: [
                {
                    id: '42',
                    name: term,
                    screenshot_uri: 'https://portal.example.test/poster.jpg',
                },
            ],
            totalItems: 230,
        });
        expect(dbSearchStalkerCatalog).toHaveBeenCalledWith('portal-a', {
            type: 'vod',
            term,
            page: 3,
            pageSize: STALKER_LOCAL_SEARCH_PAGE_SIZE,
        });
        expect(sendIpcEvent).not.toHaveBeenCalled();
    });

    it('returns an empty local answer as the answer', async () => {
        dbSearchStalkerCatalog.mockResolvedValue({ items: [], total: 0 });

        await expect(search()).resolves.toEqual({
            rawItems: [],
            totalItems: 0,
        });
        expect(sendIpcEvent).not.toHaveBeenCalled();
    });

    it.each([
        [
            'the source has no finished copy',
            () => dbSearchStalkerCatalog.mockResolvedValue(null),
        ],
        [
            'the copy cannot be read',
            () => dbSearchStalkerCatalog.mockRejectedValue(new Error('locked')),
        ],
        [
            'the copy answers in an unknown shape',
            () => dbSearchStalkerCatalog.mockResolvedValue({ total: 3 }),
        ],
        [
            'the build has no database bridge',
            () => delete (window as unknown as { electron?: unknown }).electron,
        ],
    ])('asks the portal when %s', async (_name, arrange) => {
        arrange();

        await expect(search()).resolves.toEqual({
            rawItems: [{ id: '7', name: 'From the portal' }],
            totalItems: 1,
        });
        expect(sendIpcEvent).toHaveBeenCalledTimes(1);
    });

    it.each([[false], [undefined]])(
        'never reads the copy while the experiment is %s',
        async (value) => {
            enabled.mockReturnValue(value);

            await search();

            expect(dbSearchStalkerCatalog).not.toHaveBeenCalled();
            expect(sendIpcEvent).toHaveBeenCalledTimes(1);
        }
    );

    it('asks the portal when no setting is wired at all', async () => {
        const plain = { ...deps, localCatalog: undefined };

        await searchStalkerCatalogPage(plain, playlist, 'vod', term, 1);

        expect(dbSearchStalkerCatalog).not.toHaveBeenCalled();
        expect(sendIpcEvent).toHaveBeenCalledTimes(1);
    });
});
