import { TestBed } from '@angular/core/testing';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { StalkerSessionService } from '@iptvnator/portal/stalker/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    DataService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { StreamResolverService } from './stream-resolver.service';

/**
 * Catch-up from Favorites / Recent resolves its credentials from the STORED
 * playlist row, not from the Xtream store; the persisted server timezone
 * must therefore reach the URL builder from that row (issue #1562).
 */
describe('StreamResolverService catch-up (issue #1562)', () => {
    const item: UnifiedCollectionItem = {
        uid: 'xtream::xtream-1::7',
        name: 'Timezone News',
        contentType: 'live',
        sourceType: 'xtream',
        playlistId: 'xtream-1',
        playlistName: 'Xtream',
        xtreamId: 7,
        logo: '',
    };
    const storedRow = {
        _id: 'xtream-1',
        serverUrl: 'https://xtream.example.com',
        username: 'user',
        password: 'pass',
        serverTimezone: 'Europe/London',
    } satisfies Partial<Playlist>;

    let service: StreamResolverService;
    let playlistsService: { getPlaylistById: jest.Mock };
    let xtreamUrl: {
        resolveCatchupUrl: jest.Mock;
        constructLiveUrl: jest.Mock;
        constructAutoLiveTsUrl: jest.Mock;
    };
    let dbGetAppPlaylist: jest.Mock;
    let getAccountInfo: jest.Mock;
    const originalElectron = window.electron;

    beforeEach(() => {
        playlistsService = { getPlaylistById: jest.fn(() => of(undefined)) };
        xtreamUrl = {
            resolveCatchupUrl: jest
                .fn()
                .mockResolvedValue(
                    'https://xtream.example.com/timeshift/user/pass/60/2026-09-06:20-30/7.ts'
                ),
            constructLiveUrl: jest.fn(
                () => 'https://xtream.example.com/live/7'
            ),
            constructAutoLiveTsUrl: jest.fn(),
        };
        dbGetAppPlaylist = jest.fn().mockResolvedValue(storedRow);
        getAccountInfo = jest.fn().mockResolvedValue({});
        window.electron = {
            dbGetAppPlaylist,
        } as unknown as typeof window.electron;

        TestBed.configureTestingModule({
            providers: [
                StreamResolverService,
                { provide: PlaylistsService, useValue: playlistsService },
                {
                    provide: XtreamApiService,
                    useValue: {
                        getShortEpg: jest.fn().mockResolvedValue([]),
                        getAccountInfo,
                        getFullEpg: jest.fn(),
                    },
                },
                { provide: XtreamUrlService, useValue: xtreamUrl },
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: () => 0 },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        getChannelPrograms: jest.fn(),
                        getEpgMapping: jest.fn().mockResolvedValue(null),
                        getEpgMappingsBatch: jest.fn().mockResolvedValue(null),
                        supportsProgramLookup: true,
                    },
                },
                {
                    provide: StalkerSessionService,
                    useValue: {
                        getCachedToken: jest.fn(() => null),
                        ensureToken: jest
                            .fn()
                            .mockResolvedValue({ token: null }),
                        makeAuthenticatedRequest: jest.fn(),
                    },
                },
            ],
        });

        service = TestBed.inject(StreamResolverService);
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('hands the timezone persisted on the Electron playlist row to the catch-up URL builder', async () => {
        const url = await service.resolveXtreamCatchupUrl(
            item,
            1_788_723_000,
            1_788_726_600
        );

        expect(dbGetAppPlaylist).toHaveBeenCalledWith('xtream-1');
        expect(xtreamUrl.resolveCatchupUrl).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                serverUrl: 'https://xtream.example.com',
                username: 'user',
                password: 'pass',
                serverTimezone: 'Europe/London',
            }),
            7,
            1_788_723_000,
            1_788_726_600,
            'Europe/London'
        );
        expect(url).toContain('/2026-09-06:20-30/');
    });

    it("probes the archive with the playlist's User-Agent, Referer and Origin", async () => {
        dbGetAppPlaylist.mockResolvedValue({
            ...storedRow,
            userAgent: 'SyntheticPlayer/1.0',
            referrer: 'http://referrer.example.test/',
            origin: 'http://origin.example.test',
        });

        await service.resolveXtreamCatchupUrl(
            item,
            1_788_723_000,
            1_788_726_600
        );

        expect(xtreamUrl.resolveCatchupUrl).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                userAgent: 'SyntheticPlayer/1.0',
                referrer: 'http://referrer.example.test/',
                origin: 'http://origin.example.test',
            }),
            7,
            1_788_723_000,
            1_788_726_600,
            'Europe/London'
        );
    });

    it("plays the live channel with the playlist's headers, which catch-up copies", async () => {
        // Favorites/Recent catch-up spreads this descriptor and swaps in the
        // archive URL; inline and MPV/VLC playback use it as it is.
        dbGetAppPlaylist.mockResolvedValue({
            ...storedRow,
            userAgent: 'SyntheticPlayer/1.0',
            referrer: 'http://referrer.example.test/',
            origin: 'http://origin.example.test',
        });

        const detail = await service.resolveLiveDetail(item);

        expect(detail.playback).toEqual(
            expect.objectContaining({
                streamUrl: 'https://xtream.example.com/live/7',
                isLive: true,
                userAgent: 'SyntheticPlayer/1.0',
                referer: 'http://referrer.example.test/',
                origin: 'http://origin.example.test',
            })
        );
    });

    it('builds the live URL from the advertised formats, like the Live page', async () => {
        // A panel that serves only TS answers an m3u8 request with 405; the
        // stored row does not carry the formats, so they come from account info.
        getAccountInfo.mockResolvedValue({
            user_info: { allowed_output_formats: ['ts'] },
        });

        await service.resolveLiveDetail(item);

        expect(xtreamUrl.constructLiveUrl).toHaveBeenCalledWith(
            expect.objectContaining({ allowedOutputFormats: ['ts'] }),
            7
        );
    });

    it('asks the account once per panel', async () => {
        getAccountInfo.mockResolvedValue({
            user_info: { allowed_output_formats: ['m3u8', 'ts'] },
        });

        await service.resolveLiveDetail(item);
        await service.resolveLiveDetail(item);

        expect(getAccountInfo).toHaveBeenCalledTimes(1);
    });

    it('offers the advertised TS alternative, like the Live page', async () => {
        // An m3u8 that will not load from Favorites/Recent must be able to
        // retry as TS, which needs the account's advertised output formats.
        getAccountInfo.mockResolvedValue({
            user_info: { allowed_output_formats: ['m3u8', 'ts'] },
        });
        xtreamUrl.constructAutoLiveTsUrl.mockReturnValue(
            'https://xtream.example.com/live/7.ts'
        );

        const detail = await service.resolveLiveDetail(item);

        expect(xtreamUrl.constructAutoLiveTsUrl).toHaveBeenCalledWith(
            expect.objectContaining({ allowedOutputFormats: ['m3u8', 'ts'] }),
            7
        );
        expect(detail.playback).toEqual(
            expect.objectContaining({
                liveAutoTsUrl: 'https://xtream.example.com/live/7.ts',
            })
        );
    });

    it('plays without the formats when the account does not answer in 2.5 s, and asks again next time', async () => {
        jest.useFakeTimers();
        try {
            getAccountInfo.mockReturnValueOnce(new Promise(() => undefined));

            const first = service.resolveLiveDetail(item);
            await jest.advanceTimersByTimeAsync(2500);
            await first;

            expect(xtreamUrl.constructLiveUrl).toHaveBeenLastCalledWith(
                expect.not.objectContaining({
                    allowedOutputFormats: expect.anything(),
                }),
                7
            );

            await service.resolveLiveDetail(item);

            expect(getAccountInfo).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it('plays without the formats when the account lookup fails, quietly, and asks again next time', async () => {
        getAccountInfo.mockRejectedValueOnce(new Error('account down'));

        await service.resolveLiveDetail(item);

        expect(getAccountInfo).toHaveBeenCalledWith(
            expect.objectContaining({ username: 'user' }),
            { suppressErrorLog: true }
        );
        expect(xtreamUrl.constructLiveUrl).toHaveBeenLastCalledWith(
            expect.not.objectContaining({
                allowedOutputFormats: expect.anything(),
            }),
            7
        );

        await service.resolveLiveDetail(item);

        expect(getAccountInfo).toHaveBeenCalledTimes(2);
    });

    it('reads the same timezone from the IndexedDB row in the PWA', async () => {
        window.electron = undefined as unknown as typeof window.electron;
        playlistsService.getPlaylistById.mockReturnValue(
            of({ ...storedRow, serverTimezone: 'UTC+03:00' })
        );

        await service.resolveXtreamCatchupUrl(
            item,
            1_788_723_000,
            1_788_726_600
        );

        expect(xtreamUrl.resolveCatchupUrl).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({ serverTimezone: 'UTC+03:00' }),
            7,
            1_788_723_000,
            1_788_726_600,
            'UTC+03:00'
        );
    });

    it('returns null instead of guessing when the row lacks credentials', async () => {
        dbGetAppPlaylist.mockResolvedValue({ _id: 'xtream-1' });

        await expect(
            service.resolveXtreamCatchupUrl(item, 1_788_723_000, 1_788_726_600)
        ).resolves.toBeNull();
        expect(xtreamUrl.resolveCatchupUrl).not.toHaveBeenCalled();
    });
});
