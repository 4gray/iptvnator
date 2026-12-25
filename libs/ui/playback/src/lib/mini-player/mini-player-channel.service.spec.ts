import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import {
    ParentalLockService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { MiniPlayerChannelService } from './mini-player-channel.service';

const m3u = {
    _id: 'm1',
    title: 'Home list',
    playlist: {
        items: [
            { id: 'a', name: 'Arena One', url: 'https://media.test/a.m3u8' },
            {
                id: 'b',
                name: 'Arena Two',
                url: 'https://media.test/b.mpd',
                group: { title: 'Sport' },
            },
        ],
    },
};

describe('MiniPlayerChannelService', () => {
    function setup(playlist: unknown, player = VideoPlayer.VideoJs) {
        const version = signal(0);
        const withheld = signal(false);
        const locked = vi.fn(() => false);
        const resolvePlayback = vi.fn(async (item: { streamUrl?: string }) => ({
            streamUrl: item.streamUrl ?? 'https://media.test/live/7.m3u8',
        }));
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistsService,
                    useValue: { getPlaylistById: () => of(playlist) },
                },
                {
                    provide: StreamResolverService,
                    useValue: { resolvePlayback },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version,
                        withholdsEverything: withheld,
                        isM3uGroupLocked: locked,
                    },
                },
                { provide: SettingsStore, useValue: { player: () => player } },
            ],
        });
        const service = TestBed.inject(MiniPlayerChannelService);
        const resolve = (itemId: string) =>
            service.resolve({ playlistId: 'm1', itemId, name: 'Arena' });
        return { resolve, resolvePlayback, version, withheld, locked };
    }

    it('finds an M3U channel by its id', async () => {
        const { resolve } = setup(m3u);
        expect(await resolve('a')).toEqual({
            playback: { streamUrl: 'https://media.test/a.m3u8' },
            player: null,
        });
        expect(await resolve('gone')).toBeNull();
    });

    it('plays DASH with an engine that can', async () => {
        expect((await setup(m3u).resolve('b'))?.player).toBe(
            VideoPlayer.Html5Player
        );
        TestBed.resetTestingModule();
        expect(
            (await setup(m3u, VideoPlayer.ArtPlayer).resolve('b'))?.player
        ).toBe(VideoPlayer.ArtPlayer);
    });

    it('asks for an Xtream channel by its stream id alone', async () => {
        const { resolve, resolvePlayback } = setup({
            _id: 'm1',
            serverUrl: 'https://panel.test',
        });
        expect((await resolve('7'))?.playback.streamUrl).toContain('/7.');
        expect(resolvePlayback.mock.calls[0][0]).toMatchObject({
            sourceType: 'xtream',
            contentType: 'live',
            xtreamId: 7,
        });
    });

    it('gives nothing that is locked, or was offered before a lock change', async () => {
        const { resolve, resolvePlayback, version, withheld, locked } =
            setup(m3u);
        locked.mockReturnValueOnce(true);
        expect(await resolve('b')).toBeNull();
        resolvePlayback.mockImplementationOnce(async () => {
            version.set(1);
            return { streamUrl: 'https://media.test/a.m3u8' };
        });
        expect(await resolve('a')).toBeNull();
        withheld.set(true);
        expect(await resolve('a')).toBeNull();
    });

    it('leaves Stalker portals to their page', async () => {
        const { resolve } = setup({ _id: 'm1', macAddress: '00:00' });
        expect(await resolve('a')).toBeNull();
    });
});
