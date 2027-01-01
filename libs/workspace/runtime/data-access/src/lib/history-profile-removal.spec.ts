import type { Playlist } from '@iptvnator/shared/interfaces';
import { applyHistoryOperation } from '@iptvnator/shared/interfaces/history-sync';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { HistoryPlaylistAdapter } from './history-playlist-adapter';
import {
    createHistoryAdapterFixture,
    historyAdapterPlaylist,
} from './history-adapter.test-fixture';

const scope = 'profile:11111111-1111-4111-8111-111111111111' as const;
afterEach(() => setActivePersonalScope('shared'));

it.each(['m3u', 'stalker'] as const)(
    'removes %s profile recents despite an unresolved Default archive',
    async (provider) => {
        setActivePersonalScope(scope);
        const f = createHistoryAdapterFixture(provider, scope);
        const url = 'https://streams.example.test/synthetic-live';
        const rawArchive = [
            { id: 'legacy-unresolved', title: 'Synthetic legacy' },
        ];
        const source = {
            ...historyAdapterPlaylist,
            ...(provider === 'stalker' ? { macAddress: 'synthetic-mac' } : {}),
            playlist: { items: [{ id: 'local', url, name: 'Synthetic live' }] },
            recentlyViewed: rawArchive,
        } as Playlist;
        const reference =
            provider === 'm3u'
                ? await m3uFavoriteReference(url)
                : {
                      provider: 'stalker' as const,
                      kind: 'live' as const,
                      id: '42',
                  };
        f.read().base = applyHistoryOperation(f.read().base, {
            kind: 'touch',
            reference,
            snapshot: { title: 'Synthetic live' },
            operationId: 'synthetic-touch',
            deviceId: 'device',
            baseRevision: 0,
            viewedAt: 1,
        }).state;
        const adapter = new HistoryPlaylistAdapter(
            f.client,
            async () => source
        );
        expect((await adapter.local(source)).unresolved).toBe(1);
        const visible = await adapter.project(source);
        expect(visible.recentlyViewed).toHaveLength(1);
        const result = await adapter.mutate(source, {
            kind: 'remove',
            identities: [visible.recentlyViewed![0]],
        });
        expect(result?.recentlyViewed).toEqual([]);
        expect((await adapter.project(source)).recentlyViewed).toEqual([]);
        expect(source.recentlyViewed).toBe(rawArchive);
    }
);
