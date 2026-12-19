import {
    applyExplicitRestoreListEdits,
    fillRestoreHistoryMetadata,
} from './pwa-xtream-restore-edits';
import {
    XTREAM_RESTORE_RECEIPTS,
    forgetXtreamRestoreReceipt,
} from './xtream-user-data-keys';

describe('applyExplicitRestoreListEdits', () => {
    it('replays removals, additions and changes made on the page', () => {
        const target = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }, { id: 9 }];
        const before = [
            { id: 1, v: 'a' },
            { id: 2, v: 'b' },
        ];
        const after = [
            { id: 2, v: 'B' },
            { id: 3, v: 'c' },
        ];

        expect(
            applyExplicitRestoreListEdits(target, before, after, 'id')
        ).toEqual([{ id: 2, v: 'B' }, { id: 9 }, { id: 3, v: 'c' }]);
    });

    it('keeps a reorder of the same items', () => {
        const before = [
            { contentType: 'vod', contentXtreamId: 1 },
            { contentType: 'vod', contentXtreamId: 2 },
        ];
        const after = [before[1], before[0]];

        expect(
            applyExplicitRestoreListEdits(before, before, after, 'position')
        ).toEqual(after);
    });

    it('keys plain values by their JSON', () => {
        expect(
            applyExplicitRestoreListEdits(
                ['a', 'b'],
                ['a', 'b'],
                ['b'],
                'value'
            )
        ).toEqual(['b']);
    });
});

describe('fillRestoreHistoryMetadata', () => {
    it('copies a missing collection item from the current list only', () => {
        const target = [
            { id: 1 },
            { id: 2, collectionItem: { own: true } },
            'legacy',
        ];
        const current = [
            { id: 1, collectionItem: { title: 'One' } },
            { id: 2, collectionItem: { title: 'Two' } },
            { id: 3, collectionItem: { title: 'Three' } },
        ];

        expect(fillRestoreHistoryMetadata(target, current)).toEqual([
            { id: 1, collectionItem: { title: 'One' } },
            { id: 2, collectionItem: { own: true } },
            'legacy',
        ]);
    });
});

describe('forgetXtreamRestoreReceipt', () => {
    it('drops one playlist receipt and keeps the others', () => {
        const map: Record<string, unknown> = {
            [XTREAM_RESTORE_RECEIPTS]: { a: { keys: [] }, b: { keys: [] } },
        };

        forgetXtreamRestoreReceipt(map, 'a');

        expect(map[XTREAM_RESTORE_RECEIPTS]).toEqual({ b: { keys: [] } });
    });

    it('leaves a map without receipts untouched', () => {
        const map: Record<string, unknown> = { a: [] };

        forgetXtreamRestoreReceipt(map, 'a');

        expect(map).toEqual({ a: [] });
    });
});
