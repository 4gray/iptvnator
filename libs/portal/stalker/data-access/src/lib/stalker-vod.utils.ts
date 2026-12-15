import {
    matchesFavoriteById,
    normalizeStalkerEntityId,
} from './stalker-favorite-identity';
export {
    matchesFavoriteById,
    normalizeStalkerEntityId,
} from './stalker-favorite-identity';
import { DestroyRef, inject, signal, WritableSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Observable } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import {
    createStalkerVodItem,
    firstProviderText,
    isStalkerInlineSeriesFlag,
    isStalkerSeriesFlag,
    isStalkerSeriesItem,
    readProviderRating,
    readStalkerVodId,
    StalkerPortalItem,
    StalkerVodDetails,
    StalkerVodInfo,
    VodDetailsItem,
} from '@iptvnator/shared/interfaces';
import {
    StalkerFavoriteItem,
    StalkerSelectedVodItem,
    StalkerSeriesFlag,
    StalkerVodSource,
} from './models/stalker-favorite-item.interface';

export interface StalkerDetailViewState {
    itemDetails: StalkerSelectedVodItem | null;
    vodDetailsItem: VodDetailsItem | null;
}

export interface StalkerInlineDetailState {
    categoryId: 'vod' | 'series' | null;
    seriesItem: StalkerSelectedVodItem | null;
    isSeries: boolean;
    vodDetailsItem: VodDetailsItem | null;
}

export interface StalkerFavoriteToggleEvent {
    item: VodDetailsItem;
    isFavorite: boolean;
}

export interface StalkerFavoriteToggleOptions {
    addToFavorites: (
        item: Record<string, unknown>,
        onComplete?: () => void
    ) => void;
    removeFromFavorites: (
        favoriteId: string,
        onComplete?: () => void,
        context?: StalkerPortalItem
    ) => void;
    onComplete?: () => void;
}

// Single definition, shared with the activity-item normalizer and the TMDB
// hints reader: the dashboard has to reproduce the media type this predicate
// picks here, and a second copy would drift away from it.
export { isStalkerInlineSeriesFlag, isStalkerSeriesFlag, isStalkerSeriesItem };

export function normalizeStalkerSeriesFlag(
    value: unknown
): StalkerSeriesFlag | undefined {
    return isStalkerSeriesFlag(value) ? true : undefined;
}

export function buildStalkerFavoritePayload(
    data: StalkerVodDetails
): Record<string, unknown> {
    const categoryId = String(
        (data as StalkerVodDetails & { category_id?: string | number })
            .category_id ?? 'vod'
    ).trim();

    return {
        ...data,
        category_id: categoryId || 'vod',
        title: data.info?.name,
        cover: data.info?.movie_image,
        added_at: new Date().toISOString(),
    };
}

/**
 * The first candidate that actually carries an identity.
 *
 * Portals send `id` and `stream_id` inconsistently, and a BLANK one is not
 * an absent one: `a ?? b` keeps `''` and would store a row with no provider
 * identity, which then cannot be selected, played or found again. Every
 * reader normalizes with {@link normalizeStalkerEntityId}, so blank and
 * whitespace-only values are equivalent to missing here too.
 *
 * Numbers keep their type so a numeric provider id survives round-trips;
 * non-finite ones are not identities and are skipped rather than stringified
 * into `"NaN"`. Callers own the PREFERENCE order — favorites read
 * `stream_id` first, the channel cache reads `id` first — this only skips the
 * empty ones.
 */
export function firstNonBlankStalkerId(
    ...values: unknown[]
): string | number | undefined {
    for (const value of values) {
        if (typeof value === 'number') {
            if (Number.isFinite(value)) {
                return value;
            }
            continue;
        }
        const text = normalizeStalkerEntityId(value);
        if (text) {
            return text;
        }
    }
    return undefined;
}

/** {@link firstNonBlankStalkerId} as the normalized text every reader compares. */
export function firstNonBlankStalkerIdText(...values: unknown[]): string {
    return normalizeStalkerEntityId(firstNonBlankStalkerId(...values));
}

export function normalizeStalkerEntityIdAsNumber(
    value: unknown
): number | null {
    const normalized = normalizeStalkerEntityId(value);
    if (!normalized) {
        return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
}

function toStringOrFallback(value: unknown, fallback = ''): string {
    if (typeof value === 'string') return value;
    if (value === null || value === undefined) return fallback;
    return String(value);
}

function embeddedStalkerSeries(value: unknown): unknown[] | undefined {
    return Array.isArray(value) ? value : undefined;
}

/**
 * Maps a raw portal row (or an already-built selection, on re-normalization)
 * to the `info` both Stalker detail templates render.
 *
 * Portals send `"N/A"`, `"-"` or an unrated `"0"` score where they have
 * nothing, so every field reads the first USABLE candidate and falls back to
 * `''`, which is how this shape spells "absent". The series view binds
 * `info` directly, and TMDB enrichment keeps any non-empty provider rating
 * and release date, so a stand-in surviving this point would be rendered
 * AND would block the TMDB value that should have replaced it.
 */
export function createStalkerInfo(item: StalkerVodSource): StalkerVodInfo {
    const info = item.info ?? {};
    const text = (...values: unknown[]) => firstProviderText(...values) ?? '';
    const rating = (primary: unknown, fallback: unknown) =>
        readProviderRating(primary) ?? readProviderRating(fallback) ?? '';

    return {
        name:
            firstProviderText(
                info.name,
                info.o_name,
                item.o_name,
                item.name,
                item.title
            ) ?? 'Unknown',
        o_name: firstProviderText(info.o_name, item.o_name),
        movie_image: text(
            info.movie_image,
            item.cover,
            item.screenshot_uri,
            item.logo
        ),
        description: text(info.description, item.description),
        actors: text(info.actors, item.actors),
        director: text(info.director, item.director),
        releasedate: text(info.releasedate, item.releasedate, item.year),
        genre: text(info.genre, item.genre, item.genres_str),
        rating_imdb: rating(info.rating_imdb, item.rating_imdb),
        rating_kinopoisk: rating(info.rating_kinopoisk, item.rating_kinopoisk),
        ...pickTmdbEnrichment(info),
    };
}

type TmdbEnrichmentKey = Extract<keyof StalkerVodInfo, `tmdb_${string}`>;

/**
 * Every TMDB enrichment field of {@link StalkerVodInfo}. A `Record` over the
 * `tmdb_*` keys, so adding one to the interface fails to compile until it is
 * listed here: detail views re-normalize the selected item on every render,
 * and a field this list missed would vanish right after enrichment.
 */
const TMDB_ENRICHMENT_KEYS: Record<TmdbEnrichmentKey, true> = {
    tmdb_provider_info: true,
    tmdb_match_mode: true,
    tmdb_id: true,
    tmdb_certifications: true,
    tmdb_cast: true,
    tmdb_directors: true,
    tmdb_status: true,
    tmdb_backdrop: true,
    tmdb_trailer: true,
    tmdb_recommendations: true,
    tmdb_genres: true,
    tmdb_countries: true,
    tmdb_media_type: true,
    tmdb_supplied_release_date: true,
};

function pickTmdbEnrichment(
    info: Partial<StalkerVodInfo>
): Partial<Pick<StalkerVodInfo, TmdbEnrichmentKey>> {
    const picked: Record<string, unknown> = {};
    for (const key of Object.keys(
        TMDB_ENRICHMENT_KEYS
    ) as TmdbEnrichmentKey[]) {
        if (info[key]) {
            picked[key] = info[key];
        }
    }
    return picked;
}

/**
 * Narrows a raw portal row to the fields the detail/playback flows need.
 *
 * This is a whitelist, not a spread, so anything not named here is dropped.
 * `use_http_tmp_link` / `use_load_balancing` MUST stay on the list: playback
 * and downloads read them to decide whether `create_link` is required, and a
 * missing flag reads as "no temporary link needed" — it fails OPEN, playing
 * the portal's non-final URL instead of minting one. See
 * `docs/architecture/stalker-portal.md`, "Playback Link Resolution".
 */
export function buildStalkerSelectedVodItem(
    item: StalkerVodSource,
    forceSeries = false
): StalkerSelectedVodItem {
    return {
        id: readStalkerVodId(item) ?? '',
        cmd: toStringOrFallback(item.cmd),
        series: embeddedStalkerSeries(item.series),
        has_files: item.has_files,
        use_http_tmp_link: item.use_http_tmp_link,
        use_load_balancing: item.use_load_balancing,
        is_series:
            forceSeries ||
            isStalkerSeriesFlag(item?.is_series) ||
            isStalkerInlineSeriesFlag(item?.series)
                ? true
                : undefined,
        video_id: item.video_id,
        category_id: firstNonBlankStalkerIdText(item.category_id) || undefined,
        info: createStalkerInfo(item),
    };
}

export interface NormalizedStalkerFavoriteItem extends StalkerFavoriteItem {
    details: StalkerSelectedVodItem;
}

export function normalizeStalkerFavoriteItem(
    item: StalkerFavoriteItem
): NormalizedStalkerFavoriteItem {
    if (item.details && item.details.info) {
        return item as NormalizedStalkerFavoriteItem;
    }

    const source = (item.details || item) as StalkerVodSource;
    const info = createStalkerInfo({
        ...item,
        ...source,
    });
    const sourceSeries = (item as StalkerVodSource).series ?? source.series;
    const normalizedIsSeries =
        normalizeStalkerSeriesFlag(
            (item as StalkerVodSource).is_series ?? source.is_series
        ) || (isStalkerInlineSeriesFlag(sourceSeries) ? true : undefined);

    return {
        ...item,
        details: {
            ...source,
            info,
            cmd: toStringOrFallback(
                (item as StalkerVodSource).cmd ?? source.cmd
            ),
            id: firstNonBlankStalkerIdText(item.stream_id, item.id, source.id),
            series: embeddedStalkerSeries(sourceSeries),
            is_series: normalizedIsSeries ? true : undefined,
            video_id: (item as StalkerVodSource).video_id ?? source.video_id,
            category_id:
                firstNonBlankStalkerIdText(
                    item.category_id,
                    source.category_id
                ) || undefined,
        },
    };
}

export function normalizeStalkerVodDetailsItem(
    item: StalkerVodSource
): StalkerSelectedVodItem {
    return {
        ...buildStalkerSelectedVodItem(item),
        info: createStalkerInfo(item),
        is_series:
            normalizeStalkerSeriesFlag(item?.is_series) ||
            isStalkerInlineSeriesFlag(item?.series)
                ? true
                : undefined,
    };
}

export function createStalkerInlineDetailState(
    itemDetails: StalkerSelectedVodItem | NormalizedStalkerFavoriteItem | null,
    vodDetailsItem: VodDetailsItem | null,
    categoryOverride?: 'vod' | 'series' | null
): StalkerInlineDetailState {
    if (!itemDetails) {
        return {
            categoryId: null,
            seriesItem: null,
            isSeries: false,
            vodDetailsItem: null,
        };
    }

    const seriesItem =
        'details' in itemDetails ? itemDetails.details : itemDetails;
    const rawCategoryId =
        categoryOverride ??
        (typeof itemDetails.category_id === 'string'
            ? itemDetails.category_id
            : typeof seriesItem.category_id === 'string'
              ? seriesItem.category_id
              : undefined);
    const categoryId =
        rawCategoryId === 'vod' || rawCategoryId === 'movie'
            ? 'vod'
            : rawCategoryId === 'series'
              ? 'series'
              : null;

    return {
        categoryId,
        seriesItem,
        isSeries: isStalkerSeriesFlag(seriesItem?.is_series),
        vodDetailsItem,
    };
}

export function createStalkerDetailViewState(
    normalizedItem: StalkerSelectedVodItem,
    playlistId: string
): StalkerDetailViewState {
    if (isStalkerSeriesItem(normalizedItem)) {
        return {
            itemDetails: normalizedItem,
            vodDetailsItem: null,
        };
    }

    return {
        itemDetails: normalizedItem,
        vodDetailsItem: createStalkerVodItem(
            normalizedItem as StalkerVodDetails,
            playlistId
        ),
    };
}

export function clearStalkerDetailViewState(): StalkerDetailViewState {
    return {
        itemDetails: null,
        vodDetailsItem: null,
    };
}

export function createRefreshTrigger(): {
    refreshVersion: WritableSignal<number>;
    refresh: () => void;
} {
    const refreshVersion = signal<number>(Date.now());
    return {
        refreshVersion,
        refresh: () => refreshVersion.set(Date.now()),
    };
}

export function createPortalFavoritesResource(
    playlistService: PlaylistsService,
    getPortalId: () => string | undefined,
    getRefreshVersion: () => number
) {
    const changed = signal(0);
    const refresh = () => changed.update((value) => value + 1);
    window.addEventListener('iptvnator-favorites-changed', refresh);
    window.addEventListener('iptvnator-profile-switched', refresh);
    inject(DestroyRef).onDestroy(() => {
        window.removeEventListener('iptvnator-favorites-changed', refresh);
        window.removeEventListener('iptvnator-profile-switched', refresh);
    });
    return createPortalCollectionResource(
        playlistService,
        getPortalId,
        () => getRefreshVersion() + changed(),
        (service, portalId) => service.getPortalFavorites(portalId)
    );
}

export function createPortalCollectionResource<T>(
    playlistService: PlaylistsService,
    getPortalId: () => string | undefined,
    getRefreshVersion: () => number,
    streamFactory: (
        playlistService: PlaylistsService,
        portalId: string
    ) => Observable<T[]>
) {
    return rxResource({
        params: () => {
            const portalId = getPortalId();
            if (!portalId) return undefined;
            return {
                portalId,
                refreshVersion: getRefreshVersion(),
            };
        },
        stream: ({ params }) => streamFactory(playlistService, params.portalId),
    });
}

export function isSelectedStalkerVodFavorite(
    item: VodDetailsItem | null,
    favorites: ReadonlyArray<StalkerFavoriteItem> | undefined
): boolean {
    if (!item || item.type !== 'stalker') {
        return false;
    }

    const context = item.data as StalkerPortalItem;
    return (favorites ?? []).some((favorite) =>
        matchesFavoriteById(favorite, item.data.id, {
            ...item.data,
            favoriteContentType:
                String(context.category_id) === 'series' ||
                context.series_id != null
                    ? 'series'
                    : 'vod',
        })
    );
}

export function toggleStalkerVodFavorite(
    event: StalkerFavoriteToggleEvent,
    options: StalkerFavoriteToggleOptions
): void {
    if (event.item.type !== 'stalker') {
        return;
    }

    if (event.isFavorite) {
        options.addToFavorites(
            buildStalkerFavoritePayload(event.item.data),
            options.onComplete
        );
    } else {
        options.removeFromFavorites(
            event.item.data.id,
            options.onComplete,
            buildStalkerFavoritePayload(event.item.data) as StalkerPortalItem
        );
    }
}
