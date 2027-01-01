import { effect, inject, signal, untracked } from '@angular/core';
import { TMDB_IMAGE_BASE_URL } from '@iptvnator/shared/tmdb-runtime';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { GlobalRecentItem } from '@iptvnator/workspace/dashboard/data-access';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';
import { selectDashboardSavedArtwork } from './dashboard-saved-artwork';
import type {
    DashboardRailCard,
    DashboardRailImageFailure,
} from './dashboard-rail.component';

const POSTER_RETRY_DELAY_MS = 30_000;

interface PosterFailure {
    readonly retryAt: number;
    readonly source: 'history' | 'favorite' | 'lookup';
    readonly retryImage?: 'waiting' | 'released';
    readonly lookupKey?: string;
}

function isTmdbArtwork(url: string): boolean {
    return url.startsWith(`${TMDB_IMAGE_BASE_URL}/`);
}

export function createContinueWatchingPosters(
    items: () => readonly GlobalRecentItem[],
    cardId: (item: GlobalRecentItem) => string,
    getPosition: (item: GlobalRecentItem) => PlaybackPositionData | null,
    getStalkerBase: (item: GlobalRecentItem) => string
) {
    const tmdb = inject(DashboardHeroTmdbService);
    const visibleIds = signal(new Set<string>());
    const failedImages = signal(
        new Map<string, ReadonlyMap<string, PosterFailure>>()
    );
    const posters = signal(new Map<string, string>());
    const retryAt = new Map<string, number>();

    const imageFailed = (
        item: GlobalRecentItem,
        url: string,
        lookupKey?: string
    ) => {
        const failure = failedImages().get(cardId(item))?.get(url);
        return (
            !!failure &&
            failure.retryImage !== 'released' &&
            (failure.lookupKey === undefined || failure.lookupKey === lookupKey)
        );
    };

    const failedFavoritePoster = (item: GlobalRecentItem) => {
        const url = item.stalker_item?.favoriteArtwork?.url;
        return url &&
            failedImages().get(cardId(item))?.get(url)?.source === 'favorite'
            ? url
            : undefined;
    };

    const usableArtwork = (
        item: GlobalRecentItem,
        url: string | undefined,
        lookupKey?: string
    ) => (url && !imageFailed(item, url, lookupKey) ? url : undefined);

    const availableArtwork = (item: GlobalRecentItem) =>
        selectDashboardSavedArtwork(item, {
            stalkerBase: () => getStalkerBase(item),
            tmdbChoice: () =>
                tmdb.isEnabled() ? tmdb.choiceFor(item) : undefined,
            imageFailed: (url) => imageFailed(item, url),
        });

    const posterLookup = (item: GlobalRecentItem) => {
        const position = getPosition(item);
        const failedFavoritePosterUrl = failedFavoritePoster(item);
        const key = tmdb.keyFor(item, position, failedFavoritePosterUrl);
        const results = posters();
        const recoveryKey = (urls: readonly string[]) =>
            JSON.stringify([key, ...[...urls].sort()]);
        const failedUrls: string[] = [];
        const recoveries = [...(failedImages().get(cardId(item)) ?? [])]
            .filter(
                ([url, failure]) =>
                    isTmdbArtwork(url) &&
                    (failure.lookupKey === undefined ||
                        failure.lookupKey === key)
            )
            .map(([url, failure]) => {
                failedUrls.push(url);
                return {
                    key: recoveryKey(failedUrls),
                    url,
                    ...failure,
                };
            })
            .reverse();
        const activeFailures = recoveries.filter(
            ({ retryImage }) => retryImage !== 'released'
        );
        const [failed] = activeFailures;
        const failedPosterUrls = failed
            ? activeFailures.reverse().map(({ url }) => url)
            : undefined;
        const requestKey = failedPosterUrls
            ? recoveryKey(failedPosterUrls)
            : key;
        const candidateKeys = [
            ...new Set([
                ...recoveries.map((entry) => entry.key),
                requestKey,
                key,
            ]),
        ];
        const previousKey =
            failed?.source === 'lookup'
                ? candidateKeys.find(
                      (candidateKey) => results.get(candidateKey) === failed.url
                  )
                : undefined;
        return {
            position,
            key,
            requestKey,
            poster: candidateKeys
                .map((candidateKey) =>
                    usableArtwork(item, results.get(candidateKey), key)
                )
                .find(Boolean),
            nextRequestAt:
                failed?.retryImage === 'waiting'
                    ? Infinity
                    : Math.max(
                          retryAt.get(requestKey) ?? 0,
                          (previousKey && retryAt.get(previousKey)) || 0
                      ),
            failedPosterUrls,
            failedFavoritePosterUrl,
        };
    };

    const posterFor = (item: GlobalRecentItem): string | undefined => {
        const artwork = availableArtwork(item)?.url;
        return (
            artwork ||
            (tmdb.isEnabled() ? posterLookup(item).poster : undefined)
        );
    };

    effect(() => {
        if (!tmdb.isEnabled()) return;
        const visible = visibleIds();
        for (const item of items()) {
            if (!visible.has(cardId(item)) || availableArtwork(item)) continue;
            const {
                position,
                key,
                requestKey,
                poster,
                nextRequestAt,
                failedPosterUrls,
                failedFavoritePosterUrl,
            } = posterLookup(item);
            if (poster || nextRequestAt > performance.now()) continue;
            const retryMissingPoster = retryAt.has(requestKey);
            retryAt.set(requestKey, Infinity);
            untracked(() => {
                void tmdb
                    .getExtras(item, position, key, {
                        failedPosterUrls,
                        failedFavoritePosterUrl,
                        ...(retryMissingPoster && { retryMissingPoster }),
                    })
                    .then((extras) => {
                        retryAt.set(
                            requestKey,
                            performance.now() + POSTER_RETRY_DELAY_MS
                        );
                        const url = extras?.posterUrl;
                        if (url) {
                            posters.update((current) =>
                                new Map(current).set(requestKey, url)
                            );
                        }
                    });
            });
        }
    });

    return {
        setVisibleCards(cards: readonly DashboardRailCard[]): void {
            const previous = visibleIds();
            const now = performance.now();
            failedImages.update((current) => {
                if (!current.size) return current;
                const next = new Map(current);
                for (const { id } of cards) {
                    const failed = current.get(id);
                    if (!failed || previous.has(id)) continue;
                    const item = items().find((item) => cardId(item) === id);
                    if (!item || posterFor(item)) continue;
                    const { key } = posterLookup(item);
                    const eligible = [...failed]
                        .reverse()
                        .find(
                            ([, failure]) =>
                                failure.retryImage === 'waiting' &&
                                failure.lookupKey === key &&
                                failure.retryAt <= now
                        );
                    if (eligible) {
                        const [url, failure] = eligible;
                        next.set(
                            id,
                            new Map(failed).set(url, {
                                ...failure,
                                retryImage: 'released',
                            })
                        );
                        continue;
                    }
                    const pending = new Map(
                        [...failed].filter(
                            ([, failure]) =>
                                !!failure.retryImage || failure.retryAt > now
                        )
                    );
                    if (pending.size) next.set(id, pending);
                    else next.delete(id);
                }
                return next;
            });
            visibleIds.set(new Set(cards.map((card) => card.id)));
        },
        markFailed({ id, imageUrl }: DashboardRailImageFailure): void {
            const item = items().find((candidate) => cardId(candidate) === id);
            if (!item) return;
            const saved = availableArtwork(item);
            const lookup =
                !saved && tmdb.isEnabled() ? posterLookup(item) : undefined;
            if ((saved?.url ?? lookup?.poster) !== imageUrl) return;

            const retryAt = isTmdbArtwork(imageUrl)
                ? performance.now() + POSTER_RETRY_DELAY_MS
                : Infinity;
            const source = saved?.source ?? 'lookup';
            const lookupKey = lookup?.key;
            failedImages.update((current) => {
                const failures = new Map(current.get(id));
                const previous = failures.get(imageUrl);
                const retryImage =
                    source === 'lookup' &&
                    !(
                        previous?.lookupKey === lookupKey &&
                        previous?.retryImage === 'released'
                    )
                        ? 'waiting'
                        : undefined;
                failures.delete(imageUrl);
                failures.set(imageUrl, {
                    retryAt,
                    source,
                    retryImage,
                    lookupKey,
                });
                return new Map(current).set(id, failures);
            });
        },
        posterFor,
    };
}
