import {
    emptyChannelVisibility,
    setChannelsHidden,
} from '@iptvnator/shared/interfaces';
import {
    createXtreamChannelIdentifier,
    visibleXtreamLiveCategories,
    visibleXtreamLiveStreams,
} from './xtream-channel-visibility';

/** SQLite rows: category_id points at the row id, not the provider's id. */
const categories = [
    { id: 5, xtream_id: 40, name: 'News' },
    { id: 6, xtream_id: 41, name: 'Sport' },
];
const streams = [
    { xtream_id: 17, title: 'News One', category_id: 5 },
    { xtream_id: 18, title: 'Sport One', category_id: 6 },
];

describe('Xtream channel visibility', () => {
    it('names the provider category for SQLite and API rows alike', () => {
        expect(createXtreamChannelIdentifier(categories)(streams[0])).toEqual({
            key: '17',
            name: 'News One',
            category: '40',
        });
        expect(
            createXtreamChannelIdentifier([{ category_id: '40' }])({
                stream_id: 17,
                name: 'News One',
                category_id: '40',
            })
        ).toEqual({ key: '17', name: 'News One', category: '40' });
    });

    it('keeps the same rows while nothing is hidden', () => {
        expect(visibleXtreamLiveStreams(streams, categories, undefined)).toBe(
            streams
        );
        expect(visibleXtreamLiveCategories(categories, undefined)).toBe(
            categories
        );
    });

    it('leaves out hidden streams and categories nobody accepted yet', () => {
        const identify = createXtreamChannelIdentifier(categories);
        const hidden = setChannelsHidden(
            emptyChannelVisibility(),
            [identify(streams[0])],
            true,
            1
        );
        expect(visibleXtreamLiveStreams(streams, categories, hidden)).toEqual([
            streams[1],
        ]);

        const known = { ...emptyChannelVisibility(), knownCategories: ['41'] };
        expect(visibleXtreamLiveCategories(categories, known)).toEqual([
            categories[1],
        ]);
        expect(visibleXtreamLiveStreams(streams, categories, known)).toEqual([
            streams[1],
        ]);
    });
});
