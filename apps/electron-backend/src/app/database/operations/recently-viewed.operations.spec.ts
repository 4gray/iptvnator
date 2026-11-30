import {
    createDbMock,
    mockDrizzle,
    mockDrizzleOrmModule,
    resetDrizzleMocks,
} from './operations.test-helpers';

jest.mock('drizzle-orm', () => mockDrizzleOrmModule());
// Journal semantics and transaction atomicity have separate real-SQLite coverage.
jest.mock('./xtream-history-recovery', () => ({
    clearRecoveredHistory: jest.fn(),
    recordRecoveredHistory: jest.fn(),
    removeRecoveredHistory: jest.fn(),
    retainDeferredLiveHistory: jest.fn(),
}));

jest.mock('./content-metadata.operations', () => ({
    persistContentMetadataIfMissing: jest.fn().mockResolvedValue(undefined),
}));

import * as schema from '@iptvnator/shared/database/schema';
import { persistContentMetadataIfMissing } from './content-metadata.operations';
import {
    recordRecoveredHistory,
    retainDeferredLiveHistory,
} from './xtream-history-recovery';
import {
    addRecentItem,
    clearPlaylistRecentItems,
    clearRecentlyViewed,
    deferLiveHistory,
    getRecentItems,
    getRecentlyViewed,
    removeRecentItem,
    removeRecentItemsBatch,
} from './recently-viewed.operations';

describe('recently-viewed.operations', () => {
    beforeEach(() => {
        resetDrizzleMocks();
        (persistContentMetadataIfMissing as jest.Mock).mockClear();
        (retainDeferredLiveHistory as jest.Mock).mockClear();
    });

    describe('deferring a confirmed live watch', () => {
        const item = {
            xtreamId: 42,
            viewedAt: '2026-01-01T09:00:00.123+01:00',
            liveCategoryXtreamId: 7,
        };

        it.each([7, undefined, 1.5])(
            'records the confirmed time and any valid provider category (%s) within the source transaction',
            (liveCategoryXtreamId) => {
                const { db, transaction } = createDbMock([
                    [{ type: 'xtream' }],
                ]);

                expect(
                    deferLiveHistory(db, 'synthetic-source', {
                        ...item,
                        liveCategoryXtreamId,
                    })
                ).toEqual({ success: true });
                expect(transaction).toHaveBeenCalledTimes(1);
                expect(retainDeferredLiveHistory).toHaveBeenCalledWith(
                    db,
                    'synthetic-source',
                    {
                        contentType: 'live',
                        xtreamId: 42,
                        viewedAt: '2026-01-01T08:00:00.123Z',
                        liveCategoryXtreamId:
                            liveCategoryXtreamId === 7 ? 7 : undefined,
                    }
                );
            }
        );

        it.each([undefined, { type: 'm3u-url' }])(
            'does not create a journal for an absent or non-Xtream source (%s)',
            (playlist) => {
                const { db } = createDbMock([playlist ? [playlist] : []]);
                expect(deferLiveHistory(db, 'synthetic-source', item)).toEqual({
                    success: false,
                });
                expect(retainDeferredLiveHistory).not.toHaveBeenCalled();
            }
        );

        it.each([121, undefined])(
            'uses a retained live category row from the same source (%s)',
            (liveCategoryXtreamId) => {
                const { db } = createDbMock([
                    [{ type: 'xtream' }],
                    liveCategoryXtreamId === undefined
                        ? []
                        : [{ xtreamId: liveCategoryXtreamId }],
                ]);

                expect(
                    deferLiveHistory(db, 'synthetic-source', {
                        ...item,
                        liveCategoryXtreamId: undefined,
                        categoryRowId: 21,
                    })
                ).toEqual({ success: true });
                expect(mockDrizzle.eq).toHaveBeenCalledWith(
                    schema.categories.id,
                    21
                );
                expect(mockDrizzle.eq).toHaveBeenCalledWith(
                    schema.categories.playlistId,
                    'synthetic-source'
                );
                expect(mockDrizzle.eq).toHaveBeenCalledWith(
                    schema.categories.type,
                    'live'
                );
                expect(retainDeferredLiveHistory).toHaveBeenCalledWith(
                    db,
                    'synthetic-source',
                    expect.objectContaining({ liveCategoryXtreamId })
                );
            }
        );

        it.each([{ viewedAt: 'invalid' }, { xtreamId: 0 }, { xtreamId: 1.5 }])(
            'rejects an invalid confirmation before touching SQLite (%o)',
            (invalid) => {
                const { db, transaction } = createDbMock();
                expect(
                    deferLiveHistory(db, 'synthetic-source', {
                        ...item,
                        ...invalid,
                    })
                ).toEqual({ success: false });
                expect(transaction).not.toHaveBeenCalled();
            }
        );
    });

    describe('reading recent items', () => {
        it('returns the global history newest-first capped at 100 entries', async () => {
            const rows = [
                { id: 2, title: 'Newest', viewed_at: '2026-07-02 10:00:00' },
                { id: 1, title: 'Older', viewed_at: '2026-07-01 10:00:00' },
            ];
            const { db, queries, select } = createDbMock([rows]);

            await expect(getRecentlyViewed(db)).resolves.toEqual(rows);

            expect(mockDrizzle.desc).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'sql' })
            );
            expect(queries[0].orderBy).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'desc' })
            );
            expect(queries[0].limit).toHaveBeenCalledWith(100);
            expect(queries[0].innerJoin).toHaveBeenCalledTimes(3);
            // Regression for issue #1138: archive metadata must survive the
            // recent projections so catch-up stays available outside Live TV.
            expect(select).toHaveBeenCalledWith(
                expect.objectContaining({
                    tv_archive: schema.content.tvArchive,
                    tv_archive_duration: schema.content.tvArchiveDuration,
                })
            );
        });

        it('scopes playlist history to the playlist, newest-first with a 100 cap', async () => {
            const rows = [{ id: 5, title: 'Recent Movie' }];
            const { db, queries, select } = createDbMock([rows]);

            await expect(getRecentItems(db, 'playlist-1')).resolves.toEqual(
                rows
            );

            expect(mockDrizzle.eq).toHaveBeenCalledWith(
                schema.recentlyViewed.playlistId,
                'playlist-1'
            );
            expect(mockDrizzle.desc).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'sql' })
            );
            expect(queries[0].limit).toHaveBeenCalledWith(100);
            expect(select).toHaveBeenCalledWith(
                expect.objectContaining({
                    tv_archive: schema.content.tvArchive,
                    tv_archive_duration: schema.content.tvArchiveDuration,
                })
            );
        });
    });

    it('reads complete playlist history for recovery without the browsing limit', async () => {
        const rows = Array.from({ length: 105 }, (_, id) => ({ id }));
        const { db, queries } = createDbMock([rows]);
        await expect(getRecentItems(db, 'playlist-1', true)).resolves.toEqual(
            rows
        );
        expect(queries[0].limit).not.toHaveBeenCalled();
        expect(mockDrizzle.eq).toHaveBeenCalledWith(
            schema.recentlyViewed.playlistId,
            'playlist-1'
        );
    });

    describe('addRecentItem', () => {
        it('inserts a new history entry on first view and persists the backdrop', async () => {
            const { db, insert, insertValues, update } = createDbMock([[]]);

            await expect(
                addRecentItem(db, 42, 'playlist-1', {
                    backdropUrl: 'https://example.com/backdrop.jpg',
                })
            ).resolves.toEqual({ success: true });

            expect(insert).toHaveBeenCalledWith(schema.recentlyViewed);
            expect(insertValues).toHaveBeenCalledWith({
                contentId: 42,
                playlistId: 'playlist-1',
            });
            expect(update).not.toHaveBeenCalled();
            expect(persistContentMetadataIfMissing).toHaveBeenCalledWith(
                db,
                42,
                { backdropUrl: 'https://example.com/backdrop.jpg' }
            );
        });

        it('refreshes viewedAt for an already-tracked item instead of duplicating it', async () => {
            const { db, insert, update, updateSet } = createDbMock([
                [{ id: 9, contentId: 42, playlistId: 'playlist-1' }],
            ]);

            await expect(addRecentItem(db, 42, 'playlist-1')).resolves.toEqual({
                success: true,
            });

            expect(insert).not.toHaveBeenCalled();
            expect(update).toHaveBeenCalledWith(schema.recentlyViewed);
            expect(updateSet).toHaveBeenCalledWith({
                viewedAt: expect.objectContaining({ kind: 'sql' }),
            });
            expect(mockDrizzle.sql).toHaveBeenCalledWith(['CURRENT_TIMESTAMP']);
            expect(mockDrizzle.inArray).toHaveBeenCalledWith(
                schema.recentlyViewed.contentId,
                expect.objectContaining({ kind: 'sql' })
            );
            expect(mockDrizzle.eq).toHaveBeenCalledWith(
                schema.recentlyViewed.playlistId,
                'playlist-1'
            );
            expect(persistContentMetadataIfMissing).toHaveBeenCalledWith(
                db,
                42,
                { backdropUrl: undefined }
            );
        });

        it('keeps the newer live category copy while removing legacy duplicates', async () => {
            const { db, deleteRun, insert, update } = createDbMock([
                [
                    { id: 9, contentId: 21, newer: 1 },
                    { id: 10, contentId: 42, newer: 0 },
                ],
            ]);
            await addRecentItem(db, 42, 'playlist-1', {
                viewedAt: '2026-01-01T00:00:00.000Z',
            });
            expect(deleteRun).toHaveBeenCalledTimes(1);
            expect(insert).not.toHaveBeenCalled();
            expect(update).not.toHaveBeenCalled();
            expect(recordRecoveredHistory).toHaveBeenLastCalledWith(
                db,
                'playlist-1',
                21
            );
        });
    });

    describe('clearing history', () => {
        it('wipes the whole history table for the global clear', async () => {
            const { db, deleteFn, deleteWhere } = createDbMock();

            await expect(clearRecentlyViewed(db)).resolves.toEqual({
                success: true,
            });

            expect(deleteFn).toHaveBeenCalledWith(schema.recentlyViewed);
            expect(deleteWhere).not.toHaveBeenCalled();
        });

        it('deletes only entries belonging to the playlist content ids', async () => {
            const { db, deleteFn, deleteWhere, queries } = createDbMock([
                [{ id: 11 }, { id: 12 }],
            ]);

            await expect(
                clearPlaylistRecentItems(db, 'playlist-1')
            ).resolves.toEqual({ success: true });

            expect(mockDrizzle.eq).toHaveBeenCalledWith(
                schema.categories.playlistId,
                'playlist-1'
            );
            expect(deleteFn).toHaveBeenCalledWith(schema.recentlyViewed);
            expect(mockDrizzle.inArray).toHaveBeenCalledWith(
                schema.recentlyViewed.contentId,
                queries[0]
            );
            expect(deleteWhere).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'inArray' })
            );
        });

        it('keeps the delete scoped even when the playlist has no content', async () => {
            const { db, deleteFn, deleteWhere, queries } = createDbMock([[]]);

            await expect(
                clearPlaylistRecentItems(db, 'playlist-empty')
            ).resolves.toEqual({ success: true });

            expect(deleteFn).toHaveBeenCalledWith(schema.recentlyViewed);
            expect(mockDrizzle.eq).toHaveBeenCalledWith(
                schema.categories.playlistId,
                'playlist-empty'
            );
            expect(mockDrizzle.inArray).toHaveBeenCalledWith(
                schema.recentlyViewed.contentId,
                queries[0]
            );
            expect(deleteWhere).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'inArray' })
            );
        });

        it('removes a single entry scoped by content and playlist', async () => {
            const { db, deleteFn, deleteWhere } = createDbMock();

            await expect(
                removeRecentItem(db, 42, 'playlist-1')
            ).resolves.toEqual({ success: true });

            expect(deleteFn).toHaveBeenCalledWith(schema.recentlyViewed);
            expect(deleteWhere.mock.calls[0][0].conditions).toHaveLength(2);
            expect(mockDrizzle.inArray).toHaveBeenCalledWith(
                schema.recentlyViewed.contentId,
                expect.objectContaining({ kind: 'sql' })
            );
            expect(mockDrizzle.eq).toHaveBeenCalledWith(
                schema.recentlyViewed.playlistId,
                'playlist-1'
            );
        });
    });

    describe('removeRecentItemsBatch', () => {
        it('returns a zero count without touching the database for empty input', async () => {
            const { db, deleteFn, transaction } = createDbMock();

            await expect(removeRecentItemsBatch(db, [])).resolves.toEqual({
                success: true,
                count: 0,
            });

            expect(deleteFn).not.toHaveBeenCalled();
            expect(transaction).not.toHaveBeenCalled();
        });

        it('runs one prepared placeholder delete per item inside a transaction', async () => {
            const { db, deleteRun, deleteExecute, deletePrepare, transaction } =
                createDbMock();

            await expect(
                removeRecentItemsBatch(db, [
                    { contentId: 1, playlistId: 'playlist-1' },
                    { contentId: 2, playlistId: 'playlist-2' },
                ])
            ).resolves.toEqual({ success: true, count: 2 });

            expect(deletePrepare).toHaveBeenCalledTimes(1);
            expect(mockDrizzle.sql.placeholder).toHaveBeenCalledWith(
                'contentId'
            );
            expect(mockDrizzle.sql.placeholder).toHaveBeenCalledWith(
                'playlistId'
            );
            expect(transaction).toHaveBeenCalledTimes(1);
            // Regression (issue #1137): the prepared delete must be dispatched
            // with synchronous `.run()`. `.execute()` defers to a promise that
            // never settles inside the synchronous transaction callback, so the
            // batch delete would silently no-op.
            expect(deleteExecute).not.toHaveBeenCalled();
            expect(deleteRun).toHaveBeenNthCalledWith(1, {
                contentId: 1,
                playlistId: 'playlist-1',
            });
            expect(deleteRun).toHaveBeenNthCalledWith(2, {
                contentId: 2,
                playlistId: 'playlist-2',
            });
        });
    });
});
