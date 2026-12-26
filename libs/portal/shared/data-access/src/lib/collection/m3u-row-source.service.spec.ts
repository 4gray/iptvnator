import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import { selectPlaylistEntities } from '@iptvnator/m3u-state';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { StalkerSessionService } from '@iptvnator/portal/stalker/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DataService,
    PlaylistsService,
    PlaylistStorageBackend,
    SettingsStore,
} from '@iptvnator/services';
import { Channel, PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    M3U_ROW_SOURCE_KILL_SWITCH_KEY,
    m3uRowUpdateDate,
} from './m3u-row-source.service';
import { StreamResolverService } from './stream-resolver.service';

const URL = 'https://example.test/live.mpd';

function channel(overrides: Partial<Channel> = {}): Channel {
    return {
        id: 'channel',
        name: 'Row channel',
        url: URL,
        group: { title: '' },
        tvg: { id: 'guide', name: '', logo: '', url: '', rec: '' },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
        ...overrides,
    } as Channel;
}

function row(
    overrides: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem {
    return {
        uid: 'm3u::playlist::channel',
        sourceType: 'm3u',
        contentType: 'live',
        playlistId: 'playlist',
        playlistName: 'Playlist',
        name: 'Row channel',
        channelId: 'channel',
        streamUrl: URL,
        m3uChannel: channel(),
        m3uUpdateDate: 100,
        ...overrides,
    };
}

describe('M3U channel start from a collection row', () => {
    const getPlaylistById = jest.fn();
    const getChannelPrograms = jest.fn().mockResolvedValue([]);
    let metas: Record<string, Partial<PlaylistMeta>>;
    let storage: string;
    let service: StreamResolverService;

    beforeEach(() => {
        localStorage.clear();
        getPlaylistById.mockReset().mockReturnValue(
            of({
                _id: 'playlist',
                userAgent: 'Stored agent',
                playlist: { items: [channel({ name: 'Stored channel' })] },
            })
        );
        getChannelPrograms.mockClear();
        metas = { playlist: { _id: 'playlist', updateDate: 100 } };
        storage = 'electron';
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Store,
                    useValue: {
                        select: (selector: unknown) =>
                            of(selector === selectPlaylistEntities && metas),
                    },
                },
                {
                    provide: PlaylistStorageBackend,
                    useValue: { kind: () => storage },
                },
                { provide: PlaylistsService, useValue: { getPlaylistById } },
                ...[
                    XtreamApiService,
                    XtreamUrlService,
                    StalkerSessionService,
                    DataService,
                ].map((provide) => ({ provide, useValue: {} })),
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: () => 0 },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        supportsProgramLookup: true,
                        getChannelPrograms,
                    },
                },
            ],
        });
        service = TestBed.inject(StreamResolverService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('starts without reading the playlist while the row is current', async () => {
        const item = row();
        const detail = await service.resolveM3uPlaybackDetail(item);

        expect(getPlaylistById).not.toHaveBeenCalled();
        expect(detail.channel).toBe(item.m3uChannel);
        expect(detail.playback).toMatchObject({
            streamUrl: URL,
            catalogIdentity: { playlistId: 'playlist', id: 'channel' },
        });
    });

    it('treats a playlist that was never refreshed as current', async () => {
        metas = { playlist: { _id: 'playlist' } };
        await service.resolvePlayback(
            row({ m3uUpdateDate: m3uRowUpdateDate({}) })
        );
        expect(getPlaylistById).not.toHaveBeenCalled();
    });

    it('loads the programmes of a current row without reading the playlist', async () => {
        await service.loadM3uProgramsForItem(row());
        expect(getPlaylistById).not.toHaveBeenCalled();
        expect(getChannelPrograms).toHaveBeenCalledWith(
            'guide',
            expect.anything()
        );
    });

    it('takes the request headers of the playlist from the store', async () => {
        metas = {
            playlist: {
                _id: 'playlist',
                updateDate: 100,
                userAgent: 'Playlist agent',
                referrer: 'https://referrer.example.test/',
                origin: 'https://origin.example.test',
            },
        };
        expect((await service.resolvePlayback(row())).headers).toEqual({
            'User-Agent': 'Playlist agent',
            Referer: 'https://referrer.example.test/',
            Origin: 'https://origin.example.test',
        });

        const own = channel({
            http: { referrer: '', 'user-agent': 'Channel agent', origin: '' },
        } as Partial<Channel>);
        expect(
            (await service.resolvePlayback(row({ m3uChannel: own }))).userAgent
        ).toBe('Channel agent');
        expect(getPlaylistById).not.toHaveBeenCalled();
    });

    it('keeps the DRM keys of the row, also from raw text', async () => {
        const raw = [
            '#EXTINF:-1,Row channel',
            '#KODIPROP:inputstream.adaptive.license_type=clearkey',
            '#KODIPROP:inputstream.adaptive.license_key=00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100',
            URL,
        ].join('\n');
        const fromRaw = await service.resolvePlayback(
            row({ m3uChannel: channel({ raw } as Partial<Channel>) })
        );
        expect(fromRaw.drm).toMatchObject({
            licenseType: 'clearkey',
            supported: true,
        });

        const stored = await service.resolvePlayback(
            row({ m3uChannel: channel({ drm: fromRaw.drm }) })
        );
        expect(stored.drm).toEqual(fromRaw.drm);
        expect(getPlaylistById).not.toHaveBeenCalled();
    });

    const readsAgain: [string, () => Partial<UnifiedCollectionItem> | void][] =
        [
            [
                'the playlist was refreshed since',
                () => {
                    metas['playlist'].updateDate = 200;
                },
            ],
            [
                'a never refreshed playlist was refreshed since',
                () => ({ m3uUpdateDate: null }),
            ],
            [
                'the row does not know its date',
                () => ({ m3uUpdateDate: undefined }),
            ],
            ['the row carries no channel', () => ({ m3uChannel: undefined })],
            [
                'the playlist is not in the store',
                () => {
                    metas = {};
                },
            ],
            [
                'the source is shared through a server',
                () => {
                    storage = 'server';
                },
            ],
            [
                'another tab can write the browser database',
                () => {
                    storage = 'indexeddb';
                },
            ],
            [
                'the kill switch is off',
                () =>
                    localStorage.setItem(M3U_ROW_SOURCE_KILL_SWITCH_KEY, 'off'),
            ],
        ];

    it.each(readsAgain)(
        'reads the playlist when %s',
        async (_name, arrange) => {
            const item = row(arrange() ?? {});
            const detail = await service.resolveM3uPlaybackDetail(item);

            expect(getPlaylistById).toHaveBeenCalledTimes(1);
            expect(detail.channel?.name).toBe('Stored channel');
            expect(detail.playback.userAgent).toBe('Stored agent');
        }
    );

    it('stays on when the switch cannot be read', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        await service.resolvePlayback(row());
        expect(getPlaylistById).not.toHaveBeenCalled();
    });
});
