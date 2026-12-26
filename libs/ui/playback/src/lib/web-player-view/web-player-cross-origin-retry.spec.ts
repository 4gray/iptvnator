import { signal } from '@angular/core';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    type ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { WebPlayerCrossOriginRetry } from './web-player-cross-origin-retry';

const MOVIE: ResolvedPortalPlayback = {
    streamUrl: 'https://provider.example/movie/1.mkv',
    title: 'Synthetic movie',
    isLive: false,
};

function issue(patch: Partial<PlaybackDiagnostic> = {}): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.NetworkError,
        ...patch,
    } as PlaybackDiagnostic;
}

function setup(playback: ResolvedPortalPlayback = MOVIE, supported = true) {
    const player = signal(VideoPlayer.VideoJs);
    const sessionKey = signal('movie-1');
    const source = signal(playback);
    const reload = vi.fn();
    const retry = new WebPlayerCrossOriginRetry({
        supported: () => supported,
        playback: source,
        isLive: () => source().isLive === true,
        sessionKey,
        player,
        reload,
    });
    return { retry, player, sessionKey, source, reload };
}

describe('WebPlayerCrossOriginRetry', () => {
    it.each([
        PlaybackDiagnosticCode.NetworkError,
        PlaybackDiagnosticCode.UnsupportedContainer,
        PlaybackDiagnosticCode.UnknownPlaybackError,
    ])('restarts a movie once with CORS after %s', (code) => {
        const { retry, reload } = setup();
        expect(retry.active()).toBe(false);

        expect(retry.tryRetry(issue({ code }))).toBe(true);
        expect(retry.active()).toBe(true);
        expect(retry.tryRetry(issue({ code }))).toBe(false);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('gives another engine, stream or video its own plain first attempt', () => {
        const { retry, player, sessionKey, source } = setup();
        retry.tryRetry(issue());

        player.set(VideoPlayer.Html5Player);
        expect(retry.active()).toBe(false);
        player.set(VideoPlayer.VideoJs);
        source.set({ ...MOVIE, streamUrl: 'https://provider.example/2.mkv' });
        expect(retry.active()).toBe(false);
        source.set(MOVIE);
        sessionKey.set('movie-2');
        expect(retry.active()).toBe(false);
    });

    it.each<[string, ResolvedPortalPlayback, Partial<PlaybackDiagnostic>]>([
        ['live streams', { ...MOVIE, isLive: true }, {}],
        ['HLS', { ...MOVIE, streamUrl: 'https://provider.example/1.m3u8' }, {}],
        ['single-use links', { ...MOVIE, requiresFreshStreamUrl: true }, {}],
        ['HTTP errors', MOVIE, { httpStatus: 404 }],
        [
            'decode errors',
            MOVIE,
            { code: PlaybackDiagnosticCode.MediaDecodeError },
        ],
    ])('leaves %s alone', (_name, playback, patch) => {
        const { retry, reload } = setup(playback);
        expect(retry.tryRetry(issue(patch))).toBe(false);
        expect(reload).not.toHaveBeenCalled();
    });

    it('does nothing where the runtime cannot add missing CORS headers', () => {
        const { retry } = setup(MOVIE, false);
        expect(retry.tryRetry(issue())).toBe(false);
    });

    it('restarts a playing movie with CORS on request, once', () => {
        const { retry, reload } = setup();

        expect(retry.reloadReadable()).toBe(true);
        expect(retry.active()).toBe(true);
        expect(retry.reloadReadable()).toBe(false);
        expect(reload).toHaveBeenCalledTimes(1);
        expect(retry.takeReadableLost()).toBe(false);
    });

    it('starts a movie again without CORS when the reload a reader asked for does not play', () => {
        const { retry, reload } = setup();
        expect(retry.reloadReadable()).toBe(true);

        // The failure is not shown: the movie goes back to how it played.
        expect(retry.tryRetry(issue())).toBe(true);
        expect(retry.active()).toBe(false);
        expect(reload).toHaveBeenCalledTimes(2);
        expect(retry.takeReadableLost()).toBe(true);
        expect(retry.takeReadableLost()).toBe(false);

        // CORS is known not to work for this movie: nobody gets it again.
        expect(retry.reloadReadable()).toBe(false);
        expect(retry.tryRetry(issue())).toBe(false);
        expect(reload).toHaveBeenCalledTimes(2);
    });

    it('keeps a failure retry that fails as a failure', () => {
        const { retry, reload } = setup();
        expect(retry.tryRetry(issue())).toBe(true);
        expect(retry.tryRetry(issue())).toBe(false);
        expect(retry.active()).toBe(true);
        expect(reload).toHaveBeenCalledTimes(1);
        expect(retry.takeReadableLost()).toBe(false);
    });

    it.each<[string, ResolvedPortalPlayback, boolean]>([
        ['live streams', { ...MOVIE, isLive: true }, true],
        [
            'HLS',
            { ...MOVIE, streamUrl: 'https://provider.example/1.m3u8' },
            true,
        ],
        ['single-use links', { ...MOVIE, requiresFreshStreamUrl: true }, true],
        ['a runtime that cannot add CORS headers', MOVIE, false],
    ])('refuses a request for %s', (_name, playback, supported) => {
        const { retry, reload } = setup(playback, supported);
        expect(retry.reloadReadable()).toBe(false);
        expect(reload).not.toHaveBeenCalled();
    });
});
