import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { createMiniPlayerSource, MINI_PLAYER_HOST } from './mini-player-source';
import { MiniPlayerService } from './mini-player.service';

const playback = {
    streamUrl: 'http://provider.test/live/1.m3u8',
    title: 'News 24',
} as ResolvedPortalPlayback;

function report(currentTime: number, playing = true): PlayerTimeUpdate {
    return { currentTime, duration: 0, playing } as PlayerTimeUpdate;
}

describe('createMiniPlayerSource', () => {
    function setup(insideMiniPlayer = false) {
        const service = {
            pageStreamOpened: jest.fn(),
            pageStreamClosed: jest.fn(),
        };
        TestBed.configureTestingModule({
            providers: [{ provide: MiniPlayerService, useValue: service }],
        });
        const player = createEnvironmentInjector(
            insideMiniPlayer
                ? [{ provide: MINI_PLAYER_HOST, useValue: true }]
                : [],
            TestBed.inject(EnvironmentInjector)
        );
        const streamUrl = signal<string | null>(null);
        const source = runInInjectionContext(player, () =>
            createMiniPlayerSource(streamUrl, () => VideoPlayer.Html5Player)
        );
        return { service, player, streamUrl, source };
    }

    afterEach(() => jest.useRealTimers());

    it('reports the stream of a page player as it comes and goes', () => {
        const { service, streamUrl } = setup();
        TestBed.tick();
        expect(service.pageStreamOpened).not.toHaveBeenCalled();

        streamUrl.set(playback.streamUrl);
        TestBed.tick();
        expect(service.pageStreamOpened).toHaveBeenCalledTimes(1);

        streamUrl.set(null);
        TestBed.tick();
        expect(service.pageStreamClosed).toHaveBeenCalledWith(null);
    });

    it('offers a playing stream when the player is destroyed', () => {
        const { service, player, streamUrl, source } = setup();
        streamUrl.set(playback.streamUrl);
        TestBed.tick();
        source.started(playback);
        source.position(report(41), false);

        player.destroy();

        expect(service.pageStreamClosed).toHaveBeenCalledWith({
            playback,
            isLive: false,
            position: 41,
            // The engine the page played it with goes along.
            player: VideoPlayer.Html5Player,
        });
    });

    it('offers nothing once paused, stalled or ended', () => {
        jest.useFakeTimers();
        for (const stop of [
            (source: ReturnType<typeof setup>['source']) =>
                source.position(report(41, false), false),
            () => jest.advanceTimersByTime(5000),
            (source: ReturnType<typeof setup>['source']) => source.ended(),
        ]) {
            TestBed.resetTestingModule();
            const { service, player, streamUrl, source } = setup();
            streamUrl.set(playback.streamUrl);
            TestBed.tick();
            source.started(playback);
            source.position(report(40), false);
            stop(source);

            player.destroy();

            expect(service.pageStreamClosed).toHaveBeenCalledWith(null);
        }
    });

    it('forgets the previous stream when the player switches to another', () => {
        const { service, player, streamUrl, source } = setup();
        streamUrl.set(playback.streamUrl);
        TestBed.tick();
        source.started(playback);
        source.position(report(41), true);

        // The next channel is still loading when the page is left.
        streamUrl.set('http://provider.test/live/2.m3u8');
        TestBed.tick();
        player.destroy();

        expect(service.pageStreamClosed).toHaveBeenCalledWith(null);
    });

    it('never hands over the mini player itself', () => {
        const { service, player, streamUrl, source } = setup(true);
        streamUrl.set(playback.streamUrl);
        TestBed.tick();
        source.started(playback);
        source.position(report(41), true);
        player.destroy();

        expect(service.pageStreamOpened).not.toHaveBeenCalled();
        expect(service.pageStreamClosed).not.toHaveBeenCalled();
    });
});
