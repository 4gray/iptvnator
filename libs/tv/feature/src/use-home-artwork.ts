import { useMemo, useState } from 'preact/hooks';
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
    seriesForEpisode,
    type Media,
} from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';
import {
    storedMediaPoster,
    tvLibraryReadOptimizations,
} from '@iptvnator/tv/data-access';

/** Only the bounded visible Home rails, never the full personal catalogue. */
export function useHomeArtwork(
    tv: TvModel,
    feature: HomeFeature,
    cache: CatalogueArtworkCache,
    enabled = true
) {
    const favorites = tv.favoriteItems();
    const parents = [...tv.home, ...favorites];
    const target = (item: Media) => seriesForEpisode(item, parents) ?? item;
    const detailItem = tv.selected ?? tv.route.item;
    const items =
        !enabled || !tv.ownsView()
            ? []
            : tv.route.view === 'home'
              ? [
                    ...feature.history.map((p) => p.item),
                    ...recentChannels(tv.data),
                    ...homeRails(tv, favorites).reduce<Media[]>(
                        (result, [, , values]) => result.concat(values),
                        []
                    ),
                    ...(feature.item ? [feature.item] : []),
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
    const resolve = useCatalogueArtwork(tv, [...unique.values()], cache);
    return Object.assign(
        (item: Media) =>
            resolve.displayPoster(
                target(item),
                storedMediaPoster(
                    item,
                    tv.data.sources.find((s) => s.id === item.sourceId),
                    parents
                )
            ),
        {
            description: (item: Media) => resolve.description(target(item)),
            failed: (item: Media, url: string) =>
                resolve.failed(target(item), url),
        }
    );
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
    const cinematic = r.view === 'home' || r.view === 'detail';
    const metadata = useMetadata(
        r.view === 'detail'
            ? (tv.selected ?? r.item)
            : r.view === 'home'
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
