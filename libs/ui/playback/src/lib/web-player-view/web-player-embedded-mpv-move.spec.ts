import { signal } from '@angular/core';
import { InlinePlaybackPlayer } from '@iptvnator/playback/util';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { PlaybackRecoverySession } from './playback-recovery-session';
import { WebPlayerEmbeddedMpvMove } from './web-player-embedded-mpv-move';

const MOVIE: ResolvedPortalPlayback = {
    streamUrl: 'https://media.example/movie/1001.mkv',
    title: 'Movie',
    startTime: 120,
};

function setup(
    options: {
        playback?: ResolvedPortalPlayback;
        isLive?: boolean;
        playerOverride?: VideoPlayer | null;
        savedPlayer?: VideoPlayer;
    } = {}
) {
    const playback = signal(options.playback ?? MOVIE);
    const recovery = new PlaybackRecoverySession();
    const settings = {
        player: signal(options.savedPlayer ?? VideoPlayer.VideoJs),
        updateSettings: jest.fn().mockResolvedValue(undefined),
    };
    const move = new WebPlayerEmbeddedMpvMove({
        playback,
        isLive: signal(options.isLive ?? false),
        playerOverride: signal(options.playerOverride ?? null),
        recovery,
        settings: settings as never,
    });
    return { move, playback, recovery, settings };
}

describe('WebPlayerEmbeddedMpvMove', () => {
    it('moves a playback whose player follows the saved setting', () => {
        expect(setup().move.canMove()).toBe(true);
        expect(
            setup({
                playerOverride: VideoPlayer.Html5Player,
                savedPlayer: VideoPlayer.Html5Player,
            }).move.canMove()
        ).toBe(true);
    });

    it('refuses DASH, DRM and host-pinned playback', () => {
        expect(
            setup({
                playback: { ...MOVIE, streamUrl: 'https://cdn.example/a.mpd' },
            }).move.canMove()
        ).toBe(false);
        expect(
            setup({
                playback: {
                    ...MOVIE,
                    drm: { licenseType: 'clearkey' } as never,
                },
            }).move.canMove()
        ).toBe(false);
        expect(
            setup({ playerOverride: VideoPlayer.Html5Player }).move.canMove()
        ).toBe(false);
    });

    it('saves Embedded MPV and drops a recovery switch override', () => {
        const { move, recovery, settings } = setup();
        recovery.syncSession('movie');
        recovery.beginPlayerSwitch(InlinePlaybackPlayer.Html5, false);

        move.move(30);

        expect(settings.updateSettings).toHaveBeenCalledWith({
            player: VideoPlayer.EmbeddedMpv,
        });
        expect(recovery.temporaryPlayerOverride()).toBeNull();
    });

    it('hands the VOD position to Embedded MPV for this playback only', () => {
        const { move, playback } = setup();
        expect(move.playback()).toBe(MOVIE);

        move.move(1532.4);
        expect(move.playback()).toEqual({ ...MOVIE, startTime: 1532.4 });

        playback.set({ ...MOVIE, streamUrl: 'https://media.example/2.mkv' });
        expect(move.playback().startTime).toBe(120);
    });

    it('keeps the live edge and ignores unusable positions', () => {
        const live = setup({ isLive: true });
        live.move.move(600);
        expect(live.move.playback()).toBe(MOVIE);

        const vod = setup();
        vod.move.move(Number.NaN);
        vod.move.move(0);
        expect(vod.move.playback()).toBe(MOVIE);
    });
});
