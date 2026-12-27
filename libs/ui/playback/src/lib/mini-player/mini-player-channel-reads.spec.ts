import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { selectPlaylistEntities } from '@iptvnator/m3u-state';
import {
    DatabaseService,
    DataService,
    ParentalLockService,
    PlaylistsService,
    PlaylistStorageBackend,
    SettingsStore,
} from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { MiniPlayerChannelService } from './mini-player-channel.service';

const SHARED_URL = 'https://media.example.test/shared.m3u8';

const channel = (id: string, name: string, url: string, group = '') => ({
    id,
    name,
    url,
    group: { title: group },
    http: { referrer: '', 'user-agent': '', origin: '' },
});

/** The real StreamResolverService, so every whole-playlist read counts. */
describe('Playlist reads of one channel started in the window', () => {
    let stored: Record<string, unknown>;
    let inStore: Record<string, unknown>;
    let storage: string;
    const getPlaylistById = vi.fn(() => of(stored));

    beforeEach(() => {
        localStorage.clear();
        getPlaylistById.mockClear();
        storage = 'electron';
        stored = {
            _id: 'm1',
            title: 'Home list',
            updateDate: 100,
            playlist: {
                items: [
                    channel('a', 'Arena One', SHARED_URL),
                    channel('b', 'Arena Two', SHARED_URL),
                    channel('c', 'Closed', 'https://media.example.test/c', 'X'),
                ],
            },
        };
        inStore = { _id: 'm1', updateDate: 100, userAgent: 'Store agent' };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Store,
                    useValue: {
                        select: (selector: unknown) =>
                            of(
                                selector === selectPlaylistEntities && {
                                    m1: inStore,
                                }
                            ),
                    },
                },
                {
                    provide: PlaylistStorageBackend,
                    useValue: { kind: () => storage },
                },
                { provide: PlaylistsService, useValue: { getPlaylistById } },
                { provide: DataService, useValue: {} },
                { provide: DatabaseService, useValue: {} },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version: () => 0,
                        active: () => true,
                        withholdsEverything: () => false,
                        isM3uGroupLocked: (_id: string, group: string) =>
                            group === 'X',
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player: () => VideoPlayer.VideoJs,
                        resolvedEpgOffsetMinutes: () => 0,
                    },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: { supportsProgramLookup: false },
                },
            ],
        });
    });

    afterEach(() => localStorage.clear());

    const play = (itemId: string) =>
        TestBed.inject(MiniPlayerChannelService).resolve({
            playlistId: 'm1',
            itemId,
            name: 'Arena',
        });

    it('reads the playlist once', async () => {
        expect((await play('a'))?.playback).toMatchObject({
            streamUrl: SHARED_URL,
            userAgent: 'Store agent',
        });
        expect(getPlaylistById).toHaveBeenCalledTimes(1);
    });

    it('reads a playlist that was never refreshed once', async () => {
        delete stored['updateDate'];
        delete inStore['updateDate'];
        expect(await play('a')).not.toBeNull();
        expect(getPlaylistById).toHaveBeenCalledTimes(1);
    });

    it('plays the clicked one of two channels with the same address', async () => {
        const playback = (await play('b'))?.playback;
        expect(playback?.title).toBe('Arena Two');
        expect(playback?.catalogIdentity?.id).toBe('b');
        expect(getPlaylistById).toHaveBeenCalledTimes(1);
    });

    it.each(['c', 'gone'])(
        'plays nothing for a locked or removed channel (%s)',
        async (itemId) => {
            expect(await play(itemId)).toBeNull();
            expect(getPlaylistById).toHaveBeenCalledTimes(1);
        }
    );

    it.each<[string, () => void]>([
        ['the store has another date', () => (inStore['updateDate'] = 200)],
        ['the source is shared through a server', () => (storage = 'server')],
        ['another tab can write the database', () => (storage = 'indexeddb')],
        [
            'the kill switch of M3uRowSourceService is off',
            () => localStorage.setItem('iptvnator.m3uRowSource', 'off'),
        ],
    ])('reads it a second time when %s', async (_name, arrange) => {
        arrange();
        expect((await play('a'))?.playback.streamUrl).toBe(SHARED_URL);
        expect(getPlaylistById).toHaveBeenCalledTimes(2);
    });
});
