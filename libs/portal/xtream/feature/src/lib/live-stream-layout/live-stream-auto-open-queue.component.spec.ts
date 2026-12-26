import { TranslateModule } from '@ngx-translate/core';
import { EpgArchiveDownloadService } from '@iptvnator/ui/epg';
import { EpgArchiveCopyService } from '@iptvnator/ui/epg';
import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    ActivatedRoute,
    convertToParamMap,
    NavigationEnd,
    Router,
} from '@angular/router';
import { PORTAL_PLAYER } from '@iptvnator/portal/shared/util';
import {
    FavoritesService,
    XTREAM_DATA_SOURCE,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { RecordingsService } from '@iptvnator/services/recordings';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { LiveStreamAutoOpenStateService } from './live-stream-auto-open-state.service';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

const target = { xtream_id: 202, category_id: '7', name: 'Search Channel' };
const alpha = { xtream_id: 201, category_id: '7', name: 'Alpha' };
const zulu = { xtream_id: 203, category_id: '7', name: 'Zulu' };
const other = { xtream_id: 101, category_id: '1', name: 'Other' };
const catalog = [other, target, zulu, alpha];

describe('Xtream live auto-open playback queue', () => {
    let fixture: ComponentFixture<LiveStreamLayoutComponent>;
    let component: LiveStreamLayoutComponent;
    const selectedCategoryId = signal<number | null>(1);
    const selectedItem = signal<XtreamLiveChannelItem | null>(null);
    const categorySearchTerm = signal('');
    const visibleItems = computed(() =>
        catalog.filter(
            (item) =>
                (!selectedCategoryId() ||
                    Number(item.category_id) === selectedCategoryId()) &&
                item.name
                    .toLowerCase()
                    .includes(categorySearchTerm().toLowerCase())
        )
    );
    let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    let events: Subject<NavigationEnd>;
    const getContentByXtreamId = jest.fn();
    const store = {
        getCategoriesBySelectedType: signal([
            { category_id: 1 },
            { category_id: 7 },
        ]),
        getCategoryItemCounts: signal(new Map()),
        epgItems: signal([]),
        currentEpgItem: signal(null),
        selectedTypeContentLoading: signal(false),
        selectedTypeContentReady: signal(true),
        isLoadingEpg: signal(false),
        selectedCategoryId,
        selectedItem,
        categorySearchTerm,
        selectedContentType: signal('live'),
        currentPlaylist: signal({ id: 'playlist-1' }),
        liveStreams: signal(catalog),
        isContentInitialized: signal(true),
        getPaginatedContent: signal(catalog),
        hasMoreContent: signal(false),
        selectItemsFromSelectedCategory: visibleItems,
        setSelectedCategory: jest.fn((id: number) =>
            selectedCategoryId.set(id)
        ),
        setSelectedItem: jest.fn((item: XtreamLiveChannelItem) =>
            selectedItem.set(item)
        ),
        constructStreamUrl: jest.fn((item: XtreamLiveChannelItem) => {
            selectedItem.set(item);
            return `https://example.test/live/${item.xtream_id}.ts`;
        }),
    };

    beforeEach(async () => {
        selectedCategoryId.set(1);
        selectedItem.set(null);
        categorySearchTerm.set('');
        store.constructStreamUrl.mockClear();
        getContentByXtreamId.mockReset().mockResolvedValue(null);
        store.setSelectedCategory.mockClear();
        store.currentPlaylist.set({ id: 'playlist-1' });
        store.liveStreams.set(catalog);
        store.isContentInitialized.set(true);
        window.history.replaceState({}, '');
        localStorage.removeItem('xtream-live-channel-sort-mode');
        query = new BehaviorSubject(convertToParamMap({}));
        events = new Subject();
        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), LiveStreamLayoutComponent],
            providers: [
                {
                    provide: EpgArchiveDownloadService,
                    useValue: { start: jest.fn() },
                },
                {
                    provide: EpgArchiveCopyService,
                    useValue: { copy: jest.fn() },
                },
                { provide: XtreamStore, useValue: store },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { getContentByXtreamId },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            params: {},
                            queryParamMap: convertToParamMap({}),
                        },
                        queryParamMap: query,
                    },
                },
                { provide: Router, useValue: { events, navigate: jest.fn() } },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: () => of([]) },
                },
                {
                    provide: XtreamUrlService,
                    useValue: { constructAutoLiveTsUrl: () => undefined },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: { isEmbeddedPlayer: () => true },
                },
                { provide: RecordingsService, useValue: {} },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        isElectron: false,
                        supportsProviderEpg: false,
                        supportsRemoteControl: false,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: signal(false),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
            ],
        })
            .overrideComponent(LiveStreamLayoutComponent, {
                set: { template: '', imports: [] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        component.setLiveChannelSortMode('name-asc');
    });

    afterEach(() => {
        fixture.destroy();
        window.history.replaceState({}, '');
        localStorage.removeItem('xtream-live-channel-sort-mode');
    });

    it.each([
        { category: 1, query: 'Other' },
        { category: null, query: '' },
    ])(
        'auto-opens with the destination category queue from $category',
        ({ category, query: previousQuery }) => {
            selectedCategoryId.set(category);
            categorySearchTerm.set(previousQuery);
            query.next(convertToParamMap({ q: previousQuery }));
            window.history.replaceState(
                { openXtreamLiveItemId: target.xtream_id },
                ''
            );
            events.next(new NavigationEnd(1, '/live', '/live'));
            fixture.detectChanges();

            expect(store.setSelectedCategory).toHaveBeenCalledWith(7);
            expect(component.channelNavigation.remoteChannels()).toEqual([
                alpha,
                target,
                zulu,
            ]);
            component['handleRemoteChannelChange']('down');
            expect(store.constructStreamUrl).toHaveBeenLastCalledWith(zulu);
        }
    );

    function autoOpenState(): LiveStreamAutoOpenStateService {
        return fixture.debugElement.injector.get(
            LiveStreamAutoOpenStateService
        );
    }

    it('serves a handoff that landed before the layout was mounted', () => {
        // The Xtream shell mounts the live layout after its session bootstrap,
        // so the arrival's NavigationEnd has already fired; the history entry
        // still carries the keys and the constructor read consumes them.
        fixture.destroy();
        window.history.replaceState(
            {
                openXtreamLiveItemId: target.xtream_id,
                openXtreamLivePlaylistId: 'playlist-1',
            },
            ''
        );

        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();

        expect(store.constructStreamUrl).toHaveBeenCalledWith(target);
        expect(window.history.state).toEqual({});
    });

    it('keeps waiting while the shared store still serves another playlist', () => {
        // NavigationEnd fires before the route session resets the store, so
        // liveStreams is still the previous playlist's catalog here.
        window.history.replaceState(
            {
                openXtreamLiveItemId: 555,
                openXtreamLivePlaylistId: 'playlist-2',
            },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(store.constructStreamUrl).not.toHaveBeenCalled();
        expect(autoOpenState().pendingItemId()).toBe(555);

        // The session switches to the requested playlist and its catalog
        // lands: the handoff completes and the state keys are consumed.
        const arrived = { xtream_id: 555, category_id: '7', name: 'Arrived' };
        store.currentPlaylist.set({ id: 'playlist-2' });
        store.liveStreams.set([arrived]);
        fixture.detectChanges();

        expect(store.constructStreamUrl).toHaveBeenCalledWith(arrived);
        expect(autoOpenState().pendingItemId()).toBeNull();
        expect(window.history.state).toEqual({});
    });

    it('never plays a colliding id from the previous playlist catalog', () => {
        // Stream ids are provider-local: playlist-1's catalog holds the same
        // numeric id as the channel requested in playlist-2.
        window.history.replaceState(
            {
                openXtreamLiveItemId: target.xtream_id,
                openXtreamLivePlaylistId: 'playlist-2',
            },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(store.constructStreamUrl).not.toHaveBeenCalled();
        expect(autoOpenState().pendingItemId()).toBe(target.xtream_id);
        expect(window.history.state.openXtreamLiveItemId).toBe(
            target.xtream_id
        );

        const theirs = {
            xtream_id: target.xtream_id,
            category_id: '9',
            name: 'Theirs',
        };
        store.currentPlaylist.set({ id: 'playlist-2' });
        store.liveStreams.set([theirs]);
        fixture.detectChanges();

        expect(store.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect(store.constructStreamUrl).toHaveBeenCalledWith(theirs);
    });

    it('plays an explicit search result even when every category is hidden', async () => {
        store.liveStreams.set([]);
        getContentByXtreamId.mockResolvedValueOnce(target);
        window.history.replaceState(
            {
                openXtreamLiveItemId: target.xtream_id,
                openXtreamLivePlaylistId: 'playlist-1',
            },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();
        await Promise.resolve();
        await fixture.whenStable();

        expect(getContentByXtreamId).toHaveBeenCalledWith(
            target.xtream_id,
            'playlist-1',
            'live',
            undefined,
            undefined,
            true
        );
        expect(store.constructStreamUrl).toHaveBeenCalledWith(target);
        expect(window.history.state).toEqual({});
    });

    it('drops a hidden-channel lookup when the playlist changes', async () => {
        let finish!: (value: XtreamLiveChannelItem) => void;
        getContentByXtreamId.mockReturnValueOnce(
            new Promise<XtreamLiveChannelItem>((resolve) => {
                finish = resolve;
            })
        );
        store.liveStreams.set([]);
        window.history.replaceState(
            {
                openXtreamLiveItemId: target.xtream_id,
                openXtreamLivePlaylistId: 'playlist-1',
            },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        store.currentPlaylist.set({ id: 'playlist-2' });
        finish(target);
        await Promise.resolve();
        await fixture.whenStable();

        expect(store.constructStreamUrl).not.toHaveBeenCalled();
    });

    it('gives up only once the requested playlist has loaded its catalog', async () => {
        window.history.replaceState(
            {
                openXtreamLiveItemId: 555,
                openXtreamLivePlaylistId: 'playlist-1',
            },
            ''
        );
        store.isContentInitialized.set(false);
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(autoOpenState().pendingItemId()).toBe(555);

        store.isContentInitialized.set(true);
        fixture.detectChanges();
        await Promise.resolve();
        await fixture.whenStable();

        expect(autoOpenState().pendingItemId()).toBeNull();
        expect(store.constructStreamUrl).not.toHaveBeenCalled();
    });

    it('keeps the actual displayed cross-category list for an explicit All Items click', () => {
        selectedCategoryId.set(null);
        component.onLiveRootItemClick(target);
        expect(component.channelNavigation.remoteChannels()).toEqual(catalog);
    });
});
