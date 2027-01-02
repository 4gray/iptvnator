import { restoreFocus } from '@iptvnator/tv/ui';
import type { Media } from '@iptvnator/tv/util';
import { connection, type SourceRequest } from './source-action-intent';
import type { TvModel } from './use-tv';

export interface PreviewAction {
    job: SourceRequest;
    controller: AbortController;
    viewSignal: AbortSignal;
}

/** A lookup belongs to its active view, exact connection, source and intent. */
export function previewStillOwned(
    { job, controller, viewSignal }: PreviewAction,
    current: TvModel,
    context: string,
    generation: number
) {
    const source = current.data.sources.find((s) => s.id === job.item.sourceId);
    return (
        !controller.signal.aborted &&
        !viewSignal.aborted &&
        current.viewSignal === viewSignal &&
        current.ownsView() &&
        generation === job.generation &&
        context === job.context &&
        current.data.activeId === job.item.sourceId &&
        !!source &&
        connection(source) === job.source &&
        JSON.stringify([current.data.backend, current.data.backendToken]) ===
            job.backend
    );
}

export async function resolveSourcePreview(
    current: Pick<TvModel, 'activitySync'>,
    { job, controller }: PreviewAction,
    owns: () => boolean,
    accepted: (item: Media) => void,
    refused: () => void
) {
    let item: Media;
    try {
        item = await current.activitySync.resolvePreview(
            job.item,
            controller.signal
        );
        if (!owns()) return;
        if (
            item.activityPreviewKey ||
            item.kind !== 'episode' ||
            item.sourceId !== job.item.sourceId ||
            item.providerId !== job.item.providerId ||
            item.parentId !== job.item.parentId
        )
            throw new Error('Episode identity changed.');
    } catch {
        if (owns()) refused();
        return;
    }
    if (owns()) accepted(item);
}

interface BeginOptions {
    job: SourceRequest;
    preview: { current?: PreviewAction };
    latest: { current: { tv: TvModel } };
    ownsPreview: (owned: PreviewAction) => boolean;
    setPending: (job?: SourceRequest) => void;
    performCanonical: (job: SourceRequest) => void;
    retry: () => void;
}

export function beginSourcePreview({
    job,
    preview,
    latest,
    ownsPreview,
    setPending,
    performCanonical,
    retry,
}: BeginOptions) {
    const owned = {
        job,
        controller: new AbortController(),
        viewSignal: latest.current.tv.viewSignal,
    };
    preview.current = owned;
    setPending(job);
    const finish = () => {
        preview.current = undefined;
        setPending(undefined);
    };
    void resolveSourcePreview(
        latest.current.tv,
        owned,
        () => ownsPreview(owned),
        (item) => {
            finish();
            performCanonical({ ...job, item });
        },
        () => {
            finish();
            restoreFocus(job.origin.focus, 'hero', job.origin.scroll);
            latest.current.tv.setError(
                'This episode could not be verified. Check its source and retry.',
                retry,
                job.retryLabel
            );
        }
    );
}

export function retirePreview(
    preview: { current?: PreviewAction },
    restore: boolean
) {
    const resolving = preview.current;
    preview.current = undefined;
    resolving?.controller.abort();
    if (restore && resolving)
        restoreFocus(
            resolving.job.origin.focus,
            'hero',
            resolving.job.origin.scroll
        );
}

export function retireStalePreview(
    preview: { current?: PreviewAction },
    owns: (owned: PreviewAction) => boolean,
    abort: () => void
) {
    if (preview.current && !owns(preview.current)) abort();
}
