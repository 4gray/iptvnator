import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    VideoPlayer,
    type PlaybackPositionData,
    type XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import {
    VOD_MENU_ACTION,
    VodDetailsMenuService,
} from './vod-details-menu.service';
import { VodDetailsMultiSourceUiService } from './vod-details-multi-source-ui.service';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import { VodMultiSourceHostService } from './vod-multi-source-host.service';

describe('VodDetailsMenuService', () => {
    const playbackStartPending = signal(false);
    const isExternalLaunchPending = signal(false);
    const externalPrimaryButtonState = signal('idle');
    const hasPlaybackPosition = signal(true);
    const primaryPosition = signal<PlaybackPositionData | null>(null);
    const primaryTarget = signal<{
        playlistId: string;
        contentId: number;
    } | null>({ playlistId: 'playlist-1', contentId: 7 });
    const primaryIsPinnedCopy = signal(false);
    const forgetPinnedPosition = jest.fn();
    const clearPlaybackPositionOrThrow = jest.fn().mockResolvedValue(undefined);
    const discardPendingPositionLoads = jest.fn();
    const loadAllPositions = jest.fn().mockResolvedValue(undefined);
    const routePlaybackPosition = signal<PlaybackPositionData | null>(null);
    const vodPlaybackPosition = signal<PlaybackPositionData | null>(null);
    const pendingResets = signal<
        readonly { playlistId: string; contentId: number }[]
    >([]);
    const resetPending = computed(() => pendingResets().length > 0);
    const openExternal = jest.fn().mockResolvedValue(undefined);
    let service: VodDetailsMenuService;

    beforeEach(() => {
        playbackStartPending.set(false);
        isExternalLaunchPending.set(false);
        externalPrimaryButtonState.set('idle');
        primaryPosition.set(null);
        primaryTarget.set({ playlistId: 'playlist-1', contentId: 7 });
        primaryIsPinnedCopy.set(false);
        routePlaybackPosition.set(null);
        vodPlaybackPosition.set(null);
        pendingResets.set([]);
        jest.clearAllMocks();
        TestBed.configureTestingModule({
            providers: [
                VodDetailsMenuService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'playlist-1' }),
                        loadAllPositions,
                    },
                },
                {
                    provide: VodDetailsPlaybackService,
                    useValue: {
                        routePlaybackPosition,
                        vodPlaybackPosition,
                        playbackStartPending,
                        isExternalLaunchPending,
                        pendingResets,
                        resetPending,
                        startBlocked: computed(
                            () => isExternalLaunchPending() || resetPending()
                        ),
                        isExternalStopAction: signal(false),
                        externalPrimaryButtonState,
                        inlinePlayback: signal(null),
                        discardPendingPositionLoads,
                    },
                },
                {
                    provide: VodDetailsMultiSourceUiService,
                    useValue: {
                        hasPlaybackPosition,
                        primaryPosition,
                        primaryTarget,
                        primaryIsPinnedCopy,
                        forgetPinnedPosition,
                    },
                },
                {
                    provide: VodMultiSourceHostService,
                    useValue: {
                        hasAlternatives: signal(false),
                        alternativeCount: signal(0),
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: { clearPlaybackPositionOrThrow },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsManagedExternalPlayers: true },
                },
                {
                    provide: SettingsStore,
                    useValue: { player: signal(VideoPlayer.MPV) },
                },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        service = TestBed.inject(VodDetailsMenuService);
        service.bind({
            item: signal({ info: { name: 'Movie' } } as XtreamVodDetails),
            vodId: signal(7),
            category: signal(null),
            restart: jest.fn(),
            openExternal,
        });
    });

    function row(id: string) {
        return service
            .sections()
            .flatMap((section) => section.items)
            .find((item) => item.id === id);
    }

    it('offers the external player and Start over rows while nothing starts', () => {
        expect(row(VOD_MENU_ACTION.ExternalPlayer)?.disabled).toBeFalsy();
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBeFalsy();
        expect(service.startOver()).toEqual(row(VOD_MENU_ACTION.StartOver));

        externalPrimaryButtonState.set('launching');
        expect(service.startOver()).toBeNull();
    });

    it('hands the external launch to the host with the configured player', async () => {
        // The host honours a pinned copy and its resume point; the menu
        // must not resolve the route copy on its own.
        await service.run(VOD_MENU_ACTION.ExternalPlayer);
        expect(openExternal).toHaveBeenCalledWith('mpv');
    });

    it('offers and performs the reset for the pinned copy the button acts on', async () => {
        // Only the pinned copy has progress: the hero shows it, so the menu
        // must offer to reset it, and clear THAT row rather than the route's.
        primaryIsPinnedCopy.set(true);
        primaryTarget.set({ playlistId: 'playlist-2', contentId: 991 });
        primaryPosition.set({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7200,
        });
        expect(row(VOD_MENU_ACTION.ResetProgress)).toBeDefined();

        await service.run(VOD_MENU_ACTION.ResetProgress);

        expect(clearPlaybackPositionOrThrow).toHaveBeenCalledWith(
            'playlist-2',
            991,
            'vod'
        );
        expect(forgetPinnedPosition).toHaveBeenCalledTimes(1);
        expect(discardPendingPositionLoads).not.toHaveBeenCalled();
        expect(vodPlaybackPosition()).toBeNull();
    });

    it('handles a failed badge refresh after resetting persisted progress', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const refresh = Promise.reject(new Error('position read failed'));
        // Keep the RED test focused on the missing caller handler, with no
        // unhandled rejection escaping into the test runner.
        void refresh.catch(() => undefined);
        loadAllPositions.mockReturnValueOnce(refresh);
        await service.run(VOD_MENU_ACTION.ResetProgress);
        await Promise.resolve();
        expect(warn).toHaveBeenCalledWith(
            '[VodDetailsMenu]',
            'Failed to refresh playback positions',
            expect.anything()
        );
        expect(pendingResets()).toEqual([]);
        warn.mockRestore();
    });

    it.each([false, true])(
        'keeps incoming same-movie progress after an old reset (return=%s)',
        async (returnToDefault) => {
            let finish!: () => void;
            clearPlaybackPositionOrThrow.mockImplementationOnce(
                () => new Promise<void>((resolve) => (finish = resolve))
            );
            const reset = service.run(VOD_MENU_ACTION.ResetProgress);
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            if (returnToDefault) setActivePersonalScope('shared');
            const incoming = {
                playlistId: 'playlist-1',
                contentXtreamId: 7,
                contentType: 'vod' as const,
                positionSeconds: 93,
            };
            routePlaybackPosition.set(incoming);
            vodPlaybackPosition.set(incoming);
            try {
                finish();
                await reset;
                expect(routePlaybackPosition()).toBe(incoming);
                expect(vodPlaybackPosition()).toBe(incoming);
                expect(discardPendingPositionLoads).not.toHaveBeenCalled();
                expect(forgetPinnedPosition).not.toHaveBeenCalled();
            } finally {
                setActivePersonalScope('shared');
            }
        }
    );

    it('keeps an incoming same-copy reset pending when the outgoing reset settles', async () => {
        const finish: Array<() => void> = [];
        clearPlaybackPositionOrThrow.mockImplementation(
            () => new Promise<void>((resolve) => finish.push(resolve))
        );
        const oldReset = service.run(VOD_MENU_ACTION.ResetProgress);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        // The mounted playback service retires the outgoing UI gate on the switch event.
        pendingResets.set([]);
        const incoming = service.run(VOD_MENU_ACTION.ResetProgress);
        try {
            finish[0]();
            await oldReset;
            expect(pendingResets()).toHaveLength(1);
            expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(true);
            finish[1]();
            await incoming;
            expect(pendingResets()).toEqual([]);
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('silently retires a failed outgoing reset while the incoming movie stays visible', async () => {
        let reject!: (error: Error) => void;
        clearPlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((_resolve, fail) => (reject = fail))
        );
        const reset = service.run(VOD_MENU_ACTION.ResetProgress);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        const incoming = {
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod' as const,
            positionSeconds: 93,
        };
        routePlaybackPosition.set(incoming);
        vodPlaybackPosition.set(incoming);
        try {
            reject(new Error('Synthetic retired reset'));
            await expect(reset).resolves.toBeUndefined();
            expect(routePlaybackPosition()).toBe(incoming);
            expect(vodPlaybackPosition()).toBe(incoming);
            expect(discardPendingPositionLoads).not.toHaveBeenCalled();
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('holds every start while the reset is still writing', async () => {
        primaryPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7200,
        });
        let finishClear: () => void = () => undefined;
        clearPlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finishClear = resolve))
        );

        const reset = service.run(VOD_MENU_ACTION.ResetProgress);
        // A start made now would resume from the row being cleared.
        expect(pendingResets()).toEqual([
            { playlistId: 'playlist-1', contentId: 7 },
        ]);
        expect(row(VOD_MENU_ACTION.ExternalPlayer)?.disabled).toBe(true);
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(true);
        expect(row(VOD_MENU_ACTION.ResetProgress)?.disabled).toBe(true);

        finishClear();
        await reset;
        expect(pendingResets()).toEqual([]);
        expect(row(VOD_MENU_ACTION.ExternalPlayer)?.disabled).toBe(false);
    });

    it('keeps an earlier reset pending while a later one finishes first', async () => {
        const clears: Array<() => void> = [];
        clearPlaybackPositionOrThrow.mockImplementation(
            () => new Promise<void>((resolve) => clears.push(resolve))
        );
        primaryPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 2538,
            durationSeconds: 7200,
        });

        // Movie A's reset, then the page moves on to B and resets it too.
        const resetA = service.run(VOD_MENU_ACTION.ResetProgress);
        primaryTarget.set({ playlistId: 'playlist-1', contentId: 8 });
        const resetB = service.run(VOD_MENU_ACTION.ResetProgress);
        expect(pendingResets()).toEqual([
            { playlistId: 'playlist-1', contentId: 7 },
            { playlistId: 'playlist-1', contentId: 8 },
        ]);

        // B's write lands first: A is still being cleared, so coming back
        // to A must still hold its starts.
        clears[1]();
        await resetB;
        expect(pendingResets()).toEqual([
            { playlistId: 'playlist-1', contentId: 7 },
        ]);

        clears[0]();
        await resetA;
        expect(pendingResets()).toEqual([]);
        clearPlaybackPositionOrThrow.mockResolvedValue(undefined);
    });

    it('hides the reset while the copy the button acts on has no row', () => {
        routePlaybackPosition.set({
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 100,
            durationSeconds: 7200,
        });
        // The route copy's row says nothing about an unwatched pinned copy.
        expect(row(VOD_MENU_ACTION.ResetProgress)).toBeUndefined();
    });

    it('holds both rows while a start resolves or a launch awaits the player', () => {
        // Another start would be refused while one is in flight: an enabled
        // row would close the menu and do nothing.
        playbackStartPending.set(true);
        expect(row(VOD_MENU_ACTION.ExternalPlayer)?.disabled).toBe(true);
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(true);

        playbackStartPending.set(false);
        isExternalLaunchPending.set(true);
        expect(row(VOD_MENU_ACTION.ExternalPlayer)?.disabled).toBe(true);
        expect(row(VOD_MENU_ACTION.StartOver)?.disabled).toBe(true);
    });
});
