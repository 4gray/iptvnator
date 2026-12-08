import type { Channel, PlaylistMeta } from '@iptvnator/shared/interfaces';

export const playlistMeta = {
    _id: 'm3u-1',
    title: 'M3U List',
    count: 0,
    importDate: '2026-01-01T00:00:00.000Z',
    autoRefresh: false,
    recentlyViewed: [
        {
            source: 'm3u',
            id: 'https://example.com/2.m3u8',
            url: 'https://example.com/2.m3u8',
            title: 'Recent Channel',
            channel_id: 'channel-2',
            tvg_id: 'recent-two',
            category_id: 'live',
            added_at: '2026-03-26T11:00:00.000Z',
        },
    ],
} satisfies PlaylistMeta;

export const channels: Channel[] = [
    {
        id: 'channel-1',
        name: 'Channel One',
        url: 'https://example.com/1.m3u8',
        group: { title: 'News' },
        tvg: {
            id: 'one',
            name: 'Channel One',
            url: '',
            logo: 'one.png',
            rec: '',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
        epgParams: '',
    },
    {
        id: 'channel-2',
        name: 'Channel Two',
        url: 'https://example.com/2.m3u8',
        group: { title: 'Sports' },
        tvg: {
            id: '',
            name: 'Channel Two',
            url: '',
            logo: 'two.png',
            rec: '',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'true',
        epgParams: '',
    },
];
