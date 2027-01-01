import {
    applyM3uFavoriteMutation,
    assertM3uFavoriteMutation,
} from './m3u-favorite-mutation';

const url = 'https://streams.example.test/a';
const neighbor = 'https://streams.example.test/b';

it('replaces URL duplicates and legacy aliases without changing the input', () => {
    const current = [neighbor, 'legacy', url, url];
    const added = applyM3uFavoriteMutation(current, {
        kind: 'add',
        url,
        channelId: 'legacy',
    });
    expect(added).toEqual([neighbor, url]);
    expect(current).toEqual([neighbor, 'legacy', url, url]);
    expect(applyM3uFavoriteMutation(added, { kind: 'add', url })).toEqual(
        added
    );
    expect(
        applyM3uFavoriteMutation(current, {
            kind: 'remove',
            url,
            channelId: 'legacy',
        })
    ).toEqual([neighbor]);
    expect(
        applyM3uFavoriteMutation([neighbor], { kind: 'remove', url })
    ).toEqual([neighbor]);
});

it('applies stale order only to present members and retains concurrent additions', () => {
    expect(
        applyM3uFavoriteMutation([neighbor, url, 'new'], {
            kind: 'reorder',
            channelIds: [url, 'removed', neighbor],
        })
    ).toEqual([url, neighbor, 'new']);
    expect(
        applyM3uFavoriteMutation([url, 'new'], {
            kind: 'reorder',
            channelIds: [neighbor, url],
        })
    ).toEqual([url, 'new']);
});

it.each([
    { kind: 'add', url },
    { kind: 'remove', url, channelId: 'legacy' },
    { kind: 'reorder', channelIds: [] },
    { kind: 'reorder', channelIds: [url, neighbor] },
])('accepts a compact intent: %j', (intent) => {
    expect(() => assertM3uFavoriteMutation(intent)).not.toThrow();
});

it.each([
    null,
    undefined,
    false,
    1,
    'add',
    {},
    { kind: 'toggle', url },
    { kind: 'add' },
    { kind: 'add', url: '' },
    { kind: 'remove', url: 1 },
    { kind: 'add', url, channelId: 1 },
    { kind: 'reorder' },
    { kind: 'reorder', channelIds: 'legacy' },
    { kind: 'reorder', channelIds: [url, 1] },
])('rejects malformed IPC input: %j', (intent) => {
    expect(() => assertM3uFavoriteMutation(intent)).toThrow(
        'Invalid M3U favorite mutation'
    );
});
