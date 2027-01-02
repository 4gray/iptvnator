import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    VideoPlayer,
    type ExternalPlayerSession,
    type PlaybackPositionData,
    type ResolvedPortalPlayback,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { VodMultiSourceHostService } from './vod-multi-source-host.service';
import { VodMultiSourceUiService } from './vod-multi-source-ui.service';

const copy = (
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

const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://media.example.test/movie.mp4',
    title: 'Night Ferry',
    startTime: 120,
};

const position = (positionSeconds: number, durationSeconds = 6000) =>
    ({ positionSeconds, durationSeconds }) as PlaybackPositionData;

describe('VodMultiSourceUiService', () => {
    const sources = signal<VodSourceDescriptor[]>([]);
    const inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    const externalPlayback = signal<ExternalPlayerSession | null>(null);
    const player = signal(VideoPlayer.Html5Player);
    const multiSource = {
        sources,
        play: jest.fn(),
        togglePin: jest.fn(),
        check: jest.fn(),
        failover: jest.fn(),
        previousSourceId: jest.fn(),
        reportPosition: jest.fn(),
    };
    const positions = { getPlaybackPosition: jest.fn() };
    const settings = { player, updateSettings: jest.fn() };
    const notifications = { info: jest.fn(), error: jest.fn() };
    const acceptTimeUpdate = jest.fn();
    let service: VodMultiSourceUiService;

    beforeEach(() => {
        jest.clearAllMocks();
        inlinePlayback.set(null);
        externalPlayback.set(null);
        player.set(VideoPlayer.Html5Player);
        sources.set([copy('own', 1, { isActive: true }), copy('other', 7)]);
        positions.getPlaybackPosition.mockResolvedValue(null);
        TestBed.configureTestingModule({
            providers: [
                VodMultiSourceUiService,
                { provide: VodMultiSourceHostService, useValue: multiSource },
                { provide: PORTAL_PLAYBACK_POSITIONS, useValue: positions },
                { provide: SettingsStore, useValue: settings },
                { provide: NotificationService, useValue: notifications },
            ],
        });
        service = TestBed.inject(VodMultiSourceUiService);
        service.bind({
            routePlaylistId: signal('own'),
            routeContentId: signal(1),
            inlinePlayback,
            externalPlayback,
            routePosition: signal(null),
            livePosition: signal(null),
            acceptTimeUpdate,
        });
    });

    const playInline = () => {
        inlinePlayback.set(PLAYBACK);
        service.handleInlineTimeUpdate({ currentTime: 130, duration: 6000 });
    };

    it('says a stream plays only once the engine reports time', () => {
        inlinePlayback.set(PLAYBACK);
        expect(service.playbackLive()).toBe(false);
        playInline();
        expect(service.playbackLive()).toBe(true);

        service.beginPlayback();
        expect(service.playbackLive()).toBe(false);
        playInline();
        service.reset();
        expect(service.playbackLive()).toBe(false);
    });

    it('waits for playback on open, on retry and after switching copies', () => {
        inlinePlayback.set(PLAYBACK);
        const loading = { currentTime: 0, duration: 0, playing: false };
        const running = { currentTime: 130, duration: 6000, playing: true };
        service.handleInlineTimeUpdate(loading);
        expect(service.playbackLive()).toBe(false);
        service.handleInlineTimeUpdate({ ...loading, playbackFailed: true });
        expect(service.playbackLive()).toBe(false);

        service.handleInlineTimeUpdate(running);
        expect(service.playbackLive()).toBe(true);
        const paused = { ...running, playing: false };
        service.handleInlineTimeUpdate(paused);
        expect(service.playbackLive()).toBe(true);
        expect(acceptTimeUpdate).toHaveBeenLastCalledWith(paused);

        service.handleInlineTimeUpdate({ ...paused, playbackFailed: true });
        expect(service.playbackLive()).toBe(false);
        service.handleInlineTimeUpdate(paused);
        expect(service.playbackLive()).toBe(false);
        expect(multiSource.failover).not.toHaveBeenCalled();
        service.handleInlineTimeUpdate(running);
        expect(service.playbackLive()).toBe(true);

        service.beginPlayback();
        service.handleInlineTimeUpdate(loading);
        expect(service.playbackLive()).toBe(false);
    });

    it('counts an external player from the moment its window is open', () => {
        const session = (status: ExternalPlayerSession['status']) =>
            externalPlayback.set({ status } as ExternalPlayerSession);
        session('launching');
        expect(service.playbackLive()).toBe(false);
        session('opened');
        expect(service.playbackLive()).toBe(true);
    });

    it('reports the resume point until the engine has reached it', () => {
        acceptTimeUpdate.mockReturnValueOnce(false);
        playInline();
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(120);
        acceptTimeUpdate.mockReturnValueOnce(true);
        playInline();
        expect(multiSource.reportPosition).toHaveBeenLastCalledWith(130);
    });

    it('clears a failure only when the picked copy starts', async () => {
        playInline();
        multiSource.failover.mockResolvedValue(null);
        await service.onPlaybackFailed();
        expect(service.playbackLive()).toBe(false);
        expect(notifications.info).not.toHaveBeenCalled();

        multiSource.play.mockResolvedValueOnce(false);
        service.playFromSource('other:7');
        await Promise.resolve();
        expect(service.playbackLive()).toBe(false);

        multiSource.play.mockResolvedValueOnce(true);
        service.playFromSource('other:7');
        await Promise.resolve();
        expect(service.playbackLive()).toBe(true);
    });

    it.each([
        [false, 'PORTALS.MULTI_SOURCE.SWITCHED_TO'],
        [true, 'PORTALS.MULTI_SOURCE.SWITCHED_TO_AUDIO_MAY_DIFFER'],
    ])(
        'announces an automatic switch with a way back, audio differs=%s',
        async (audioMayDiffer, key) => {
            multiSource.failover.mockResolvedValue({
                audioMayDiffer,
                playlistName: 'Living room',
            });
            await service.onPlaybackFailed();
            const [message, params, { action }] =
                notifications.info.mock.calls[0];
            expect([message, params]).toEqual([
                key,
                { playlist: 'Living room' },
            ]);

            multiSource.previousSourceId.mockReturnValueOnce(null);
            action.run();
            expect(multiSource.play).not.toHaveBeenCalled();
            multiSource.previousSourceId.mockReturnValueOnce('own:1');
            action.run();
            expect(multiSource.play).toHaveBeenCalledWith('own:1');
        }
    );

    it('hands pins and checks to the session', () => {
        service.pinSource('other:7');
        service.checkSource('other:7');
        expect(multiSource.togglePin).toHaveBeenCalledWith('other:7');
        expect(multiSource.check).toHaveBeenCalledWith('other:7');
    });

    it('says when the switch setting could not be saved', async () => {
        settings.updateSettings.mockResolvedValueOnce(undefined);
        service.setAutoFailover(true);
        await Promise.resolve();
        expect(settings.updateSettings).toHaveBeenCalledWith({
            vodAutoFailover: true,
        });
        expect(notifications.error).not.toHaveBeenCalled();

        settings.updateSettings.mockRejectedValueOnce(new Error('disk full'));
        service.setAutoFailover(false);
        await new Promise((done) => setTimeout(done));
        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.SETTINGS_SAVE_FAILED'
        );
    });

    it('offers automatic switching only where failures are reported', () => {
        expect(service.autoFailoverSupported()).toBe(true);
        player.set(VideoPlayer.MPV);
        expect(service.autoFailoverSupported()).toBe(false);
    });

    it('speaks of the copy Play starts, then of the one that plays', () => {
        expect(service.currentSource()?.id).toBe('own:1');
        expect(service.activeAlternativeSource()).toBeNull();

        sources.set([
            copy('own', 1),
            copy('other', 7, { isActive: true }),
            copy('third', 8, { isPinned: true }),
        ]);
        expect(service.primaryIsPinnedCopy()).toBe(true);
        expect(service.primaryTarget()).toEqual({
            playlistId: 'third',
            contentId: 8,
        });
        expect(service.currentSource()?.id).toBe('third:8');
        inlinePlayback.set(PLAYBACK);
        expect(service.currentSource()?.id).toBe('other:7');
        expect(service.activeAlternativeSource()).toEqual({
            playlistId: 'other',
            contentXtreamId: 7,
            contentType: 'vod',
        });
    });

    it('counts versions within the playlist Play uses', () => {
        expect(service.versions()).toBeNull();
        sources.set([copy('own', 1), copy('own', 2), copy('other', 7)]);
        expect(service.versions()?.count).toBe(2);
    });

    it('resumes a copy from its own row, but not a watched one', async () => {
        const other = copy('other', 7);
        await expect(service.resumeSecondsFor(other)).resolves.toBeNull();
        positions.getPlaybackPosition.mockResolvedValue(position(900));
        await expect(service.resumeSecondsFor(other)).resolves.toBe(900);
        positions.getPlaybackPosition.mockResolvedValue(position(5990));
        await expect(service.resumeSecondsFor(other)).resolves.toBeNull();
        expect(positions.getPlaybackPosition).toHaveBeenCalledWith(
            'other',
            7,
            'vod'
        );
    });
});
