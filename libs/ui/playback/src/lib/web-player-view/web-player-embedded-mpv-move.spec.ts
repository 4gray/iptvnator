import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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
    const player = signal(VideoPlayer.VideoJs);
    const sessionKey = signal('movie');
    const recovery = new PlaybackRecoverySession();
    const settings = {
        player: signal(options.savedPlayer ?? VideoPlayer.VideoJs),
    };
    const move = TestBed.runInInjectionContext(
        () =>
            new WebPlayerEmbeddedMpvMove({
                playback,
                isLive: signal(options.isLive ?? false),
                player,
                playerOverride: signal(options.playerOverride ?? null),
                sessionKey,
                recovery,
                settings: settings as never,
            })
    );
    /** Renders `next` in the view and lets the move observe it. */
    const render = (next: VideoPlayer) => {
        player.set(next);
        TestBed.tick();
    };
    return { move, playback, recovery, render, sessionKey, settings };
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

    it('selects Embedded MPV for this video and drops a recovery override', () => {
        const { move, recovery, settings } = setup();
        recovery.syncSession('movie');
        recovery.beginPlayerSwitch(InlinePlaybackPlayer.Html5, false);
        expect(move.selected()).toBeNull();

        move.move(30);

        expect(move.selected()).toBe(VideoPlayer.EmbeddedMpv);
        expect(settings.player()).toBe(VideoPlayer.VideoJs);
        expect(recovery.temporaryPlayerOverride()).toBeNull();
    });

    it('ends the choice with the next video', () => {
        const { move, sessionKey } = setup();
        move.move(30);

        sessionKey.set('next-movie');
        expect(move.selected()).toBeNull();

        // Coming back to the first video does not revive it either.
        sessionKey.set('movie');
        expect(move.selected()).toBeNull();
    });

    it('yields to a player the user saves during the video', () => {
        const { move, settings } = setup();
        move.move(30);

        settings.player.set(VideoPlayer.Html5Player);
        expect(move.selected()).toBeNull();
    });

    it('stays ended when the user saves the earlier player again', () => {
        const { move, settings } = setup();
        move.move(30);

        settings.player.set(VideoPlayer.Html5Player);
        expect(move.selected()).toBeNull();
        settings.player.set(VideoPlayer.VideoJs);
        expect(move.selected()).toBeNull();
    });

    it('hands the VOD position to Embedded MPV for this playback only', () => {
        const { move, playback } = setup();
        expect(move.playback()).toBe(MOVIE);

        move.move(1532.4);
        expect(move.playback()).toEqual({ ...MOVIE, startTime: 1532.4 });

        playback.set({ ...MOVIE, streamUrl: 'https://media.example/2.mkv' });
        expect(move.playback().startTime).toBe(120);
    });

    it('hands the position to the one Embedded MPV run the move starts', () => {
        const { move, render } = setup();
        render(VideoPlayer.VideoJs);

        move.move(30);
        // Another web engine rendered before Embedded MPV (a recovery switch
        // settling first) keeps the handoff for the run still to come.
        render(VideoPlayer.Html5Player);
        expect(move.playback().startTime).toBe(30);

        render(VideoPlayer.EmbeddedMpv);
        expect(move.playback().startTime).toBe(30);

        // Leaving Embedded MPV ends the handoff, so a later return through
        // the settings starts like any other Embedded MPV run.
        render(VideoPlayer.Html5Player);
        render(VideoPlayer.EmbeddedMpv);
        expect(move.playback()).toBe(MOVIE);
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
