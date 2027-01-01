import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
    catalogueArtwork,
    catalogueArtworkEnabled,
    safeCataloguePoster,
    ServerCatalogueLibrary,
} from '@iptvnator/tv/data-access';
import type { Media, Source } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

const MAX_POSTERS = 512;
const HIT_MS = 10 * 60_000;
const MISS_MS = 60_000;
const COLD_CONTINUATION_MS = 10_000;
const artworkKey = (item: Media) =>
    JSON.stringify([item.sourceId, item.kind, item.providerId, item.id]);

type CacheEntry = { poster?: string; retryAt: number };
export type CatalogueArtworkCache = {
    owner?: AbortSignal;
    scope: string;
    entries: Map<string, CacheEntry>;
    failedUntil: Map<string, number>;
    rejected: Map<string, { url: string; pending: boolean }>;
    descriptions: Map<string, { text: string; until: number }>;
};
export const createCatalogueArtworkCache = (): CatalogueArtworkCache => ({
    scope: '',
    entries: new Map(),
    failedUntil: new Map(),
    rejected: new Map(),
    descriptions: new Map(),
});

function artworkScope(tv: TvModel, sources: Source[]) {
    const { data } = tv;
    return JSON.stringify([
        [
            data.library?.url,
            libraryCredentialKey(data.library),
            data.library?.instanceId,
        ],
        data.favoritesMode,
        data.favoritesConsent,
        data.historyReadConsent,
        data.activityReadConsent,
        sources
            .map((s) => [
                s.id,
                s.libraryId,
                s.url,
                s.username,
                s.password,
                s.userAgent,
                s.referrer,
                s.origin,
            ])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ]);
}

function remember(
    cache: CatalogueArtworkCache,
    item: Media,
    poster?: string,
    retrySoon = false
) {
    const key = artworkKey(item);
    const rejected = cache.rejected.get(key);
    const value =
        (poster && poster !== rejected?.url ? poster : undefined) ||
        cache.entries.get(key)?.poster;
    cache.entries.delete(key);
    cache.entries.set(key, {
        poster: value,
        retryAt:
            Date.now() +
            (value ? HIT_MS : retrySoon ? COLD_CONTINUATION_MS : MISS_MS),
    });
    while (cache.entries.size > MAX_POSTERS) {
        const oldest = cache.entries.keys().next().value;
        if (oldest === undefined) break;
        cache.entries.delete(oldest);
    }
}

/** App-owned, bounded, memory-only artwork; no personal records are changed. */
export function useCatalogueArtwork(
    tv: TvModel,
    items: Media[],
    cache: CatalogueArtworkCache
) {
    const { data } = tv;
    const enabled = catalogueArtworkEnabled();
    const sources = data.sources.filter(
        (s) =>
            enabled &&
            s.provider === 'xtream' &&
            s.searchBrowsing === 'server' &&
            s.libraryId
    );
    const supported = new Map(sources.map((s) => [s.id, s]));
    const scope = artworkScope(tv, sources);
    const owner = tv.viewSignal;
    ensureArtworkScope(cache, scope, owner);
    const { targets, key } = artworkTargets(
        items,
        supported,
        cache,
        scope,
        enabled && tv.ownsView()
    );
    const mounted = useRef(true);
    useLayoutEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const latest = useRef(key);
    latest.current = key;
    const [, repaint] = useState(0);
    useEffect(() => {
        if (
            !enabled ||
            !catalogueArtworkEnabled() ||
            !data.library ||
            !targets.length ||
            tv.fullscreen ||
            !tv.ownsView()
        )
            return;
        const abort = new AbortController();
        const { url, token, instanceId, access } = data.library;
        const library = new ServerCatalogueLibrary(
            url,
            token,
            instanceId,
            access
        );
        const owns = () =>
            catalogueArtworkEnabled() &&
            !abort.signal.aborted &&
            !owner.aborted &&
            tv.ownsView() &&
            latest.current === key &&
            cache.scope === scope &&
            cache.owner === owner;
        let running = false;
        const attempted = new Set<string>();
        const failedUntil = cache.failedUntil;
        const run = async (allowExact: boolean) => {
            if (running) return;
            running = true;
            try {
                // Continue-watching/visible targets are in display-priority order.
                const ordered = [
                    ...new Set(targets.map((item) => item.sourceId)),
                ];
                for (const id of ordered) {
                    const source = supported.get(id);
                    if (!source) continue;
                    if (!owns()) return;
                    const now = Date.now();
                    if ((failedUntil.get(source.id) ?? 0) > now) continue;
                    const batch = targets.filter(
                        (item) =>
                            item.sourceId === source.id &&
                            cache.rejected.get(artworkKey(item))?.pending !==
                                false &&
                            (cache.entries.get(artworkKey(item))?.retryAt ??
                                0) <= now
                    );
                    if (!batch.length) continue;
                    const before = attempted.size;
                    try {
                        await catalogueArtwork(
                            library,
                            source,
                            batch,
                            abort.signal,
                            (posters, checked, retrySoon, description) => {
                                if (!owns()) return;
                                for (const item of checked)
                                    remember(
                                        cache,
                                        item,
                                        posters.get(item.id),
                                        retrySoon
                                    );
                                if (
                                    description &&
                                    tv.optimizeDescriptions !== false
                                )
                                    rememberDescription(
                                        cache,
                                        description.item,
                                        description.text
                                    );
                                if (checked.length || description)
                                    repaint((n) => n + 1);
                            },
                            allowExact,
                            attempted,
                            (item) => cache.rejected.get(artworkKey(item))?.url
                        );
                    } catch {
                        // Back off transport failures without storing unverified item misses.
                        if (owns())
                            markArtworkFailure(cache, source.id, repaint);
                    } finally {
                        if (owns() && finishRejected(cache, batch, attempted))
                            repaint((n) => n + 1);
                        // Never spend a second source's exact budget after an attempt.
                        if (attempted.size !== before) allowExact = false;
                    }
                }
            } finally {
                running = false;
            }
        };
        void run(true);
        const timer = setInterval(() => {
            if (owns() && document.visibilityState !== 'hidden') void run(true);
        }, COLD_CONTINUATION_MS);
        return () => {
            clearInterval(timer);
            abort.abort();
        };
    }, [enabled, key, tv.fullscreen, owner]);
    const owns = () =>
        catalogueArtworkEnabled() &&
        mounted.current &&
        cache.scope === scope &&
        cache.owner === owner &&
        !owner.aborted &&
        tv.ownsView() &&
        latest.current === key;
    return artworkResolver(cache, supported, owns, () => repaint((n) => n + 1));
}

function markArtworkFailure(
    cache: CatalogueArtworkCache,
    sourceId: string,
    repaint: (update: (n: number) => number) => void
) {
    cache.failedUntil.set(sourceId, Date.now() + MISS_MS);
    repaint((n) => n + 1);
}

function ensureArtworkScope(
    cache: CatalogueArtworkCache,
    scope: string,
    owner: AbortSignal
) {
    if (cache.scope !== scope || cache.owner !== owner) {
        cache.scope = scope;
        cache.owner = owner;
        cache.entries.clear();
        cache.failedUntil.clear();
        cache.rejected.clear();
        cache.descriptions.clear();
    }
}

function rememberDescription(
    cache: CatalogueArtworkCache,
    item: Media,
    text: string
) {
    const key = artworkKey(item);
    cache.descriptions.delete(key);
    cache.descriptions.set(key, { text, until: Date.now() + HIT_MS });
    while (cache.descriptions.size > 48) {
        const first = cache.descriptions.keys().next().value;
        if (first === undefined) break;
        cache.descriptions.delete(first);
    }
}

function finishRejected(
    cache: CatalogueArtworkCache,
    items: Media[],
    attempted: Set<string>
) {
    let changed = false;
    for (const item of items) {
        const key = artworkKey(item);
        const rejected = cache.rejected.get(key);
        const entry = cache.entries.get(key);
        if (
            rejected?.pending &&
            (attempted.has(item.id) ||
                entry?.poster ||
                (entry &&
                    entry.retryAt > Date.now() + COLD_CONTINUATION_MS + 100))
        ) {
            rejected.pending = false;
            changed = true;
        }
    }
    return changed;
}

function artworkTargets(
    items: Media[],
    supported: Map<string, Source>,
    cache: CatalogueArtworkCache,
    scope: string,
    seed: boolean
) {
    const unique = [
        ...new Map(
            items
                .filter(
                    (item) =>
                        item.kind !== 'episode' && supported.has(item.sourceId)
                )
                .map((item) => [artworkKey(item), item])
        ).values(),
    ];
    if (seed) {
        for (const item of unique) {
            const poster = safeCataloguePoster(
                item.poster,
                supported.get(item.sourceId)!
            );
            if (
                poster &&
                poster !== cache.rejected.get(artworkKey(item))?.url &&
                !cache.entries.get(artworkKey(item))?.poster
            )
                remember(cache, item, poster);
        }
    }
    // Ordinary source sync timestamps do not invalidate identical owner/account keys.
    // Verified misses have a short retry interval; retained art survives refresh.
    const targets = unique.reduce<Media[]>((result, item) => {
        const rejected = cache.rejected.get(artworkKey(item));
        if (rejected?.pending) result.push({ ...item, poster: undefined });
        else if (!rejected && !item.poster) result.push(item);
        return result;
    }, []);

    targets.sort(
        (a, b) =>
            Number(!!cache.rejected.get(artworkKey(b))?.pending) -
            Number(!!cache.rejected.get(artworkKey(a))?.pending)
    );
    const key = JSON.stringify([
        scope,
        targets
            .map((item) => [
                artworkKey(item),
                cache.rejected.get(artworkKey(item))?.url,
            ])
            .sort(),
    ]);
    return { targets, key };
}

function artworkResolver(
    cache: CatalogueArtworkCache,
    supported: Map<string, Source>,
    owns: () => boolean,
    repaint: () => void
) {
    const resolve = (item: Media): Media => {
        if (!owns()) return item;
        const key = artworkKey(item);
        const rejected = cache.rejected.get(key);
        const poster =
            cache.entries.get(key)?.poster ||
            (item.poster === rejected?.url ? undefined : item.poster);
        return poster === item.poster ? item : { ...item, poster };
    };
    return Object.assign(resolve, {
        settled(item: Media) {
            if (item.kind === 'episode' || !supported.has(item.sourceId))
                return true;
            if (!owns()) return false;
            const key = artworkKey(item);
            return (
                !!cache.entries.get(key) ||
                (cache.failedUntil.get(item.sourceId) ?? 0) > Date.now() ||
                cache.rejected.get(key)?.pending === false
            );
        },
        description(item: Media) {
            const entry = owns()
                ? cache.descriptions.get(artworkKey(item))
                : undefined;
            return entry && entry.until > Date.now() ? entry.text : undefined;
        },
        displayPoster(item: Media, fallback?: string) {
            const poster = resolve(item).poster || fallback;
            const rejected = owns() && cache.rejected.get(artworkKey(item));
            // Empty string deliberately suppresses ViewingCard's stored fallback.
            return rejected && (!poster || poster === rejected.url)
                ? ''
                : poster;
        },
        failed(item: Media, url: string) {
            if (!owns()) return;
            const key = artworkKey(item);
            const source = supported.get(item.sourceId);
            if (
                !source ||
                cache.rejected.has(key) ||
                cache.entries.get(key)?.poster !== url ||
                safeCataloguePoster(url, source) !== url
            )
                return;
            // Never remove a different or newer good image. One exact revalidation
            // per item in this owner/account scope, bounded by existing cache size.
            if (cache.rejected.size >= MAX_POSTERS) return;
            cache.rejected.set(key, { url, pending: true });
            cache.entries.delete(key);
            repaint();
        },
    });
}
