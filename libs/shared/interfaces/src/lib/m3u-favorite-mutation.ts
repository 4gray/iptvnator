import type { Playlist } from './playlist.interface';

/** Explicit intent: never send a Channel or parsed catalog through this API. */
export type M3uFavoriteMutation =
    | { kind: 'add' | 'remove'; url: string; channelId?: string }
    | { kind: 'reorder'; channelIds: string[] };
export type M3uFavoriteState = Pick<Playlist, '_id' | 'favorites'>;

/** Preserve legacy aliases, unrelated entries and concurrent membership changes. */
export function applyM3uFavoriteMutation(
    current: NonNullable<Playlist['favorites']>,
    mutation: M3uFavoriteMutation
): NonNullable<Playlist['favorites']> {
    if (mutation.kind === 'reorder') {
        const present = new Set(current);
        const ordered = mutation.channelIds.filter((id) => present.has(id));
        const placed = new Set(ordered);
        return [
            ...ordered,
            ...current.filter(
                (id) => typeof id !== 'string' || !placed.has(id)
            ),
        ];
    }
    const others = current.filter(
        (id) => id !== mutation.url && id !== mutation.channelId
    );
    return mutation.kind === 'add' ? [...others, mutation.url] : others;
}

export function assertM3uFavoriteMutation(
    value: unknown
): asserts value is M3uFavoriteMutation {
    if (!value || typeof value !== 'object')
        throw new Error('Invalid M3U favorite mutation');
    const input = value as Record<string, unknown>;
    if (
        input['kind'] === 'reorder' &&
        Array.isArray(input['channelIds']) &&
        input['channelIds'].every((id) => typeof id === 'string')
    )
        return;
    if (
        (input['kind'] === 'add' || input['kind'] === 'remove') &&
        typeof input['url'] === 'string' &&
        input['url'].length > 0 &&
        (input['channelId'] === undefined ||
            typeof input['channelId'] === 'string')
    )
        return;
    throw new Error('Invalid M3U favorite mutation');
}
