import {
    emptyChannelVisibility,
    type ChannelVisibilityState,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { EMPTY, firstValueFrom, of } from 'rxjs';
import { createPlaylistBackupService } from './playlist-backup.service.test-helpers';
import { mergeRefreshedPlaylist } from './playlist-refresh-merge';
import { PlaylistsService } from './playlists.service';

const url = 'https://fixture.invalid/list.m3u';
const channel = (name: string) => ({
    id: name,
    name,
    url: `https://fixture.invalid/${name}.m3u8`,
    group: { title: 'Synthetic group' },
});
const source = (
    names: string[],
    channelVisibility?: ChannelVisibilityState
): Playlist =>
    ({
        _id: 'synthetic-source',
        title: 'Synthetic source',
        url,
        count: names.length,
        importDate: '',
        lastUsage: '',
        autoRefresh: false,
        favorites: [],
        playlist: { items: names.map(channel) },
        ...(channelVisibility ? { channelVisibility } : {}),
    }) as unknown as Playlist;
const hides = (key: string): ChannelVisibilityState => ({
    ...emptyChannelVisibility(),
    entries: { [key]: { hidden: true, name: key, category: '', at: 1 } },
});

describe('channel visibility of a stored source', () => {
    it('survives a refresh, which records the channels it added', () => {
        const state = {
            ...emptyChannelVisibility(),
            onlySelected: ['Synthetic group'],
        };
        const merged = mergeRefreshedPlaylist(
            source(['alpha', 'beta'], state),
            source(['alpha', 'beta', 'gamma']),
            'synthetic-source'
        );
        expect(merged.channelVisibility?.onlySelected).toEqual([
            'Synthetic group',
        ]);
        expect(Object.keys(merged.channelVisibility?.added ?? {})).toEqual([
            'https://fixture.invalid/gamma.m3u8\ngamma',
        ]);
    });

    it('stays as it is when a refresh brings no channels', () => {
        const state = hides('synthetic-key');
        const update = { ...source([]), playlist: undefined } as Playlist;
        expect(
            mergeRefreshedPlaylist(
                source(['alpha'], state),
                update,
                'synthetic-source'
            ).channelVisibility
        ).toBe(state);
    });

    it('is carried by a backup; an older one keeps the current state', async () => {
        const state = hides('synthetic-key');
        const { json } = await createPlaylistBackupService({
            playlistsService: {
                getAllData: () => of([source([], state)]),
                getRawPlaylistById: () => of('#EXTM3U'),
            },
        }).exportBackup();
        const restore = async (text: string, existing: Playlist[]) => {
            const restorePlaylist = jest.fn((value: Playlist) => of(value));
            const summary = await createPlaylistBackupService({
                playlistsService: {
                    getAllData: () => of(existing),
                    addPlaylist: restorePlaylist,
                    restorePlaylist,
                    handlePlaylistParsing: async () => source([]),
                },
            }).importBackup(text);
            return { summary, restored: restorePlaylist.mock.calls[0]?.[0] };
        };
        expect((await restore(json, [])).restored?.channelVisibility).toEqual(
            state
        );

        const archive = JSON.parse(json);
        delete archive.playlists[0].channelVisibility;
        const current = hides('current-key');
        expect(
            (await restore(JSON.stringify(archive), [source([], current)]))
                .restored?.channelVisibility
        ).toEqual(current);

        archive.playlists[0].channelVisibility = { version: 1, entries: 'no' };
        const broken = await restore(JSON.stringify(archive), []).catch(
            () => null
        );
        expect(broken?.restored).toBeUndefined();
    });

    it('is edited on the row the browser store has at write time', async () => {
        const stored = source(['alpha'], hides('first'));
        const update = jest.fn();
        const service = Object.create(
            PlaylistsService.prototype
        ) as PlaylistsService;
        Object.assign(service as object, {
            dbService: {
                getAll: () => of([]),
                openCursor: ({ query }: { query?: string }) =>
                    query === stored._id
                        ? of({ value: stored, update })
                        : EMPTY,
            },
            storageBackend: {
                kind: () => 'indexeddb',
                documentStore: () => null,
            },
            indexedDbMigrationPromise: null,
            playlistWriteQueues: new Map(),
            deletingAll: Promise.resolve(),
            resets: 0,
        });
        const edit = (state: ChannelVisibilityState) => ({
            ...state,
            onlySelected: ['Synthetic group'],
        });
        await expect(
            firstValueFrom(service.updateChannelVisibility(stored._id, edit))
        ).resolves.toEqual({
            ...hides('first'),
            onlySelected: ['Synthetic group'],
        });
        expect(update).toHaveBeenCalledTimes(1);
        await expect(
            firstValueFrom(service.updateChannelVisibility('removed', edit))
        ).rejects.toThrow('Playlist no longer exists');
    });
});
