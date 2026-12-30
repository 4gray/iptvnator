import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import type {
    LibraryCard,
    LibraryCopy,
    LibraryFacets,
    LibrarySyncStatus,
} from '@iptvnator/shared/interfaces';
import { LibraryCatalogService } from '@iptvnator/workspace/dashboard/data-access';
import { LibraryComponent } from './library.component';
import { LibraryPageState } from './library-page.state';

const card = (over: Partial<LibraryCard> = {}): LibraryCard => ({
    key: '1',
    kind: 'movie',
    title: 'Synthetic Signal',
    year: 2025,
    posterUrl: 'http://localhost/poster.png',
    rating: 7,
    languages: ['de', 'en', 'fr', 'es'],
    quality: '4K',
    copies: 3,
    sources: 2,
    playlistId: 'one',
    xtreamId: 11,
    ...over,
});

const copy = (over: Partial<LibraryCopy> = {}): LibraryCopy => ({
    playlistId: 'one',
    playlistName: 'Source one',
    xtreamId: 11,
    categoryId: 4,
    rawTitle: 'DE - Synthetic Signal',
    language: 'de',
    subtitles: null,
    quality: null,
    ...over,
});

describe('LibraryComponent', () => {
    const status = signal<LibrarySyncStatus | null>(null);
    const syncing = signal(false);
    const sources = signal<{ id: string; on: boolean }[]>([]);
    const facets = signal<LibraryFacets | null>(null);
    const cards = signal<LibraryCard[]>([]);
    const preferences = signal({
        kind: 'movie',
        sort: 'new',
        languages: [] as string[],
        quality: null,
        sources: {},
    });
    let catalog: {
        isAvailable: boolean;
        status: typeof status;
        syncing: typeof syncing;
        sync: jest.Mock;
        copies: jest.Mock;
        stalkerItem: jest.Mock;
    };
    let page: Record<string, unknown> & {
        update: jest.Mock;
        keepVisit: jest.Mock;
    };
    let router: { navigate: jest.Mock; url: string };
    let dialog: { open: jest.Mock };

    const create = () => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                { provide: LibraryCatalogService, useValue: catalog },
                {
                    provide: SourceChoiceService,
                    useValue: { rankOf: () => () => ({ reachable: true }) },
                },
                { provide: MatDialog, useValue: dialog },
                { provide: Router, useValue: router },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        currentLang: 'en',
                        instant: (key: string, params?: object) =>
                            params ? `${key}:${JSON.stringify(params)}` : key,
                    },
                },
            ],
        });
        TestBed.overrideComponent(LibraryComponent, {
            set: {
                template: '',
                imports: [],
                providers: [{ provide: LibraryPageState, useValue: page }],
            },
        });
        const fixture = TestBed.createComponent(LibraryComponent);
        fixture.detectChanges();
        return fixture.componentInstance;
    };

    beforeEach(() => {
        status.set(null);
        syncing.set(false);
        sources.set([]);
        facets.set(null);
        cards.set([]);
        preferences.update((value) => ({ ...value, languages: [] }));
        catalog = {
            isAvailable: true,
            status,
            syncing,
            sync: jest.fn().mockResolvedValue(undefined),
            copies: jest.fn().mockResolvedValue([]),
            stalkerItem: jest.fn().mockResolvedValue(null),
        };
        page = {
            preferences,
            sources,
            facets,
            cards,
            filter: () => ({ kind: 'movie' }),
            genre: signal<string | null>('drama'),
            returnTo: signal<number | null>(null),
            portalUrls: () => new Map([['portal', 'http://localhost:3210/c/']]),
            update: jest.fn(),
            keepVisit: jest.fn(),
        };
        router = {
            navigate: jest.fn().mockResolvedValue(true),
            url: '/workspace/library',
        };
        dialog = { open: jest.fn() };
    });

    it('starts a check of the index and can repeat it', () => {
        const component = create();
        component.refresh();
        expect(catalog.sync).toHaveBeenCalledTimes(2);
    });

    it('tells the states of the page apart', () => {
        catalog.isAvailable = false;
        expect(create().state()).toBe('unavailable');

        catalog.isAvailable = true;
        const component = create();
        expect(component.state()).toBe('no-sources');
        syncing.set(true);
        expect(component.state()).toBe('building');

        sources.set([
            { id: 'one', on: true },
            { id: 'two', on: false },
        ]);
        status.set({
            ready: false,
            sources: 4,
            checkedSources: 1,
        } as LibrarySyncStatus);
        expect(component.state()).toBe('building');
        expect(component.buildProgress()).toBe(25);
        expect(component.sourcesOn()).toBe(1);
        expect(component.allSourcesOn()).toBe(false);

        status.set({ ready: true } as LibrarySyncStatus);
        expect(component.state()).toBe('ready');
        expect(component.buildProgress()).toBe(0);
    });

    it('shows the chosen languages first and folds the rest into More', () => {
        facets.set({
            languages: ['en', 'de', 'fr', 'es', 'it', 'pl', 'tr'].map(
                (key, index) => ({ key, count: 70 - index })
            ),
            genres: [{ key: 'drama', count: 3 }],
        } as unknown as LibraryFacets);
        preferences.update((value) => ({ ...value, languages: ['tr'] }));
        const component = create();

        const { chips, more } = component.languageChips();

        expect(chips.map((chip) => chip.code)).toEqual([
            'tr',
            'en',
            'de',
            'fr',
            'es',
        ]);
        expect(chips[0]).toEqual({
            code: 'tr',
            name: 'Turkish',
            count: 64,
            on: true,
        });
        expect(more.map((chip) => chip.code)).toEqual(['it', 'pl']);
        expect(component.genres()).toHaveLength(1);
    });

    it('builds the grid items with a caption of what the copies offer', () => {
        cards.set([
            card(),
            card({
                key: '2',
                languages: [],
                quality: null,
                sources: 1,
                posterUrl: 'posters/2.png',
                posterPlaylistId: 'portal',
            }),
        ]);
        const component = create();

        const [first, second] = component.items();

        expect(first.caption).toBe('German, English +2');
        expect(first.captionHint).toBe('German, English, French, Spanish');
        expect(first.versionFormats).toEqual([
            '4K',
            'LIBRARY.CARD_SOURCES:{"count":2}',
        ]);
        expect(first.poster_url).toBe('http://localhost/poster.png');
        expect(second.caption).toBe('');
        expect(second.versionFormats).toEqual([]);
        expect(second.poster_url).toContain('localhost:3210');
    });

    it('labels the spans of the Year menu', () => {
        const component = create();

        expect(component.yearLabel(null)).toBe('LIBRARY.ANY_YEAR');
        expect(component.yearLabel({ from: 1990, to: 1999 })).toBe('1990–1999');
        expect(component.yearLabel({ from: 2025, to: null })).toBe(
            'LIBRARY.YEAR_FROM:{"year":2025}'
        );
        expect(component.yearLabel({ from: null, to: 1979 })).toBe(
            'LIBRARY.YEAR_UNTIL:{"year":1979}'
        );
        expect(component.yearSpans.at(-1)).toEqual({ from: null, to: 1979 });
    });

    it('clears the genre when the kind changes', () => {
        const component = create();

        component.setKind('series');

        expect((page['genre'] as () => unknown)()).toBeNull();
        expect(page.update).toHaveBeenCalledWith({ kind: 'series' });
    });

    it('opens the only copy in its source, marked as coming from the Library', async () => {
        catalog.copies.mockResolvedValue([copy({ playlistId: 'two' })]);
        const component = create();

        await component.open({ card: card() });

        expect(page.keepVisit).toHaveBeenCalledWith(0);
        expect(dialog.open).not.toHaveBeenCalled();
        const [link, extras] = router.navigate.mock.calls[0];
        expect(link.join('/')).toContain('two');
        expect(extras).toEqual({ queryParams: { from: 'library' } });
    });

    it('lists several copies and opens the chosen one', async () => {
        const second = copy({ playlistId: 'two', playlistName: 'Source two' });
        catalog.copies.mockResolvedValue([copy(), second]);
        dialog.open.mockReturnValue({ afterClosed: () => of(second) });
        const component = create();

        await component.open({ card: card() });

        const { data } = dialog.open.mock.calls[0][1];
        expect(data.title).toBe('Synthetic Signal');
        expect(data.copies).toHaveLength(2);
        expect(data.languageName('de')).toBe('German');
        expect(router.navigate.mock.calls[0][0].join('/')).toContain('two');
    });

    it('stays on the page when the list of copies is dismissed', async () => {
        catalog.copies.mockResolvedValue([copy(), copy({ playlistId: 'two' })]);
        dialog.open.mockReturnValue({ afterClosed: () => of(undefined) });
        const component = create();

        await component.open({ card: card() });
        await component.open({});

        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('goes nowhere for a Stalker card whose copies are gone', async () => {
        const component = create();

        await component.open({ card: card({ xtreamId: 0 }) });

        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('opens a Stalker copy from its saved row', async () => {
        catalog.copies.mockResolvedValue([
            copy({
                playlistId: 'portal',
                xtreamId: 0,
                stalker: { section: 'vod', providerId: '7', categoryId: '3' },
            }),
        ]);
        catalog.stalkerItem.mockResolvedValue({ id: '7', name: 'Synthetic' });
        const component = create();

        await component.open({ card: card({ xtreamId: 0 }) });
        await Promise.resolve();
        await Promise.resolve();

        expect(catalog.stalkerItem).toHaveBeenCalledWith('portal', 'vod', '7');
        const [link, extras] = router.navigate.mock.calls[0];
        expect(link.join('/')).toContain('portal');
        expect(extras.queryParams.from).toBe('library');
    });
});
