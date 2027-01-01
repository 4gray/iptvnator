import {
    identity,
    type Kind,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const validExtension = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-z0-9]+$/i.test(value);
const validId = (value: string) =>
    /^\d+$/.test(value) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0;

function identityValue(source: Source, kind: Kind, key?: string) {
    try {
        if (!key) return undefined;
        const id: unknown = JSON.parse(key)[3];
        return typeof id === 'string' && key === identity(source, kind, id)
            ? id
            : undefined;
    } catch {
        return undefined;
    }
}

/** Exact canonical identity only. A saved parent snapshot may have stale metadata. */
function restoredParent(source: Source, item: Media): Media {
    const seriesId = identityValue(source, 'series', item.parentId);
    const episodeKey = identityValue(source, 'episode', item.id);
    const prefix = seriesId + ':';
    const suffix = ':' + item.providerId;
    if (
        item.sourceId !== source.id ||
        !seriesId ||
        !validId(seriesId) ||
        !validId(item.providerId) ||
        !episodeKey ||
        !episodeKey.startsWith(prefix) ||
        !episodeKey.endsWith(suffix) ||
        episodeKey.length <= prefix.length + suffix.length
    )
        throw new Error(
            'The restored episode has no verified series identity.'
        );
    return {
        id: identity(source, 'series', seriesId),
        sourceId: source.id,
        providerId: seriesId,
        kind: 'series',
        title: item.seriesTitle || 'Series',
        // Always get current provider details, never trust a cached episode list.
        raw: {},
    };
}

function checkAbort(signal: AbortSignal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
}

/** Recover only the provider's exact file extension without rewriting viewing state. */
export async function resolveXtreamEpisode(
    source: Source,
    item: Media,
    signal: AbortSignal,
    loadEpisodes: (parent: Media) => Promise<Media[]>
): Promise<Media> {
    checkAbort(signal);
    if (validExtension(item.raw?.container_extension)) return item;

    const parent = restoredParent(source, item);
    const episodes = await loadEpisodes(parent);
    checkAbort(signal);
    const exact = episodes.filter(
        (candidate) =>
            candidate.id === item.id &&
            candidate.providerId === item.providerId &&
            candidate.parentId === parent.id
    );
    const extension = exact[0]?.raw.container_extension;
    if (
        !validExtension(extension) ||
        exact.some(
            (candidate) => candidate.raw.container_extension !== extension
        )
    )
        throw new Error(
            'The provider did not return the saved episode format.'
        );
    return { ...item, raw: { ...item.raw, container_extension: extension } };
}
