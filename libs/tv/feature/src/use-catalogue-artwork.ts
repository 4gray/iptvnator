import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect, useRef, useState } from 'preact/hooks';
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
};
export const createCatalogueArtworkCache = (): CatalogueArtworkCache => ({
    scope: '',
    entries: new Map(),
    failedUntil: new Map(),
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
    const value = poster || cache.entries.get(key)?.poster;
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
    const scope = artworkScope(tv, sources);
    const owner = tv.viewSignal;
    if (cache.scope !== scope || cache.owner !== owner) {
        cache.scope = scope;
        cache.owner = owner;
        cache.entries.clear();
        cache.failedUntil.clear();
    }
    if (tv.ownsView()) {
        for (const item of unique) {
            const poster = safeCataloguePoster(
                item.poster,
                supported.get(item.sourceId)!
            );
            if (poster && !cache.entries.get(artworkKey(item))?.poster)
                remember(cache, item, poster);
        }
    }
    // Ordinary source sync timestamps do not invalidate identical owner/account keys.
    // Verified misses have a short retry interval; retained art survives refresh.
    const targets = unique.filter((item) => !item.poster);
    const key = JSON.stringify([scope, targets.map(artworkKey).sort()]);
    const latest = useRef(key);
    latest.current = key;
    const [, repaint] = useState(0);
    useEffect(() => {
        if (
            !enabled ||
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
                for (const source of sources) {
                    if (!owns()) return;
                    const now = Date.now();
                    if ((failedUntil.get(source.id) ?? 0) > now) continue;
                    const batch = targets.filter(
                        (item) =>
                            item.sourceId === source.id &&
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
                            (posters, checked, retrySoon) => {
                                if (!owns()) return;
                                for (const item of checked)
                                    remember(
                                        cache,
                                        item,
                                        posters.get(item.id),
                                        retrySoon
                                    );
                                if (posters.size) repaint((n) => n + 1);
                            },
                            allowExact,
                            attempted
                        );
                    } catch {
                        // Back off transport failures without storing unverified item misses.
                        if (owns())
                            failedUntil.set(source.id, Date.now() + MISS_MS);
                    } finally {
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
    }, [key, tv.fullscreen, owner, enabled]);
    return (item: Media): Media => {
        if (!enabled || !catalogueArtworkEnabled()) return item;
        const poster =
            cache.scope === scope &&
            cache.owner === owner &&
            !owner.aborted &&
            tv.ownsView()
                ? cache.entries.get(artworkKey(item))?.poster
                : undefined;
        return poster && poster !== item.poster ? { ...item, poster } : item;
    };
}
