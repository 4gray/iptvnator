import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of } from 'rxjs';
import { ContentType } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { RecentlyAddedComponent } from './recently-added.component';

import { SettingsStore } from '@iptvnator/services';
import { RecentlyAddedLiveEpg } from './recently-added-live-epg';
import { XtreamCatalogSortOverride } from '../xtream-catalog-sort-override';

jest.mock('@iptvnator/portal/shared/ui', () => ({
    ContentCardComponent: class {},
    ContentRailShellComponent: class {},
    LiveChannelCardComponent: class {},
}));
jest.mock('./recently-added-live-epg', () => ({
    RecentlyAddedLiveEpg: class {},
    recentlyAddedStreamId: (item: { xtream_id?: number }) =>
        item.xtream_id ?? null,
}));

interface TestRecentlyAddedItem {
    readonly added?: string;
    readonly category_id: number;
    readonly last_modified?: string;
    readonly poster_url: string;
    readonly title: string;
    readonly xtream_id: number;
}

function toEpochSeconds(iso: string): string {
    return String(Math.floor(Date.parse(iso) / 1000));
}

function createItem(
    index: number,
    overrides: Partial<TestRecentlyAddedItem> = {}
): TestRecentlyAddedItem {
    return {
        added: toEpochSeconds('2026-05-18T00:00:00.000Z'),
        category_id: 10,
        poster_url: '',
        title: `Item ${index}`,
        xtream_id: index,
        ...overrides,
    };
}

class MockXtreamStore {
    readonly liveStreams = signal<TestRecentlyAddedItem[]>([]);
    readonly vodStreams = signal<TestRecentlyAddedItem[]>([]);
    readonly serialStreams = signal<TestRecentlyAddedItem[]>([]);
    readonly getVisibleContentByType = jest.fn(
        () =>
            (type: ContentType): TestRecentlyAddedItem[] => {
                switch (type) {
                    case 'live':
                        return this.liveStreams();
                    case 'vod':
                        return this.vodStreams();
                    case 'series':
                        return this.serialStreams();
                }
            }
    );
    readonly currentPlaylist = signal<{
        id: string;
        updateDate?: number;
        importDate?: string;
    }>({ id: 'playlist-1' });
    readonly isLoadingContent = signal(false);
    readonly isLoadingCategories = signal(false);
    readonly isImporting = signal(false);
    readonly liveCategories = signal([
        { category_id: '10', category_name: 'Newsroom', parent_id: 0 },
    ]);
    readonly setSelectedContentType = jest.fn();
    readonly setContentSortMode = jest.fn();
}

describe('RecentlyAddedComponent', () => {
    let store: MockXtreamStore;
    let dateNowSpy: jest.SpyInstance<number, []>;
    let router: { navigate: jest.Mock };

    beforeEach(() => {
        dateNowSpy = jest
            .spyOn(Date, 'now')
            .mockReturnValue(Date.parse('2026-05-19T00:00:00.000Z'));

        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useClass: MockXtreamStore,
                },
                {
                    provide: Router,
                    useValue: {
                        navigate: jest.fn(),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {},
                },
                {
                    provide: RecentlyAddedLiveEpg,
                    useValue: { setVisible: jest.fn(), enabled: () => true },
                },
                {
                    provide: SettingsStore,
                    useValue: { stripCountryPrefix: signal(false) },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        instant: jest.fn(
                            (key: string, params?: { when?: string }) =>
                                params?.when ? `${key}|${params.when}` : key
                        ),
                        onLangChange: of(null),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
            ],
        });

        store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        router = TestBed.inject(Router) as unknown as { navigate: jest.Mock };
    });

    afterEach(() => {
        dateNowSpy.mockRestore();
    });

    it('shows up to 30 recently added VOD items after filtering invalid provider dates', () => {
        const freshItems = Array.from({ length: 31 }, (_, index) =>
            createItem(index + 1, {
                added: String(
                    Math.floor(
                        (Date.parse('2026-05-18T00:00:00.000Z') -
                            index * 60_000) /
                            1000
                    )
                ),
                title: `Fresh ${index + 1}`,
                xtream_id: index + 1,
            })
        );
        const futureItem = createItem(999, {
            added: toEpochSeconds('2030-01-01T00:00:00.000Z'),
            title: 'Future Provider Item',
            xtream_id: 999,
        });

        store.vodStreams.set([futureItem, ...freshItems]);

        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );
        const titles = component.vod().items.map((item) => item.title);

        expect(titles).toHaveLength(30);
        expect(titles[0]).toBe('Fresh 1');
        expect(titles.at(-1)).toBe('Fresh 30');
        expect(titles).not.toContain('Fresh 31');
        expect(titles).not.toContain('Future Provider Item');
    });

    it('updates all recently added rails when category visibility changes', () => {
        const visibleLive = createItem(1, { title: 'Visible Live' });
        const hiddenLive = createItem(2, {
            category_id: 20,
            title: 'Hidden Live',
        });
        const visibleVod = createItem(3, { title: 'Visible Movie' });
        const hiddenVod = createItem(4, {
            category_id: 20,
            title: 'Hidden Movie',
        });
        const visibleSeries = createItem(5, { title: 'Visible Series' });
        const hiddenSeries = createItem(6, {
            category_id: 20,
            title: 'Hidden Series',
        });
        store.liveStreams.set([hiddenLive, visibleLive]);
        store.vodStreams.set([hiddenVod, visibleVod]);
        store.serialStreams.set([hiddenSeries, visibleSeries]);
        const visibleCategoryIds = signal([10]);
        const visibleContentByType = jest.fn((type: ContentType) => {
            const visible = (items: TestRecentlyAddedItem[]) =>
                items.filter((item) =>
                    visibleCategoryIds().includes(item.category_id)
                );
            switch (type) {
                case 'live':
                    return visible(store.liveStreams());
                case 'vod':
                    return visible(store.vodStreams());
                case 'series':
                    return visible(store.serialStreams());
            }
        });
        store.getVisibleContentByType.mockReturnValue(visibleContentByType);

        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        expect(component.live().items.map((item) => item.title)).toEqual([
            'Visible Live',
        ]);
        expect(component.vod().items.map((item) => item.title)).toEqual([
            'Visible Movie',
        ]);
        expect(component.series().items.map((item) => item.title)).toEqual([
            'Visible Series',
        ]);
        expect(store.getVisibleContentByType).toHaveBeenCalledTimes(1);
        expect(visibleContentByType).toHaveBeenCalledWith('live');
        expect(visibleContentByType).toHaveBeenCalledWith('vod');
        expect(visibleContentByType).toHaveBeenCalledWith('series');

        visibleCategoryIds.set([]);
        expect(component.live().items).toEqual([]);
        expect(component.vod().items).toEqual([]);
        expect(component.series().items).toEqual([]);

        visibleCategoryIds.set([10]);
        expect(component.live().items).toEqual([visibleLive]);
        expect(component.vod().items).toEqual([visibleVod]);
        expect(component.series().items).toEqual([visibleSeries]);
    });

    it('filters invalid provider dates before slicing small VOD rails', () => {
        const futureItem = createItem(999, {
            added: toEpochSeconds('2030-01-01T00:00:00.000Z'),
            title: 'Future Provider Item',
            xtream_id: 999,
        });

        store.vodStreams.set([
            futureItem,
            createItem(1, { title: 'Fresh 1', xtream_id: 1 }),
            createItem(2, { title: 'Fresh 2', xtream_id: 2 }),
        ]);

        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );
        const titles = component.vod().items.map((item) => item.title);

        expect(titles).toEqual(['Fresh 1', 'Fresh 2']);
    });

    it('labels cards with the day they arrived, not the minute', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        expect(
            component.cardLabel(
                createItem(1, {
                    added: toEpochSeconds('2026-05-18T12:00:00.000Z'),
                }),
                'vod'
            )
        ).toBe('Yesterday');
        expect(
            component.channelNote(
                createItem(2, {
                    added: toEpochSeconds('2026-05-19T00:00:00.000Z'),
                })
            )
        ).toBe('Today');
    });

    it('tells new episodes apart from a new series', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        expect(
            component.cardLabel(
                createItem(1, {
                    added: toEpochSeconds('2026-04-01T00:00:00.000Z'),
                    last_modified: toEpochSeconds('2026-05-18T12:00:00.000Z'),
                }),
                'series'
            )
        ).toBe('PORTALS.RECENTLY_ADDED_PAGE.NEW_EPISODES|yesterday');
        expect(
            component.cardLabel(
                createItem(2, {
                    added: toEpochSeconds('2026-05-18T12:00:00.000Z'),
                    last_modified: toEpochSeconds('2026-05-18T12:00:00.000Z'),
                }),
                'series'
            )
        ).toBe('PORTALS.RECENTLY_ADDED_PAGE.NEW_SERIES|yesterday');
    });

    it('counts what arrived in 30 days rather than the rail length', () => {
        store.vodStreams.set([
            createItem(1),
            createItem(2, {
                added: toEpochSeconds('2026-01-01T00:00:00.000Z'),
            }),
        ]);
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        expect(component.vod().items).toHaveLength(2);
        expect(component.vod().recentCount).toBe(1);
    });

    it('opens "browse all" with the newest first', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        component.browseNewest();

        // Asked of the catalog's next entry, not saved as the user's order.
        expect(TestBed.inject(XtreamCatalogSortOverride).consume()).toBe(
            'date-desc'
        );
        expect(store.setContentSortMode).not.toHaveBeenCalled();
    });

    it('names the category of a channel without a guide', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        expect(component.categoryName(createItem(1))).toBe('Newsroom');
        expect(
            component.categoryName(createItem(2, { category_id: 99 }))
        ).toBeNull();
    });

    it('opens live channel cards with auto-open playback state', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );
        const item = createItem(101, {
            category_id: 7,
            poster_url: 'live-news.png',
            title: 'Live News',
        });

        expect(component.channelLink(item)).toEqual(['..', 'live', 7]);
        expect(component.channelState(item)).toEqual({
            openXtreamLiveItemId: 101,
            openXtreamLiveTitle: 'Live News',
            openXtreamLivePoster: 'live-news.png',
        });
    });

    it('opens a movie at its detail route', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        component.openItem(createItem(5, { category_id: 3 }), 'vod');

        expect(store.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(router.navigate).toHaveBeenCalledWith(['..', 'vod', 3, 5], {
            relativeTo: TestBed.inject(ActivatedRoute),
        });
    });

    it('shows skeletons while loading and an empty state once settled', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        store.isLoadingContent.set(true);
        expect(component.isLoading()).toBe(true);
        expect(component.isEmpty()).toBe(false);

        store.isLoadingContent.set(false);
        expect(component.isLoading()).toBe(false);
        expect(component.isEmpty()).toBe(true);

        store.vodStreams.set([createItem(1)]);
        expect(component.isEmpty()).toBe(false);
        expect(component.vodSeeAllLink()).toEqual([
            '/workspace',
            'xtreams',
            'playlist-1',
            'vod',
        ]);
    });

    it('says when the catalog was last updated under the title', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );
        expect(component.subtitle()).toBe(
            'PORTALS.RECENTLY_ADDED_PAGE.SUBTITLE'
        );

        store.currentPlaylist.set({
            id: 'playlist-1',
            importDate: '2026-05-18T20:15:00.000Z',
        });
        expect(component.subtitle()).toMatch(
            /^PORTALS\.RECENTLY_ADDED_PAGE\.SUBTITLE · PORTALS\.RECENTLY_ADDED_PAGE\.UPDATED_(TODAY|YESTERDAY)$/
        );
    });

    it('notes a channel only while its arrival is news', () => {
        const component = TestBed.runInInjectionContext(
            () => new RecentlyAddedComponent()
        );

        expect(component.channelNote(createItem(1))).toBe('Yesterday');
        expect(
            component.channelNote(
                createItem(2, { added: toEpochSeconds('2026-04-01T00:00:00Z') })
            )
        ).toBe('');
        expect(component.channelName(createItem(3))).toBe('Item 3');
    });

    it('asks the guide for the channels when cards cannot be observed', () => {
        const liveEpg = TestBed.inject(RecentlyAddedLiveEpg) as unknown as {
            setVisible: jest.Mock;
        };
        store.liveStreams.set([createItem(1), createItem(2)]);
        TestBed.runInInjectionContext(() => new RecentlyAddedComponent());

        TestBed.tick();

        expect(liveEpg.setVisible).toHaveBeenLastCalledWith([
            expect.objectContaining({ xtream_id: 1 }),
            expect.objectContaining({ xtream_id: 2 }),
        ]);
    });

    it('asks the guide only for the channel cards on screen', () => {
        let report: (entries: unknown[]) => void = () => undefined;
        const disconnect = jest.fn();
        const original = (globalThis as { IntersectionObserver?: unknown })
            .IntersectionObserver;
        (
            globalThis as { IntersectionObserver?: unknown }
        ).IntersectionObserver = class {
            constructor(callback: (entries: unknown[]) => void) {
                report = callback;
            }
            observe = jest.fn();
            disconnect = disconnect;
        };
        try {
            const liveEpg = TestBed.inject(RecentlyAddedLiveEpg) as unknown as {
                setVisible: jest.Mock;
            };
            store.liveStreams.set([createItem(1), createItem(2)]);
            TestBed.runInInjectionContext(() => new RecentlyAddedComponent());
            TestBed.tick();

            const card = (id: number) => ({
                dataset: { streamId: String(id) },
            });
            report([
                { target: card(2), isIntersecting: true },
                { target: card(1), isIntersecting: false },
            ]);

            expect(liveEpg.setVisible).toHaveBeenLastCalledWith([
                expect.objectContaining({ xtream_id: 2 }),
            ]);
            expect(disconnect).toHaveBeenCalled();
        } finally {
            (
                globalThis as { IntersectionObserver?: unknown }
            ).IntersectionObserver = original;
        }
    });
});
