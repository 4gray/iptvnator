import * as fc from 'fast-check';
import { carryM3uFavorites, m3uAddressCarrier } from './m3u-address-carry';

const RUN = { seed: 20270102, numRuns: 1000 };

/** Channels with distinct name and group pairs, as one refresh lists them. */
const channels = fc.uniqueArray(
    fc.record({
        name: fc.constantFrom('One', 'Two', 'Three', 'Four', 'Five', 'Six'),
        group: fc.constantFrom('News', 'Sport'),
    }),
    {
        minLength: 1,
        maxLength: 10,
        selector: (row) => `${row.group}\n${row.name}`,
    }
);
const refresh = channels.chain((rows) =>
    fc.record({
        rows: fc.constant(rows),
        kept: fc.array(fc.boolean(), {
            minLength: rows.length,
            maxLength: rows.length,
        }),
        rotated: fc.array(fc.boolean(), {
            minLength: rows.length,
            maxLength: rows.length,
        }),
        favorite: fc.array(fc.boolean(), {
            minLength: rows.length,
            maxLength: rows.length,
        }),
    })
);
const item = (row: { name: string; group: string }, token: string) => ({
    name: row.name,
    url: `http://stream.example.test/${row.group}/${row.name}.m3u8?token=${token}`,
    group: { title: row.group },
});

describe('M3U favorites across a refresh (generated)', () => {
    it('point at the refreshed address of every surviving channel and lose nothing', async () => {
        await fc.assert(
            fc.property(refresh, ({ rows, kept, rotated, favorite }) => {
                const before = rows.map((row) => item(row, 'old'));
                const after = rows
                    .map((row, i) => item(row, rotated[i] ? 'new' : 'old'))
                    .filter((_, i) => kept[i])
                    .reverse();
                const favorites = before
                    .filter((_, i) => favorite[i])
                    .map((row) => row.url);
                const expected = rows
                    .map((row, i) =>
                        kept[i] && rotated[i]
                            ? item(row, 'new').url
                            : before[i].url
                    )
                    .filter((_, i) => favorite[i]);

                const carried = carryM3uFavorites(
                    favorites,
                    m3uAddressCarrier(before, after)
                );

                expect(carried).toEqual(expected);
                // A second refresh with the same list changes nothing.
                expect(
                    carryM3uFavorites(carried, m3uAddressCarrier(after, after))
                ).toBe(carried);
            }),
            RUN
        );
    });
});
