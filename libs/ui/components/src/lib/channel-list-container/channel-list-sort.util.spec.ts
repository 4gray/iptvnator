import { sortPlaylistChannelItems } from './channel-list-sort.util';

describe('sortPlaylistChannelItems', () => {
    it('trims names and treats missing names as empty in both sort directions', () => {
        const items = [' Sports ', undefined, null, ' 2 ', '10'].map(
            (name) => ({ name })
        );
        expect(
            sortPlaylistChannelItems(
                items,
                'name-asc',
                (item) => item.name
            ).map((item) => item.name)
        ).toEqual([undefined, null, ' 2 ', '10', ' Sports ']);
        expect(
            sortPlaylistChannelItems(
                items,
                'name-desc',
                (item) => item.name
            ).map((item) => item.name)
        ).toEqual([' Sports ', '10', ' 2 ', undefined, null]);
    });
});
