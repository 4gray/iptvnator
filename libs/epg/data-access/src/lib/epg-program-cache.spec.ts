import { identity } from 'rxjs';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgProgramCache } from './epg-program-cache';

const NOW = Date.parse('2026-04-11T10:59:30.000Z');

function program(stop: string): EpgProgram {
    return {
        start: '2026-04-11T10:00:00.000Z',
        stop,
        channel: 'guide-news',
        title: 'Synthetic programme',
        desc: null,
        category: null,
    } as EpgProgram;
}

describe('EpgProgramCache', () => {
    let offsetMinutes = 0;
    let cache: EpgProgramCache;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(NOW);
        offsetMinutes = 0;
        cache = new EpgProgramCache(
            () => offsetMinutes,
            () => identity
        );
    });

    afterEach(() => jest.useRealTimers());

    it('drops an entry once its programme has ended, inside the TTL', () => {
        cache.set('guide-news', program('2026-04-11T11:00:00.000Z'), 0);
        expect(cache.get('guide-news')?.program?.title).toBe(
            'Synthetic programme'
        );
        expect(cache.getFresh('guide-news', Date.now())).toBeDefined();

        jest.advanceTimersByTime(31_500);

        expect(cache.getFresh('guide-news', Date.now())).toBeUndefined();
        expect(cache.get('guide-news')).toBeUndefined();
    });

    it('measures the end on the provider clock of the entry', () => {
        // A +60 min display offset: the provider clock is an hour behind.
        offsetMinutes = 60;
        cache.set('guide-news', program('2026-04-11T10:30:00.000Z'), 60);

        expect(cache.get('guide-news')).toBeDefined();
    });

    it('keeps an empty answer for the TTL', () => {
        cache.set('guide-empty', null, 0);
        jest.advanceTimersByTime(59_000);
        expect(cache.get('guide-empty')).toBeDefined();
        jest.advanceTimersByTime(1_000);
        expect(cache.get('guide-empty')).toBeUndefined();
    });
});
