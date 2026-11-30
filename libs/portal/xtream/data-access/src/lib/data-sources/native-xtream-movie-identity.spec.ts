import type { IXtreamDataSource } from './xtream-data-source.interface';
import { resolveNativeXtreamMovieIdentity } from './native-xtream-movie-identity';

describe('native Xtream movie identity', () => {
    const patch = { tmdbId: 100, releaseYear: 2021 };
    const stream = { stream_id: 42, release_year: 2020, tmdb: '100' };
    const catalog = { id: 10, tmdb_id: 100, release_year: 2020 };
    const sparse = { id: 11, tmdb_id: null, release_year: null };
    const getContentByXtreamId = jest.fn();
    const source = { getContentByXtreamId } as unknown as IXtreamDataSource;

    beforeEach(() => getContentByXtreamId.mockReset());

    it.each([null, sparse])(
        'prefers an exact alternate year over an unconfirmed primary row (%j)',
        async (primary) => {
            getContentByXtreamId
                .mockResolvedValueOnce(primary)
                .mockResolvedValueOnce(catalog);
            await expect(
                resolveNativeXtreamMovieIdentity(
                    source,
                    'p',
                    42,
                    { releaseYear: 2021 },
                    stream
                )
            ).resolves.toEqual({
                identity: { tmdbId: 100, releaseYear: 2020 },
                row: { id: 10, release_year: 2020 },
                corroboratingCatalogYear: 2020,
            });
            expect(getContentByXtreamId.mock.calls).toEqual([
                [42, 'p', 'movie', patch],
                [42, 'p', 'movie', { tmdbId: 100, releaseYear: 2020 }],
            ]);
        }
    );

    it('keeps the detail year when SQLite confirms it', async () => {
        getContentByXtreamId.mockResolvedValueOnce({
            ...catalog,
            release_year: null,
            catalog_release_year: 2021,
        });
        await expect(
            resolveNativeXtreamMovieIdentity(source, 'p', 42, patch, stream)
        ).resolves.toEqual({
            identity: patch,
            row: { id: 10, release_year: null },
        });
        expect(getContentByXtreamId).toHaveBeenCalledTimes(1);
    });

    it('uses a corroborated catalog alias for its row while preserving the detail year', async () => {
        getContentByXtreamId
            .mockResolvedValueOnce(sparse)
            .mockResolvedValueOnce({
                ...catalog,
                release_year: null,
                catalog_release_year: 2020,
            });
        await expect(
            resolveNativeXtreamMovieIdentity(source, 'p', 42, patch, stream)
        ).resolves.toEqual({
            identity: patch,
            row: { id: 10, release_year: null },
        });
    });

    it('retains the normal lookup if no alternate row confirms both fields', async () => {
        getContentByXtreamId
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ ...catalog, release_year: 2019 });
        await expect(
            resolveNativeXtreamMovieIdentity(source, 'p', 42, patch, stream)
        ).resolves.toEqual({ identity: patch });
    });

    it('rejects ambiguity between distinct confirmed alternate years', async () => {
        getContentByXtreamId
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(catalog)
            .mockResolvedValueOnce({ ...catalog, id: 12, release_year: 2019 });
        await expect(
            resolveNativeXtreamMovieIdentity(source, 'p', 42, patch, {
                ...stream,
                releaseDate: '2019-01-01',
            })
        ).resolves.toBeNull();
    });

    it('rejects conflicting TMDB IDs for the same stream', async () => {
        await expect(
            resolveNativeXtreamMovieIdentity(source, 'p', 42, patch, {
                ...stream,
                tmdb_id: 200,
            })
        ).resolves.toBeNull();
        expect(getContentByXtreamId).not.toHaveBeenCalled();
    });

    it.each([
        { patch, stream: { ...stream, stream_id: 43 } },
        {
            patch: { releaseYear: 2021 },
            stream: { stream_id: 42, release_year: 2020 },
        },
        { patch: { tmdbId: 100 }, stream },
        { patch, stream: { ...stream, release_year: 2021 } },
    ])(
        'retains the original patch without alternate identity evidence (%j)',
        async ({ patch, stream }) => {
            await expect(
                resolveNativeXtreamMovieIdentity(source, 'p', 42, patch, stream)
            ).resolves.toEqual({ identity: patch });
            expect(getContentByXtreamId).not.toHaveBeenCalled();
        }
    );
});
