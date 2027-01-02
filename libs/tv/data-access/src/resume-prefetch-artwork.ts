import { XTREAM_CATALOGUE_PAGE_SIZE } from '@iptvnator/shared/interfaces';
import { ACTIVITY_RESUME_PREVIEW_MAX_LIMIT } from '@iptvnator/shared/interfaces/activity-sync';
import { identity, text, type Source } from '@iptvnator/tv/util';
import type { ResumePreviewPage } from './activity-resume-preview';
import {
    catalogueArtworkEnabled,
    safeCataloguePoster,
} from './catalogue-artwork';
import type { ServerCatalogueLibrary } from './server-catalogue-library';
import { validPage } from './server-catalog-provider';
import { ResumeArtworkReferenceCache } from './resume-artwork-reference-cache';

type WarmClient = Pick<
    ServerCatalogueLibrary,
    'supportsWarmArtwork' | 'catalogue'
>;
type WarmImage = (url: string, signal: AbortSignal) => Promise<void>;

/** Warm only browser-safe URLs returned for the exact bounded page. No UI is
 * mounted, and the caller owns the volatile URL map until normal selection. */
function warmImage(url: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted || typeof Image === 'undefined')
        return Promise.resolve();
    return new Promise<void>((resolve) => {
        const image = new Image();
        const finish = () => {
            signal.removeEventListener('abort', cancel);
            image.onload = image.onerror = null;
            resolve();
        };
        const cancel = () => {
            finish();
            image.removeAttribute('src');
        };
        image.onload = image.onerror = finish;
        image.referrerPolicy = 'no-referrer';
        signal.addEventListener('abort', cancel);
        if (signal.aborted) cancel();
        else image.src = url;
    });
}

function eligibleArtworkPage(page: ResumePreviewPage, source: Source): boolean {
    return (
        catalogueArtworkEnabled() &&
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

function missingArtworkGroups(
    page: ResumePreviewPage,
    source: Source,
    cached: ReadonlyMap<string, string>
) {
    const groups = artworkGroups(page, source);
    if (!groups) return;
    for (const [kind, ids] of groups) {
        for (const id of ids)
            if (cached.has(identity(source, kind, id))) ids.delete(id);
        if (!ids.size) groups.delete(kind);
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
 * selected-view artwork loading remains the fallback.
 */
export async function warmResumePrefetchArtwork(
    page: ResumePreviewPage,
    source: Source,
    library: WarmClient,
    signal: AbortSignal,
    owns: () => boolean,
    publish: (posters: ReadonlyMap<string, string>) => void,
    loadImage: WarmImage = warmImage,
    cached = new Map<string, string>(),
    metadataComplete: () => void = () => undefined
) {
    const current = () =>
        !signal.aborted && catalogueArtworkEnabled() && owns();
    if (!current() || !eligibleArtworkPage(page, source)) return;
    const groups = missingArtworkGroups(page, source, cached);
    if (!groups?.size) return;
    try {
        if (!(await library.supportsWarmArtwork(signal)) || !current()) return;
        // Never ask a provider to populate its catalogue at startup. The
        // source ETag from the verified activity page stays on the wire.
        const images = new Map<string, Promise<void>>();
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
            for (const url of posters.values()) {
                if (!current()) return;
                if (!images.has(url))
                    images.set(
                        url,
                        loadImage(url, signal).catch(() => undefined)
                    );
            }
        }
        metadataComplete();
        await Promise.all([...images.values()]);
    } catch {
        // Warm-only optimization: a stale source, unsupported cache or
        // unavailable image must not block selecting the normal profile.
    }
}

/** Bounded, volatile poster-only memory. The caller must use a freshly verified
 * source ETag/incarnation and profile/consent/grant key, never activity titles. */
export class ResumeArtworkMemory {
    constructor(
        private readonly persistent = new ResumeArtworkReferenceCache()
    ) {}
    private canonical(page: ResumePreviewPage, source: Source) {
        if (!eligibleArtworkPage(page, source)) return [];
        const groups = artworkGroups(page, source);
        if (!groups) return [];
        const result: string[] = [];
        for (const [kind, ids] of groups)
            for (const id of ids) result.push(identity(source, kind, id));
        return result;
    }
    readReferences(
        key: string,
        page: ResumePreviewPage,
        source: Source,
        owns: () => boolean
    ) {
        return this.persistent.read(
            key,
            this.canonical(page, source),
            source,
            owns
        );
    }
    forPage(
        key: string,
        page: ResumePreviewPage,
        source: Source,
        owns: () => boolean
    ) {
        if (!owns()) return new Map<string, string>();
        const posters = this.read(key, page, source);
        for (const [id, url] of this.readReferences(key, page, source, owns))
            if (!posters.has(id)) posters.set(id, url);
        return owns() ? posters : new Map<string, string>();
    }
    rememberReferences(
        key: string,
        page: ResumePreviewPage,
        source: Source,
        posters: ReadonlyMap<string, string>,
        owns: () => boolean
    ) {
        this.persistent.remember(
            key,
            this.canonical(page, source),
            source,
            posters,
            owns
        );
    }

    private entries = new Map<
        string,
        { expires: number; posters: Map<string, string> }
    >();
    clear() {
        this.entries.clear();
        this.persistent.clear();
    }
    read(key: string, page: ResumePreviewPage, source: Source) {
        const result = new Map<string, string>();
        const previous = this.entries.get(key);
        if (
            !previous ||
            previous.expires <= Date.now() ||
            !eligibleArtworkPage(page, source)
        )
            return result;
        const groups = artworkGroups(page, source);
        if (!groups) return result;
        for (const [kind, ids] of groups)
            for (const id of ids) {
                const canonical = identity(source, kind, id);
                const url = safeCataloguePoster(
                    previous.posters.get(canonical),
                    source
                );
                if (url) result.set(canonical, url);
            }
        return result;
    }
    remember(key: string, posters: ReadonlyMap<string, string>) {
        if (
            !catalogueArtworkEnabled() ||
            !posters.size ||
            posters.size > ACTIVITY_RESUME_PREVIEW_MAX_LIMIT
        )
            return;
        this.entries.delete(key);
        this.entries.set(key, {
            expires: Date.now() + 10 * 60_000,
            posters: new Map(posters),
        });
        while (this.entries.size > 12)
            this.entries.delete(this.entries.keys().next().value!);
    }
}
