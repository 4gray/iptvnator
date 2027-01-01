import {
    emptyChannelVisibility,
    setChannelsHidden,
} from '@iptvnator/shared/interfaces';
import {
    stalkerChannelIdentity,
    visibleStalkerChannels,
    visibleStalkerGenres,
} from './stalker-channel-visibility';

const channels = [
    { id: 1, name: 'News One', tv_genre_id: '7' },
    { id: '2', name: 'local', o_name: 'Sport One', tv_genre_id: '8' },
];
const genres = [
    { category_id: '*' },
    { category_id: '7' },
    { category_id: '8' },
];

describe('Stalker channel visibility', () => {
    it('keeps the same rows while nothing is hidden', () => {
        expect(visibleStalkerChannels(channels, undefined)).toBe(channels);
        expect(visibleStalkerGenres(genres, undefined)).toBe(genres);
    });

    it('leaves out the hidden channel', () => {
        const state = setChannelsHidden(
            emptyChannelVisibility(),
            [stalkerChannelIdentity(channels[1])],
            true,
            1
        );
        expect(state.entries['2']).toMatchObject({
            hidden: true,
            name: 'Sport One',
        });
        expect(visibleStalkerChannels(channels, state)).toEqual([channels[0]]);
    });

    it('leaves out a genre the portal added, never the every-item one', () => {
        const state = { ...emptyChannelVisibility(), knownCategories: ['7'] };
        expect(
            visibleStalkerGenres(genres, state).map((row) => row.category_id)
        ).toEqual(['*', '7']);
        expect(visibleStalkerChannels(channels, state)).toEqual([channels[0]]);
    });
});
