import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import type { Channel } from '@iptvnator/shared/interfaces';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { FavoriteChannelsM3uExportService } from './favorite-channels-m3u-export';
import { StreamResolverService } from './stream-resolver.service';

function item(
    overrides: Partial<UnifiedCollectionItem>
): UnifiedCollectionItem {
    return {
        uid: `${overrides.sourceType}::p::${overrides.name}`,
        name: 'Channel',
        contentType: 'live',
        sourceType: 'm3u',
        playlistId: 'p',
        playlistName: 'Example source',
        ...overrides,
    } as UnifiedCollectionItem;
}

describe('FavoriteChannelsM3uExportService', () => {
    const resolvePlayback = jest.fn();
    const resolveM3uPlaybackDetail = jest.fn();
    const getPlaylistById = jest.fn();

    beforeEach(() => {
        resolvePlayback.mockReset();
        resolveM3uPlaybackDetail.mockReset();
        getPlaylistById.mockReset().mockReturnValue(of(undefined));
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: StreamResolverService,
                    useValue: { resolvePlayback, resolveM3uPlaybackDetail },
                },
                { provide: PlaylistsService, useValue: { getPlaylistById } },
            ],
        });
    });

    it('writes M3U and Xtream favorites in order and skips Stalker', async () => {
        resolvePlayback.mockResolvedValue({
            streamUrl: 'https://xtream.example.test/live/u/p/7.m3u8',
            userAgent: 'TestAgent/1.0',
        });
        const channel = {
            id: 'c1',
            name: 'Alpha',
            url: 'https://stream.example.test/a.m3u8',
            raw: '#EXTINF:-1 tvg-id="a" group-title="News",Alpha\nhttps://stream.example.test/a.m3u8',
            group: { title: 'News' },
            tvg: { id: 'a' },
            http: {},
        } as unknown as Channel;

        const result = await TestBed.inject(
            FavoriteChannelsM3uExportService
        ).build(
            [
                item({ name: 'Alpha', m3uChannel: channel }),
                item({ name: 'Movie', contentType: 'movie' }),
                item({
                    name: 'Bravo',
                    sourceType: 'xtream',
                    xtreamId: 7,
                    logo: 'https://img.example.test/b.png',
                }),
                item({ name: 'Portal', sourceType: 'stalker' }),
            ],
            (entry) => (entry.name === 'Alpha' ? 'Weekend' : undefined)
        );

        expect(result).toEqual({
            exported: 2,
            skipped: 1,
            text: [
                '#EXTM3U',
                '#EXTINF:-1 tvg-id="a" group-title="Weekend",Alpha',
                'https://stream.example.test/a.m3u8',
                '#EXTINF:-1 tvg-name="Bravo" tvg-logo="https://img.example.test/b.png" group-title="Example source",Bravo',
                '#EXTVLCOPT:http-user-agent=TestAgent/1.0',
                'https://xtream.example.test/live/u/p/7.m3u8',
                '',
            ].join('\n'),
        });
    });

    it('falls back to the playlist headers, as playback does', async () => {
        getPlaylistById.mockReturnValue(
            of({ _id: 'p', userAgent: 'PlaylistAgent/2.0' })
        );
        const channel = {
            id: 'c1',
            name: 'Alpha',
            url: 'https://stream.example.test/a.m3u8',
            group: { title: 'News' },
            tvg: {},
            http: { 'user-agent': ' ', referrer: 'https://example.test/' },
        } as unknown as Channel;

        const result = await TestBed.inject(
            FavoriteChannelsM3uExportService
        ).build([
            item({ name: 'Alpha', m3uChannel: channel }),
            item({
                name: 'Beta',
                m3uChannel: {
                    ...channel,
                    url: 'https://stream.example.test/b.m3u8',
                },
            }),
        ]);

        expect(getPlaylistById).toHaveBeenCalledTimes(1);
        expect(result.text).toContain(
            '#EXTVLCOPT:http-user-agent=PlaylistAgent/2.0\n' +
                '#EXTVLCOPT:http-referrer=https://example.test/\n' +
                'https://stream.example.test/a.m3u8'
        );
    });

    it('loads a channel the favorite does not carry and skips one without a URL', async () => {
        resolveM3uPlaybackDetail
            .mockResolvedValueOnce({
                channel: {
                    id: 'c2',
                    name: '',
                    url: 'https://stream.example.test/c.m3u8',
                    tvg: { logo: '' },
                },
            })
            .mockResolvedValueOnce({ channel: undefined });
        resolvePlayback.mockResolvedValue({ streamUrl: '' });

        const result = await TestBed.inject(
            FavoriteChannelsM3uExportService
        ).build([
            item({ name: 'Loaded', logo: 'https://img.example.test/c.png' }),
            item({ name: 'Missing' }),
            item({ name: 'No URL', sourceType: 'xtream', xtreamId: 2 }),
        ]);

        expect(result).toEqual({
            exported: 1,
            skipped: 2,
            text: [
                '#EXTM3U',
                '#EXTINF:-1 tvg-logo="https://img.example.test/c.png",Loaded',
                'https://stream.example.test/c.m3u8',
                '',
            ].join('\n'),
        });
    });

    it('counts a channel that fails to resolve as skipped', async () => {
        resolvePlayback.mockRejectedValue(new Error('Missing credentials'));

        const result = await TestBed.inject(
            FavoriteChannelsM3uExportService
        ).build([item({ name: 'Gone', sourceType: 'xtream', xtreamId: 1 })]);

        expect(result).toEqual({ text: '#EXTM3U\n', exported: 0, skipped: 1 });
    });
});
