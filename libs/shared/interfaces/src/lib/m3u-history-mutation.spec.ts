import {
    assertM3uRecentlyViewedItem,
    touchM3uRecentlyViewed,
} from './m3u-history-mutation';
import type {
    M3uRecentlyViewedItem,
    PlaylistRecentlyViewedItem,
} from './playlist-recently-viewed.interface';

const now = '2026-06-21T12:00:00.000Z';
const entry = (url: string, extra = {}): M3uRecentlyViewedItem => ({
    source: 'm3u',
    id: url,
    url,
    title: url,
    category_id: 'live',
    added_at: '2026-06-20T08:00:00.000Z',
    ...extra,
});
const a = 'https://streams.example.test/a';
const b = 'https://streams.example.test/b';

it('puts a new channel first and leaves the input alone', () => {
    const current = [entry(b)];
    expect(touchM3uRecentlyViewed(current, entry(a), now)).toEqual([
        { ...entry(a), added_at: now },
        entry(b),
    ]);
    expect(current).toEqual([entry(b)]);
});

it('moves a watched channel to the front, keeping its other fields', () => {
    const stored = entry(a, { group_title: 'Synthetic group' });
    expect(
        touchM3uRecentlyViewed(
            [entry(b), stored, entry(a, { title: 'Later duplicate' })],
            entry(a, { title: 'Renamed' }),
            now
        )
    ).toEqual([
        { ...stored, title: 'Renamed', added_at: now },
        entry(b),
        entry(a, { title: 'Later duplicate' }),
    ]);
});

it('matches a portal entry stored in the same list by its id', () => {
    const portal = { id: '42:7', title: 'Portal item' };
    const current = [portal] as unknown as PlaylistRecentlyViewedItem[];
    const touched = touchM3uRecentlyViewed(
        current,
        entry('42', { id: '42' }),
        now
    );
    expect(touched).toHaveLength(1);
    expect(touched[0]).toMatchObject({ source: 'm3u', url: '42' });
});

it.each([
    null,
    {},
    { ...entry(a), source: 'stalker' },
    { ...entry(a), url: ' ' },
    { ...entry(a), id: 7 },
    { ...entry(a), title: undefined },
    { ...entry(a), category_id: 'movie' },
    { ...entry(a), tvg_id: 5 },
])('rejects an invalid item (%#)', (value) => {
    expect(() => assertM3uRecentlyViewedItem(value)).toThrow(
        'Invalid M3U history item'
    );
});

it('accepts a complete item', () => {
    expect(() =>
        assertM3uRecentlyViewedItem(entry(a, { tvg_id: 'synthetic.a' }))
    ).not.toThrow();
});
