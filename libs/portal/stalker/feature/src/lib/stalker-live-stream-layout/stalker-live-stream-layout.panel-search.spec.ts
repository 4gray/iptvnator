import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { computed, signal, type TemplateRef } from '@angular/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    LiveLayoutSidebarStateService,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import { type StalkerCategoryLabel } from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { ElectronStreamHeadersService } from '@iptvnator/ui/playback';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';

const FILL_CHECK_DELAY_MS = 100;

/**
 * Focused spec for the fullscreen panel's title and its search on a paged
 * portal — kept separate from the main layout spec, which sits at the
 * max-lines budget.
 */
describe('StalkerLiveStreamLayoutComponent fullscreen panel search', () => {
    let fixture: ComponentFixture<StalkerLiveStreamLayoutComponent>;
    let component: StalkerLiveStreamLayoutComponent;
    const channels = [
        {
            id: 'channel-one',
            cmd: 'ffrt4://itv/channel-one',
            name: 'One',
            o_name: 'One',
            logo: 'one.png',
        },
        {
            id: 'channel-two',
            cmd: 'ffrt4://itv/channel-two',
            name: 'Two',
            o_name: 'Two',
            logo: 'two.png',
        },
    ];
    const hasMoreChannels = signal(false);
    const page = signal(0);
    const channelVisibility = { hideChannel: jest.fn() };
    const itvChannels = signal(channels);
    const hiddenIds = signal<string[]>([]);
    const searchPhrase = signal('');
    const itvFullListActive = signal(false);
    const itvSelectedCategoryFromCache = signal(false);
    const store = {
        getSelectedCategoryLabel: signal<StalkerCategoryLabel>({
            name: 'All',
            labelKey: null,
        }),
        currentPlaylist: signal({ _id: 'playlist-one', title: 'Portal One' }),
        selectedContentType: signal<'itv' | 'radio'>('itv'),
        selectedCategoryId: signal<string | null>('all'),
        selectedItvId: signal<string | undefined>(undefined),
        selectedItem: signal(null),
        itvChannels,
        visibleItvChannels: computed(() =>
            itvChannels().filter(({ id }) => !hiddenIds().includes(id))
        ),
        radioChannels: signal<typeof channels>([]),
        searchPhrase,
        hasMoreChannels,
        page,
        // A legacy paged portal by default: no full-list cache in memory.
        itvFullListActive,
        itvSelectedCategoryFromCache,
        itvFullListLoading: signal(false),
        itvFullListProgress: signal(null),
        itvFullChannelList: signal<typeof channels>([]),
        isPaginatedContentLoading: signal(false),
        selectedItvEpgPrograms: signal([]),
        bulkItvEpgByChannel: signal({}),
        isLoadingBulkItvEpg: signal(false),
        setItvChannels: jest.fn(),
        setRadioChannels: jest.fn(),
        setPage: jest.fn(),
        preloadItvChannels: jest.fn(),
        applyMappedItvEpg: jest.fn(),
        clearBulkItvEpgCache: jest.fn(),
        ensureBulkItvEpg: jest.fn(),
        fetchChannelEpg: jest.fn(),
        resolveItvPlayback: jest.fn(),
        resolveRadioPlayback: jest.fn(),
        addToFavorites: jest.fn(),
        removeFromFavorites: jest.fn(),
        setSelectedItem: jest.fn(),
    };

    const settle = () => jest.advanceTimersByTimeAsync(FILL_CHECK_DELAY_MS);

    beforeEach(async () => {
        hasMoreChannels.set(false);
        page.set(0);
        itvChannels.set(channels);
        hiddenIds.set([]);
        searchPhrase.set('');
        itvFullListActive.set(false);
        itvSelectedCategoryFromCache.set(false);
        store.selectedCategoryId.set('all');
        store.getSelectedCategoryLabel.set({ name: 'All', labelKey: null });
        store.selectedContentType.set('itv');
        store.radioChannels.set([]);
        store.itvFullChannelList.set([]);
        store.itvFullListLoading.set(false);
        store.setPage.mockClear();
        await TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot(),
                StalkerLiveStreamLayoutComponent,
            ],
            providers: [
                {
                    provide: ChannelVisibilityService,
                    useValue: channelVisibility,
                },
                { provide: StalkerStore, useValue: store },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsProviderEpg: false,
                        isElectron: false,
                        supportsEpgMapping: false,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: () => of([]) },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: signal(false),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: () => true,
                        openResolvedPlayback: jest.fn(),
                    },
                },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: { apply: jest.fn(), clear: jest.fn() },
                },
                {
                    provide: LiveLayoutSidebarStateService,
                    useValue: {
                        isCollapsedFor: () => signal(false),
                        areCategoriesHiddenFor: () => signal(false),
                        stateOf: () => signal('expanded'),
                        toggle: jest.fn(),
                    },
                },
                { provide: EpgRuntimeBridgeService, useValue: {} },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: LazySnackBar,
                    useValue: { open: jest.fn().mockResolvedValue(null) },
                },
            ],
        }).compileComponents();

        jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        // Let the initial fill check (no more pages yet) come and go.
        await settle();
        store.setPage.mockClear();
    });

    afterEach(() => {
        fixture.destroy();
        jest.useRealTimers();
    });

    it('searches the complete selected category in both independent fields', () => {
        const category = Array.from({ length: 250 }, (_, index) => ({
            ...channels[0],
            id: `selected-${index}`,
            name: `Shared ${index}`,
            o_name: `Shared ${index}`,
        }));
        const foreign = {
            ...channels[0],
            id: 'foreign',
            name: 'Shared foreign',
            o_name: 'Shared foreign',
        };
        itvFullListActive.set(true);
        itvSelectedCategoryFromCache.set(true);
        itvChannels.set(category);
        store.itvFullChannelList.set([...category, foreign]);
        searchPhrase.set('shared');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual(category);
        expect(component.visibleChannels()).toHaveLength(100);
        const panelTerm = signal('shared 249');
        expect(component.channelsForList(panelTerm)).toEqual([category[249]]);
        expect(searchPhrase()).toBe('shared');
        searchPhrase.set('shared 248');
        expect(component.filteredChannels()).toEqual([category[248]]);
        expect(component.channelsForList(panelTerm)).toEqual([category[249]]);

        store.selectedCategoryId.set('next');
        itvChannels.set([foreign]);
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([]);
        expect(component.channelsForList(panelTerm)).toEqual([]);
        searchPhrase.set('');
        panelTerm.set('');
        expect(component.channelsForList()).toEqual([foreign]);
        expect(component.channelsForList(panelTerm)).toEqual([foreign]);
        expect(store.resolveItvPlayback).not.toHaveBeenCalled();

        store.selectedCategoryId.set(null);
        searchPhrase.set('shared');
        panelTerm.set('shared');
        fixture.detectChanges();
        expect(component.filteredChannels()).toHaveLength(251);
        expect(component.channelsForList(panelTerm)).toHaveLength(100);
    });

    it('sorts a cached category by name and keeps a paged one in portal order', () => {
        const names = () => component.filteredChannels().map((c) => c.name);
        try {
            itvSelectedCategoryFromCache.set(true);
            component.setChannelSortMode('name-desc');
            expect(names()).toEqual(['Two', 'One']);
            // The fullscreen panel and remote navigation share the order.
            expect(
                component.channelsForList(signal('')).map((c) => c.name)
            ).toEqual(['Two', 'One']);
            expect(component.navigation.channels().map((c) => c.name)).toEqual([
                'Two',
                'One',
            ]);
            expect(localStorage.getItem('stalker-live-channel-sort-mode')).toBe(
                'name-desc'
            );

            // Paged rows would reshuffle on every append, so they stay put.
            itvSelectedCategoryFromCache.set(false);
            expect(names()).toEqual(['One', 'Two']);
        } finally {
            component.setChannelSortMode('server');
            localStorage.removeItem('stalker-live-channel-sort-mode');
        }
    });

    it('searches paged All Items while the full cache is still loading', () => {
        store.selectedCategoryId.set('*');
        store.itvFullListLoading.set(true);
        searchPhrase.set('one');
        fixture.detectChanges();
        expect(component.showItvAllItems()).toBe(false);
        expect(component.filteredChannels()).toEqual([channels[0]]);
        expect(component.channelsForList(signal('two'))).toEqual([channels[1]]);
    });

    it('does not relabel retained category rows as the initial All Items grid', () => {
        // No selected category has no provider-page request. The unselected
        // grid waits for the public cache, even if a prior category's rows
        // are still present before the store's reset effect settles.
        store.selectedCategoryId.set(null);
        store.itvFullListLoading.set(true);
        searchPhrase.set('one');
        fixture.detectChanges();
        expect(component.showItvAllItems()).toBe(true);
        expect(component.filteredChannels()).toEqual([]);
        expect(component.channelsForList(signal('two'))).toEqual([]);
        store.itvFullChannelList.set(channels);
        expect(component.filteredChannels()).toEqual([channels[0]]);
        expect(component.channelsForList(signal('two'))).toEqual([channels[1]]);
    });

    it('does not search the ITV cache after switching to radio', () => {
        itvFullListActive.set(true);
        store.itvFullChannelList.set(channels);
        store.selectedContentType.set('radio');
        store.radioChannels.set([channels[1]]);
        searchPhrase.set('one');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([]);
        searchPhrase.set('two');
        expect(component.filteredChannels()).toEqual([channels[1]]);
    });

    it('keeps requesting pages while an empty panel search cannot scroll', async () => {
        // A term with no match on the loaded page renders nothing the user
        // could scroll, yet later pages may hold the channel — so the empty
        // result itself must reach provider pagination.
        hasMoreChannels.set(true);

        expect(component.channelsForList(signal('zzz-nomatch'))).toEqual([]);
        await settle();

        expect(store.setPage).toHaveBeenCalledWith(1);
    });

    it('stops at the last page', async () => {
        hasMoreChannels.set(false);

        expect(component.channelsForList(signal('zzz-nomatch'))).toEqual([]);
        await settle();

        expect(store.setPage).not.toHaveBeenCalled();
    });

    it('ends the in-flight state when a page lands that the sidebar search hides', async () => {
        // The panel's search asked for the page; the sidebar's own term
        // matches none of it, so the sidebar shows no row — that must not
        // leave the request flagged as still in flight, or the panel could
        // never ask for the page after it.
        hasMoreChannels.set(true);
        searchPhrase.set('sidebar-term-matching-nothing');
        fixture.detectChanges();
        expect(component.visibleChannels()).toEqual([]);

        component.loadMore();
        expect(store.setPage).toHaveBeenCalledWith(1);
        expect(component.isLoadingMore()).toBe(true);

        page.set(1);
        itvChannels.set([
            ...channels,
            {
                id: 'channel-three',
                cmd: 'ffrt4://itv/channel-three',
                name: 'Three',
                o_name: 'Three',
                logo: 'three.png',
            },
        ]);
        fixture.detectChanges();

        expect(component.isLoadingMore()).toBe(false);
    });

    it('loads on past pages that hold only hidden channels', async () => {
        hasMoreChannels.set(true);
        hiddenIds.set(channels.map(({ id }) => id));
        fixture.detectChanges();
        expect(component.visibleChannels()).toEqual([]);
        await settle();
        expect(store.setPage).toHaveBeenLastCalledWith(1);
        expect(component.isLoadingMore()).toBe(true);

        const third = { ...channels[0], id: 'channel-three', name: 'Three' };
        hiddenIds.update((ids) => [...ids, third.id]);
        page.set(1);
        itvChannels.set([...channels, third]);
        fixture.detectChanges();
        await settle();
        expect(store.setPage).toHaveBeenLastCalledWith(2);
    });

    it('shows the whole category under a blank panel search, whatever the sidebar searches', () => {
        // The sidebar's term narrows the sidebar; the panel's empty field
        // must not inherit it, or the panel shows an unexplained subset (or
        // an empty state) under an empty search box.
        searchPhrase.set('one');
        fixture.detectChanges();
        expect(component.visibleChannels().map((c) => c.id)).toEqual([
            'channel-one',
        ]);

        const blank = signal('');
        expect(component.hasSearchTerm(blank)).toBe(false);
        expect(component.channelsForList(blank).map((c) => c.id)).toEqual([
            'channel-one',
            'channel-two',
        ]);
        // The sidebar copy (no panel signal) keeps its own search.
        expect(component.hasSearchTerm()).toBe(true);
        expect(component.channelsForList().map((c) => c.id)).toEqual([
            'channel-one',
        ]);
    });

    it('grows the blank panel against the category, not the sidebar search', () => {
        // Cached full-list category of 150 rows, sidebar narrowed to one:
        // `hasMoreItems` says the sidebar is complete, yet the blank panel is
        // showing the first 100 of 150 and must still be able to reach the rest.
        itvFullListActive.set(true);
        itvSelectedCategoryFromCache.set(true);
        itvChannels.set(
            Array.from({ length: 150 }, (_, index) => ({
                id: `channel-${index}`,
                cmd: `ffrt4://itv/channel-${index}`,
                name: index === 7 ? 'Needle' : `Channel ${index}`,
                o_name: `Channel ${index}`,
                logo: '',
            }))
        );
        searchPhrase.set('needle');
        fixture.detectChanges();

        const blank = signal('');
        expect(component.visibleChannels()).toHaveLength(1);
        expect(component.hasMoreItems()).toBe(false);
        expect(component.channelsForList(blank)).toHaveLength(100);
        expect(component.panelIdleHasMore()).toBe(true);

        component.loadMoreForPanel();
        expect(component.channelsForList(blank)).toHaveLength(150);
        expect(component.panelIdleHasMore()).toBe(false);
        // The sidebar copy is untouched by the panel's growth.
        expect(component.visibleChannels()).toHaveLength(1);
    });

    it('windows the full cache under a blank panel search when All Items has no category', () => {
        const fullList = Array.from({ length: 250 }, (_, index) => ({
            ...channels[0],
            id: `full-${index}`,
            name: `Full channel ${index}`,
        }));
        store.selectedCategoryId.set(null);
        itvFullListActive.set(true);
        store.itvFullChannelList.set(fullList);
        itvChannels.set([]);
        searchPhrase.set('sidebar-no-match');

        const blank = signal('');
        expect(component.channelsForList(blank)).toEqual(
            fullList.slice(0, 100)
        );
        expect(component.panelIdleHasMore()).toBe(true);
        component.loadMoreForPanel();
        expect(component.channelsForList(blank)).toEqual(
            fullList.slice(0, 200)
        );
        component.loadMoreForPanel();
        expect(component.channelsForList(blank)).toEqual(fullList);
        expect(component.panelIdleHasMore()).toBe(false);
        component.loadMoreForPanel();
        expect(store.setPage).not.toHaveBeenCalled();

        store.selectedCategoryId.set('chosen-category');
        itvSelectedCategoryFromCache.set(true);
        itvChannels.set(channels);
        expect(component.channelsForList(blank)).toEqual(channels);
    });

    it('offers to clear a search that matched nothing instead of asking for a channel', () => {
        const state = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="live-search-no-matches"]'
            ) as HTMLElement | null;
        fixture.detectChanges();
        expect(state()).toBeNull();

        searchPhrase.set('xyzzy');
        // Rows still arriving (an uncached category): not an empty search yet.
        store.isPaginatedContentLoading.set(true);
        fixture.detectChanges();
        expect(state()).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-channel-list-skeleton')
        ).not.toBeNull();

        store.isPaginatedContentLoading.set(false);
        fixture.detectChanges();
        expect(component.visibleChannels()).toHaveLength(0);
        expect(state()?.textContent).toContain('CHANNELS.NO_MATCHES_FOR');
        // The only empty state on screen: the content area stays quiet.
        expect(
            fixture.nativeElement.querySelectorAll('app-portal-empty-state')
        ).toHaveLength(1);
        expect(
            fixture.nativeElement.querySelector('app-standby-panel')
        ).toBeNull();

        const navigate = jest.fn();
        (component as unknown as { router: unknown }).router = { navigate };
        state()?.querySelector('button')?.click();
        expect(navigate).toHaveBeenCalledWith([], {
            queryParams: { q: null },
            queryParamsHandling: 'merge',
        });

        searchPhrase.set('');
        fixture.detectChanges();
        expect(state()).toBeNull();
    });

    it('keeps the fullscreen panel rows while the sidebar search waits for a page', () => {
        // The panel's own field is blank: it shows the category, whatever the
        // sidebar's search is doing with the same page request.
        fixture.detectChanges();
        const template = (
            component as unknown as {
                fullscreenChannelPanelTemplate: () => TemplateRef<unknown>;
            }
        ).fullscreenChannelPanelTemplate();
        const panel = template.createEmbeddedView({ searchTerm: signal('') });
        const root = panel.rootNodes[0] as HTMLElement;
        searchPhrase.set('xyzzy');
        store.isPaginatedContentLoading.set(true);
        fixture.detectChanges();
        panel.detectChanges();

        expect(component.isSearchResultPending()).toBe(true);
        expect(root.querySelector('app-channel-list-skeleton')).toBeNull();
        expect(root.querySelectorAll('app-channel-list-item')).toHaveLength(
            channels.length
        );
        panel.destroy();
        store.isPaginatedContentLoading.set(false);
    });

    it('marks the sidebar copy as the live-channels keyboard pane', () => {
        // The category list's ArrowRight hand-off looks the pane up by id;
        // the sidebar copy owns it (the panel copy, stamped with a search
        // signal, renders none).
        const container = component.scrollContainers()[0].nativeElement;
        expect(container.id).toBe('live-channels');
        expect(container.getAttribute('tabindex')).toBe('0');
        expect(container.classList.contains('app-scrollbar')).toBe(true);
    });

    it('pages the sidebar when its search cannot fill the viewport', async () => {
        // A short ITV result cannot scroll but later category pages may match.
        hasMoreChannels.set(true);
        searchPhrase.set('one');
        fixture.detectChanges();
        await settle();

        expect(store.setPage).toHaveBeenCalledWith(1);
    });

    it('pauses automatic paging while the panel is closed and resumes on reopen', async () => {
        hasMoreChannels.set(true);
        searchPhrase.set('sidebar-no-match');
        fixture.detectChanges();
        const container = component.scrollContainers()[0].nativeElement;
        const panel = document.createElement('aside');
        panel.className = 'fullscreen-channel-panel';
        container.parentElement.appendChild(panel);
        panel.appendChild(container);
        container.classList.add('fullscreen-channel-list');
        // Reattach the real listener after placing the stamped list inside
        // the same persistent aside used by the fullscreen panel.
        component['setupScrollListener']();
        component.channelsForList(signal('panel-no-match'));
        await settle();
        expect(store.setPage).toHaveBeenCalledTimes(1);

        panel.setAttribute('inert', '');
        page.set(1);
        itvChannels.set([...channels]);
        fixture.detectChanges();
        await settle();
        container.dispatchEvent(new Event('scroll'));
        expect(component.isLoadingMore()).toBe(false);
        expect(store.setPage).toHaveBeenCalledTimes(1);

        // No new query or page arrives to wake the closed list: opening
        // alone must resume filling its still-empty search result.
        panel.removeAttribute('inert');
        await settle();
        expect(store.setPage).toHaveBeenCalledTimes(2);
        expect(store.setPage).toHaveBeenLastCalledWith(2);
    });
    it('scrolls a blank panel through the cached category independently of sidebar matches', async () => {
        const category = Array.from({ length: 250 }, (_, index) => ({
            ...channels[0],
            id: `channel-${index}`,
            name: `Channel ${index}`,
            o_name: `Channel ${index}`,
        }));
        store.itvFullListActive.set(true);
        store.itvSelectedCategoryFromCache.set(true);
        itvChannels.set(category);
        searchPhrase.set('Channel 249');
        fixture.detectChanges();
        await settle();

        const blank = signal('');
        const container = component.scrollContainers()[0].nativeElement;
        // Exercise the installed scroll listener with the panel copy's DOM
        // marker. The sidebar's one matching row has no more items.
        container.classList.add('fullscreen-channel-list');
        Object.defineProperties(container, {
            scrollHeight: { configurable: true, value: 1000 },
            clientHeight: { configurable: true, value: 200 },
        });
        expect(component.hasMoreItems()).toBe(false);
        expect(component.channelsForList(blank)).toHaveLength(100);

        container.scrollTop = 0;
        container.dispatchEvent(new Event('scroll'));
        expect(component.channelsForList(blank)).toHaveLength(100);

        container.scrollTop = 800;
        container.dispatchEvent(new Event('scroll'));
        expect(component.channelsForList(blank)).toHaveLength(200);
        container.dispatchEvent(new Event('scroll'));
        expect(component.channelsForList(blank)).toEqual(category);
        container.dispatchEvent(new Event('scroll'));
        expect(component.channelsForList(blank)).toEqual(category);
        expect(component.visibleChannels()).toEqual([category[249]]);
        expect(store.setPage).not.toHaveBeenCalled();
    });

    it('re-labels the every-item genre in the header and panel after a language switch', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: { ALL_CATEGORIES: 'All categories' },
        });
        translate.setTranslation('ru', {
            PORTALS: { ALL_CATEGORIES: 'Все категории' },
        });
        translate.use('en');
        store.selectedCategoryId.set('*');
        store.getSelectedCategoryLabel.set({
            name: '',
            labelKey: 'PORTALS.ALL_CATEGORIES',
        });
        fixture.detectChanges();
        const headerTitle = () =>
            (
                fixture.nativeElement.querySelector(
                    '.sidebar-header .category-title'
                ) as HTMLElement | null
            )?.textContent?.trim();

        expect(headerTitle()).toBe('All categories');
        expect(component.panelTitle()).toBe('All categories');

        translate.use('ru');
        fixture.detectChanges();

        expect(headerTitle()).toBe('Все категории');
        expect(component.panelTitle()).toBe('Все категории');
    });
});
