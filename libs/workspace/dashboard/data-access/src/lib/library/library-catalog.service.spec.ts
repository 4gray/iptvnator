import { TestBed } from '@angular/core/testing';
import type { LibraryRequest } from '@iptvnator/shared/interfaces';
import {
    LibraryCatalogService,
    type LibraryVisit,
} from './library-catalog.service';

type Bridge = {
    dbLibrary: jest.Mock;
    dbGetStalkerCatalogItem: jest.Mock;
};

describe('LibraryCatalogService', () => {
    let bridge: Bridge;
    const host = window as unknown as { electron?: Bridge };
    const create = () => {
        TestBed.resetTestingModule();
        return TestBed.inject(LibraryCatalogService);
    };
    const step = (
        done: boolean,
        ready: boolean,
        cursor = 0,
        visibility = 'a'
    ) => ({
        done,
        ready,
        cursor,
        stalkerPlaylistIds: [],
        visibility: done ? visibility : '',
    });

    beforeEach(() => {
        bridge = {
            dbLibrary: jest.fn(),
            dbGetStalkerCatalogItem: jest.fn(),
        };
        host.electron = bridge;
    });

    afterEach(() => {
        delete host.electron;
    });

    it('is unavailable without the desktop bridge and then syncs nothing', async () => {
        delete host.electron;
        const service = create();

        await service.sync();

        expect(service.isAvailable).toBe(false);
        expect(service.status()).toBeNull();
    });

    it('walks the sync steps with the returned cursor and reports a change', async () => {
        bridge.dbLibrary
            .mockResolvedValueOnce(step(false, false, 1))
            .mockResolvedValueOnce(step(false, true, 2))
            .mockResolvedValueOnce(step(true, true));
        const service = create();

        await service.sync();

        expect(
            bridge.dbLibrary.mock.calls.map(
                ([request]: [LibraryRequest]) => request
            )
        ).toEqual([
            { action: 'sync', cursor: 0 },
            { action: 'sync', cursor: 1 },
            { action: 'sync', cursor: 2 },
        ]);
        // Once when the first build became readable, once at the end.
        expect(service.generation()).toBe(2);
        expect(service.syncing()).toBe(false);
        expect(service.status()?.done).toBe(true);
    });

    it('leaves the generation alone when one step finds nothing new', async () => {
        bridge.dbLibrary.mockResolvedValue(step(true, true));
        const service = create();

        await service.sync();

        expect(service.generation()).toBe(0);
    });

    it('reports a category hidden since the last visit', async () => {
        const service = create();
        bridge.dbLibrary.mockResolvedValue(step(true, true));
        await service.sync();

        bridge.dbLibrary.mockResolvedValue(step(true, true, 0, 'b'));
        await service.sync();
        expect(service.generation()).toBe(1);

        await service.sync();
        expect(service.generation()).toBe(1);
    });

    it('joins a second call to the running check', async () => {
        bridge.dbLibrary.mockResolvedValue(step(true, true));
        const service = create();

        await Promise.all([service.sync(), service.sync()]);

        expect(bridge.dbLibrary).toHaveBeenCalledTimes(1);
    });

    it('marks a failed check', async () => {
        bridge.dbLibrary.mockRejectedValue(new Error('worker gone'));
        const service = create();

        await service.sync();

        expect(service.failed()).toBe(true);
        expect(service.syncing()).toBe(false);
    });

    it('sends page, count, facets and copies requests', async () => {
        bridge.dbLibrary.mockResolvedValue(null);
        const service = create();
        const filter = { kind: 'movie' } as never;

        await service.page(filter, 'title', 'next');
        await service.count(filter);
        await service.facets(filter);
        await service.copies('42', filter);

        expect(bridge.dbLibrary.mock.calls.map(([request]) => request)).toEqual(
            [
                {
                    action: 'page',
                    filter,
                    sort: 'title',
                    limit: 60,
                    cursor: 'next',
                },
                { action: 'count', filter },
                { action: 'facets', filter },
                { action: 'copies', key: '42', filter },
            ]
        );
    });

    it('drops the index and tells the readers', async () => {
        bridge.dbLibrary
            .mockResolvedValueOnce(step(true, true))
            .mockResolvedValueOnce(undefined);
        const service = create();
        await service.sync();

        await service.drop();

        expect(bridge.dbLibrary).toHaveBeenLastCalledWith({ action: 'drop' });
        expect(service.status()).toBeNull();
        expect(service.generation()).toBe(1);
    });

    it('reads the saved row of a Stalker copy', async () => {
        bridge.dbGetStalkerCatalogItem.mockResolvedValue({ id: '7' });
        const service = create();

        await expect(
            service.stalkerItem('portal', 'vod', '7')
        ).resolves.toEqual({ id: '7' });
        expect(bridge.dbGetStalkerCatalogItem).toHaveBeenCalledWith(
            'portal',
            'vod',
            '7'
        );
    });

    it('hands a kept visit back once and forgets it on a profile switch', () => {
        const service = create();
        const visit = { list: 'a', scrollTop: 120 } as LibraryVisit;

        service.keepVisit(visit);
        expect(service.takeVisit()).toBe(visit);
        expect(service.takeVisit()).toBeNull();

        service.keepVisit(visit);
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.takeVisit()).toBeNull();
    });
});
