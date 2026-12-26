import {
    TmdbEnrichmentService,
    loadTmdbMergers,
    type TmdbMatchIdentity,
} from '@iptvnator/shared/tmdb-runtime';
import { extractYear } from '@iptvnator/shared/interfaces';
import {
    stalkerVodMediaType,
    StalkerVodInfo,
    TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import { StalkerVodSource } from '../models';
import { firstNonBlankStalkerIdText } from '../stalker-vod.utils';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('TMDB');

/**
 * Async TMDB enrichment of the currently selected Stalker item. Runs after
 * `setSelectedItem`; the enriched item is applied through a dedicated
 * callback (direct `patchState`) instead of `setSelectedItem` so the hook
 * cannot recurse. Movies and series share the same `StalkerVodInfo` shape,
 * so one code path covers both — only the TMDB media type differs.
 *
 * Stalker portals never expose a TMDB id, so resolution always goes
 * through the title search with the confidence gate. Cyrillic titles are
 * handled by the search-language override in TmdbEnrichmentService.
 */

interface StalkerEnrichableStore {
    selectedItem: () => StalkerVodSource | null | undefined;
    currentPlaylist?: () => { _id?: string } | undefined;
    selectedContentType?: () => string;
}

function providerInfo(item: StalkerVodSource): Partial<StalkerVodInfo> {
    return item.info?.tmdb_provider_info ?? item.info ?? {};
}

export function stalkerSelectionMediaType(
    item: StalkerVodSource,
    contentType: string
): TmdbMediaType {
    return stalkerVodMediaType(item, contentType);
}

export async function enrichStalkerSelectionWithTmdb(
    store: StalkerEnrichableStore,
    enrichment: TmdbEnrichmentService,
    item: StalkerVodSource,
    mediaType: TmdbMediaType,
    applyEnrichedItem: (enriched: StalkerVodSource) => void
): Promise<void> {
    const info = providerInfo(item);
    const title = info?.name?.trim() ?? '';

    const itemId = firstNonBlankStalkerIdText(item.id, item.stream_id);
    const playlistId = store.currentPlaylist?.()?._id;
    const contentType = store.selectedContentType?.();
    const matchIdentity: TmdbMatchIdentity | undefined =
        playlistId && itemId
            ? {
                  provider: 'stalker',
                  playlistId,
                  mediaType,
                  itemId,
                  catalog: contentType === 'series' ? 'series' : 'vod',
              }
            : undefined;
    const matches = matchIdentity ? await enrichment.getMatches?.() : null;
    const version = matchIdentity ? matches?.version(matchIdentity) : undefined;
    const isCurrent = (): StalkerVodSource | null => {
        if (
            matchIdentity &&
            (store.currentPlaylist?.()?._id !== playlistId ||
                store.selectedContentType?.() !== contentType ||
                matches?.version(matchIdentity) !== version)
        )
            return null;
        const current = store.selectedItem();
        if (!current) {
            return null;
        }
        const sameEntity = itemId
            ? firstNonBlankStalkerIdText(current.id, current.stream_id) ===
              itemId
            : current === item;
        return sameEntity ? current : null;
    };

    // Loading choice storage may finish after a different selection registered.
    if (!isCurrent()) return;
    if (matchIdentity && matches) {
        matches.register(store, matchIdentity, async () => {
            // The old request version is intentionally not checked on explicit refresh.
            const current = store.selectedItem();
            if (
                store.currentPlaylist?.()?._id !== playlistId ||
                store.selectedContentType?.() !== contentType ||
                !current ||
                firstNonBlankStalkerIdText(current.id, current.stream_id) !==
                    itemId
            )
                return;
            const restored = { ...current, info: providerInfo(current) };
            applyEnrichedItem(restored);
            await enrichStalkerSelectionWithTmdb(
                store,
                enrichment,
                restored,
                mediaType,
                applyEnrichedItem
            );
        });
    }

    const choice = matchIdentity ? matches?.read(matchIdentity) : null;
    // A saved enriched snapshot must also honor a provider-only choice on reopen.
    if (
        item.info?.tmdb_provider_info ||
        !enrichment.isEnabled() ||
        choice?.mode === 'provider'
    ) {
        const current = isCurrent();
        if (current)
            applyEnrichedItem({ ...current, info: providerInfo(current) });
    }
    if (
        !enrichment.isEnabled() ||
        (matchIdentity && !matches) ||
        choice?.mode === 'provider'
    )
        return;

    if ((!title || title === 'Unknown') && choice?.mode !== 'manual') return;

    const query = {
        title,
        originalTitle: info?.o_name,
        year: extractYear(info?.releasedate, title),
    };
    const details =
        choice?.mode === 'manual'
            ? await enrichment.getDetailsForMatch(mediaType, choice.tmdbId)
            : mediaType === 'tv'
              ? await enrichment.enrichTv(query)
              : await enrichment.enrichMovie(query);
    if (!details) {
        return;
    }

    const mergers = await loadTmdbMergers().catch(() => null);
    if (!mergers) return;

    const current = isCurrent();
    if (!current) {
        return;
    }

    try {
        const currentInfo = providerInfo(current) as StalkerVodInfo;
        applyEnrichedItem({
            ...current,
            info: {
                ...mergers.mergeStalkerInfoWithTmdb(
                    currentInfo,
                    details,
                    mediaType
                ),
                tmdb_provider_info: currentInfo,
                tmdb_match_mode:
                    choice?.mode === 'manual' ? 'manual' : 'automatic',
            },
        });
    } catch (error) {
        // Never degrade provider data over a malformed payload shape
        logger.warn('Stalker merge failed:', error);
    }
}
