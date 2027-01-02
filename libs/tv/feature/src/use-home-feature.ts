import { useMemo, useState } from 'preact/hooks';
import {
    continueWatching,
    recentChannels,
    seriesForEpisode,
    withSeriesContext,
    type Media,
    type Progress,
} from '@iptvnator/tv/util';
import {
    filterSupersededSeriesResumes,
    storedMediaPoster,
} from '@iptvnator/tv/data-access';
import type { TvModel } from './use-tv';

/** Preview and playable episode IDs differ. Keep one Home focus key across
 * resolution and playback without giving a preview a playable media ID. */
export function resumeFocusKey({ item }: Progress) {
    return item.kind === 'episode' && item.parentId && item.providerId
        ? JSON.stringify([
              'resume-episode',
              item.sourceId,
              item.parentId,
              item.providerId,
          ])
        : item.id;
}

export function mergeVisibleResumes(
    canonical: Progress[],
    previews: Progress[]
): Progress[] {
    const seen = new Set<string>();
    return [...canonical, ...previews]
        .sort(
            (a, b) =>
                b.updated - a.updated ||
                Number(!!a.item.activityPreviewKey) -
                    Number(!!b.item.activityPreviewKey)
        )
        .filter(({ item }) => {
            const key = JSON.stringify([
                item.sourceId,
                item.kind,
                item.kind === 'episode' ? item.parentId || item.id : item.id,
            ]);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
}

export function useHomeFeature(
    tv: TvModel,
    lists = new Map<string, Media[]>(),
    revision = 0
) {
    const favorites = tv.favoriteItems();
    const parents = [...tv.home, ...favorites];
    const history = useMemo(
        () =>
            mergeVisibleResumes(
                filterSupersededSeriesResumes(
                    tv.data,
                    tv.activitySync.snapshot,
                    continueWatching(tv.data, undefined, lists)
                ),
                tv.activitySync.previewResumes
            ),
        [
            tv.activitySync.previewResumes,
            tv.activitySync.snapshot,
            tv.data.history,
            tv.data.positions,
            tv.data.favorites,
            tv.data.sources,
            lists,
            revision,
        ]
    );
    const [resumeWindow, setWindow] = useState({ start: 0, end: 0 });
    const setResumeWindow = (start: number, end: number) =>
        setWindow((previous) =>
            previous.start === start && previous.end === end
                ? previous
                : { start, end }
        );
    const resumeProgress = (progress: Progress): Progress =>
        withResumeContext(progress, seriesForEpisode(progress.item, parents));
    const [selection, setSelection] = useState('');
    const chosen = selection
        ? history.find(
              (p) => p.item.id === selection || resumeFocusKey(p) === selection
          )
        : undefined;
    const other =
        selection && !chosen
            ? [...favorites, ...tv.home, ...recentChannels(tv.data)].find(
                  (m) => m.id === selection
              )
            : undefined;
    const selectedProgress = other ? undefined : (chosen ?? history[0]);
    const selectedParent =
        selectedProgress && seriesForEpisode(selectedProgress.item, parents);
    const progress = useMemo(
        () =>
            selectedProgress &&
            withResumeContext(selectedProgress, selectedParent),
        [selectedProgress, selectedParent]
    );
    const original =
        other ??
        progress?.item ??
        favorites.find((m) => m.kind === 'movie' || m.kind === 'series') ??
        favorites[0] ??
        tv.home.find((m) => m.kind === 'movie') ??
        tv.home[0];
    const parent = original && seriesForEpisode(original, parents);
    const source = tv.data.sources.find((s) => s.id === original?.sourceId);
    const item = useMemo<Media | undefined>(() => {
        if (!original) return undefined;
        const saved = seriesForEpisode(original);
        const featured = parent ?? original;
        return {
            ...featured,
            poster: storedMediaPoster(original, source, parents),
            backdrop: featured.backdrop || saved?.backdrop,
            year: featured.year || saved?.year,
            description: featured.description || saved?.description,
        };
    }, [original, parent, source]);
    return {
        item,
        progress,
        history,
        resumeWindow,
        setResumeWindow,
        resumeProgress,
        /** The active Home focus key, independent of the playback identity. */
        id: other?.id ?? (selectedProgress && resumeFocusKey(selectedProgress)),
        select: setSelection,
    };
}
function withResumeContext(progress: Progress, parent?: Media): Progress {
    const item = withSeriesContext(progress.item, parent);
    return item === progress.item ? progress : { ...progress, item };
}
export type HomeFeature = ReturnType<typeof useHomeFeature>;
