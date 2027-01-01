import {
    M3uPlaylistBackupEntry,
    PLAYLIST_BACKUP_KIND,
    PLAYLIST_BACKUP_VERSION,
    PlaylistBackupManifestV1,
} from '@iptvnator/shared/interfaces';
import { throwError } from 'rxjs';
import {
    createPlaylistBackupService,
    createStatefulBackupCollaborators,
    FakeBackupBackendState,
} from './playlist-backup.service.test-helpers';

describe.each(['desktop', 'browser'])(
    'partial backup restore (%s)',
    (runtime) => {
        const electronWindow = window as unknown as { electron?: unknown };

        beforeEach(() => {
            if (runtime === 'desktop') electronWindow.electron = {};
            else delete electronWindow.electron;
        });

        afterEach(() => {
            delete electronWindow.electron;
            jest.restoreAllMocks();
            localStorage.clear();
        });

        function setup() {
            const state: FakeBackupBackendState = {
                playlists: [],
                rawM3uByPlaylistId: new Map(),
                xtreamCategories: [],
                xtreamFavorites: [],
                xtreamRecent: [],
                playbackPositions: [],
                sourcePins: [],
                epgUrls: [],
            };
            const collaborators = createStatefulBackupCollaborators(state);
            const ensureLocksReadable = jest.fn().mockResolvedValue(true);
            const service = createPlaylistBackupService({
                ...collaborators,
                parentalLock: {
                    initialize: jest.fn().mockResolvedValue(undefined),
                    locksReadable: () => true,
                    ensureLocksReadable,
                    requestUnlock: jest.fn().mockResolvedValue(true),
                    locksFor: () => ({ xtream: [], stalker: [], m3u: [] }),
                    replacePlaylistLocks: jest.fn().mockResolvedValue(true),
                },
            });
            const entries: M3uPlaylistBackupEntry[] = ['First', 'Second'].map(
                (title) => ({
                    portalType: 'm3u',
                    exportedId: 'shared-exported-id',
                    title,
                    autoRefresh: false,
                    source: {
                        kind: 'text',
                        rawM3u: `#EXTM3U\n#EXTINF:-1,${title}\nhttps://streams.example.com/${title}.m3u8`,
                    },
                    userState: {
                        favorites: [],
                        recentlyViewed: [],
                        hiddenGroupTitles: [],
                    },
                })
            );
            const manifest: PlaylistBackupManifestV1 = {
                kind: PLAYLIST_BACKUP_KIND,
                version: PLAYLIST_BACKUP_VERSION,
                exportedAt: '2026-10-12T00:00:00.000Z',
                includeSecrets: false,
                playlists: entries,
            };
            return {
                state,
                collaborators,
                ensureLocksReadable,
                service,
                manifest,
            };
        }

        it.each([
            ['different lists with the same old hash', '', ''],
            [
                'different users',
                'https://one@host.test/list',
                'https://two@host.test/list',
            ],
            [
                'different credentials',
                'https://one:a@host.test/list',
                'https://one:b@host.test/list',
            ],
            [
                'different paths',
                'https://host.test/list',
                'https://host.test/list/',
            ],
            ['case-sensitive legacy addresses', 'List.m3u', 'list.m3u'],
        ])(
            'keeps %s separate on import and repeat restore',
            async (_, first, second) => {
                const { state, service, manifest } = setup();
                const entries = manifest.playlists as M3uPlaylistBackupEntry[];
                for (const [index, n] of [5465, 12155].entries()) {
                    const url = index ? second : first;
                    const stream = `https://media.example.test/${n}.ts`;
                    entries[index].exportedId = `source-${index}`;
                    entries[index].source = {
                        kind: url ? 'url' : 'text',
                        ...(url ? { url } : {}),
                        rawM3u: `#EXTM3U\n#EXTINF:-1,Demo ${n}\n${stream}`,
                    };
                    entries[index].userState.favorites = [stream];
                }
                const restore = () =>
                    service.importBackup(JSON.stringify(manifest));
                expect(await restore()).toMatchObject({
                    imported: 2,
                    skipped: 0,
                    failed: 0,
                });
                entries.reverse();
                expect(await restore()).toMatchObject({
                    merged: 2,
                    skipped: 0,
                    failed: 0,
                });
                expect(state.playlists).toHaveLength(2);
                for (const entry of entries) {
                    expect(
                        state.playlists.find(
                            (row) => row._id === entry.exportedId
                        )?.favorites
                    ).toEqual(entry.userState.favorites);
                    expect(state.rawM3uByPlaylistId.get(entry.exportedId)).toBe(
                        entry.source.rawM3u
                    );
                }
            }
        );

        it('still matches identical M3U text across line endings', async () => {
            const { service, manifest } = setup();
            const [a, b] = manifest.playlists as M3uPlaylistBackupEntry[];
            b.source.rawM3u = a.source.rawM3u.replace(/\n/g, '\r\n') + '\r\n';
            expect(
                await service.importBackup(JSON.stringify(manifest))
            ).toMatchObject({
                imported: 1,
                skipped: 1,
                failed: 0,
            });
            manifest.playlists = [b];
            expect(
                await service.importBackup(JSON.stringify(manifest))
            ).toMatchObject({ merged: 1 });
        });

        it('preserves a saved playlist when a later restore step fails and another entry shares its exported ID', async () => {
            const { state, ensureLocksReadable, service, manifest } = setup();
            ensureLocksReadable.mockResolvedValueOnce(false);

            const summary = await service.importBackup(
                JSON.stringify(manifest)
            );

            expect(summary).toMatchObject({ imported: 1, failed: 1 });
            expect(summary.errors).toEqual([
                expect.stringContaining('the lock store could not be read'),
            ]);
            expect(state.playlists.map((playlist) => playlist.title)).toEqual([
                'First',
                'Second',
            ]);
            const [first, second] = state.playlists;
            expect(first._id).toBe('shared-exported-id');
            expect(second._id).not.toBe(first._id);
            for (const [index, playlist] of state.playlists.entries()) {
                expect(state.rawM3uByPlaylistId.get(playlist._id)).toBe(
                    (manifest.playlists[index] as M3uPlaylistBackupEntry).source
                        .rawM3u
                );
            }
        });

        it('reserves a remapped saved ID even when the follow-up write fails', async () => {
            const { state, collaborators, service, manifest } = setup();
            const remappedId = 'remapped-synthetic-id';
            manifest.playlists[1].exportedId = remappedId;
            const savePlaylist = collaborators.playlistsService.restorePlaylist;
            jest.spyOn(collaborators.playlistsService, 'restorePlaylist')
                .mockImplementationOnce((playlist) =>
                    savePlaylist({ ...playlist, _id: remappedId })
                )
                .mockImplementationOnce(() =>
                    throwError(() => new Error('Follow-up write unavailable'))
                );

            const summary = await service.importBackup(
                JSON.stringify(manifest)
            );

            expect(summary).toMatchObject({ imported: 1, failed: 1 });
            expect(state.playlists.map((playlist) => playlist.title)).toEqual([
                'First',
                'Second',
            ]);
            expect(state.playlists[0]._id).toBe(remappedId);
            expect(state.playlists[1]._id).not.toBe(remappedId);
            expect(state.rawM3uByPlaylistId.get(remappedId)).toBe(
                (manifest.playlists[0] as M3uPlaylistBackupEntry).source.rawM3u
            );
        });

        it('keeps an exported ID available when saving its first entry fails before any write', async () => {
            const { state, collaborators, service, manifest } = setup();
            jest.spyOn(
                collaborators.playlistsService,
                'restorePlaylist'
            ).mockImplementationOnce(() =>
                throwError(() => new Error('Playlist storage unavailable'))
            );

            const summary = await service.importBackup(
                JSON.stringify(manifest)
            );

            expect(summary).toMatchObject({ imported: 1, failed: 1 });
            expect(state.playlists).toHaveLength(1);
            expect(state.playlists[0]).toMatchObject({
                _id: 'shared-exported-id',
                title: 'Second',
            });
            expect(state.rawM3uByPlaylistId.get('shared-exported-id')).toBe(
                (manifest.playlists[1] as M3uPlaylistBackupEntry).source.rawM3u
            );
        });
    }
);
