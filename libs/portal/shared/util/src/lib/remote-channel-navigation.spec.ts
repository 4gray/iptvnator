import { getAdjacentChannelItem } from './remote-channel-navigation';

describe('getAdjacentChannelItem', () => {
    const items = [1, 2, 3, 4, 5];

    it.each([
        ['down', 4, 1, 5],
        ['down', 4, 2, 1],
        ['up', 2, 3, 4],
        ['up', 1, 11, 5],
    ] as const)(
        'goes %s from %i by %i to %i, around the list',
        (direction, from, steps, to) => {
            expect(
                getAdjacentChannelItem(
                    items,
                    from,
                    direction,
                    (item) => item,
                    steps
                )
            ).toBe(to);
        }
    );
});
