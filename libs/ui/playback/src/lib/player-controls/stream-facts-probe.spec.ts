import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { StreamPassportFacts } from '@iptvnator/shared/interfaces';
import { PLAYBACK_SOURCE_SEARCH } from '../playback-diagnostic-panel/playback-source-search';
import type {
    PlayerController,
    PlayerControlsState,
} from './player-controls.model';
import type { PlayerStreamStats } from './player-stream-stats.model';
import {
    connectStreamFactsProbe,
    readStreamFacts,
    STREAM_FACTS_AFTER_MS,
} from './stream-facts-probe';

describe('stream facts probe', () => {
    const stats = (values: Partial<PlayerStreamStats>) =>
        values as PlayerStreamStats;
    const setup = (
        sample: () => PlayerStreamStats | null,
        listen = true,
        main = true
    ) => {
        const state = signal({
            status: 'loading',
            audioTracks: [
                { id: 1, label: 'English', selected: true, language: 'ENG' },
                { id: 2, label: 'German', selected: false, language: 'deu ' },
                { id: 3, label: 'Track 3', selected: false },
                { id: 4, label: 'English 2', selected: false, language: 'eng' },
            ],
        } as PlayerControlsState);
        const controller = {
            state,
            streamStats: { sample },
        } as unknown as PlayerController;
        const facts: StreamPassportFacts[] = [];
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PLAYBACK_SOURCE_SEARCH,
                    useValue: listen
                        ? { onStreamFacts: (value) => facts.push(value) }
                        : {},
                },
            ],
        });
        TestBed.runInInjectionContext(() =>
            connectStreamFactsProbe(
                () => controller,
                () => main
            )
        );
        const set = (status: PlayerControlsState['status']) => {
            state.update((value) => ({ ...value, status }));
            TestBed.tick();
        };
        return { controller, facts, set };
    };

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('reads the facts once the stream has played without a break', () => {
        const sample = vi.fn(() =>
            stats({
                width: 1920,
                height: 1080,
                fps: 44.7,
                nominalFps: 50,
                videoCodec: 'h264',
                audioCodec: 'aac',
                videoBitrateBps: 5_000_000,
                audioBitrateBps: 128_000,
            })
        );
        const { facts, set } = setup(sample);

        set('playing');
        vi.advanceTimersByTime(STREAM_FACTS_AFTER_MS - 1000);
        set('loading');
        vi.advanceTimersByTime(STREAM_FACTS_AFTER_MS);
        expect(facts).toEqual([]);

        set('playing');
        vi.advanceTimersByTime(STREAM_FACTS_AFTER_MS);
        expect(facts).toEqual([
            {
                width: 1920,
                height: 1080,
                fps: 50,
                videoCodec: 'h264',
                audioCodec: 'aac',
                audioLanguages: ['eng', 'deu'],
                bitrateBps: 5_128_000,
            },
        ]);
    });

    it('hands over nothing when the engine knows nothing or fails', () => {
        const estimate = setup(() => stats({ height: 720, fps: 22.5 }));
        expect(readStreamFacts(estimate.controller)?.fps).toBe(25);
        TestBed.resetTestingModule();
        const odd = setup(() => stats({ height: 720, fps: 12.4 }));
        expect(readStreamFacts(odd.controller)?.fps).toBe(12);
        TestBed.resetTestingModule();
        const empty = setup(() => stats({ width: 0, fps: Number.NaN }));
        expect(readStreamFacts(empty.controller)).toBeNull();
        const broken = {
            ...empty.controller,
            streamStats: {
                sample: () => {
                    throw new Error('torn down');
                },
            },
        } as PlayerController;
        expect(readStreamFacts(broken)).toBeNull();
    });

    it('stays idle in a multiview tile', () => {
        const { facts, set } = setup(() => stats({ height: 720 }), true, false);
        set('playing');
        vi.advanceTimersByTime(STREAM_FACTS_AFTER_MS);
        expect(facts).toEqual([]);
    });

    it('stays idle on a page that does not ask for facts', () => {
        const sample = vi.fn(() => stats({ height: 720 }));
        const { set } = setup(sample, false);
        set('playing');
        vi.advanceTimersByTime(STREAM_FACTS_AFTER_MS);
        expect(sample).not.toHaveBeenCalled();
    });
});
