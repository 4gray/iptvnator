import {
    onlineSkipCacheKey,
    onlineSkipEpisode,
    onlineSkipLookupConsent,
    onlineSkipLookupUrl,
    onlineSkipSegments,
} from './skip-segment-online.util';

describe('online skip segments', () => {
    const episode = { tmdbId: 9001, seasonNumber: 2, episodeNumber: 3 };

    it('reads the consent, asking until the viewer answers', () => {
        expect(onlineSkipLookupConsent('on')).toBe('on');
        expect(onlineSkipLookupConsent('off')).toBe('off');
        expect(onlineSkipLookupConsent(undefined)).toBe('ask');
        expect(onlineSkipLookupConsent(true)).toBe('ask');
    });

    it('names an episode only when every part is known', () => {
        expect(onlineSkipEpisode('9001', 2, 3)).toEqual(episode);
        expect(onlineSkipEpisode(undefined, 2, 3)).toBeNull();
        expect(onlineSkipEpisode(9001, 0, 3)).toBeNull();
        expect(onlineSkipEpisode(9001, 2, Number.NaN)).toBeNull();
        expect(onlineSkipEpisode('tt9001', 2, 3)).toBeNull();
    });

    it('builds the lookup address with the file length', () => {
        const url = new URL(onlineSkipLookupUrl(episode, 1320.4));

        expect(url.origin + url.pathname).toBe(
            'https://api.theintrodb.org/v4/media'
        );
        expect(Object.fromEntries(url.searchParams)).toEqual({
            tmdb_id: '9001',
            season: '2',
            episode: '3',
            duration_ms: '1320400',
            details: 'true',
        });
        expect(onlineSkipCacheKey(episode, 1320.4)).toBe('9001:2:3:1320');
    });

    it('maps recaps and intros in playback order', () => {
        expect(
            onlineSkipSegments(
                {
                    intro: [{ start_ms: 60000, end_ms: 120000 }],
                    recap: [{ start_ms: null, end_ms: 45000 }],
                    credits: [{ start_ms: 1260000, end_ms: null }],
                },
                1320
            )
        ).toEqual([
            { kind: 'recap', startSeconds: 0, endSeconds: 45 },
            { kind: 'intro', startSeconds: 60, endSeconds: 120 },
        ]);
    });

    it('drops entries that are open-ended, too short, too long or past the end', () => {
        expect(
            onlineSkipSegments(
                {
                    intro: [
                        { start_ms: 10000, end_ms: null },
                        { start_ms: 10000, end_ms: 12000 },
                        { start_ms: 0, end_ms: 400000 },
                        { start_ms: 1300000, end_ms: 1400000 },
                        'broken',
                    ],
                },
                1320
            )
        ).toEqual([]);
    });

    it('rejects times that belong to another cut of the episode', () => {
        const payload = {
            group_duration_ms: 1500000,
            intro: [{ start_ms: 60000, end_ms: 120000 }],
        };

        expect(onlineSkipSegments(payload, 1320)).toEqual([]);
        expect(onlineSkipSegments(payload, 1497)).toHaveLength(1);
    });

    it('returns nothing for an answer that is not a record or an unknown length', () => {
        expect(onlineSkipSegments(null, 1320)).toEqual([]);
        expect(onlineSkipSegments('error', 1320)).toEqual([]);
        expect(
            onlineSkipSegments({ intro: [{ start_ms: 0, end_ms: 60000 }] }, 0)
        ).toEqual([]);
    });
});
