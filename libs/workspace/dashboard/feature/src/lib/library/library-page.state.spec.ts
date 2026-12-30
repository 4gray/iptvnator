import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import {
    LibraryCatalogService,
    type LibraryVisit,
} from '@iptvnator/workspace/dashboard/data-access';
import { LibraryPageState } from './library-page.state';

const CARD = { key: '1', kind: 'movie', title: 'Synthetic Signal' };

describe('LibraryPageState', () => {
    let kept: LibraryVisit | null;
    let catalog: Record<string, unknown> & { page: jest.Mock };
    const generation = signal(0);
    const withholds = signal(false);
    const stalkerLab = signal(true);
    const playlists = signal<object[]>([]);
    const settled = async () => {
        TestBed.tick();
        for (let i = 0; i < 6; i++) await Promise.resolve();
    };
    const open = async () => {
        TestBed.resetTestingModule();
        const params = convertToParamMap({});
        TestBed.configureTestingModule({
            providers: [
                LibraryPageState,
                { provide: LibraryCatalogService, useValue: catalog },
                {
                    provide: SourceChoiceService,
                    useValue: { rankOf: () => () => ({}) },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version: signal(0),
                        active: signal(true),
                        withholdsEverything: withholds,
                        lockedStalkerIds: (id: string, type: string) =>
                            id === 'portal' && type === 'vod' ? ['6'] : [],
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { stalkerCatalogLab: stalkerLab },
                },
                {
                    provide: Store,
                    useValue: { selectSignal: () => playlists },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParamMap: of(params),
                        snapshot: { queryParamMap: params },
                    },
                },
            ],
        });
        const page = TestBed.inject(LibraryPageState);
        await settled();
        return page;
    };

    beforeEach(() => {
        localStorage.clear();
        kept = null;
        generation.set(0);
        playlists.set([]);
        stalkerLab.set(true);
        withholds.set(false);
        catalog = {
            status: signal({ stalkerPlaylistIds: ['portal'] }),
            generation,
            page: jest.fn().mockResolvedValue({ items: [CARD], cursor: 'c' }),
            count: jest.fn().mockResolvedValue(1),
            facets: jest.fn().mockResolvedValue(null),
            keepVisit: (visit: LibraryVisit) => (kept = visit),
            takeVisit: () => {
                const visit = kept;
                kept = null;
                return visit;
            },
        };
    });

    async function leaveWithFilters(): Promise<void> {
        const page = await open();
        page.genre.set('thriller');
        page.years.set({ from: 2020, to: 2029 });
        await settled();
        page.keepVisit(480);
        catalog.page.mockClear();
    }

    it('shows the same cards, filters and place without reading again', async () => {
        await leaveWithFilters();
        const page = await open();

        expect(page.genre()).toBe('thriller');
        expect(page.years()).toEqual({ from: 2020, to: 2029 });
        expect(page.cards()).toEqual([CARD]);
        expect(page.hasMore()).toBe(true);
        expect(page.loading()).toBe(false);
        expect(page.returnTo()).toBe(480);
        expect(catalog.page).not.toHaveBeenCalled();
    });

    it('offers Stalker sources whose catalog copy is finished', async () => {
        playlists.set([
            { _id: 'xtream', title: 'X', serverUrl: 'http://x.example' },
            { _id: 'portal', title: 'P', macAddress: '00:1A:79:00:00:01' },
            { _id: 'uncopied', title: 'U', macAddress: '00:1A:79:00:00:02' },
            { _id: 'm3u', title: 'M' },
        ]);
        const page = await open();
        const ids = () => page.sources().map((source) => source.id);

        expect(ids()).toEqual(['xtream', 'portal']);
        expect(page.filter().excludedPlaylistIds).toEqual([]);
        expect(page.filter().lockedStalkerCategories).toEqual([
            { playlistId: 'portal', type: 'vod', categoryId: '6' },
        ]);

        withholds.set(true);
        expect(page.filter().excludedPlaylistIds).toContain('portal');

        withholds.set(false);
        stalkerLab.set(false);
        expect(ids()).toEqual(['xtream']);
        expect(page.filter().excludedPlaylistIds).toContain('portal');
    });

    it('keeps the filters but reads a list that changed meanwhile', async () => {
        await leaveWithFilters();
        generation.set(1);
        const page = await open();

        expect(page.genre()).toBe('thriller');
        expect(page.returnTo()).toBeNull();
        expect(catalog.page).toHaveBeenCalledTimes(1);
    });

    it('remembers the choices made on the page', async () => {
        playlists.set([
            { _id: 'one', title: 'One', serverUrl: 'http://one.example' },
            { _id: 'two', title: 'Two', serverUrl: 'http://two.example' },
        ]);
        const page = await open();

        page.toggleLanguage('de');
        page.toggleLanguage('en');
        page.toggleLanguage('de');
        expect(page.preferences().languages).toEqual(['en']);
        expect(page.filtered()).toBe(true);

        page.toggleSource(page.sources()[0]);
        expect(page.filter().excludedPlaylistIds).toEqual(['one']);
        page.setAllSources(false);
        expect(page.filter().excludedPlaylistIds).toEqual(['one', 'two']);
        page.setAllSources(true);
        expect(page.filter().excludedPlaylistIds).toEqual([]);

        page.genre.set('drama');
        page.clearFilters();
        expect(page.genre()).toBeNull();
        expect(page.filtered()).toBe(false);
        expect(
            JSON.parse(localStorage.getItem('iptvnator.library') ?? '{}')
                .languages
        ).toEqual([]);
        expect(page.matches('movie')).toBeNull();
    });

    it('appends the next page and stops at the last one', async () => {
        const page = await open();
        catalog.page.mockResolvedValueOnce({
            items: [{ ...CARD, key: '2' }],
            cursor: null,
        });

        await page.loadMore();

        expect(page.cards()).toHaveLength(2);
        expect(page.hasMore()).toBe(false);
        expect(catalog.page).toHaveBeenLastCalledWith(
            page.filter(),
            'new',
            'c'
        );
        await page.loadMore();
        expect(catalog.page).toHaveBeenCalledTimes(2);
    });

    it('marks a next page that failed and keeps the cards', async () => {
        const page = await open();
        catalog.page.mockRejectedValueOnce(new Error('worker gone'));

        await page.loadMore();

        expect(page.appendError()).toBe(true);
        expect(page.appending()).toBe(false);
        expect(page.cards()).toEqual([CARD]);
    });

    it('shows an empty list when the first read fails', async () => {
        catalog.page.mockRejectedValue(new Error('worker gone'));
        const page = await open();

        expect(page.cards()).toEqual([]);
        expect(page.loading()).toBe(false);
        expect(page.hasMore()).toBe(false);
    });
});
