import { useRef, useState } from 'preact/hooks';
import {
    isFavoriteItem,
    isSharedFavorite,
    mediaFavoriteReference,
    queueFavorite,
    sameFavoriteScope,
} from '@iptvnator/tv/data-access';
import type { Media, Source, UserData } from '@iptvnator/tv/util';
import type { FavoriteSourceContext } from '@iptvnator/shared/interfaces/favorites-sync';
import type { useUserData } from './user-data';

function sharedSource(start: UserData, item: Media) {
    const source = start.sources.find((s) => s.id === item.sourceId);
    if (
        start.favoritesMode !== 'shared' ||
        !start.library ||
        !source?.libraryId ||
        item.kind === 'episode'
    )
        return undefined;
    if (
        !isSharedFavorite(start, item) &&
        start.favorites.some((m) => m.id === item.id) &&
        isFavoriteItem(start, item)
    )
        return undefined;
    return source;
}

interface ToggleOptions {
    user: ReturnType<typeof useUserData>;
    projectionData: UserData;
    sendWhilePlaying: boolean;
    latest: {
        current: {
            playing: boolean;
            update: ReturnType<typeof useUserData>['update'];
        };
    };
    current: () => UserData;
    owns: (start: UserData, signal: AbortSignal, source?: Source) => boolean;
    contextFor: (
        start: UserData,
        source: Source,
        signal: AbortSignal
    ) => Promise<FavoriteSourceContext>;
    setError: (error: string) => void;
    sync: () => Promise<void>;
}

export function useFavoriteToggle({
    user,
    projectionData: data,
    sendWhilePlaying,
    latest,
    current,
    owns,
    contextFor,
    setError,
    sync,
}: ToggleOptions) {
    const pending = useRef(
        new Map<
            string,
            {
                start: UserData;
                source: Source;
                item: Media;
                member: boolean;
                signal: AbortSignal;
            }
        >()
    );
    const [, redrawPending] = useState(0);
    const pendingFor = (item: Media) => {
        const intent = pending.current.get(item.id);
        return intent &&
            intent.signal === user.viewSignal &&
            !intent.signal.aborted &&
            sameFavoriteScope(data, intent.start, intent.source)
            ? intent
            : undefined;
    };
    /** False delegates episodes/unlinked items and TV-only removals to local storage. */
    async function toggle(item: Media): Promise<boolean> {
        if (!user.ownsView()) return true;
        const start = current();
        const source = sharedSource(start, item);
        if (!source) return false;
        const abort = { signal: user.viewSignal };
        if (pendingFor(item)) return true;
        const intent = {
            start,
            source,
            item,
            member: !isFavoriteItem(start, item),
            signal: abort.signal,
        };
        pending.current.set(item.id, intent);
        redrawPending((n) => n + 1);
        try {
            const content = await mediaFavoriteReference(item, source);
            if (!content) return false;
            if (!owns(start, abort.signal, source)) return true;
            const context = await contextFor(start, source, abort.signal);
            await latest.current.update((d) =>
                owns(start, abort.signal, source)
                    ? queueFavorite(
                          d,
                          source,
                          item,
                          intent.member,
                          context,
                          content,
                          start.favoritesConsent,
                          d.favoritesDeviceId
                      ).data
                    : d
            );
            if (owns(start, abort.signal, source))
                user.favoriteNotice?.clearError('Retry saving favorite');
            if (!latest.current.playing || sendWhilePlaying) void sync();
        } catch {
            if (owns(start, abort.signal, source)) {
                setError('The shared favorite could not be changed.');
                user.favoriteNotice?.setError(
                    'Favorite was not saved. Please try again.',
                    undefined,
                    'Retry saving favorite'
                );
            }
        } finally {
            if (pending.current.get(item.id) === intent) {
                pending.current.delete(item.id);
                if (!abort.signal.aborted) redrawPending((n) => n + 1);
            }
        }
        return true;
    }

    return {
        toggle,
        bindings: (readItems: () => Media[]) => ({
            favorite: async (item: Media) => {
                if (!(await toggle(item))) await user.favorite(item);
            },
            isFavorite: (item: Media) =>
                pendingFor(item)?.member ?? isFavoriteItem(data, item),
            favoriteItems: () => {
                let items = readItems();
                for (const intent of Array.from(pending.current.values())) {
                    if (pendingFor(intent.item) !== intent) continue;
                    if (!intent.member)
                        items = items.filter(
                            (item) => item.id !== intent.item.id
                        );
                    else if (!items.some((item) => item.id === intent.item.id))
                        items = [...items, intent.item];
                }
                return items;
            },
        }),
    };
}
