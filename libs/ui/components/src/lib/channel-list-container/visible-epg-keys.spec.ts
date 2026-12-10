import { EpgProgram } from '@iptvnator/shared/interfaces';
import { M3U_CHANNEL_LIST_FAST_PATH_KILL_SWITCH_KEY } from './epg-enrichment.util';
import {
    isVisibleRowsEpgEnabled,
    M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY,
    mergeVisibleEpg,
    missingEpgKeys,
    VISIBLE_EPG_MAP_LIMIT,
    VisibleEpgKeys,
} from './visible-epg-keys';

const program = (channel: string): EpgProgram => ({
    start: '2026-04-11T10:00:00.000Z',
    stop: '2026-04-11T11:00:00.000Z',
    channel,
    title: channel,
    desc: null,
    category: null,
});

describe('VisibleEpgKeys', () => {
    it('counts a key shown by several rows once and reports real changes only', () => {
        const keys = new VisibleEpgKeys();
        const changes = jest.fn();
        keys.changes.subscribe(changes);

        keys.add('news');
        keys.add('news');
        keys.add('sport');
        expect(keys.keys()).toEqual(['news', 'sport']);
        expect(changes).toHaveBeenCalledTimes(2);

        keys.remove('news');
        expect(keys.keys()).toEqual(['news', 'sport']);
        keys.remove('news');
        keys.remove('unknown');
        expect(keys.keys()).toEqual(['sport']);
        expect(changes).toHaveBeenCalledTimes(3);
    });
});

describe('visible EPG map helpers', () => {
    it('treats a null answer as known', () => {
        const map = new Map([
            ['news', program('news')],
            ['silent', null],
        ]);
        expect(missingEpgKeys(['news', 'silent', 'sport'], map)).toEqual([
            'sport',
        ]);
    });

    it('merges an answer and records left-out keys as null', () => {
        const merged = mergeVisibleEpg(
            new Map([['news', program('news')]]),
            ['sport', 'silent'],
            new Map([['sport', program('sport')]]),
            ['sport', 'silent']
        );
        expect([...merged.keys()]).toEqual(['news', 'sport', 'silent']);
        expect(merged.get('silent')).toBeNull();
    });

    it('sheds rows that are no longer rendered once the map is large', () => {
        const current = new Map<string, EpgProgram | null>(
            Array.from({ length: VISIBLE_EPG_MAP_LIMIT + 1 }, (_, index) => [
                `ch-${index}`,
                null,
            ])
        );
        const merged = mergeVisibleEpg(
            current,
            ['new'],
            new Map([['new', program('new')]]),
            ['ch-5', 'new']
        );
        expect([...merged.keys()]).toEqual(['ch-5', 'new']);
    });
});

describe('isVisibleRowsEpgEnabled', () => {
    afterEach(() => localStorage.clear());

    it('is on by default and off behind either kill switch', () => {
        expect(isVisibleRowsEpgEnabled()).toBe(true);
        localStorage.setItem(M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY, 'off');
        expect(isVisibleRowsEpgEnabled()).toBe(false);
        localStorage.clear();
        localStorage.setItem(M3U_CHANNEL_LIST_FAST_PATH_KILL_SWITCH_KEY, 'off');
        expect(isVisibleRowsEpgEnabled()).toBe(false);
    });
});
