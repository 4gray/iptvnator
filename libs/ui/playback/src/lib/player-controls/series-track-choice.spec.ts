import type { PlayerTrack } from './player-controls.model';
import {
    SERIES_TRACKS_LIMIT,
    SERIES_TRACKS_STORAGE_KEY,
    SeriesTrackChoiceStore,
    describeSeriesTrack,
    findSeriesTrack,
} from './series-track-choice';

const track = (id: number, language?: string, title?: string): PlayerTrack => ({
    id,
    label: `Track ${id}`,
    selected: false,
    language,
    title,
});

describe('findSeriesTrack', () => {
    const find = (
        first: PlayerTrack[],
        pickedId: number,
        next: PlayerTrack[]
    ) => {
        const pick = describeSeriesTrack(first, pickedId);
        return pick && (findSeriesTrack(next, pick)?.id ?? null);
    };

    it('prefers the title within the language over the place', () => {
        expect(
            find([track(1, 'eng', 'Forced'), track(2, 'eng', 'Full')], 2, [
                track(5, 'en', 'Full'),
                track(6, 'en', 'Forced'),
            ])
        ).toBe(5);
    });

    it('uses the place within the language when titles do not decide', () => {
        const same = [
            track(1, 'ger', 'example'),
            track(2, 'eng', 'example'),
            track(3, 'eng', 'example'),
        ];
        expect(find(same, 3, same)).toBe(3);
    });

    it('takes the language’s only track when the list is shorter', () => {
        expect(
            find([track(1, 'eng'), track(2, 'eng')], 2, [
                track(1, 'ger'),
                track(2, 'eng'),
            ])
        ).toBe(2);
    });

    it('does not guess by place in another list of untagged tracks', () => {
        const three = [track(1), track(2), track(3)];
        expect(find([track(1), track(2)], 2, three)).toBeNull();
        expect(find([track(1), track(2, '', 'Dub')], 2, three)).toBeNull();
    });

    it('finds nothing in another language', () => {
        expect(find([track(1, 'jpn')], 1, [track(1, 'eng')])).toBeNull();
    });
});

describe('SeriesTrackChoiceStore', () => {
    const audio = { language: 'de', title: '', index: 0, total: 2 };

    beforeEach(() => localStorage.removeItem(SERIES_TRACKS_STORAGE_KEY));
    afterEach(() => localStorage.removeItem(SERIES_TRACKS_STORAGE_KEY));

    it('keeps the audio and subtitle picks of each series across starts', () => {
        const store = new SeriesTrackChoiceStore();
        store.save('a', { audio });
        store.save('a', { subtitle: 'off' });

        const restarted = new SeriesTrackChoiceStore();
        expect(restarted.get('a')).toEqual({ audio, subtitle: 'off' });
        expect(restarted.get('b')).toEqual({});
    });

    it('keeps the picks another tab saved in the meantime', () => {
        const tab = new SeriesTrackChoiceStore();
        const otherTab = new SeriesTrackChoiceStore();
        tab.get('a');
        otherTab.save('b', { audio });
        tab.save('a', { audio });

        expect(otherTab.get('a')).toEqual({ audio });
        expect(otherTab.get('b')).toEqual({ audio });
    });

    it('keeps a pick for the session when storage refuses it', () => {
        const setItem = vi
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('full');
            });
        const store = new SeriesTrackChoiceStore();
        store.save('a', { audio });
        setItem.mockRestore();

        expect(store.get('a')).toEqual({ audio });
    });

    it('drops the series picked in longest ago past the limit', () => {
        const store = new SeriesTrackChoiceStore();
        store.save('first', { audio });
        store.save('second', { audio });
        for (let index = 2; index < SERIES_TRACKS_LIMIT; index += 1) {
            store.save(`series-${index}`, { audio });
        }
        store.save('first', { subtitle: 'off' });
        store.save('new', { audio });

        const restarted = new SeriesTrackChoiceStore();
        expect(restarted.get('second')).toEqual({});
        expect(restarted.get('first')).toEqual({ audio, subtitle: 'off' });
    });

    it.each(['not json', '{}', '[["a",{"audio":{"index":"1"}}],[1],null]'])(
        'ignores damaged storage: %s',
        (raw) => {
            localStorage.setItem(SERIES_TRACKS_STORAGE_KEY, raw);

            expect(new SeriesTrackChoiceStore().get('a')).toEqual({});
        }
    );
});
