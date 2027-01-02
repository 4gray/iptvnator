import { XTREAM_CATALOGUE_PAGE_SIZE } from '@iptvnator/shared/interfaces';
import { ACTIVITY_RESUME_PREVIEW_MAX_LIMIT } from '@iptvnator/shared/interfaces/activity-sync';
import { identity, text, type Source } from '@iptvnator/tv/util';
import type { ResumePreviewPage } from './activity-resume-preview';
import {
    catalogueArtworkEnabled,
    safeCataloguePoster,
} from './catalogue-artwork';
import type { ServerCatalogueLibrary } from './server-catalogue-library';
import { validPage } from './server-catalog-page';

type WarmClient = Pick<
    ServerCatalogueLibrary,
    'supportsWarmArtwork' | 'catalogue'
>;

function eligibleArtworkPage(page: ResumePreviewPage, source: Source): boolean {
    return (
        source.provider === 'xtream' &&
        source.searchBrowsing === 'server' &&
        !!source.libraryId &&
        page.entries.length > 0 &&
        page.entries.length <= ACTIVITY_RESUME_PREVIEW_MAX_LIMIT &&
        /^"[\x21\x23-\x7e]{1,510}"$/.test(page.etag)
    );
}

function artworkGroups(page: ResumePreviewPage, source: Source) {
    const groups = new Map<'series' | 'movie', Set<string>>();
    for (const { address } of page.entries) {
        const content = address.content;
        if (
            address.sourceId !== source.libraryId ||
            address.sourceIncarnation !== page.incarnation ||
            content.provider !== 'xtream'
        )
            return;
        const kind = content.kind === 'episode' ? 'series' : 'movie';
        const id = content.kind === 'episode' ? content.seriesId : content.id;
        if (!id || id.length > 128) return;
        const ids = groups.get(kind) ?? new Set<string>();
        ids.add(id);
        groups.set(kind, ids);
    }
    return groups;
}

function verifiedPosters(
    result: Awaited<ReturnType<WarmClient['catalogue']>>,
    kind: 'series' | 'movie',
    ids: Set<string>,
    etag: string,
    source: Source
) {
    if (
        !validPage(result, kind, 0) ||
        result.lookup !== true ||
        result.uncached ||
        result.stale ||
        result.sourceEtag !== etag ||
        result.items.length > ids.size
    )
        return;
    const posters = new Map<string, string>();
    for (const id of ids) {
        const rows = result.items.filter(
            (row) =>
                text(
                    kind === 'series'
                        ? row.series_id
                        : (row.stream_id ?? row.id)
                ) === id
        );
        if (rows.length !== 1) continue;
        const poster = safeCataloguePoster(
            rows[0].stream_icon ?? rows[0].cover,
            source
        );
        if (poster) posters.set(identity(source, kind, id), poster);
    }
    return posters;
}

/**
 * Called only by a verified unprotected-profile prefetch handle, never directly
 * on an inactive profile record. The handle revalidates its explicit device
 * opt-in, per-profile consent, source and profile revision through owns(), and
 * aborts this operation on retirement. The provided page was already verified
 * by resume transport; no source/episode title guessing or provider refresh.
 * If the warm artwork capability or exact cache entry is absent, normal
 * selected-view artwork loading remains the fallback. Only retain references
 * here. Downloading posters before selection would disclose viewing activity
 * to image hosts even for profiles never chosen on this TV.
 */
export async function warmResumePrefetchArtwork(
    page: ResumePreviewPage,
    source: Source,
    library: WarmClient,
    signal: AbortSignal,
    owns: () => boolean,
    publish: (posters: ReadonlyMap<string, string>) => void
) {
    const current = () =>
        !signal.aborted && catalogueArtworkEnabled() && owns();
    if (!current() || !eligibleArtworkPage(page, source)) return;
    const groups = artworkGroups(page, source);
    if (!groups) return;
    try {
        if (!(await library.supportsWarmArtwork(signal)) || !current()) return;
        // Never ask a provider to populate its catalogue at startup. The
        // source ETag from the verified activity page stays on the wire.
        for (const [kind, ids] of groups) {
            if (!current()) return;
            const result = await library.catalogue(
                source.libraryId!,
                {
                    kind,
                    ids: [...ids],
                    cacheOnly: true,
                    page: 0,
                    limit: XTREAM_CATALOGUE_PAGE_SIZE,
                    sort: 'provider',
                    q: '',
                    category: '',
                    refresh: false,
                },
                page.etag,
                signal
            );
            if (!current()) return;
            const posters = verifiedPosters(
                result,
                kind,
                ids,
                page.etag,
                source
            );
            if (!posters) continue;
            if (posters.size && current()) publish(posters);
        }
    } catch {
        // Warm-only optimization: a stale source, unsupported cache or
        // unavailable image must not block selecting the normal profile.
    }
}
