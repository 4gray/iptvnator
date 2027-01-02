import type { PlaylistRecentlyViewedItem } from '../playlist-recently-viewed.interface';
import {
    carryM3uFavorites,
    carryM3uHistory,
    m3uAddressCarrier,
} from './m3u-address-carry';

const channel = (
    name: string,
    token: string,
    group = 'News',
    tvgId?: string
) => ({
    name,
    url: `http://stream.example.test/${name.replace(/\W/g, '')}.m3u8?token=${token}`,
    group: { title: group },
    tvg: { id: tvgId },
});

describe('M3U favorites and history across a refresh', () => {
    it('follows a channel whose address changed by its name and group', () => {
        const before = [channel('One', 'a'), channel('Two', 'a')];
        const after = [channel('Two', 'b'), channel('One', 'b')];
        const carry = m3uAddressCarrier(before, after);

        expect(
            carryM3uFavorites([before[1].url, before[0].url], carry)
        ).toEqual([after[0].url, after[1].url]);
    });

    it('falls back to the guide id when the channel was renamed', () => {
        const before = [channel('One', 'a', 'News', 'one.example')];
        const after = [channel('One HD', 'b', 'News', 'one.example')];

        expect(m3uAddressCarrier(before, after)(before[0].url)).toBe(
            after[0].url
        );
    });

    it('keeps the saved address when it still plays, is gone or is ambiguous', () => {
        const before = [
            channel('Stays', 'a'),
            channel('Gone', 'a'),
            channel('Twice', 'a'),
        ];
        const after = [
            before[0],
            channel('Twice', 'b'),
            { ...channel('Twice', 'c'), name: 'Twice' },
        ];
        const favorites = before.map((item) => item.url);

        expect(
            carryM3uFavorites(favorites, m3uAddressCarrier(before, after))
        ).toBe(favorites);
    });

    it('keeps one favorite when two saved addresses meet on one channel', () => {
        const before = [channel('One', 'a')];
        const after = [channel('One', 'b')];
        const carry = m3uAddressCarrier(before, after);

        expect(
            carryM3uFavorites([before[0].url, after[0].url, 'legacy-id'], carry)
        ).toEqual([after[0].url, 'legacy-id']);
    });

    it('moves a history entry by its own title and group when the channel list was not saved', () => {
        const old = channel('One', 'a');
        const fresh = channel('One', 'b');
        const entry = {
            source: 'm3u',
            id: old.url,
            url: old.url,
            title: 'One',
            group_title: 'News',
            category_id: 'live',
            added_at: '2027-01-01T00:00:00.000Z',
        } as PlaylistRecentlyViewedItem;
        const portal = { id: '7', title: 'Portal item' } as never;

        expect(
            carryM3uHistory([entry, portal], m3uAddressCarrier([], [fresh]))
        ).toEqual([{ ...entry, id: fresh.url, url: fresh.url }, portal]);
    });

    it('leaves portal entries, unknown addresses and missing lists alone', () => {
        const carry = m3uAddressCarrier(
            [{ name: undefined, url: undefined } as never],
            [channel('One', 'b'), { name: undefined, url: undefined } as never]
        );
        const portal = { id: '7' };
        const favorites = [portal, 'http://stream.example.test/unknown', ' '];

        expect(carryM3uFavorites(undefined, carry)).toBeUndefined();
        expect(carryM3uHistory(undefined, carry)).toBeUndefined();
        expect(carryM3uFavorites(favorites, carry)).toBe(favorites);
    });

    it('moves history by its guide id and keeps one entry per address', () => {
        const fresh = channel('One HD', 'b', 'News', 'one.example');
        const entry = (url: string, title: string) =>
            ({
                source: 'm3u',
                id: 'row-' + title,
                url,
                title,
                tvg_id: 'one.example',
                category_id: 'live',
                added_at: '2027-01-01T00:00:00.000Z',
            }) as PlaylistRecentlyViewedItem;
        const current = entry(fresh.url, 'One HD');
        const history = [
            current,
            current,
            entry(channel('One', 'a').url, 'One'),
            entry(channel('Other', 'a').url, 'Other'),
        ];
        history[3] = { ...history[3], tvg_id: undefined } as never;
        const carry = m3uAddressCarrier([], [fresh]);

        expect(carryM3uHistory(history, carry)).toEqual([current, history[3]]);
        expect(carryM3uHistory([current, history[3]], carry)).toEqual([
            current,
            history[3],
        ]);

        const moved = carryM3uHistory([history[2], history[3]], carry);
        expect(moved).toEqual([{ ...history[2], url: fresh.url }, history[3]]);
    });
});
