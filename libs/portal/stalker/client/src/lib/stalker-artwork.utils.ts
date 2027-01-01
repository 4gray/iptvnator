import { TMDB_IMAGE_BASE_URL } from '@iptvnator/shared/tmdb';
import { readProviderText } from '@iptvnator/shared/interfaces';
import type {
    StalkerCoverMatch,
    StalkerPortalItem,
    StalkerVodInfo,
} from '@iptvnator/shared/interfaces';

/**
 * Convert relative URLs to absolute URLs using the portal base URL
 * Handles screenshot_uri and cmd paths that come as relative from the server
 */
export function makeAbsoluteUrl(baseUrl: string, relativePath: string): string {
    if (!relativePath) return '';
    // Already absolute URL
    if (/^https?:\/\//i.test(relativePath)) {
        return relativePath;
    }
    // Parse the base URL to get origin
    try {
        const url = new URL(baseUrl);
        // Ensure the relative path starts with /
        const path = relativePath.startsWith('/')
            ? relativePath
            : `/${relativePath}`;
        return `${url.origin}${path}`;
    } catch {
        return relativePath;
    }
}

/** Artwork uses portal-root paths; reject non-HTTP schemes and blank placeholders. */
export function resolveStalkerArtwork(
    base: string,
    ...candidates: unknown[]
): string | undefined {
    for (const value of candidates) {
        const raw =
            typeof value === 'string' ? readProviderText(value) : undefined;
        if (!raw || /^(null|undefined)$/i.test(raw)) continue;
        try {
            if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:/i.test(raw))
                continue;
            const url = new URL(
                raw.startsWith('//')
                    ? new URL(base).protocol + raw
                    : makeAbsoluteUrl(base, raw)
            );
            if (
                /^https?:$/.test(url.protocol) &&
                !url.username &&
                !url.password
            )
                return url.href;
        } catch {
            /* Try the provider's next artwork field. */
        }
    }
    return undefined;
}
type StalkerItemWithInfo = StalkerPortalItem & {
    info?: Partial<StalkerVodInfo>;
    screenshot_uri?: string;
};

export function stalkerArtworkCandidates(item: StalkerItemWithInfo) {
    return [
        item.cover,
        item.screenshot_uri,
        item.logo,
        item.poster_url,
        item.info?.movie_image,
    ];
}

export function stalkerCoverMatch(
    { info }: StalkerItemWithInfo,
    url: string
): StalkerCoverMatch | undefined {
    if (
        url.startsWith(`${TMDB_IMAGE_BASE_URL}/`) &&
        info?.movie_image === url &&
        info.tmdb_id
    ) {
        // Manual matching introduced the original provider snapshot.
        const mode =
            info.tmdb_match_mode ??
            (info.tmdb_provider_info ? undefined : 'automatic');
        return {
            tmdbId: info.tmdb_id,
            mode,
            original: info.tmdb_provider_info?.movie_image,
        };
    }
    return undefined;
}
