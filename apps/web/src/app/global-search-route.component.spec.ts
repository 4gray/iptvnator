import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import { OPEN_STALKER_ITEM_STATE_KEY } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    ParentalLockService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { GlobalSearchRouteComponent } from './global-search-route.component';
import { PwaXtreamGlobalSearchService } from './pwa-xtream-global-search.service';
import { StalkerGlobalSearchService } from './stalker-global-search.service';
import type { StalkerGlobalSearchItem } from './stalker-global-search.types';

describe('GlobalSearchRouteComponent', () => {
    const globalUrl = '/workspace/search?q=Fixture%20comet';
    const filters = signal({ live: true, movie: false, series: true });
    const preview = {
        search: jest.fn(),
        canOpen: jest.fn(),
        groups: signal([]),
    };
    const navigate = jest.fn().mockResolvedValue(true);
    const source = {
        _id: 'portal-a',
        title: 'Fixture portal',
        portalUrl: 'https://portal.example.test/portal.php',
        macAddress: '00:1A:79:00:00:01',
    };
    const xtreamSource = {
        _id: 'xtream-a',
        title: 'Fixture account',
        serverUrl: 'http://provider.example.test',
        username: 'user',
        password: 'secret',
    };
    const xtreamSearch = {
        search: jest.fn().mockResolvedValue(undefined),
        clear: jest.fn(),
        loadWaiting: jest.fn().mockResolvedValue(undefined),
        retry: jest.fn().mockResolvedValue(undefined),
        groups: signal<unknown[]>([]),
        waiting: signal<unknown[]>([]),
    };
    let component: GlobalSearchRouteComponent;

    function create(hasSearchIndex: boolean): void {
        jest.clearAllMocks();
        const queryParamMap = convertToParamMap({ q: 'Fixture comet' });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsXtreamSqliteDataSource: hasSearchIndex,
                    },
                },
                {
                    provide: PwaXtreamGlobalSearchService,
                    useValue: xtreamSearch,
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParamMap: of(queryParamMap),
                        snapshot: { queryParamMap },
                    },
                },
                { provide: Router, useValue: { url: globalUrl, navigate } },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: () => signal([source, xtreamSource]),
                    },
                },
                { provide: XtreamStore, useValue: { searchFilters: filters } },
                {
                    provide: ParentalLockService,
                    useValue: { version: () => 7 },
                },
                { provide: StalkerGlobalSearchService, useValue: preview },
            ],
        });
        component = TestBed.runInInjectionContext(
            () => new GlobalSearchRouteComponent()
        );
    }

    beforeEach(() => create(true));

    it('leaves Xtream sources to the desktop index', () => {
        TestBed.tick();
        expect(xtreamSearch.search).not.toHaveBeenCalled();
        expect(component.waitingXtreamSources()).toBe(0);
    });

    describe('in a browser', () => {
        beforeEach(() => {
            TestBed.resetTestingModule();
            create(false);
        });

        it('searches the Xtream sources with the applied query and filters', () => {
            TestBed.tick();
            expect(xtreamSearch.search).toHaveBeenCalledWith({
                term: 'Fixture comet',
                types: ['live', 'series'],
                excludeHidden: false,
                sources: [xtreamSource],
                lockVersion: 7,
            });
        });

        it('lists an Xtream match as a card that opens its detail page', () => {
            xtreamSearch.groups.set([
                {
                    playlistId: 'xtream-a',
                    playlistName: 'Fixture account',
                    state: 'done',
                    waiting: true,
                    more: false,
                    items: [
                        {
                            xtream_id: 42,
                            title: 'Fixture comet',
                            poster_url: '',
                            category_id: 3,
                            type: 'series',
                        },
                    ],
                },
            ]);
            xtreamSearch.waiting.set([{}]);

            const [card] = component.additionalResults();
            expect(card).toMatchObject({
                id: 'xtream:xtream-a:series:42',
                playlist_id: 'xtream-a',
                playlist_name: 'Fixture account',
                title: 'Fixture comet',
                type: 'series',
            });
            expect(component.waitingXtreamSources()).toBe(1);

            card.open();
            expect(navigate.mock.calls[0][0]).toEqual(
                expect.arrayContaining(['xtreams', 'xtream-a'])
            );
            xtreamSearch.groups.set([]);
            xtreamSearch.waiting.set([]);
        });

        it('hands the download and the retry to the search service', () => {
            component.loadWaitingXtreamSources();
            component.retryXtream('xtream-a');
            expect(xtreamSearch.loadWaiting).toHaveBeenCalledTimes(1);
            expect(xtreamSearch.retry).toHaveBeenCalledWith('xtream-a');
        });
    });

    it('searches Stalker automatically with the applied global query and filters', () => {
        TestBed.tick();
        expect(preview.search).toHaveBeenCalledTimes(1);
        expect(preview.search.mock.calls[0][0]()).toEqual({
            term: 'Fixture comet',
            movies: false,
            excludeHidden: false,
            series: true,
            sources: [source],
            lockVersion: 7,
        });
    });

    it.each(['vod', 'series'] as const)(
        'opens a series through its original %s catalog and keeps the global return URL',
        (origin) => {
            const result: StalkerGlobalSearchItem = {
                key: `portal-a:${origin}:42`,
                playlistId: 'portal-a',
                origin,
                id: '42',
                displayType: 'series',
                item: { movie_id: '42', category_id: '7', is_series: '1' },
            };
            preview.canOpen.mockReturnValue(false);
            component.openStalkerItem(result);
            expect(navigate).not.toHaveBeenCalled();

            preview.canOpen.mockReturnValue(true);
            component.openStalkerItem(result);
            expect(navigate).toHaveBeenCalledWith(
                ['/workspace', 'stalker', 'portal-a', origin, '7'],
                {
                    state: {
                        [OPEN_STALKER_ITEM_STATE_KEY]: {
                            ...result.item,
                            id: '42',
                        },
                        stalkerReturnTo: globalUrl,
                    },
                }
            );
        }
    );
});
