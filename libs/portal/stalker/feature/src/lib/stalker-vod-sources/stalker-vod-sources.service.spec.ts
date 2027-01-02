import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    VodMultiSourceHostService,
    VodMultiSourceUiService,
} from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    createStalkerVodItem,
    type ExternalPlayerSession,
    type PlaybackPositionData,
    type ResolvedPortalPlayback,
    type VodDetailsItem,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { StalkerVodSources } from './stalker-vod-sources.service';

const resumeFromMiniPlayer = jest.fn();
jest.mock('@iptvnator/ui/playback/mini-player', () => ({
    ...jest.requireActual('@iptvnator/ui/playback/mini-player'),
    resumeFromMiniPlayer: (...args: unknown[]) => resumeFromMiniPlayer(...args),
}));

type StartPlayback = (
    playback: ResolvedPortalPlayback,
    isCurrent: () => boolean,
    player?: 'mpv' | 'vlc'
) => Promise<boolean>;

const MOVIE = createStalkerVodItem(
    {
        id: '42',
        cmd: '/media/file_42.mpg',
        info: { name: 'Night Ferry', releasedate: '2019-04-01' },
    } as unknown as Parameters<typeof createStalkerVodItem>[0],
    'portal-1'
);

const source = (
    playlistId: string,
    contentId: number,
    state: Partial<VodSourceDescriptor> = {}
) =>
    ({
        id: `${playlistId}:${contentId}`,
        playlistId,
        contentId,
        isActive: false,
        isPinned: false,
        ...state,
    }) as VodSourceDescriptor;

const playbackOf = (
    playlistId: string,
    contentXtreamId: number,
    startTime?: number
): ResolvedPortalPlayback => ({
    streamUrl: `https://${playlistId}.example.test/${contentXtreamId}.mp4`,
    title: 'Night Ferry',
    startTime,
    contentInfo: { playlistId, contentXtreamId, contentType: 'vod' },
});

const row = (
    playlistId: string,
    contentXtreamId: number,
    positionSeconds: number
): PlaybackPositionData => ({
    playlistId,
    contentXtreamId,
    contentType: 'vod',
    positionSeconds,
    durationSeconds: 6000,
});

const session = (
    playback: ResolvedPortalPlayback,
    status: ExternalPlayerSession['status']
) =>
    ({
        id: 'session-1',
        player: 'mpv',
        status,
        contentInfo: playback.contentInfo,
        canClose: true,
    }) as ExternalPlayerSession;

const OWN = playbackOf('portal-1', 42, 120);
const OTHER = playbackOf('other', 7);

describe('StalkerVodSources', () => {
    const sources = signal<VodSourceDescriptor[]>([]);
    const item = signal<VodDetailsItem | null>(MOVIE);
    const inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    const position = signal<PlaybackPositionData | null>(null);
    const activeSession = signal<ExternalPlayerSession | null>(null);
    let current: boolean;
    let start: StartPlayback;
    let service: StalkerVodSources;
    let onPosition: (data: PlaybackPositionData) => void;

    const multiSource = {
        isAvailable: true,
        sources,
        bind: jest.fn(),
        reportPosition: jest.fn(),
        seedResumePosition: jest.fn(),
        markRouteSourceActive: jest.fn(),
        playPinnedSource: jest.fn(),
        play: jest.fn(),
    };
    const player = {
        isEmbeddedPlayer: jest.fn(),
        openResolvedPlayback: jest.fn(),
        openExternalPlayback: jest.fn(),
    };
    const external = { activeSession, closeSession: jest.fn() };
    const positions = {
        getPlaybackPosition: jest.fn(),
        clearPlaybackPositionOrThrow: jest.fn(),
    };
    const notifications = { success: jest.fn(), error: jest.fn() };
    const store = { recordVodViewed: jest.fn() };
    const pending = {
        settle: jest.fn(),
        isCurrent: () => current,
        rebase: jest.fn(),
    };
    const host = {
        item,
        playlist: () => ({ id: 'portal-1', name: 'Living room' }),
        inlinePlayback,
        position,
        beginStart: jest.fn(() => pending),
        mount: jest.fn((playback: ResolvedPortalPlayback) =>
            inlinePlayback.set(playback)
        ),
        closeInlinePlayer: jest.fn(() => inlinePlayback.set(null)),
    };

    /** The switch the list makes once a copy has started. */
    const activate = (playlistId: string) =>
        sources.update((all) =>
            all.map((entry) => ({
                ...entry,
                isActive: entry.playlistId === playlistId,
            }))
        );

    beforeEach(() => {
        jest.clearAllMocks();
        current = true;
        item.set(MOVIE);
        inlinePlayback.set(null);
        position.set(null);
        activeSession.set(null);
        sources.set([
            source('portal-1', 42, { isActive: true }),
            source('other', 7),
        ]);
        player.isEmbeddedPlayer.mockReturnValue(true);
        positions.getPlaybackPosition.mockResolvedValue(null);
        external.closeSession.mockImplementation(async () =>
            activeSession.set(null)
        );
        TestBed.configureTestingModule({
            providers: [
                StalkerVodSources,
                VodMultiSourceUiService,
                { provide: VodMultiSourceHostService, useValue: multiSource },
                { provide: PORTAL_PLAYER, useValue: player },
                { provide: PORTAL_EXTERNAL_PLAYBACK, useValue: external },
                { provide: PORTAL_PLAYBACK_POSITIONS, useValue: positions },
                { provide: NotificationService, useValue: notifications },
                { provide: StalkerStore, useValue: store },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: (
                            listen: typeof onPosition
                        ) => {
                            onPosition = listen;
                            return () => undefined;
                        },
                    },
                },
            ],
        });
        service = TestBed.inject(StalkerVodSources);
        TestBed.runInInjectionContext(() => service.bind(host));
        const { claimStart, startPlayback } = multiSource.bind.mock.calls[0][0];
        // As the host does it: claimed before the stream is resolved.
        start = async (playback, isCurrent, forced) => {
            const claim = claimStart();
            return startPlayback(
                playback,
                () => isCurrent() && claim.isCurrent(),
                forced
            );
        };
        TestBed.tick();
    });

    it('plays another copy in the page player and records the page movie', async () => {
        await expect(start(OTHER, () => true)).resolves.toBe(true);

        expect(host.mount).toHaveBeenCalledWith(OTHER);
        expect(store.recordVodViewed).toHaveBeenCalledWith(
            OTHER.streamUrl,
            'Night Ferry',
            undefined
        );
        TestBed.tick();
        expect(multiSource.markRouteSourceActive).not.toHaveBeenCalled();
    });

    it('gives way to a newer start of the page', async () => {
        current = false;
        await expect(start(OTHER, () => true)).resolves.toBe(false);
        expect(host.mount).not.toHaveBeenCalled();
    });

    it('closes the player that runs the movie before another copy starts', async () => {
        activeSession.set(session(OWN, 'playing'));
        await expect(start(OTHER, () => true)).resolves.toBe(true);
        expect(external.closeSession).toHaveBeenCalled();
    });

    it('launches the copy in MPV and owns it from the first moment', async () => {
        player.openExternalPlayback.mockImplementation(async () => {
            expect(service.startedCopy()).toEqual(OTHER.contentInfo);
            return session(OTHER, 'opened');
        });
        await expect(start(OTHER, () => true, 'mpv')).resolves.toBe(true);

        expect(player.openExternalPlayback).toHaveBeenCalledWith(OTHER, 'mpv');
        expect(host.closeInlinePlayer).toHaveBeenCalled();
        expect(pending.rebase).toHaveBeenCalled();
        expect(service.startedCopy()).toBeNull();
    });

    it('does not count a player that failed, and closes one that came too late', async () => {
        player.isEmbeddedPlayer.mockReturnValue(false);
        player.openResolvedPlayback.mockResolvedValueOnce({
            ...session(OTHER, 'error'),
            canClose: false,
        });
        await expect(start(OTHER, () => true)).resolves.toBe(false);
        expect(external.closeSession).not.toHaveBeenCalled();

        player.openResolvedPlayback.mockImplementationOnce(async () => {
            current = false;
            return session(OTHER, 'opened');
        });
        await expect(start(OTHER, () => true)).resolves.toBe(false);
        expect(external.closeSession).toHaveBeenCalled();
    });

    it('reports a launch that throws', async () => {
        const log = jest.spyOn(console, 'error').mockImplementation();
        player.openExternalPlayback.mockRejectedValue(new Error('no player'));
        await expect(start(OTHER, () => true, 'mpv')).resolves.toBe(false);
        expect(notifications.error).toHaveBeenCalledWith(
            'PORTALS.PLAYBACK_ERROR'
        );
        expect(service.startedCopy()).toBeNull();
        log.mockRestore();
    });

    it('marks the page copy as the one in use once the page starts it', () => {
        activate('other');
        inlinePlayback.set(OWN);
        TestBed.tick();
        expect(multiSource.reportPosition).toHaveBeenCalledWith(120);
        expect(multiSource.markRouteSourceActive).toHaveBeenCalled();
    });

    it('does the same when the page copy opens in MPV', () => {
        activate('other');
        position.set(row('portal-1', 42, 300));
        activeSession.set(session(OWN, 'launching'));
        TestBed.tick();
        expect(multiSource.reportPosition).toHaveBeenCalledWith(300);
        expect(multiSource.markRouteSourceActive).toHaveBeenCalled();
    });

    it('keeps positions of another copy off the page copy', () => {
        expect(service.track(row('portal-1', 42, 10))).toBe(true);
        expect(service.track(row('other', 7, 900))).toBe(false);
        TestBed.tick();
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(900);
    });

    it('follows MPV on the copy it started and ignores other movies', () => {
        activate('other');
        onPosition(row('other', 7, 640));
        TestBed.tick();
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(640);

        onPosition(row('elsewhere', 1, 5));
        TestBed.tick();
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(640);
    });

    it('does not take the seconds before the resume point for the position', () => {
        inlinePlayback.set(OWN);
        TestBed.tick();
        service.ui.handleInlineTimeUpdate({ currentTime: 0, duration: 6000 });
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(120);
        service.ui.handleInlineTimeUpdate({ currentTime: 121, duration: 6000 });
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(121);
    });

    it('takes back a copy the mini player played, not the page copy', () => {
        const [ready, resume] = resumeFromMiniPlayer.mock.calls[0];
        expect(ready(OWN)).toBe(false);
        expect(ready(playbackOf('elsewhere', 7))).toBe(false);
        expect(ready(OTHER)).toBe(true);

        resume(OTHER, 1234);
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(1234);
        expect(multiSource.play).toHaveBeenCalledWith('other:7');
    });

    it('leaves Play to the page unless a copy elsewhere is pinned', async () => {
        multiSource.playPinnedSource.mockResolvedValueOnce('unavailable');
        await expect(service.playPinned()).resolves.toBe(false);
        multiSource.playPinnedSource.mockResolvedValueOnce('played');
        await expect(service.playPinned({ restart: true })).resolves.toBe(true);

        const [resumeFor, options] = multiSource.playPinnedSource.mock.calls[1];
        await expect(resumeFor()).resolves.toBe(0);
        expect(options).toMatchObject({
            replacePlaying: true,
            exceptRoute: true,
        });
    });

    it('resets the pinned copy, not the page copy', async () => {
        positions.getPlaybackPosition.mockResolvedValue(row('other', 7, 900));
        sources.set([
            source('portal-1', 42, { isActive: true }),
            source('other', 7, { isPinned: true }),
        ]);
        TestBed.tick();
        await Promise.resolve();
        await service.resetPinned();

        expect(positions.clearPlaybackPositionOrThrow).toHaveBeenCalledWith(
            'other',
            7,
            'vod'
        );
        expect(notifications.success).toHaveBeenCalledWith(
            'PORTALS.DETAIL.PROGRESS_RESET'
        );
        expect(service.ui.hasPlaybackPosition()).toBe(false);
    });

    it('says nothing when the reset failed', async () => {
        const log = jest.spyOn(console, 'error').mockImplementation();
        sources.set([source('other', 7, { isPinned: true })]);
        positions.clearPlaybackPositionOrThrow.mockRejectedValueOnce(
            new Error('busy')
        );
        await service.resetPinned();
        expect(notifications.success).not.toHaveBeenCalled();
        expect(pending.settle).toHaveBeenCalled();
        log.mockRestore();
    });

    it('blocks other starts while the page copy is being launched', () => {
        const { playbackStartBlocked } = multiSource.bind.mock.calls[0][0];
        expect(playbackStartBlocked()).toBe(false);
        activeSession.set(session(OWN, 'launching'));
        expect(playbackStartBlocked()).toBe(true);
    });

    it('starts nothing and finds nothing before a page is bound', async () => {
        const unbound = TestBed.runInInjectionContext(
            () => new StalkerVodSources()
        );
        expect(unbound.track(row('other', 7, 900))).toBe(true);
        await expect(unbound['startCopy'](OTHER, () => true)).resolves.toBe(
            false
        );
        expect(host.mount).not.toHaveBeenCalled();
    });

    it('leaves the player alone when the running one cannot be closed', async () => {
        const log = jest.spyOn(console, 'warn').mockImplementation();
        activeSession.set(session(OWN, 'playing'));
        external.closeSession.mockRejectedValueOnce(new Error('busy'));
        await expect(start(OTHER, () => true)).resolves.toBe(false);
        expect(host.mount).not.toHaveBeenCalled();
        log.mockRestore();
    });

    it('stays silent when a start that was replaced fails', async () => {
        player.openExternalPlayback.mockImplementationOnce(async () => {
            current = false;
            throw new Error('no player');
        });
        await expect(start(OTHER, () => true, 'mpv')).resolves.toBe(false);
        expect(notifications.error).not.toHaveBeenCalled();
    });

    it('has nothing to reset without a pinned copy', async () => {
        await service.resetPinned();
        expect(positions.clearPlaybackPositionOrThrow).not.toHaveBeenCalled();
        expect(host.beginStart).not.toHaveBeenCalled();
    });

    it('does not report a reset once another copy is pinned', async () => {
        sources.set([source('other', 7, { isPinned: true })]);
        positions.clearPlaybackPositionOrThrow.mockImplementationOnce(
            async () => sources.set([source('third', 8, { isPinned: true })])
        );
        await service.resetPinned();
        expect(notifications.success).not.toHaveBeenCalled();
    });

    it('only seeds the resume point while the page player runs', () => {
        inlinePlayback.set(OWN);
        TestBed.tick();
        multiSource.reportPosition.mockClear();
        position.set(row('portal-1', 42, 500));
        TestBed.tick();
        expect(multiSource.seedResumePosition).toHaveBeenLastCalledWith(500);
        expect(multiSource.reportPosition).not.toHaveBeenCalled();
    });
});
