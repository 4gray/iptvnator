import { firstValueFrom } from 'rxjs';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistsService } from './playlists.service';
import type { PlaylistDocumentStore } from './playlist-storage-backend';

const channel = (token: string) => ({
    id: 'news',
    name: 'Synthetic News',
    url: `https://media.test/news.m3u8?token=${token}`,
    group: { title: 'News' },
});

describe('M3U favorite addresses moved by a refresh', () => {
    function open(moved: jest.Mock) {
        let row = {
            _id: 'source',
            title: 'Synthetic source',
            url: 'https://provider.test/list.m3u',
            playlist: { items: [channel('old')] },
            count: 1,
            favorites: [channel('old').url],
        } as unknown as Playlist;
        const local = {
            dbGetAppPlaylist: async () => structuredClone(row),
            dbGetAppState: async () => '1',
            dbUpsertAppPlaylist: async (next: Playlist) => {
                row = structuredClone(next);
                return { success: true };
            },
        } as unknown as PlaylistDocumentStore;
        const service = Object.create(
            PlaylistsService.prototype
        ) as PlaylistsService;
        Object.assign(service, {
            storageBackend: {
                kind: () => 'electron',
                documentStore: () => local,
            },
            favoriteAddressMoves: moved,
            playlistWriteQueues: new Map(),
            deletingAll: Promise.resolve(),
            resets: 0,
            electronMigrationPromise: null,
            indexedDbMigrationPromise: null,
            startupMetas: null,
        });
        const refreshed = (token: string) =>
            ({ ...row, playlist: { items: [channel(token)] } }) as Playlist;
        return { service, refreshed, saved: () => row };
    }

    it.each(['single', 'batch'] as const)(
        'reports the moves of a %s refresh after it is saved, and a failed report does not fail the refresh',
        async (mode) => {
            const moved = jest.fn(async () => {
                throw new Error('Synthetic folder failure');
            });
            const { service, refreshed, saved } = open(moved);
            const refresh = (playlist: Playlist): Promise<unknown> =>
                mode === 'single'
                    ? firstValueFrom(service.updatePlaylist('source', playlist))
                    : firstValueFrom(service.updateManyPlaylists([playlist]));

            await refresh(refreshed('old'));
            expect(moved).not.toHaveBeenCalled();

            await refresh(refreshed('new'));
            expect(saved().favorites).toEqual([channel('new').url]);
            expect(moved).toHaveBeenCalledTimes(1);
            expect(moved).toHaveBeenCalledWith('source', [
                { from: channel('old').url, to: channel('new').url },
            ]);
        }
    );

    it.each(['single', 'batch'] as const)(
        'lets the receiver of a %s refresh write to the same playlist',
        async (mode) => {
            const nested: unknown[] = [];
            const moved = jest.fn(async () => {
                nested.push(
                    await firstValueFrom(
                        service.updatePlaylist('source', refreshed('new'))
                    )
                );
            });
            const { service, refreshed } = open(moved);

            await (mode === 'single'
                ? firstValueFrom(
                      service.updatePlaylist('source', refreshed('new'))
                  )
                : firstValueFrom(
                      service.updateManyPlaylists([refreshed('new')])
                  ));

            expect(nested).toHaveLength(1);
        },
        2000
    );
});
