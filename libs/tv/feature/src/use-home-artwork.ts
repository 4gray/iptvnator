import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { activityAddressKey } from '@iptvnator/shared/interfaces/activity-sync';
import { initialResumeDemand } from './continue-watching-rail';
import { useMetadata } from './use-metadata';
import {
    createCatalogueArtworkCache,
    useCatalogueArtwork,
    type CatalogueArtworkCache,
} from './use-catalogue-artwork';
import { homeRails } from './screens';
import type { HomeFeature } from './use-home-feature';
import {
    recentChannels,
    identity,
    seriesForEpisode,
    type Media,
} from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';
import {
    storedMediaPoster,
    catalogueArtworkEnabled,
    activityReadEnabled,
    tvLibraryReadOptimizations,
    resumePrefetchTrace,
    resumePrefetchTracing,
} from '@iptvnator/tv/data-access';

/** A compact preview has a verified activity address, but intentionally no playable
 * series object. Project an exact series lookup target only for artwork; never
 * persist it or use it as the episode's playback/detail identity. */
function previewSeriesArtworkTarget(
    tv: TvModel,
    item: Media
): Media | undefined {
    const key = item.activityPreviewKey;
    const source = tv.data.sources.find(
        (candidate) => candidate.id === item.sourceId
    );
    if (
        !tv.ownsView() ||
        item.kind !== 'episode' ||
        !key ||
        item.id !== 'activity-preview:' + key ||
        !activityReadEnabled(tv.data) ||
        source?.provider !== 'xtream' ||
        !source.libraryId
    )
        return;
    try {
        const fields = JSON.parse(key);
        if (!Array.isArray(fields) || fields.length !== 9) return;
        const [
            ,
            instanceId,
            sourceId,
            sourceIncarnation,
            scope,
            ,
            ,
            seriesId,
            episodeId,
        ] = fields;
        if (
            invalidPreviewArtworkIdentity(tv, item, source, fields) ||
            key !==
                activityAddressKey({
                    instanceId,
                    sourceId,
                    sourceIncarnation,
                    scope,
                    content: {
                        provider: 'xtream',
                        kind: 'episode',
                        seriesId,
                        id: episodeId,
                    },
                })
        )
            return;
        return {
            id: identity(source, 'series', seriesId),
            sourceId: source.id,
            providerId: seriesId,
            kind: 'series',
            title: item.seriesTitle || item.title,
            raw: {},
        };
    } catch {
        return;
    }
}
function invalidPreviewArtworkIdentity(
    tv: TvModel,
    item: Media,
    source: TvModel['data']['sources'][number],
    fields: unknown[]
): boolean {
    const [
        version,
        instanceId,
        sourceId,
        ,
        scope,
        provider,
        kind,
        seriesId,
        episodeId,
    ] = fields;
    return (
        version !== 'activity-v1' ||
        instanceId !== tv.data.library?.instanceId ||
        sourceId !== source.libraryId ||
        scope !== tv.data.activityReadConsent?.scope ||
        provider !== 'xtream' ||
        kind !== 'episode' ||
        episodeId !== item.providerId ||
        typeof seriesId !== 'string' ||
        seriesId.length > 128 ||
        item.parentId !== identity(source, 'series', seriesId)
    );
}
/** Only the bounded visible Home rails, never the full personal catalogue. */
export function useHomeArtwork(
    tv: TvModel,
    feature: HomeFeature,
    cache: CatalogueArtworkCache,
    enabled = true
) {
    const favorites = tv.favoriteItems();
    const parents = [...tv.home, ...favorites];
    const target = (item: Media) => {
        const value =
            seriesForEpisode(item, parents) ??
            previewSeriesArtworkTarget(tv, item) ??
            item;
        const warmed = tv.activitySync?.prefetchedArtwork?.get(value.id);
        return warmed &&
            !value.poster &&
            enabled &&
            tv.ownsView() &&
            catalogueArtworkEnabled() &&
            tv.data.sources.some(
                (s) => s.id === value.sourceId && s.searchBrowsing === 'server'
            )
            ? { ...value, poster: warmed }
            : value;
    };
    const detailItem = tv.selected ?? tv.route.item;
    const items =
        !enabled || !tv.ownsView()
            ? []
            : tv.route.view === 'home'
              ? [
                    ...feature.history
                        .slice(
                            feature.resumeWindow.start,
                            feature.resumeWindow.end || initialResumeDemand
                        )
                        .map((p) => p.item),
                    ...backgroundArtwork(tv, favorites, feature),
                ]
              : tv.route.view === 'detail' && detailItem && !!tv.ready
                ? [detailItem]
                : [];
    const unique = new Map(
        items.map((item) => {
            const value = target(item);
            return [value.id, value] as const;
        })
    );
    const resolve = useCatalogueArtwork(
        tv,
        [...unique.values()].filter(
            (item) =>
                !!item.poster ||
                !tv.activitySync?.prefetchedArtworkPending?.has(item.id)
        ),
        cache
    );
    const poster = (item: Media) =>
        resolve.displayPoster(
            target(item),
            storedMediaPoster(
                item,
                tv.data.sources.find((s) => s.id === item.sourceId),
                parents
            )
        );
    useInitialResumeArtworkSettlement(tv, feature, enabled, (item) => {
        const value = target(item);
        return (
            !!poster(item) ||
            (!tv.activitySync?.prefetchedArtworkPending?.has(value.id) &&
                resolve.settled(value))
        );
    });
    return Object.assign(poster, {
        description: (item: Media) => resolve.description(target(item)),
        failed: (item: Media, url: string) => resolve.failed(target(item), url),
    });
}

function useInitialResumeArtworkSettlement(
    tv: TvModel,
    feature: HomeFeature,
    enabled: boolean,
    settled: (item: Media) => boolean
) {
    useLayoutEffect(() => {
        const sync = tv.activitySync;
        const snapshot = sync?.artworkGateSnapshot;
        if (
            !snapshot ||
            !enabled ||
            !tv.ownsView() ||
            tv.route.view !== 'home' ||
            tv.backgroundReady !== false
        )
            return;
        const visible = feature.history.slice(
            feature.resumeWindow.start,
            feature.resumeWindow.end || initialResumeDemand
        );
        if (visible.every(({ item }) => settled(item)))
            sync.settleInitialResumeArtwork(snapshot);
    });
}

function backgroundArtwork(
    tv: TvModel,
    favorites: Media[],
    feature: HomeFeature
) {
    if (tv.backgroundReady === false) return [];
    return [
        ...recentChannels(tv.data),
        ...homeRails(tv, favorites).reduce<Media[]>(
            (result, [, , values]) => result.concat(values),
            []
        ),
        ...(feature.item ? [feature.item] : []),
    ];
}

export function useArtworkPresentation(tv: TvModel, feature: HomeFeature) {
    const r = tv.route;
    const [retainArtwork] = useState(tvLibraryReadOptimizations);
    const artworkCache = useMemo(createCatalogueArtworkCache, [
        retainArtwork ? null : r.view,
    ]);
    const homeArtwork = useHomeArtwork(
        tv,
        feature,
        artworkCache,
        retainArtwork
    );
    useTraceFirstRow(tv, feature, homeArtwork);
    const cinematic = r.view === 'home' || r.view === 'detail';
    const metadata = useMetadata(
        r.view === 'detail'
            ? (tv.selected ?? r.item)
            : r.view === 'home' &&
                (tv.backgroundReady !== false || feature.progress)
              ? feature.item
              : undefined,
        tv.data.tmdb,
        tv.viewSignal,
        tv.ready,
        tv.optimizeDescriptions
    );
    const featured =
        cinematic && metadata.item
            ? {
                  ...metadata.item,
                  description:
                      metadata.item.description ||
                      homeArtwork.description(metadata.item),
                  poster:
                      metadata.item.metadata && metadata.item.poster
                          ? metadata.item.poster
                          : (homeArtwork(metadata.item) ??
                            metadata.item.poster),
              }
            : metadata.item;
    // Recovered artwork and text belong to the presentation. Actions can persist
    // their media in local favorites, history and playback checkpoints.
    const display = {
        ...tv,
        detailPoster: featured?.poster,
        featuredDescription: featured?.description,
        selected: r.view === 'detail' ? metadata.item : tv.selected,
        home:
            r.view === 'home' && metadata.item
                ? tv.home.map((item) =>
                      item.id === metadata.item?.id ? metadata.item : item
                  )
                : tv.home,
    };
    return {
        artworkCache,
        homeArtwork,
        cinematic,
        metadata,
        featured,
        display,
    };
}

function useTraceFirstRow(
    tv: TvModel,
    feature: HomeFeature,
    artwork: (item: Media) => string | undefined
) {
    const previous = useRef('');
    useLayoutEffect(() => {
        if (
            !resumePrefetchTracing() ||
            tv.route.view !== 'home' ||
            !tv.ownsView()
        )
            return;
        const visible = feature.history.slice(0, initialResumeDemand);
        const ready = visible.filter(({ item }) => !!artwork(item)).length;
        const key = visible.length + ':' + ready;
        if (previous.current === key) return;
        previous.current = key;
        resumePrefetchTrace('first-row-ready', visible.length, ready);
    });
}
