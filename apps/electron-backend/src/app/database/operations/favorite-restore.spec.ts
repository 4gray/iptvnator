import { restoreXtreamFavorites } from './favorite-restore';
import { createDbMock } from './operations.test-helpers';

it.each([undefined, 'synthetic-backup'])(
    'leaves an already receipted restore untouched (%s)',
    async (restoreId) => {
        const db = createDbMock([[{ key: 'synthetic-receipt' }]]);
        await restoreXtreamFavorites(
            db.db,
            'synthetic-playlist',
            [
                {
                    xtreamId: 42,
                    contentType: 'movie',
                    snapshot: {
                        title: 'Synthetic archived movie',
                        releaseYear: 2020,
                    },
                },
            ],
            undefined,
            restoreId
        );
        expect(db.insertValues).not.toHaveBeenCalled();
    }
);

it('restores saved identity, catalog hints and a favorite with no available metadata', async () => {
    const db = createDbMock([
        [],
        [
            {
                content: {
                    id: 1,
                    title: 'Synthetic replacement',
                    tmdbId: 100,
                    releaseYear: 2024,
                },
            },
        ],
        [
            {
                content: {
                    id: 2,
                    title: 'Synthetic catalog movie',
                    tmdbId: 200,
                    releaseYear: 2025,
                },
            },
        ],
        [],
    ]);
    const write = { run: db.insertRun };
    db.insertValues.mockReturnValue({
        ...write,
        onConflictDoNothing: jest.fn().mockReturnValue(write),
    });

    await restoreXtreamFavorites(db.db, 'synthetic-playlist', [
        {
            xtreamId: 42,
            contentType: 'movie',
            snapshot: {
                title: 'Synthetic archived movie',
                tmdbId: 100,
                releaseYear: 1895,
            },
        },
        { xtreamId: 43, contentType: 'movie' },
        { xtreamId: 44, contentType: 'movie' },
    ]);

    expect(db.insertValues).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
            title: 'Synthetic archived movie',
            contentId: null,
            tmdbId: 100,
            releaseYear: 1895,
        })
    );
    expect(db.insertValues).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
            title: 'Synthetic catalog movie',
            contentId: 2,
            tmdbId: 200,
            releaseYear: 2025,
        })
    );
    expect(db.insertValues).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
            xtreamId: 44,
            contentId: null,
            tmdbId: undefined,
            releaseYear: undefined,
        })
    );
});
