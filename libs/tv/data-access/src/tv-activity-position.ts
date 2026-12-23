import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    identity,
    type Media,
    type Progress,
    type Source,
} from '@iptvnator/tv/util';

function numeric(id: string | undefined) {
    const value = Number(id);
    if (!id || !/^\d+$/.test(id) || !Number.isSafeInteger(value) || value < 0)
        return undefined;
    return value;
}
function seriesId(item: Media, source: Source): string | undefined {
    try {
        const tuple = JSON.parse(item.parentId ?? '');
        const id = tuple[3];
        if (
            typeof id === 'string' &&
            identity(source, 'series', id) === item.parentId
        )
            return id;
    } catch {
        /* incomplete parent identity remains local-only */
    }
}
function validEpisodeNumber(value: number | undefined) {
    return Number.isSafeInteger(value) && (value ?? -1) >= 0;
}

/** Display labels are hints; never guess an episode's canonical parent or ID. */
export function tvActivityPosition(
    source: Source,
    item: Media,
    progress?: Progress
): PlaybackPositionData | undefined {
    if (
        !source.libraryId ||
        source.provider !== 'xtream' ||
        item.sourceId !== source.id ||
        (item.kind !== 'movie' && item.kind !== 'episode')
    )
        return;
    const contentXtreamId = numeric(item.providerId);
    if (contentXtreamId === undefined) return;
    const base = {
        contentXtreamId,
        playlistId: source.libraryId,
        positionSeconds: progress?.seconds ?? 0,
        durationSeconds: progress?.duration || undefined,
        activityTitle: item.title.slice(0, 512),
        watched: progress?.watched,
    };
    if (item.kind === 'movie')
        return {
            ...base,
            contentType: 'vod',
            activityIdentity: {
                provider: 'xtream',
                kind: 'vod',
                id: item.providerId,
            },
        };
    const parent = seriesId(item, source);
    const seriesXtreamId = numeric(parent);
    if (
        !parent ||
        seriesXtreamId === undefined ||
        !validEpisodeNumber(item.season) ||
        !validEpisodeNumber(item.episode)
    )
        return;
    return {
        ...base,
        contentType: 'episode',
        seriesXtreamId,
        seasonNumber: item.season,
        episodeNumber: item.episode,
        activityIdentity: {
            provider: 'xtream',
            kind: 'episode',
            id: item.providerId,
            seriesId: parent,
        },
    };
}
