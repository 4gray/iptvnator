import { applyHistoryOperation } from '@iptvnator/shared/interfaces/history-sync';
import {
    createHistoryAdapterFixture,
    historyAdapterPlaylist,
} from './history-adapter.test-fixture';
import { HistoryPlaylistAdapter } from './history-playlist-adapter';

it('keeps the recorded Stalker Series catalog across devices', async () => {
    const sender = createHistoryAdapterFixture('stalker');
    const receiver = createHistoryAdapterFixture('stalker');
    const source = { ...historyAdapterPlaylist, macAddress: 'synthetic-mac' };
    const senderAdapter = new HistoryPlaylistAdapter(
        sender.client,
        async (p) => p
    );
    const receiverAdapter = new HistoryPlaylistAdapter(
        receiver.client,
        async (p) => p
    );
    const { items } = await senderAdapter.local({
        ...source,
        recentlyViewed: [
            {
                id: '42',
                favoriteContentType: 'series',
                is_series: '1',
                title: 'Synthetic series',
                added_at: '2025-01-01T00:00:00Z',
            },
        ],
    });
    expect(items).toHaveLength(1);
    const [{ reference, snapshot, viewedAt }] = items;
    expect(reference).toEqual({
        provider: 'stalker',
        kind: 'series',
        id: '42',
        mode: 'lazy',
    });
    expect(snapshot.stalkerSeriesCatalog).toBe('series');
    const record = receiver.read();
    record.base = applyHistoryOperation(record.base, {
        kind: 'touch',
        reference,
        snapshot,
        viewedAt,
        baseRevision: 0,
        operationId: 'synthetic-touch',
        deviceId: 'synthetic-sender',
    }).state;
    expect((await receiverAdapter.project(source)).recentlyViewed).toEqual([
        expect.objectContaining({
            id: '42',
            favoriteContentType: 'series',
            is_series: true,
        }),
    ]);
    record.base = applyHistoryOperation(record.base, {
        kind: 'remove',
        reference: {
            provider: 'stalker',
            kind: 'series',
            id: '42',
            mode: 'lazy',
        },
        viewedAt: viewedAt + 1,
        baseRevision: record.base.revision,
        operationId: 'synthetic-old-client-remove',
        deviceId: 'synthetic-old-client',
    }).state;
    const local = { ...source, recentlyViewed: [items[0].original] };
    expect((await receiverAdapter.project(local)).recentlyViewed).toEqual([]);
});
