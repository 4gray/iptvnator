import type { TmdbTvDetails } from './tmdb.types';

it('keeps cache trimming on the core entry without loading credit presentation helpers', async () => {
    const loadCredits = vi.fn();
    vi.doMock('./tmdb-credits', (importOriginal) => {
        loadCredits();
        return importOriginal();
    });
    try {
        const { trimDetailsForCache } = await import('../index');
        const leadRole = { character: 'Guide', episode_count: 8 };
        const details: TmdbTvDetails = {
            id: 101,
            name: 'Example Series',
            aggregate_credits: {
                cast: [
                    {
                        id: 1,
                        name: 'Example Performer',
                        roles: [
                            { character: 'Visitor', episode_count: 1 },
                            leadRole,
                        ],
                    },
                ],
            },
        };

        const trimmed = trimDetailsForCache(details) as TmdbTvDetails;

        expect(trimmed.aggregate_credits?.cast?.[0].roles).toEqual([
            leadRole,
        ]);
        expect(details.aggregate_credits?.cast?.[0].roles).toHaveLength(2);
        expect(loadCredits).not.toHaveBeenCalled();

        // Check that an actual import would trip the guard.
        await import('./tmdb-credits');
        expect(loadCredits).toHaveBeenCalledTimes(1);
    } finally {
        vi.doUnmock('./tmdb-credits');
    }
});
