import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    mergeRefreshedPlaylist,
    refreshedFavoriteMoves,
} from './playlist-refresh-merge';

describe('canonical playlist refresh merge', () => {
    const current = {
        _id: 'm3u',
        title: 'Current title',
        url: 'https://provider.test/list',
        userAgent: 'Current agent',
        favorites: ['local'],
        recentlyViewed: [{ id: 'local-history' }],
        position: 5,
        playlist: { items: [{ id: 'current' }] },
        count: 1,
    } as Playlist;
    it('returns the current cache unchanged when the response belongs to an older connection', () => {
        const delayed = {
            ...current,
            url: 'https://old.test/list',
            playlist: { items: [] },
        };
        expect(mergeRefreshedPlaylist(current, delayed, current._id)).toBe(
            current
        );
    });
    it('accepts fresh parsed channels while retaining the current name and activity', () => {
        const refreshed = {
            ...current,
            title: 'Old title',
            favorites: [],
            recentlyViewed: [],
            playlist: { items: [{ id: 'fresh' }] },
        } as Playlist;
        expect(
            mergeRefreshedPlaylist(current, refreshed, current._id)
        ).toMatchObject({
            title: current.title,
            favorites: current.favorites,
            recentlyViewed: current.recentlyViewed,
            position: 5,
            playlist: refreshed.playlist,
        });
    });
});

it('moves favorites and history to the refreshed address of their channel', () => {
    const item = (token: string) => ({
        name: 'Synthetic News',
        url: `https://stream.example.test/news.m3u8?token=${token}`,
        group: { title: 'News' },
    });
    const before = {
        _id: 'm3u',
        url: 'https://provider.test/list',
        favorites: [item('old').url],
        recentlyViewed: [
            {
                source: 'm3u',
                id: item('old').url,
                url: item('old').url,
                title: 'Synthetic News',
                group_title: 'News',
                category_id: 'live',
                added_at: '2027-01-01T00:00:00.000Z',
            },
        ],
        playlist: { items: [item('old')] },
    } as unknown as Playlist;
    const refreshed = {
        ...before,
        favorites: [],
        recentlyViewed: [],
        playlist: { items: [item('new')] },
    } as unknown as Playlist;

    const merged = mergeRefreshedPlaylist(before, refreshed, 'm3u');

    expect(merged.favorites).toEqual([item('new').url]);
    expect(refreshedFavoriteMoves(merged)).toEqual([
        { from: item('old').url, to: item('new').url },
    ]);
    expect(refreshedFavoriteMoves(before)).toEqual([]);
    expect(merged.recentlyViewed).toEqual([
        expect.objectContaining({ id: item('new').url, url: item('new').url }),
    ]);

    // Without a saved channel list history still moves by its own title.
    const emptied = {
        ...before,
        playlist: { items: [] },
    } as unknown as Playlist;
    const recovered = mergeRefreshedPlaylist(emptied, refreshed, 'm3u');
    expect(recovered.favorites).toEqual(before.favorites);
    expect(recovered.recentlyViewed).toEqual([
        expect.objectContaining({ url: item('new').url }),
    ]);
});

it('preserves EPG opt-out across refreshed headers while retaining manual sources', () => {
    const before = {
        _id: 'm3u',
        url: 'https://provider.test/list',
        autoImportEpg: false,
        manualEpgUrls: ['https://epg.test/manual.xml'],
        disabledEpgUrls: ['https://epg.test/disabled.xml'],
    } as Playlist;
    const refreshed = {
        ...before,
        autoImportEpg: undefined,
        detectedEpgUrls: ['https://epg.test/new.xml'],
        epgUrls: ['https://epg.test/new.xml'],
    } as Playlist;
    expect(mergeRefreshedPlaylist(before, refreshed, 'm3u')).toMatchObject({
        autoImportEpg: false,
        detectedEpgUrls: ['https://epg.test/new.xml'],
        epgUrls: ['https://epg.test/manual.xml'],
    });
});
