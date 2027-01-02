import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PLAYBACK_SOURCE_SEARCH } from '../playback-diagnostic-panel/playback-source-search';
import {
    connectEmbeddedMpvSourceSearch,
    EMBEDDED_MPV_DROP_GRACE_MS,
    mpvStreamFailed,
} from './embedded-mpv-source-search';

describe('connectEmbeddedMpvSourceSearch', () => {
    const setup = (isMain = true, provide = true) => {
        const calls: string[] = [];
        const state = signal<'playing' | 'failed' | 'other'>('other');
        const reconnect = signal<{ attempt: number } | null>(null);
        TestBed.configureTestingModule({
            providers: provide
                ? [
                      {
                          provide: PLAYBACK_SOURCE_SEARCH,
                          useValue: {
                              searchOffer: signal(null),
                              findWorking: () => calls.push('find'),
                              onPlaybackStarted: () => calls.push('started'),
                              onPlaybackFailed: () => calls.push('failed'),
                              onStreamDropped: () => calls.push('dropped'),
                          },
                      },
                  ]
                : [],
        });
        const search = TestBed.runInInjectionContext(() =>
            connectEmbeddedMpvSourceSearch({
                isPlaying: computed(() => state() === 'playing'),
                isErrored: computed(() => state() === 'failed'),
                isLiveEnded: signal(false),
                reconnectInfo: reconnect,
                multiviewSlot: signal(isMain ? 1 : 2),
                sharedControls: {
                    state: signal({ status: 'idle', audioTracks: [] }),
                } as never,
            })
        );
        const set = (next: 'playing' | 'failed' | 'other') => {
            state.set(next);
            TestBed.tick();
        };
        const retry = (attempt: number | null) => {
            reconnect.set(attempt === null ? null : { attempt });
            TestBed.tick();
        };
        return { calls, retry, search, set };
    };

    it('reports each change of the stream once', () => {
        const { calls, set } = setup();
        set('failed');
        set('failed');
        set('other');
        set('failed');
        set('playing');
        expect(calls).toEqual(['failed', 'failed', 'started']);
    });

    it('gives a stream that played and dropped time to reconnect', () => {
        vi.useFakeTimers();
        const { calls, set } = setup();
        set('playing');
        set('failed');
        set('other');
        vi.advanceTimersByTime(EMBEDDED_MPV_DROP_GRACE_MS);
        expect(calls).toEqual(['started', 'dropped']);

        set('playing');
        set('failed');
        vi.advanceTimersByTime(EMBEDDED_MPV_DROP_GRACE_MS);
        expect(calls).toEqual([
            'started',
            'dropped',
            'started',
            'dropped',
            'failed',
        ]);
        vi.useRealTimers();
    });

    it('reports a break the engine repairs by itself', () => {
        const { calls, retry, set } = setup();
        set('playing');
        // The engine goes through loading into its first reconnects.
        set('other');
        retry(1);
        retry(2);
        retry(null);
        set('playing');
        expect(calls).toEqual(['started', 'dropped', 'started']);

        set('other');
        retry(1);
        retry(3);
        expect(calls.slice(3)).toEqual(['dropped', 'failed']);
    });

    it('stays silent for a multiview tile', () => {
        const { calls, set } = setup(false);
        set('failed');
        set('playing');
        expect(calls).toEqual([]);
    });

    it('does nothing on a page without a source search', () => {
        expect(setup(true, false).search).toBeNull();
    });

    it('counts a stream as lost from the third reconnect attempt', () => {
        expect(mpvStreamFailed(undefined, true)).toBe(true);
        expect(mpvStreamFailed(undefined, false)).toBe(false);
        expect(mpvStreamFailed(1, true)).toBe(false);
        expect(mpvStreamFailed(2, true)).toBe(false);
        expect(mpvStreamFailed(3, false)).toBe(true);
    });
});
