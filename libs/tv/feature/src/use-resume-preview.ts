import { useLayoutEffect, useRef } from 'preact/hooks';
import { ACTIVITY_RESUME_PREVIEW_MAX_LIMIT } from '@iptvnator/shared/interfaces/activity-sync';
import {
    ActivityResumeLibrary,
    tvLibraryReadOptimizations,
    resumePrefetchTrace,
    readResumePage,
    visibleResumeEntries,
    activityReadEnabled,
    activitySourceSetKey,
    libraryCredentialKey,
    sameActivityView,
    sameActivitySource,
    favoritePersonalScope,
    type ActivitySnapshot,
    type ResumePreviewPage,
    type TvActivityWriter,
} from '@iptvnator/tv/data-access';
import { identity, type Source, type UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import { initialResumeDemand } from './continue-watching-rail';

/** A display-only, page-on-demand lane. Full activity refresh remains independent. */
export function useResumePreview(
    user: ReturnType<typeof useUserData>,
    playing: boolean,
    complete: boolean,
    writer: TvActivityWriter | undefined,
    publish: (snapshot?: ActivitySnapshot) => void,
    registerArtwork?: (source: Source, page: ResumePreviewPage) => void
) {
    const latest = useRef({ user, publish, complete, playing, writer });
    latest.current = { user, publish, complete, playing, writer };
    const more = useRef<(count?: number) => void>();
    const data = user.data;
    useLayoutEffect(() => {
        if (
            !tvLibraryReadOptimizations() ||
            complete ||
            playing ||
            !user.storageReady ||
            !activityReadEnabled(data)
        )
            return;
        const controller = new AbortController();
        const current = () => latest.current.user.repo.current!.data;
        const owns = () =>
            !controller.signal.aborted &&
            !latest.current.complete &&
            !latest.current.playing &&
            user.ownsView() &&
            sameActivityView(current(), data);
        const sources = data.sources.filter(
            (source) => source.libraryId && source.provider === 'xtream'
        );
        const pages = new Map<string, ResumePreviewPage>();
        const retired = new Set<string>();
        const visible = new Map<
            string,
            Awaited<ReturnType<typeof previewRow>>
        >();
        let busy = false;
        let lastVisibleCount = 0;
        const client = activityResumeClient(data);
        const cancel = () => controller.abort();
        user.viewSignal.addEventListener('abort', cancel);
        async function fetchPage(source: Source, count: number) {
            const previous = pages.get(source.id);
            if (
                retired.has(source.id) ||
                (previous && !previous.cursor) ||
                !owns() ||
                !sameActivitySource(current(), source)
            )
                return;
            try {
                const page = await loadResumePage(
                    user,
                    client,
                    source,
                    count,
                    current,
                    owns,
                    controller.signal,
                    previous
                );
                if (page && owns() && sameActivitySource(current(), source)) {
                    pages.set(source.id, page);
                    registerArtwork?.(source, page);
                    visible.set(
                        source.id,
                        await previewRow(
                            source,
                            page,
                            current,
                            owns,
                            latest.current.writer
                        )
                    );
                    publishVisible();
                }
            } catch {
                pages.delete(source.id);
                retired.add(source.id);
                visible.delete(source.id);
            }
        }
        const hasMore = () =>
            sources.some(
                (source) =>
                    !retired.has(source.id) &&
                    (!pages.has(source.id) || !!pages.get(source.id)?.cursor)
            );
        function publishVisible(finished = false) {
            if (!owns()) return;
            const rows = [...visible.values()].filter(
                (row): row is NonNullable<typeof row> =>
                    !!row && sameActivitySource(current(), row.source)
            );
            const count = countResumeEntries(rows);
            // An empty page cannot settle the row while a different source
            // or a filtered page can still provide the first visible entry.
            if (!count && !finished) return 0;
            tracePreviewRows(rows);
            latest.current.publish({ started: data, sources: rows });
            return count;
        }
        async function load(count = initialResumeDemand) {
            if (busy || !owns() || !hasMore()) return;
            busy = true;
            const demand = Math.max(
                1,
                Math.min(ACTIVITY_RESUME_PREVIEW_MAX_LIMIT, count)
            );
            // Follow filtered pages immediately, but cap each visible demand to three
            // request rounds. Full activity refresh remains the authoritative fallback.
            try {
                const initialCount = lastVisibleCount;
                for (let round = 0; round < 3 && owns() && hasMore(); round++) {
                    await Promise.all(
                        sources.map((source) => fetchPage(source, demand))
                    );
                    if (!owns()) return;
                    const count = publishVisible() ?? 0;
                    lastVisibleCount = count;
                    const received = countResumeEntries(pages.values());
                    if (count >= initialCount + demand || count === received)
                        break;
                }
                if (!lastVisibleCount) publishVisible(true);
            } finally {
                busy = false;
            }
        }
        more.current = (count) => void load(count);
        void load();
        return () => {
            cancel();
            user.viewSignal.removeEventListener('abort', cancel);
            more.current = undefined;
            // Playback commits the current selected preview after the screen changes.
            // Stop further requests, but retain the exact owned position until the player reads it.
            if (!retainPlaybackPreview(latest.current, user, current(), data))
                latest.current.publish(undefined);
        };
    }, [
        complete,
        playing,
        user.storageReady,
        user.viewSignal,
        data.activityReadConsent?.generation,
        data.library?.instanceId,
        data.library?.url,
        libraryCredentialKey(data.library),
        activitySourceSetKey(data.sources),
    ]);
    return (count?: number) => more.current?.(count);
}

function countResumeEntries(rows: Iterable<{ entries: unknown[] }>) {
    let total = 0;
    for (const row of rows) total += row.entries.length;
    return total;
}

function retainPlaybackPreview(
    latest: { playing: boolean; complete: boolean },
    user: ReturnType<typeof useUserData>,
    current: UserData,
    started: UserData
) {
    return (
        latest.playing &&
        !latest.complete &&
        user.ownsView() &&
        !user.viewSignal.aborted &&
        sameActivityView(current, started) &&
        activitySourceSetKey(current.sources) ===
            activitySourceSetKey(started.sources)
    );
}
function activityResumeClient(data: UserData) {
    const library = data.library!;
    return new ActivityResumeLibrary(
        library.url,
        library.token,
        library.instanceId,
        library.access
    );
}
function tracePreviewRows(rows: ActivitySnapshot['sources']) {
    resumePrefetchTrace(
        'preview-published',
        rows.reduce((n, row) => n + row.entries.length, 0),
        rows.reduce((n, row) => n + (row.artwork?.size ?? 0), 0)
    );
}

async function previewRow(
    source: Source,
    page: ResumePreviewPage | undefined,
    current: () => UserData,
    owns: () => boolean,
    writer?: TvActivityWriter
) {
    if (!page || !owns() || !sameActivitySource(current(), source)) return;
    try {
        const entries = await visibleResumeEntries(
            current(),
            source,
            page,
            writer?.store
        );
        const artwork = new Map<string, string>();
        for (const {
            address: { content },
        } of page.entries) {
            const id =
                content.kind === 'episode'
                    ? identity(source, 'series', content.seriesId)
                    : identity(source, 'movie', content.id);
            const poster = page.artwork?.get(id);
            if (poster) artwork.set(id, poster);
        }
        return {
            source,
            entries,
            artwork,
            artworkIncarnation: page.incarnation,
        };
    } catch {
        return undefined;
    }
}

async function loadResumePage(
    user: ReturnType<typeof useUserData>,
    client: ActivityResumeLibrary,
    source: Source,
    count: number,
    current: () => UserData,
    owns: () => boolean,
    signal: AbortSignal,
    previous?: ResumePreviewPage
) {
    const early = !previous
        ? await user.resumePrefetch?.take(source, current, user.viewSignal)
        : undefined;
    if (!owns()) return;
    if (early) return early;
    if (!previous) resumePrefetchTrace('selected-fallback');
    const data = user.data;
    return readResumePage(
        client,
        source,
        data.library!.instanceId,
        favoritePersonalScope(data),
        count,
        signal,
        previous,
        user.resumeSourceWarmup?.current
            ? { source: user.resumeSourceWarmup.current, current }
            : undefined
    );
}
