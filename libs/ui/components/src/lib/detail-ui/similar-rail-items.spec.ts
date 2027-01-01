import type { CrossPortalSimilarItem } from '@iptvnator/services/cross-portal-similar';
import {
    findOtherSourceItem,
    otherSourceRailItems,
} from './similar-rail-items';

function item(title: string, playlistId: string): CrossPortalSimilarItem {
    const match = {
        queryTitle: title,
        playlistId,
        playlistName: `Source ${playlistId}`,
        categoryId: 1,
        xtreamId: 10,
        type: 'movie' as const,
        trailingYear: null,
    };
    return { title, posterUrl: null, year: 2024, match, candidates: [match] };
}

describe('similar rail items of other sources', () => {
    // Two sources number their titles independently: same ID, other film.
    const items = [item('Night Ferry', 'a'), item('Glass Coast', 'b')];

    it('names the source a card opens', () => {
        expect(otherSourceRailItems(items)).toEqual([
            expect.objectContaining({
                title: 'Night Ferry',
                year: 2024,
                source: 'Source a',
            }),
            expect.objectContaining({
                title: 'Glass Coast',
                source: 'Source b',
            }),
        ]);
    });

    it('finds the title behind a card, and none behind a local one', () => {
        const cards = otherSourceRailItems(items);
        expect(findOtherSourceItem(items, cards[1].key)).toBe(items[1]);
        expect(findOtherSourceItem(items, '10')).toBeUndefined();
    });
});
