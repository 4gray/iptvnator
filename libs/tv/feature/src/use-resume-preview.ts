import { useEffect, useRef } from 'preact/hooks';
import { ACTIVITY_RESUME_PREVIEW_MAX_LIMIT } from '@iptvnator/shared/interfaces/activity-sync';
import {
    ActivityResumeLibrary,
    tvLibraryReadOptimizations,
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
import type { Source, UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import { initialResumeDemand } from './continue-watching-rail';

/** A display-only, page-on-demand lane. Full activity refresh remains independent. */
export function useResumePreview(
    user: ReturnType<typeof useUserData>,
    playing: boolean,
    complete: boolean,
    writer: TvActivityWriter | undefined,
    publish: (snapshot?: ActivitySnapshot) => void
) {
    const latest = useRef({ user, publish, complete, playing, writer });
    latest.current = { user, publish, complete, playing, writer };
    const more = useRef<(count?: number) => void>();
    const data = user.data;
    useEffect(() => {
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
        let busy = false;
        const library = data.library!;
        const client = new ActivityResumeLibrary(
            library.url,
            library.token,
            library.instanceId,
            library.access
        );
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
                const page = await readResumePage(
                    client,
                    source,
                    library.instanceId,
                    favoritePersonalScope(data),
                    count,
                    controller.signal,
                    previous
                );
                if (owns() && sameActivitySource(current(), source))
                    pages.set(source.id, page);
            } catch {
                pages.delete(source.id);
                retired.add(source.id);
            }
        }
        async function load(count = initialResumeDemand) {
            if (
                busy ||
                !owns() ||
                !sources.some(
                    (source) =>
                        !retired.has(source.id) &&
                        (!pages.has(source.id) ||
                            !!pages.get(source.id)?.cursor)
                )
            )
                return;
            busy = true;
            try {
                await Promise.all(
                    sources.map((source) =>
                        fetchPage(
                            source,
                            Math.max(
                                1,
                                Math.min(
                                    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
                                    count
                                )
                            )
                        )
                    )
                );
                if (!owns()) return;
                const rows = await Promise.all(
                    sources.map((source) =>
                        previewRow(
                            source,
                            pages.get(source.id),
                            current,
                            owns,
                            latest.current.writer
                        )
                    )
                );
                if (owns())
                    latest.current.publish({
                        started: data,
                        sources: rows.filter(
                            (row): row is NonNullable<typeof row> =>
                                !!row &&
                                sameActivitySource(current(), row.source)
                        ),
                    });
            } finally {
                busy = false;
            }
        }
        more.current = (count) => {
            void load(count);
        };
        void load();
        return () => {
            cancel();
            user.viewSignal.removeEventListener('abort', cancel);
            more.current = undefined;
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

async function previewRow(
    source: Source,
    page: ResumePreviewPage | undefined,
    current: () => UserData,
    owns: () => boolean,
    writer?: TvActivityWriter
) {
    if (!page || !owns() || !sameActivitySource(current(), source)) return;
    try {
        return {
            source,
            entries: await visibleResumeEntries(
                current(),
                source,
                page,
                writer?.store
            ),
        };
    } catch {
        return undefined;
    }
}
