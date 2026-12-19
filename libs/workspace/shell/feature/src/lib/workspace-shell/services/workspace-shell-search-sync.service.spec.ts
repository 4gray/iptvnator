import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationExtras, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of, Subject } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { loadProvidedPortalStores } from './portal-stores/portal-stores.testing';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { WorkspaceStartupPreferencesService } from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { SEARCH_INPUT_DEBOUNCE_MS } from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';

const DOWNLOADS_URL = '/workspace/downloads';

describe('WorkspaceShellSearchSyncService', () => {
    let service: WorkspaceShellSearchSyncService;
    let routeState: WorkspaceShellRouteStateService;
    let events: Subject<NavigationEnd>;
    let searchService: WorkspaceShellSearchService;
    const xtreamCategoryId = signal<number | null>(null);
    const stalkerCategoryId = signal<string | null>(null);
    let trigger: 'imperative' | 'popstate';
    /** Off for the fresh-visit tests, where no portal store is loaded yet. */
    let preloadStores = true;
    let navigationInfo: unknown;
    const currentNavigation = signal<{ extras: NavigationExtras } | null>(null);
    let router: {
        url: string;
        events: Subject<NavigationEnd>;
        navigate: jest.Mock;
        navigateByUrl: jest.Mock;
        parseUrl: jest.Mock;
        currentNavigation: typeof currentNavigation;
        lastSuccessfulNavigation: () => {
            trigger: string;
            extras: NavigationExtras;
        };
    };

    /**
     * Emits the NavigationEnd both shell services listen for. `origin` mirrors
     * `Navigation.trigger`: 'imperative' is the app navigating, 'popstate' is
     * the user moving through browser history.
     */
    function navigateTo(
        url: string,
        origin: 'imperative' | 'popstate' = 'imperative'
    ): void {
        router.url = url;
        currentNavigation.set(null);
        trigger = origin;
        events.next(new NavigationEnd(1, url, url));
    }

    beforeEach(async () => {
        jest.useFakeTimers();
        xtreamCategoryId.set(null);
        stalkerCategoryId.set(null);
        events = new Subject<NavigationEnd>();
        trigger = 'imperative';
        navigationInfo = undefined;
        currentNavigation.set(null);
        router = {
            url: DOWNLOADS_URL,
            events,
            navigate: jest.fn().mockResolvedValue(true),
            navigateByUrl: jest.fn().mockResolvedValue(true),
            currentNavigation,
            lastSuccessfulNavigation: () => ({
                trigger,
                extras: { info: navigationInfo },
            }),
            parseUrl: jest.fn((url: string) => {
                const parsed = new URL(url, 'http://localhost');
                const queryParams: Record<string, string> = {};
                parsed.searchParams.forEach((value, key) => {
                    queryParams[key] = value;
                });
                return { queryParams };
            }),
        };

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellRouteStateService,
                WorkspaceShellSearchSyncService,
                WorkspaceShellSearchService,
                { provide: Router, useValue: router },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: jest.fn().mockReturnValue(signal([])),
                        dispatch: jest.fn(),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: signal(null) },
                },
                {
                    provide: WorkspaceStartupPreferencesService,
                    useValue: {
                        getFirstAvailableWorkspacePath: jest.fn(() => '/'),
                        persistLastRestorablePath: jest.fn(),
                        showDashboard: jest.fn(() => true),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((key: string) => key),
                        onLangChange: of(null),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        isElectron: true,
                        isMacOS: true,
                        supportsDownloads: true,
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        setSearchTerm: jest.fn(),
                        setCategorySearchTerm: jest.fn(),
                        getSelectedCategory: signal(null),
                        selectedCategoryId: xtreamCategoryId,
                        setSelectedCategory: jest.fn((id: number | null) =>
                            xtreamCategoryId.set(id)
                        ),
                        setSelectedItem: jest.fn(),
                    },
                },
                {
                    provide: StalkerStore,
                    useValue: {
                        setSearchPhrase: jest.fn(),
                        getSelectedCategoryLabel: signal({
                            name: '',
                            labelKey: null,
                        }),
                        itvFullListActive: signal(false),
                        selectedCategoryId: stalkerCategoryId,
                        setSelectedCategory: jest.fn((id: string) =>
                            stalkerCategoryId.set(id)
                        ),
                        setPage: jest.fn(),
                        clearSelectedItem: jest.fn(),
                    },
                },
            ],
        });
        if (preloadStores) {
            await loadProvidedPortalStores({ xtream: true, stalker: true });
        }

        routeState = TestBed.inject(WorkspaceShellRouteStateService);
        service = TestBed.inject(WorkspaceShellSearchSyncService);
        searchService = TestBed.inject(WorkspaceShellSearchService);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe.each([
        ['xtreams', 'live'],
        ['xtreams', 'vod'],
        ['xtreams', 'series'],
        ['stalker', 'vod'],
        ['stalker', 'series'],
    ])('clearing a %s %s category scope', (provider, section) => {
        it.each([
            ['', 'neo'],
            ['neo', 'neon'],
            ['neo', ''],
            ['Alpha', 'Alpha '],
            ['', 'Alpha '],
        ])(
            'preserves pending search changes from "%s" to "%s"',
            (previous, pending) => {
                navigateTo(
                    `/workspace/${provider}/pl-1/${section}/7?sort=name&q=${previous}`
                );
                Object.defineProperty(router, 'routerState', {
                    value: {
                        snapshot: {
                            root: {
                                url: [{ path: 'live' }, { path: '7' }],
                                paramMap: {
                                    has: (key: string) => key === 'categoryId',
                                },
                                children: [],
                            },
                        },
                    },
                });
                router.navigate.mockImplementation(
                    (commands: string[], extras: NavigationExtras) => {
                        navigationInfo = extras.info;
                        const nextUrl = new URL(router.url, 'http://localhost');
                        nextUrl.pathname = commands.join('/');
                        if (extras.queryParamsHandling !== 'preserve') {
                            Object.entries(extras.queryParams ?? {}).forEach(
                                ([key, value]) => {
                                    if (value === null) {
                                        nextUrl.searchParams.delete(key);
                                    } else {
                                        nextUrl.searchParams.set(
                                            key,
                                            String(value)
                                        );
                                    }
                                }
                            );
                        }
                        navigateTo(nextUrl.pathname + nextUrl.search);
                        return Promise.resolve(true);
                    }
                );
                xtreamCategoryId.set(7);
                stalkerCategoryId.set('7');
                TestBed.flushEffects();
                router.navigate.mockClear();
                router.navigateByUrl.mockClear();

                service.onSearchInput(pending);
                searchService.clearCategoryScope();

                expect(router.navigate).toHaveBeenCalledWith(
                    ['/workspace', provider, 'pl-1', section],
                    expect.objectContaining({
                        queryParamsHandling: 'merge',
                        queryParams: { q: pending.trim() || null },
                    })
                );
                const query = pending.trim() ? `&q=${pending.trim()}` : '';
                expect(router.url).toBe(
                    `/workspace/${provider}/pl-1/${section}?sort=name${query}`
                );
                expect(service.searchQuery()).toBe(pending);
                expect(service.appliedSearchQuery()).toBe(previous);
                TestBed.flushEffects();
                expect(router.navigateByUrl).not.toHaveBeenCalled();
                jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

                expect(service.searchQuery()).toBe(pending);
                expect(service.appliedSearchQuery()).toBe(pending.trim());
            }
        );
    });

    it.each([false, true])(
        'preserves newer typing while scope navigation is pending (debounce settled: %s)',
        (settled) => {
            navigateTo('/workspace/xtreams/pl-1/vod/7?q=Alpha');
            xtreamCategoryId.set(7);
            TestBed.flushEffects();
            router.navigateByUrl.mockClear();
            service.onSearchInput('Alpha ');
            searchService.clearCategoryScope();
            const extras: NavigationExtras = router.navigate.mock.calls[0][1];
            currentNavigation.set({ extras });

            service.onSearchInput('Alpha Beta');
            if (settled) {
                jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
            }
            TestBed.flushEffects();
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            navigationInfo = extras.info;
            navigateTo('/workspace/xtreams/pl-1/vod?q=Alpha');
            TestBed.flushEffects();
            expect(service.searchQuery()).toBe('Alpha Beta');
            jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
            TestBed.flushEffects();
            expect(service.appliedSearchQuery()).toBe('Alpha Beta');
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/xtreams/pl-1/vod?q=Alpha+Beta',
                { replaceUrl: true }
            );
        }
    );

    it.each(['Alpha', 'Alpha '])(
        'reconciles the URL when typing returns to the applied term: %p',
        (latest) => {
            navigateTo('/workspace/xtreams/pl-1/vod/7?q=Alpha');
            xtreamCategoryId.set(7);
            TestBed.flushEffects();
            router.navigateByUrl.mockClear();
            service.onSearchInput('Beta');
            searchService.clearCategoryScope();
            const extras: NavigationExtras = router.navigate.mock.calls[0][1];
            currentNavigation.set({ extras });
            service.onSearchInput(latest);
            navigationInfo = extras.info;
            navigateTo('/workspace/xtreams/pl-1/vod?q=Beta');
            TestBed.flushEffects();
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
            TestBed.flushEffects();
            expect(service.searchQuery()).toBe(latest);
            expect(service.appliedSearchQuery()).toBe('Alpha');
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/xtreams/pl-1/vod?q=Alpha',
                { replaceUrl: true }
            );
        }
    );

    it.each([
        ['xtreams', 'live', true],
        ['stalker', 'radio', true],
        ['xtreams', 'favorites', false],
        ['stalker', 'search', false],
    ])(
        'allows category clearing on %s %s: %s',
        (provider, section, expected) => {
            navigateTo(`/workspace/${provider}/pl-1/${section}`);
            xtreamCategoryId.set(7);
            stalkerCategoryId.set('7');

            expect(searchService.canClearCategoryScope()).toBe(expected);

            if (!expected) {
                searchService.clearCategoryScope();
                expect(xtreamCategoryId()).toBe(7);
                expect(stalkerCategoryId()).toBe('7');
                expect(router.navigate).not.toHaveBeenCalled();
            }
        }
    );

    it('drops a still-debouncing keystroke when a settings result is opened', () => {
        // Typing one more letter and clicking a visible settings result
        // within the debounce window: applying that keystroke afterwards
        // would start a `q` navigation that supersedes the reveal.
        service.onSearchInput('them');
        TestBed.inject(SettingsSearchService).reveal({
            id: 'theme',
            section: 'general',
            labelKey: 'SETTINGS.THEME',
        });
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('');
    });

    it('waits for its own query navigation instead of starting a duplicate', () => {
        service.onSearchInput('Alpha');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);

        currentNavigation.set({ extras: { replaceUrl: true } });
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);

        navigateTo(`${DOWNLOADS_URL}?q=Alpha`);
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
    });

    it('keeps in-flight typing when the page writes an unrelated query param', () => {
        // The downloads filter chips write `?filter=…` with replaceUrl. Under
        // load that navigation can land after the first keystroke — it must
        // not eat the search term the user is still typing.
        service.onSearchInput('Beta Movie');
        navigateTo(DOWNLOADS_URL);

        expect(service.searchQuery()).toBe('Beta Movie');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta Movie');
        expect(service.searchQuery()).toBe('Beta Movie');

        // The term has to reach the URL — that is what the page reads back.
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            `${DOWNLOADS_URL}?q=Beta+Movie`,
            { replaceUrl: true }
        );
    });

    it('does not roll typing back to the term its own q navigation echoes', () => {
        service.onSearchInput('Beta');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
        expect(service.appliedSearchQuery()).toBe('Beta');

        // The user keeps typing while the applied term reaches the URL.
        service.onSearchInput('Beta Movie');
        navigateTo(`${DOWNLOADS_URL}?q=Beta`);

        expect(service.searchQuery()).toBe('Beta Movie');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta Movie');
    });

    it('clears in-flight typing when the navigation leaves the page', () => {
        service.onSearchInput('Beta Movie');
        navigateTo('/workspace/sources');

        expect(service.searchQuery()).toBe('');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('');
        expect(service.searchQuery()).toBe('');
    });

    it('adopts a same-page q that differs from the applied term', () => {
        // Back/forward and the command palette change `q` in place; that is
        // real search intent and wins over whatever is being typed.
        service.onSearchInput('Beta Movie');
        navigateTo(`${DOWNLOADS_URL}?q=Alpha`);

        expect(service.searchQuery()).toBe('Alpha');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Alpha');
    });

    it('lets browser history win over in-flight typing', () => {
        // Back/forward is authoritative even when the entry restores the term
        // already applied — only app-initiated navigations are treated as
        // echoes worth ignoring.
        service.onSearchInput('Beta');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
        service.onSearchInput('Beta Movie');

        navigateTo(`${DOWNLOADS_URL}?q=Beta`, 'popstate');

        expect(service.searchQuery()).toBe('Beta');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta');
    });

    it('does not let a pending keystroke reapply behind an Enter commit', () => {
        // Enter commits the trimmed term immediately; the debounce still
        // holding the untrimmed keystroke must not overwrite it afterwards.
        service.onSearchInput('Beta Movie ');
        searchService.onSearchEnter('Beta Movie ');

        expect(service.appliedSearchQuery()).toBe('Beta Movie');

        navigateTo(`${DOWNLOADS_URL}?q=Beta+Movie`);
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta Movie');
        expect(service.searchQuery()).toBe('Beta Movie');
    });

    it('keeps a trailing space when its own trimmed q echo lands after the debounce', () => {
        // #1338 residual: type "Bein ", pause past the debounce. The applied
        // term is trimmed, written to the URL as q=Bein, and the router echoes
        // that navigation back with no debounce pending anymore. The echo must
        // not snap the box back to "Bein" — typing on would yield "BeinSports".
        service.onSearchInput('Bein ');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Bein');
        expect(service.searchQuery()).toBe('Bein ');

        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            `${DOWNLOADS_URL}?q=Bein`,
            { replaceUrl: true }
        );

        navigateTo(`${DOWNLOADS_URL}?q=Bein`);

        expect(service.searchQuery()).toBe('Bein ');

        service.onSearchInput('Bein Sports');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Bein Sports');
        expect(service.searchQuery()).toBe('Bein Sports');
    });

    it('still adopts a history entry matching the applied term after typing settles', () => {
        // The echo guard must stay scoped to app-initiated navigations even
        // when no debounce is pending: back/forward re-applies exactly what
        // the entry carries, dropping the uncommitted trailing space.
        service.onSearchInput('Bein ');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        navigateTo(`${DOWNLOADS_URL}?q=Bein`, 'popstate');

        expect(service.searchQuery()).toBe('Bein');
        expect(service.appliedSearchQuery()).toBe('Bein');
    });

    it('adopts an externally crafted q with edge whitespace in trimmed form', () => {
        // A deep link ?q=Bein%20 must not put an untrimmed term into the
        // applied signal: the URL-sync effect rewrites the URL trimmed, and
        // an untrimmed applied term would fail the echo guard's equality
        // check — snapping the box and dispatching the portal search twice.
        navigateTo(`${DOWNLOADS_URL}?q=Bein%20`);

        expect(service.searchQuery()).toBe('Bein');
        expect(service.appliedSearchQuery()).toBe('Bein');

        // The trimmed rewrite's echo is our own navigation — skipped.
        TestBed.flushEffects();
        navigateTo(`${DOWNLOADS_URL}?q=Bein`);

        expect(service.searchQuery()).toBe('Bein');
        expect(service.appliedSearchQuery()).toBe('Bein');
    });

    it('syncs the search box from the url when nothing is being typed', () => {
        navigateTo(`${DOWNLOADS_URL}?q=Gamma`);

        expect(service.searchQuery()).toBe('Gamma');
        expect(service.appliedSearchQuery()).toBe('Gamma');
        expect(routeState.currentUrl()).toBe(`${DOWNLOADS_URL}?q=Gamma`);

        navigateTo('/workspace/settings/general');

        expect(service.searchQuery()).toBe('');
        expect(service.appliedSearchQuery()).toBe('');
    });

    describe('on a fresh portal visit, before its store has loaded', () => {
        beforeAll(() => {
            preloadStores = false;
        });
        afterAll(() => {
            preloadStores = true;
        });

        async function storeLoaded(): Promise<void> {
            TestBed.tick();
            await jest.advanceTimersByTimeAsync(0);
            TestBed.tick();
        }

        it('keeps both stores unloaded on the dashboard', async () => {
            navigateTo('/workspace/dashboard?q=Alpha');
            await storeLoaded();

            const stores = TestBed.inject(WorkspacePortalStoresService);
            expect(stores.xtream()).toBeNull();
            expect(stores.stalker()).toBeNull();
        });

        it('hands the current term to the Xtream store once it loads', async () => {
            const xtream = TestBed.inject(XtreamStore) as unknown as {
                setCategorySearchTerm: jest.Mock;
            };
            navigateTo('/workspace/xtreams/pl-1/vod?q=Alpha');
            expect(
                TestBed.inject(WorkspacePortalStoresService).xtream()
            ).toBeNull();

            await storeLoaded();

            expect(xtream.setCategorySearchTerm).toHaveBeenLastCalledWith(
                'Alpha'
            );
            expect(
                TestBed.inject(WorkspacePortalStoresService).stalker()
            ).toBeNull();
        });

        it('hands the current term to the Stalker store once it loads', async () => {
            const stalker = TestBed.inject(StalkerStore) as unknown as {
                setSearchPhrase: jest.Mock;
            };
            navigateTo('/workspace/stalker/pl-1/vod?q=Beta');

            await storeLoaded();

            expect(stalker.setSearchPhrase).toHaveBeenLastCalledWith('Beta');
            expect(
                TestBed.inject(WorkspacePortalStoresService).xtream()
            ).toBeNull();
        });
    });
});
