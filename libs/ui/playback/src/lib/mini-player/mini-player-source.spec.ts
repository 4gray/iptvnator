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
    function setup(insideMiniPlayer = false, canMove = signal(true)) {
        const service = {
            pageStreamOpened: vi.fn(),
            pageStreamClosed: vi.fn(),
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
            createMiniPlayerSource(
                streamUrl,
                () => VideoPlayer.Html5Player,
                canMove
            )
        );
        return { service, player, streamUrl, source };
    }

    afterEach(() => vi.useRealTimers());

    it('reports the stream of a page player as it comes and goes', () => {
        const { service, streamUrl } = setup();
        TestBed.tick();
        expect(service.pageStreamOpened).not.toHaveBeenCalled();

        streamUrl.set(playback.streamUrl);
        TestBed.tick();
        expect(service.pageStreamOpened).toHaveBeenCalledTimes(1);

        streamUrl.set(null);
        TestBed.tick();
        expect(service.pageStreamClosed).toHaveBeenCalledWith(
            null,
            expect.any(Function)
        );
    });

    it('checks freshness and transfer eligibility before navigation and handover', () => {
        vi.useFakeTimers();
        const canMove = signal(true);
        const { service, player, streamUrl, source } = setup(false, canMove);
        streamUrl.set(playback.streamUrl);
        TestBed.tick();
        const ready = service.pageStreamOpened.mock.calls[0][2];
        expect(ready()).toBe(false);
        source.started(playback);
        expect(ready()).toBe(false);
        source.position(report(1), false);
        expect(ready()).toBe(true);
        source.position(report(2, false), false);
        expect(ready()).toBe(false);
        source.position(report(3), false);
        vi.advanceTimersByTime(5000);
        expect(ready()).toBe(false);
        source.position(report(4), false);
        expect(ready()).toBe(true);
        canMove.set(false);
        expect(ready()).toBe(false);
        TestBed.tick();
        player.destroy();
        expect(service.pageStreamClosed).toHaveBeenCalledWith(null, ready);
    });

    it('offers a playing stream when the player is destroyed', () => {
        const { service, player, streamUrl, source } = setup();
        streamUrl.set(playback.streamUrl);
        TestBed.tick();
        source.started(playback);
        source.position(report(41), false);

        player.destroy();

        expect(service.pageStreamClosed).toHaveBeenCalledWith(
            {
                playback,
                isLive: false,
                position: 41,
                // The engine the page played it with goes along.
                player: VideoPlayer.Html5Player,
            },
            expect.any(Function)
        );
    });

    it('offers nothing once paused, stalled or ended', () => {
        vi.useFakeTimers();
        for (const stop of [
            (source: ReturnType<typeof setup>['source']) =>
                source.position(report(41, false), false),
            () => vi.advanceTimersByTime(5000),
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

            expect(service.pageStreamClosed).toHaveBeenCalledWith(
                null,
                expect.any(Function)
            );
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

        expect(service.pageStreamClosed).toHaveBeenCalledWith(
            null,
            expect.any(Function)
        );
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
