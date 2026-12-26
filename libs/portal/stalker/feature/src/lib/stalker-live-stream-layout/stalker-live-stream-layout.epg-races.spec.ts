import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    LiveLayoutSidebarStateService,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import type { EpgItem, EpgProgram } from '@iptvnator/shared/interfaces';
import { ElectronStreamHeadersService } from '@iptvnator/ui/playback';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';

/**
 * Race regressions for the short-EPG fallback:
 *
 * 1. The panel fallback is scoped to the channel it was fetched for — a
 *    channel switch moves the selection synchronously, while the previous
 *    channel's fallback is only replaced once the new channel's EPG load
 *    runs. An unscoped merge mixed channel A's programmes into channel B's
 *    panel during (or after a failed) playback resolution.
 * 2. A queued row-preview fetch can complete after a manual XMLTV mapping
 *    (or a bulk refresh) claimed the row; the late portal response must not
 *    overwrite the installed owner.
 */
describe('StalkerLiveStreamLayoutComponent EPG fallback races', () => {
    let fixture: ComponentFixture<StalkerLiveStreamLayoutComponent>;
    let component: StalkerLiveStreamLayoutComponent;
    const playlist = signal({ _id: 'playlist-one', title: 'Portal One' });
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
    const channelVisibility = { hideChannel: jest.fn() };
    const itvChannels = signal(channels);
    const selectedItvId = signal<string | undefined>(channels[0].id);
    const selectedItem = signal<(typeof channels)[number] | null>(channels[0]);
    const selectedContentType = signal<'itv' | 'radio'>('itv');
    const selectedItvEpgPrograms = signal<EpgProgram[]>([]);
    const bulkItvEpgByChannel = signal<Record<string, EpgProgram[]>>({});
    const bulkItvEpgLoaded = signal(false);
    const resolveItvPlayback = jest.fn();
    const fetchChannelEpg = jest.fn();
    const hasItvEpgMappingOverride = jest.fn(() => false);
    const getPortalFavorites = jest.fn(() => of([] as typeof channels));
    const store = {
        getSelectedCategoryLabel: signal({ name: 'All', labelKey: null }),
        currentPlaylist: playlist,
        selectedContentType,
        selectedCategoryId: signal<string | null>('all'),
        selectedItvId,
        selectedItem,
        itvChannels,
        visibleItvChannels: itvChannels,
        radioChannels: signal([]),
        searchPhrase: signal(''),
        hasMoreChannels: signal(false),
        itvFullListActive: signal(false),
        itvSelectedCategoryFromCache: signal(false),
        itvFullListLoading: signal(false),
        itvFullListProgress: signal(null),
        itvFullChannelList: signal([]),
        isPaginatedContentLoading: signal(false),
        selectedItvEpgPrograms,
        bulkItvEpgByChannel,
        bulkItvEpgLoaded,
        bulkItvEpgPlaylistId: signal<string | null>('playlist-one'),
        bulkItvEpgPeriodHours: signal<number | null>(168),
        isLoadingBulkItvEpg: signal(false),
        setItvChannels: jest.fn(),
        setRadioChannels: jest.fn(),
        setPage: jest.fn(),
        preloadItvChannels: jest.fn(),
        applyMappedItvEpg: jest.fn().mockResolvedValue(undefined),
        hasItvEpgMappingOverride,
        clearBulkItvEpgCache: jest.fn(),
        ensureBulkItvEpg: jest.fn().mockResolvedValue(undefined),
        fetchChannelEpg,
        resolveItvPlayback,
        resolveRadioPlayback: jest.fn(),
        addToFavorites: jest.fn(),
        removeFromFavorites: jest.fn(),
        setSelectedItem: jest.fn((item: (typeof channels)[number]) => {
            selectedItem.set(item);
            selectedItvId.set(String(item.id));
            selectedItvEpgPrograms.set(
                bulkItvEpgByChannel()[String(item.id)] ?? []
            );
        }),
    };

    beforeEach(async () => {
        playlist.set({ _id: 'playlist-one', title: 'Portal One' });
        selectedContentType.set('itv');
        selectedItvId.set(channels[0].id);
        selectedItem.set(channels[0]);
        bulkItvEpgByChannel.set({
            'channel-one': [buildProgram('channel-one', 'Future A', 120)],
            'channel-two': [buildProgram('channel-two', 'Future B', 120)],
        });
        bulkItvEpgLoaded.set(true);
        selectedItvEpgPrograms.set(bulkItvEpgByChannel()['channel-one']);
        resolveItvPlayback.mockReset();
        resolveItvPlayback.mockResolvedValue({
            streamUrl: 'https://one.example/live.m3u8',
        });
        fetchChannelEpg.mockReset();
        fetchChannelEpg.mockImplementation(
            async (channelId: string | number) => [
                buildEpgItem(String(channelId), `Now ${channelId}`),
            ]
        );
        hasItvEpgMappingOverride.mockReset();
        hasItvEpgMappingOverride.mockReturnValue(false);
        store.ensureBulkItvEpg.mockClear();
        getPortalFavorites.mockReset().mockReturnValue(of([]));
        store.addToFavorites.mockReset();
        store.removeFromFavorites.mockReset();
        await TestBed.configureTestingModule({
            imports: [StalkerLiveStreamLayoutComponent],
            providers: [
                {
                    provide: ChannelVisibilityService,
                    useValue: channelVisibility,
                },
                { provide: StalkerStore, useValue: store },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        // Provider EPG only, no XMLTV flag — as in the PWA.
                        supportsProviderEpg: true,
                        isElectron: true,
                        supportsEpgMapping: false,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites },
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
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        onLangChange: EMPTY,
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
            ],
        })
            .overrideComponent(StalkerLiveStreamLayoutComponent, {
                set: { template: '' },
            })
            .compileComponents();
        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        setActivePersonalScope('shared');
        fixture.destroy();
    });

    it.each(['itv', 'radio'] as const)(
        'loads %s membership after the route source arrives on cold entry',
        (mode) => {
            fixture.destroy();
            playlist.set(undefined as never);
            selectedContentType.set(mode);
            getPortalFavorites.mockClear();
            const incoming = new Subject<typeof channels>();
            getPortalFavorites.mockReturnValueOnce(incoming);
            fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
            component = fixture.componentInstance;
            fixture.detectChanges();
            expect(getPortalFavorites).not.toHaveBeenCalled();
            playlist.set({
                _id: 'incoming-source',
                title: 'Synthetic incoming source',
            });
            fixture.detectChanges();
            expect(getPortalFavorites).toHaveBeenCalledWith('incoming-source');
            component.toggleFavorite(channels[0]);
            expect(store.addToFavorites).not.toHaveBeenCalled();
            incoming.next([]);
            component.toggleFavorite(channels[0]);
            expect(store.addToFavorites).toHaveBeenCalledTimes(1);
        }
    );

    it.each(['itv', 'radio'] as const)(
        'clears outgoing %s membership and blocks edits until the incoming read succeeds',
        (mode) => {
            selectedContentType.set(mode);
            component.favorites.set(channels[0].id, true);
            const outgoing = new Subject<typeof channels>();
            const incoming = new Subject<typeof channels>();
            getPortalFavorites
                .mockReturnValueOnce(outgoing)
                .mockReturnValueOnce(incoming);
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            expect(component.favorites.size).toBe(0);
            component.toggleFavorite(channels[0]);
            expect(store.addToFavorites).not.toHaveBeenCalled();
            expect(store.removeFromFavorites).not.toHaveBeenCalled();
            outgoing.next([
                {
                    ...channels[0],
                    category_id: mode,
                } as (typeof channels)[number],
            ]);
            expect(component.favorites.size).toBe(0);
            incoming.next([]);
            component.toggleFavorite(channels[0]);
            expect(store.addToFavorites).toHaveBeenCalledTimes(1);
            expect(store.removeFromFavorites).not.toHaveBeenCalled();
        }
    );

    it('ignores a toggle acknowledgement from the outgoing profile', () => {
        component.toggleFavorite(channels[0]);
        const acknowledged = store.addToFavorites.mock.calls[0][1];
        const incoming = new Subject<typeof channels>();
        getPortalFavorites.mockReturnValueOnce(incoming);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        acknowledged();
        expect(component.favorites.size).toBe(0);
        incoming.next([]);
        component.toggleFavorite(channels[0]);
        expect(store.addToFavorites).toHaveBeenCalledTimes(2);
    });

    it('keeps edits blocked after a refused incoming read and recovers on a later refresh', () => {
        component.favorites.set(channels[0].id, true);
        getPortalFavorites.mockReturnValueOnce(
            throwError(() => new Error('offline'))
        );
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        component.toggleFavorite(channels[0]);
        expect(component.favorites.size).toBe(0);
        expect(store.addToFavorites).not.toHaveBeenCalled();
        expect(store.removeFromFavorites).not.toHaveBeenCalled();
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        component.toggleFavorite(channels[0]);
        expect(store.addToFavorites).toHaveBeenCalledTimes(1);
    });

    it('ignores a favorite read superseded by a newer synchronization read', () => {
        const older = new Subject<typeof channels>();
        const newer = new Subject<typeof channels>();
        getPortalFavorites
            .mockReturnValueOnce(older)
            .mockReturnValueOnce(newer);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        newer.next([]);
        older.next([
            { ...channels[0], category_id: 'itv' } as (typeof channels)[number],
        ]);
        expect(component.favorites.has(channels[0].id)).toBe(false);
        component.toggleFavorite(channels[0]);
        expect(store.addToFavorites).toHaveBeenCalled();
        expect(store.removeFromFavorites).not.toHaveBeenCalled();
    });

    it.each([false, true])(
        'keeps an acknowledged local toggle over an older favorite read (remove=%s)',
        (removing) => {
            const older = new Subject<typeof channels>();
            getPortalFavorites.mockReturnValueOnce(older);
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            if (removing) component.favorites.set(channels[0].id, true);
            component.toggleFavorite(channels[0]);
            const mutation = removing
                ? store.removeFromFavorites
                : store.addToFavorites;
            mutation.mock.calls[0][1]();
            older.next(
                removing
                    ? [
                          {
                              ...channels[0],
                              category_id: 'itv',
                          } as (typeof channels)[number],
                      ]
                    : []
            );
            expect(component.favorites.has(channels[0].id)).toBe(!removing);
        }
    );

    it('loads the bulk guide from provider EPG alone, as in the browser PWA', async () => {
        for (let i = 0; i < 3; i += 1) {
            fixture.detectChanges();
            await fixture.whenStable();
        }

        expect(store.ensureBulkItvEpg).toHaveBeenCalledWith(168);
    });

    it('drops the previous channel fallback from the panel as soon as the selection moves', async () => {
        await component.playChannel(channels[0]);
        await fixture.whenStable();

        expect(
            component.activeEpgPrograms().map((program) => program.title)
        ).toEqual(['Now channel-one', 'Future A']);

        // A channel switch moves the selection synchronously; the EPG load
        // that replaces the fallback only runs after (slow or failing)
        // playback resolution. The stale fallback must not leak into B.
        store.setSelectedItem(channels[1]);

        expect(
            component.activeEpgPrograms().map((program) => program.title)
        ).toEqual(['Future B']);
    });

    it('stops the preview backlog when the view leaves ITV', async () => {
        // Let init settle: the playlist effect's first run resets the queue,
        // discarding whatever the init sync dispatched.
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
        fetchChannelEpg.mockClear();

        // Re-arm the backlog: a bulk-loaded transition re-runs the preview
        // sync, which enqueues both future-only channels and dispatches the
        // first one immediately.
        bulkItvEpgLoaded.set(false);
        fixture.detectChanges();
        bulkItvEpgLoaded.set(true);
        fixture.detectChanges();
        const callsAtSwitch = fetchChannelEpg.mock.calls.length;
        expect(callsAtSwitch).toBeGreaterThan(0);

        // Leaving ITV must supersede the rest of the backlog — an abandoned
        // view must not keep spending portal requests on vanished rows.
        selectedContentType.set('radio');
        fixture.detectChanges();
        await new Promise<void>((resolve) => setTimeout(resolve, 600));

        expect(fetchChannelEpg.mock.calls.length).toBe(callsAtSwitch);
    });

    it('does not let a late queued fallback overwrite an installed owner', () => {
        const apply = (channelId: string) =>
            (
                component as unknown as {
                    applyFallbackPreviewPrograms(
                        id: string,
                        programs: EpgProgram[]
                    ): void;
                }
            ).applyFallbackPreviewPrograms(channelId, [
                buildProgram(channelId, `Portal ${channelId}`, -10),
            ]);

        // Mapping override installed while the fetch was in flight.
        hasItvEpgMappingOverride.mockReturnValue(true);
        apply('channel-one');
        expect(component.epgPreviewPrograms.get('channel-one')).toBeUndefined();

        // Bulk data claimed the row while the fetch was in flight.
        hasItvEpgMappingOverride.mockReturnValue(false);
        bulkItvEpgByChannel.set({
            'channel-two': [buildProgram('channel-two', 'Bulk Now', -10)],
        });
        apply('channel-two');
        expect(component.epgPreviewPrograms.get('channel-two')).toBeUndefined();

        // No owner — the fallback applies.
        apply('channel-one');
        expect(component.epgPreviewPrograms.get('channel-one')?.title).toBe(
            'Portal channel-one'
        );
    });
});

function buildProgram(
    channelId: string,
    title: string,
    startOffsetMinutes: number
): EpgProgram {
    const startTimestamp =
        Math.floor(Date.now() / 1000) + startOffsetMinutes * 60;
    const stopTimestamp = startTimestamp + 30 * 60;

    return {
        start: new Date(startTimestamp * 1000).toISOString(),
        stop: new Date(stopTimestamp * 1000).toISOString(),
        channel: channelId,
        title,
        desc: null,
        category: null,
        startTimestamp,
        stopTimestamp,
    };
}

function buildEpgItem(channelId: string, title: string): EpgItem {
    const program = buildProgram(channelId, title, -10);
    return {
        id: `${channelId}-${title}`,
        epg_id: '',
        title,
        lang: '',
        start: program.start,
        end: program.stop,
        stop: program.stop,
        description: `${title} description`,
        channel_id: channelId,
        start_timestamp: String(program.startTimestamp),
        stop_timestamp: String(program.stopTimestamp),
    };
}
