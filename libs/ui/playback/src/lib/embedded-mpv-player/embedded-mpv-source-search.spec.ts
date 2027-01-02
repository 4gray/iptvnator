import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PLAYBACK_SOURCE_SEARCH } from '../playback-diagnostic-panel/playback-source-search';
import { connectEmbeddedMpvSourceSearch } from './embedded-mpv-source-search';

describe('connectEmbeddedMpvSourceSearch', () => {
    const setup = (isMain = true, provide = true) => {
        const calls: string[] = [];
        const state = signal<'playing' | 'failed' | 'other'>('other');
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
                          },
                      },
                  ]
                : [],
        });
        const search = TestBed.runInInjectionContext(() =>
            connectEmbeddedMpvSourceSearch(state, () => isMain)
        );
        const set = (next: 'playing' | 'failed' | 'other') => {
            state.set(next);
            TestBed.tick();
        };
        return { calls, search, set };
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

    it('stays silent for a multiview tile', () => {
        const { calls, set } = setup(false);
        set('failed');
        set('playing');
        expect(calls).toEqual([]);
    });

    it('does nothing on a page without a source search', () => {
        expect(setup(true, false).search).toBeNull();
    });
});
