import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { TmdbMatchChoice } from '@iptvnator/shared/tmdb-runtime';
import type { GlobalRecentItem } from '@iptvnator/workspace/dashboard/data-access';
import { createContinueWatchingPosters } from './dashboard-continue-watching-posters';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';

const providerUrl = 'https://artwork.example.test/cover.jpg';
const tmdbUrl = 'https://image.tmdb.org/t/p/w500/synthetic-poster.jpg';

function recent(id: string, poster_url?: string): GlobalRecentItem {
    return {
        id,
        title: 'Synthetic Film',
        type: 'movie',
        source: 'stalker',
        playlist_id: 'source',
        category_id: 'vod',
        xtream_id: id,
        viewed_at: '2026-01-01T12:00:00Z',
        poster_url,
    };
}

function createPosters(items: GlobalRecentItem[], sharedLookupId?: string) {
    const enabled = signal(true);
    const match = signal('auto');
    const choice = signal<TmdbMatchChoice | null>(null);
    const getExtras = jest.fn(async (item: GlobalRecentItem) =>
        item.id === 'unmatched' ? null : { posterUrl: tmdbUrl }
    );
    TestBed.configureTestingModule({
        providers: [
            {
                provide: DashboardHeroTmdbService,
                useValue: {
                    isEnabled: enabled,
                    choiceFor: choice,
                    keyFor: (item: GlobalRecentItem) =>
                        `${sharedLookupId ?? item.id}:${match()}`,
                    getExtras,
                },
            },
        ],
    });
    const posters = TestBed.runInInjectionContext(() =>
        createContinueWatchingPosters(
            () => items,
            (item) => String(item.id),
            () => null,
            () => 'https://artwork.example.test/c/'
        )
    );
    return { posters, enabled, match, choice, getExtras };
}

const card = ({ id, title }: GlobalRecentItem) => ({
    id: String(id),
    title,
    icon: 'movie',
    link: ['/workspace/global-recent'],
});

describe('Continue Watching posters', () => {
    afterEach(() => jest.restoreAllMocks());

    it('asks TMDB only for visible items with missing or failed covers', async () => {
        const time = jest.spyOn(performance, 'now').mockReturnValue(1_000);
        const missing = recent('missing');
        const provider = recent('provider', providerUrl);
        const sameCover = recent('same-cover', providerUrl);
        const unmatched = recent('unmatched');
        const { posters, getExtras } = createPosters([
            missing,
            provider,
            sameCover,
            unmatched,
        ]);

        TestBed.tick();
        expect(getExtras).not.toHaveBeenCalled();
        posters.setVisibleCards([card(missing), card(provider)]);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(missing)).toBe(tmdbUrl);
        expect(posters.posterFor(provider)).toBe(providerUrl);
        expect(getExtras).toHaveBeenCalledTimes(1);

        posters.markFailed({ id: String(provider.id), imageUrl: providerUrl });
        posters.setVisibleCards([
            card(missing),
            card(provider),
            card(sameCover),
            card(unmatched),
        ]);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(provider)).toBe(tmdbUrl);
        expect(posters.posterFor(sameCover)).toBe(providerUrl);
        expect(posters.posterFor(unmatched)).toBeUndefined();
        expect(getExtras).toHaveBeenCalledTimes(3);

        time.mockReturnValue(32_000);
        posters.setVisibleCards([]);
        posters.setVisibleCards([card(provider)]);
        TestBed.tick();
        expect(posters.posterFor(provider)).toBe(tmdbUrl);
        expect(getExtras).toHaveBeenCalledTimes(3);

        const failure = { id: String(provider.id), imageUrl: tmdbUrl };
        posters.markFailed(failure);
        posters.markFailed(failure);
        expect(posters.posterFor(provider)).toBeUndefined();
        expect(posters.posterFor(missing)).toBe(tmdbUrl);
        posters.markFailed({ id: 'removed-card', imageUrl: providerUrl });
    });

    it('retries a transient miss after the cooldown when the card returns into view', async () => {
        const time = jest.spyOn(performance, 'now').mockReturnValue(1_000);
        const item = recent('retry');
        const { posters, getExtras } = createPosters([item]);
        getExtras.mockResolvedValueOnce(null);
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBeUndefined();

        posters.setVisibleCards([]);
        TestBed.tick();
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        expect(getExtras).toHaveBeenCalledTimes(1);

        time.mockReturnValue(32_000);
        posters.setVisibleCards([]);
        TestBed.tick();
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        await Promise.resolve();
        expect(getExtras).toHaveBeenCalledTimes(2);
        expect(getExtras).toHaveBeenLastCalledWith(
            item,
            null,
            'retry:auto',
            expect.objectContaining({ retryMissingPoster: true })
        );
        expect(posters.posterFor(item)).toBe(tmdbUrl);
    });

    it('ignores a delayed image error after the match changes', async () => {
        const item = recent('superseded');
        const { posters, getExtras, match } = createPosters([item]);
        const replacement =
            'https://image.tmdb.org/t/p/w500/synthetic-replacement.jpg';
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(tmdbUrl);

        match.set('manual');
        getExtras.mockResolvedValueOnce({ posterUrl: replacement });
        posters.markFailed({ id: String(item.id), imageUrl: tmdbUrl });
        TestBed.tick();
        await Promise.resolve();

        expect(getExtras).toHaveBeenCalledTimes(2);
        expect(posters.posterFor(item)).toBe(replacement);
    });

    it.each([1_000, 32_000])(
        'retries the image before refreshing metadata after a failure at %i ms',
        async (failureTime) => {
            const time = jest.spyOn(performance, 'now').mockReturnValue(1_000);
            const item = recent('download');
            const { posters, getExtras } = createPosters([item]);
            const cards = [card(item)];
            posters.setVisibleCards(cards);
            TestBed.tick();
            await Promise.resolve();
            expect(posters.posterFor(item)).toBe(tmdbUrl);

            time.mockReturnValue(failureTime);
            posters.markFailed({ id: cards[0].id, imageUrl: tmdbUrl });
            TestBed.tick();
            expect(getExtras).toHaveBeenCalledTimes(1);
            expect(posters.posterFor(item)).toBeUndefined();
            posters.setVisibleCards([]);
            posters.setVisibleCards(cards);
            expect(posters.posterFor(item)).toBeUndefined();

            time.mockReturnValue(failureTime + 31_000);
            posters.setVisibleCards(cards);
            expect(posters.posterFor(item)).toBeUndefined();
            posters.setVisibleCards([]);
            posters.setVisibleCards(cards);
            TestBed.tick();
            expect(posters.posterFor(item)).toBe(tmdbUrl);
            expect(getExtras).toHaveBeenCalledTimes(1);

            const replacement =
                'https://image.tmdb.org/t/p/w500/replacement.jpg';
            getExtras.mockResolvedValueOnce({ posterUrl: replacement });
            posters.markFailed({ id: cards[0].id, imageUrl: tmdbUrl });
            TestBed.tick();
            await Promise.resolve();
            expect(getExtras).toHaveBeenLastCalledWith(
                item,
                null,
                'download:auto',
                expect.objectContaining({ failedPosterUrls: [tmdbUrl] })
            );
            expect(posters.posterFor(item)).toBe(replacement);
        }
    );

    it('retries the active match first when two matches had failed images', async () => {
        const time = jest.spyOn(performance, 'now').mockReturnValue(1_000);
        const item = recent('multiple-matches');
        const { posters, getExtras, match } = createPosters([item]);
        const manualPoster =
            'https://image.tmdb.org/t/p/w500/synthetic-manual.jpg';
        const cards = [card(item)];
        posters.setVisibleCards(cards);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        posters.markFailed({ id: cards[0].id, imageUrl: tmdbUrl });

        match.set('manual');
        getExtras.mockResolvedValueOnce({ posterUrl: manualPoster });
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(manualPoster);
        posters.markFailed({ id: cards[0].id, imageUrl: manualPoster });

        match.set('auto');
        time.mockReturnValue(32_000);
        posters.setVisibleCards([]);
        posters.setVisibleCards(cards);
        TestBed.tick();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        expect(getExtras).toHaveBeenCalledTimes(2);
    });

    it('retries a failed TMDB poster already stored in history', async () => {
        const time = jest.spyOn(performance, 'now').mockReturnValue(1_000);
        const item = recent('saved', tmdbUrl);
        const { posters, getExtras } = createPosters([item]);
        const cards = [card(item)];
        posters.setVisibleCards(cards);
        TestBed.tick();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        expect(getExtras).not.toHaveBeenCalled();

        posters.markFailed({ id: cards[0].id, imageUrl: tmdbUrl });
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBeUndefined();
        expect(getExtras).toHaveBeenLastCalledWith(
            item,
            null,
            'saved:auto',
            expect.objectContaining({ failedPosterUrls: [tmdbUrl] })
        );
        time.mockReturnValue(32_000);
        posters.setVisibleCards([]);
        posters.setVisibleCards(cards);
        TestBed.tick();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        expect(getExtras).toHaveBeenCalledTimes(1);
    });

    it('starts a new lookup immediately while an old poster waits for an image retry', async () => {
        const item = recent('changed-match');
        const { posters, match, getExtras } = createPosters([item]);
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        await Promise.resolve();
        posters.markFailed({ id: String(item.id), imageUrl: tmdbUrl });
        TestBed.tick();
        expect(getExtras).toHaveBeenCalledTimes(1);

        const replacement = 'https://image.tmdb.org/t/p/w500/other-match.jpg';
        getExtras.mockResolvedValueOnce({ posterUrl: replacement });
        match.set('manual');
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(replacement);
        expect(getExtras).toHaveBeenCalledTimes(2);
    });

    it.each([true, false])(
        'recovers a failed saved poster independently of a shared lookup (settled: %s)',
        async (settled) => {
            const missing = recent('missing');
            const saved = recent('saved', tmdbUrl);
            const { posters, getExtras } = createPosters(
                [missing, saved],
                'shared'
            );
            let resolveInitial!: (result: { posterUrl: string }) => void;
            getExtras.mockImplementationOnce(
                () => new Promise((resolve) => (resolveInitial = resolve))
            );
            const replacement =
                'https://image.tmdb.org/t/p/w500/replacement.jpg';
            getExtras.mockResolvedValueOnce({ posterUrl: replacement });
            posters.setVisibleCards([card(missing), card(saved)]);
            TestBed.tick();
            if (settled) {
                resolveInitial({ posterUrl: tmdbUrl });
                await Promise.resolve();
            }
            posters.markFailed({ id: String(saved.id), imageUrl: tmdbUrl });
            TestBed.tick();
            await Promise.resolve();
            if (!settled) {
                resolveInitial({ posterUrl: tmdbUrl });
                await Promise.resolve();
            }
            expect(getExtras).toHaveBeenCalledTimes(2);
            expect(getExtras).toHaveBeenLastCalledWith(
                saved,
                null,
                'shared:auto',
                expect.objectContaining({ failedPosterUrls: [tmdbUrl] })
            );
            expect(posters.posterFor(saved)).toBe(replacement);
        }
    );

    it('shares a replacement for the same failed saved and fetched URL', async () => {
        const fetched = recent('fetched');
        const saved = recent('saved', tmdbUrl);
        const { posters, getExtras } = createPosters(
            [fetched, saved],
            'shared'
        );
        posters.setVisibleCards([card(fetched), card(saved)]);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(fetched)).toBe(tmdbUrl);
        expect(posters.posterFor(saved)).toBe(tmdbUrl);

        const replacement = 'https://image.tmdb.org/t/p/w500/replacement.jpg';
        getExtras.mockResolvedValueOnce({ posterUrl: replacement });
        posters.markFailed({ id: String(fetched.id), imageUrl: tmdbUrl });
        posters.markFailed({ id: String(saved.id), imageUrl: tmdbUrl });
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(fetched)).toBe(replacement);
        expect(posters.posterFor(saved)).toBe(replacement);
        expect(getExtras).toHaveBeenCalledTimes(2);
    });

    it('keeps replacements separate for different failed saved URLs', async () => {
        const secondUrl = 'https://image.tmdb.org/t/p/w500/second.jpg';
        const first = recent('first', tmdbUrl);
        const second = recent('second', secondUrl);
        const { posters, getExtras } = createPosters([first, second], 'shared');
        let resolveFirst!: (result: { posterUrl: string }) => void;
        getExtras.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveFirst = resolve;
                })
        );
        getExtras.mockResolvedValueOnce({ posterUrl: tmdbUrl });
        posters.setVisibleCards([card(first), card(second)]);
        TestBed.tick();
        posters.markFailed({ id: String(first.id), imageUrl: tmdbUrl });
        posters.markFailed({ id: String(second.id), imageUrl: secondUrl });
        TestBed.tick();
        await Promise.resolve();

        const replacement = 'https://image.tmdb.org/t/p/w500/replacement.jpg';
        resolveFirst({ posterUrl: replacement });
        await Promise.resolve();
        expect(posters.posterFor(first)).toBe(replacement);
        expect(posters.posterFor(second)).toBe(tmdbUrl);
        expect(getExtras).toHaveBeenCalledTimes(2);
    });

    it('treats a non-string cover in saved history as absent', async () => {
        const item = {
            ...recent('malformed'),
            poster_url: 0,
        } as unknown as GlobalRecentItem;
        const { posters, enabled } = createPosters([item]);
        enabled.set(false);
        expect(posters.posterFor(item)).toBeUndefined();
        enabled.set(true);
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        posters.markFailed({ id: String(item.id), imageUrl: tmdbUrl });
        expect(posters.posterFor(item)).toBeUndefined();
    });

    it('uses original provider artwork instead of an app-enriched cover after opt-out', () => {
        const makeItem = (id: string, original?: string) => ({
            ...recent(id, tmdbUrl),
            stalker_item: {
                id,
                info: {
                    tmdb_id: 42,
                    movie_image: tmdbUrl,
                    tmdb_provider_info: { movie_image: original },
                },
            },
        });
        const provider = makeItem('original', '/cover.jpg');
        const noProvider = makeItem('tmdb-only');
        const { posters, enabled } = createPosters([provider, noProvider]);
        enabled.set(false);
        expect(posters.posterFor(provider)).toBe(providerUrl);
        expect(posters.posterFor(noProvider)).toBeUndefined();
    });

    it('keeps a confirmed saved poster without a metadata request while its match agrees', () => {
        const item = {
            ...recent('saved', tmdbUrl),
            stalker_item: {
                id: 'saved',
                info: {
                    tmdb_id: 42,
                    tmdb_match_mode: 'automatic',
                    movie_image: tmdbUrl,
                    tmdb_provider_info: { movie_image: '/cover.jpg' },
                },
            },
        };
        const { posters, choice, getExtras } = createPosters([item]);
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        expect(getExtras).not.toHaveBeenCalled();

        choice.set({ mode: 'manual', tmdbId: 42, title: 'Synthetic Match' });
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        choice.set({ mode: 'manual', tmdbId: 43, title: 'Synthetic Other' });
        expect(posters.posterFor(item)).toBe(providerUrl);
        choice.set({ mode: 'provider' });
        expect(posters.posterFor(item)).toBe(providerUrl);
    });

    it('keeps an older automatic poster without reusing an ambiguous match', () => {
        const legacyInfo = { tmdb_id: 42, movie_image: tmdbUrl };
        const legacy = {
            ...recent('legacy', tmdbUrl),
            stalker_item: { id: 'legacy', info: legacyInfo },
        };
        const ambiguous = {
            ...recent('ambiguous', tmdbUrl),
            stalker_item: {
                id: 'ambiguous',
                info: {
                    ...legacyInfo,
                    tmdb_provider_info: { movie_image: '/cover.jpg' },
                },
            },
        };
        const { posters, choice, getExtras } = createPosters([
            legacy,
            ambiguous,
        ]);
        posters.setVisibleCards([card(legacy), card(ambiguous)]);
        TestBed.tick();
        expect(posters.posterFor(legacy)).toBe(tmdbUrl);
        expect(posters.posterFor(ambiguous)).toBe(providerUrl);
        expect(getExtras).not.toHaveBeenCalled();

        choice.set({ mode: 'provider' });
        expect(posters.posterFor(legacy)).toBeUndefined();
        expect(posters.posterFor(ambiguous)).toBe(providerUrl);
    });

    it('falls back to matching favorite artwork after portal artwork fails', async () => {
        const time = jest.spyOn(performance, 'now').mockReturnValue(1_000);
        const item = {
            ...recent('hydrated', providerUrl),
            stalker_item: {
                id: 'hydrated',
                cover: providerUrl,
                favoriteArtwork: {
                    url: tmdbUrl,
                    fillsCover: false,
                    tmdbMatch: {
                        mediaType: 'movie' as const,
                        mode: 'automatic' as const,
                        tmdbId: 42,
                    },
                },
            },
        };
        const { posters, getExtras, enabled } = createPosters([item]);
        const visible = card(item);
        posters.setVisibleCards([visible]);
        TestBed.tick();
        expect(posters.posterFor(item)).toBe(providerUrl);

        posters.markFailed({ id: visible.id, imageUrl: providerUrl });
        TestBed.tick();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        expect(getExtras).not.toHaveBeenCalled();

        enabled.set(false);
        expect(posters.posterFor(item)).toBeUndefined();
        enabled.set(true);
        const replacement = 'https://image.tmdb.org/t/p/w500/replacement.jpg';
        getExtras.mockResolvedValueOnce({ posterUrl: replacement });
        posters.markFailed({ id: visible.id, imageUrl: tmdbUrl });
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(replacement);
        expect(getExtras).toHaveBeenLastCalledWith(
            item,
            null,
            'hydrated:auto',
            { failedPosterUrls: [tmdbUrl], failedFavoritePosterUrl: tmdbUrl }
        );
        time.mockReturnValue(32_000);
        posters.setVisibleCards([]);
        posters.setVisibleCards([visible]);
        TestBed.tick();
        expect(posters.posterFor(item)).toBe(replacement);
        expect(getExtras).toHaveBeenCalledTimes(1);
    });

    it('shares metadata recovery for the same failed URLs in either order', async () => {
        const favorite =
            'https://image.tmdb.org/t/p/w500/synthetic-favorite.jpg';
        const replacement =
            'https://image.tmdb.org/t/p/w500/synthetic-replacement.jpg';
        const makeItem = (id: string, cover: string, fallback: string) => ({
            ...recent(id, cover),
            stalker_item: {
                id,
                cover,
                favoriteArtwork: { url: fallback, fillsCover: false },
            },
        });
        const first = makeItem('first', tmdbUrl, favorite);
        const second = makeItem('second', favorite, tmdbUrl);
        const { posters, getExtras } = createPosters([first, second], 'shared');
        getExtras.mockResolvedValueOnce({ posterUrl: replacement });
        posters.setVisibleCards([card(first), card(second)]);
        TestBed.tick();
        expect(posters.posterFor(first)).toBe(tmdbUrl);
        expect(posters.posterFor(second)).toBe(favorite);

        posters.markFailed({ id: String(first.id), imageUrl: tmdbUrl });
        posters.markFailed({ id: String(second.id), imageUrl: favorite });
        expect(posters.posterFor(first)).toBe(favorite);
        expect(posters.posterFor(second)).toBe(tmdbUrl);
        posters.markFailed({ id: String(first.id), imageUrl: favorite });
        posters.markFailed({ id: String(second.id), imageUrl: tmdbUrl });
        TestBed.tick();
        await Promise.resolve();

        expect(getExtras).toHaveBeenCalledTimes(1);
        expect(getExtras).toHaveBeenCalledWith(
            first,
            null,
            'shared:auto',
            expect.objectContaining({ failedPosterUrls: [tmdbUrl, favorite] })
        );
        expect(posters.posterFor(first)).toBe(replacement);
        expect(posters.posterFor(second)).toBe(replacement);
    });

    it.each([
        { fillsCover: false, expected: tmdbUrl },
        { fillsCover: true, expected: undefined },
    ])(
        'uses the artwork provenance when both saved URLs are identical ($fillsCover)',
        ({ fillsCover, expected }) => {
            const item = {
                ...recent('identical', tmdbUrl),
                stalker_item: {
                    id: 'identical',
                    cover: tmdbUrl,
                    favoriteArtwork: {
                        url: tmdbUrl,
                        fillsCover,
                        tmdbMatch: {
                            mediaType: 'movie' as const,
                            mode: 'automatic' as const,
                            tmdbId: 42,
                        },
                    },
                },
            };
            const { posters, enabled, choice, getExtras } = createPosters([
                item,
            ]);
            enabled.set(false);
            expect(posters.posterFor(item)).toBe(expected);
            enabled.set(true);
            choice.set({ mode: 'provider' });
            expect(posters.posterFor(item)).toBe(expected);
            expect(getExtras).not.toHaveBeenCalled();
        }
    );

    it('uses saved nested artwork when the top-level cover is missing or fails', () => {
        const nested = {
            ...recent('nested'),
            stalker_item: {
                id: 'nested',
                info: { movie_image: '/cover.jpg' },
            },
        };
        const topLevel = 'https://artwork.example.test/top-level.jpg';
        const broken = {
            ...nested,
            id: 'broken-top-level',
            poster_url: topLevel,
            stalker_item: { ...nested.stalker_item, cover: topLevel },
        };
        const { posters, getExtras } = createPosters([nested, broken]);
        posters.setVisibleCards([card(nested), card(broken)]);
        TestBed.tick();
        expect(posters.posterFor(nested)).toBe(providerUrl);
        expect(posters.posterFor(broken)).toBe(topLevel);
        posters.markFailed({ id: String(broken.id), imageUrl: topLevel });
        TestBed.tick();
        expect(posters.posterFor(broken)).toBe(providerUrl);
        expect(getExtras).not.toHaveBeenCalled();
    });

    it.each([0, '-', ' N/A '])(
        'uses a saved Stalker screenshot when the raw cover is %j',
        (cover) => {
            const item = {
                ...recent('screenshot', String(cover)),
                stalker_item: {
                    id: 'screenshot',
                    cover: cover as string,
                    screenshot_uri: '/cover.jpg',
                    description: 'Synthetic provider synopsis',
                },
            };
            const { posters, getExtras } = createPosters([item]);
            posters.setVisibleCards([card(item)]);
            TestBed.tick();
            expect(posters.posterFor(item)).toBe(providerUrl);
            expect(getExtras).not.toHaveBeenCalled();
        }
    );

    it('honors the opt-in and only shows the poster for the current match', async () => {
        const item = recent('missing');
        const { posters, enabled, match, getExtras } = createPosters([item]);
        enabled.set(false);
        posters.setVisibleCards([card(item)]);
        TestBed.tick();
        expect(getExtras).not.toHaveBeenCalled();
        expect(posters.posterFor(item)).toBeUndefined();

        enabled.set(true);
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(tmdbUrl);

        match.set('manual');
        expect(posters.posterFor(item)).toBeUndefined();
        TestBed.tick();
        await Promise.resolve();
        expect(posters.posterFor(item)).toBe(tmdbUrl);
        expect(getExtras).toHaveBeenCalledTimes(2);

        enabled.set(false);
        expect(posters.posterFor(item)).toBeUndefined();
    });
});
