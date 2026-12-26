import { TestBed } from '@angular/core/testing';
import {
    TmdbApiService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import {
    FOR_YOU_MAX_LIST_TITLES,
    ForYouListsService,
    ForYouPick,
    toForYouPicks,
} from './for-you-lists.service';

describe('ForYouListsService', () => {
    const pick = (tmdbId: number, title = `Title ${tmdbId}`): ForYouPick => ({
        tmdbId,
        mediaType: 'movie',
        title,
        year: 2031,
        posterUrl: null,
    });
    let searchMulti: jest.Mock;

    function create(): ForYouListsService {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                { provide: TmdbApiService, useValue: { searchMulti } },
                {
                    provide: TmdbRuntimeService,
                    useValue: { language: () => 'en', apiKey: () => 'key' },
                },
            ],
        });
        return TestBed.inject(ForYouListsService);
    }

    beforeEach(() => {
        localStorage.clear();
        searchMulti = jest.fn(async () => []);
    });

    it("starts on the viewer's own history", () => {
        const service = create();
        expect(service.lists()).toEqual([]);
        expect(service.activeList()).toBeNull();
    });

    it('creates a list, makes it active and keeps it across a restart', () => {
        const service = create();
        service.create('Evening');
        const id = service.activeList()?.id ?? '';
        service.addTitle(id, pick(1));
        service.addTitle(id, pick(1));
        service.addTitle(id, pick(2));
        service.rename(id, 'Friday evening');

        const restarted = create();
        expect(restarted.activeList()).toEqual({
            id,
            name: 'Friday evening',
            titles: [pick(1), pick(2)],
        });
    });

    it('removes a title and holds no more than the limit', () => {
        const service = create();
        service.create('Many');
        const id = service.activeList()?.id ?? '';
        for (let index = 1; index <= FOR_YOU_MAX_LIST_TITLES + 3; index++) {
            service.addTitle(id, pick(index));
        }
        expect(service.activeList()?.titles).toHaveLength(
            FOR_YOU_MAX_LIST_TITLES
        );
        service.removeTitle(id, 'tmdb:movie:1');
        expect(service.activeList()?.titles[0].tmdbId).toBe(2);
    });

    it('switches a title off and on, alone or all together', () => {
        const service = create();
        service.create('Evening');
        const id = service.activeList()?.id ?? '';
        service.addTitle(id, pick(1));
        service.addTitle(id, pick(2));

        service.setTitlesOff(id, true, 'tmdb:movie:2');
        expect(service.activeList()?.titles).toEqual([
            pick(1),
            { ...pick(2), off: true },
        ]);
        // The switch outlives a restart.
        expect(create().activeList()?.titles[1].off).toBe(true);

        const again = create();
        again.setTitlesOff(id, true);
        expect(again.activeList()?.titles.every((entry) => entry.off)).toBe(
            true
        );
        again.setTitlesOff(id, false);
        expect(again.activeList()?.titles).toEqual([pick(1), pick(2)]);
    });

    it('returns to the history when the active list is deleted', () => {
        const service = create();
        service.create('One');
        const id = service.activeList()?.id ?? '';
        service.select(null);
        expect(service.activeList()).toBeNull();
        service.select(id);
        service.remove(id);
        expect(service.activeList()).toBeNull();
        expect(service.lists()).toEqual([]);
    });

    it('does not send a query of one letter', async () => {
        const service = create();
        expect(await service.search(' a ')).toEqual([]);
        expect(searchMulti).not.toHaveBeenCalled();
    });

    it('offers movies and series, never people', async () => {
        searchMulti.mockResolvedValue([
            { id: 5, media_type: 'person', name: 'Ada Example' },
            {
                id: 6,
                media_type: 'tv',
                name: 'Glass Harbour',
                first_air_date: '2030-03-01',
                poster_path: null,
            },
            { id: 7, media_type: 'movie', title: 'Paper Lanterns' },
        ]);
        const service = create();
        expect(await service.search('glass')).toEqual([
            {
                tmdbId: 6,
                mediaType: 'tv',
                title: 'Glass Harbour',
                year: 2030,
                posterUrl: null,
            },
            {
                tmdbId: 7,
                mediaType: 'movie',
                title: 'Paper Lanterns',
                year: null,
                posterUrl: null,
            },
        ]);
        expect(searchMulti).toHaveBeenCalledWith('glass', 'en', 'key');
    });

    it('cuts the offered titles at the limit', () => {
        const rows = Array.from({ length: 9 }, (_, index) => ({
            id: index + 1,
            media_type: 'movie',
            title: `Title ${index + 1}`,
        }));
        expect(toForYouPicks(rows, 4)).toHaveLength(4);
    });

    it('reads a damaged stored document as far as it holds', () => {
        create().create('Kept');
        const key = localStorage.key(0) as string;
        localStorage.setItem(
            key,
            JSON.stringify({
                activeId: 7,
                lists: [
                    null,
                    { id: '' },
                    { id: 'bare' },
                    { id: 'mixed', name: 'M', titles: [null, pick(3)] },
                ],
            })
        );
        const service = create();
        expect(service.activeList()).toBeNull();
        expect(service.lists()).toEqual([
            { id: 'bare', name: '', titles: [] },
            { id: 'mixed', name: 'M', titles: [pick(3)] },
        ]);

        localStorage.setItem(key, JSON.stringify({ lists: 'no' }));
        expect(create().lists()).toEqual([]);
        localStorage.setItem(key, '{');
        expect(create().lists()).toEqual([]);
    });

    it('stops at twelve lists', () => {
        const service = create();
        for (let index = 0; index < 13; index++) {
            service.create(`List ${index}`);
        }
        expect(service.lists()).toHaveLength(12);
        expect(service.canCreate()).toBe(false);
    });

    it('keeps the change on screen when it cannot be saved', () => {
        const service = create();
        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('quota');
            });
        service.create('Unsaved');
        expect(service.activeList()?.name).toBe('Unsaved');
        setItem.mockRestore();
    });

    it('reads again after a profile switch', () => {
        const service = create();
        service.create('Mine');
        localStorage.clear();
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.lists()).toEqual([]);
    });
});
