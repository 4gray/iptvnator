import {
    favoriteAddressKey,
    favoriteReferenceKey,
    parseFavoriteAddress,
    type FavoriteList,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { Source, UserData } from '@iptvnator/tv/util';
import { sameFavoriteScope, favoritePersonalScope } from './favorites-scope';
import { mediaFavoriteReference } from './favorites-refs';
import { queueFavorite } from './favorites-sync';

/** Import is scoped to the consent that started it, and respects server removals. */
export async function importLocalFavorites(
    start: UserData,
    current: () => UserData,
    update: (change: (data: UserData) => UserData) => Promise<void>,
    read: (source: Source) => Promise<{
        context: FavoriteSourceContext;
        entries: FavoriteList['entries'];
    }>
): Promise<number> {
    let imported = 0;
    for (const source of start.sources) {
        if (!source.libraryId || !sameFavoriteScope(current(), start, source))
            continue;
        const { context, entries } = await read(source);
        if (
            entries.some(({ address: raw }) => {
                const address = parseFavoriteAddress(raw);
                return (
                    address.scope !== favoritePersonalScope(start) ||
                    address.instanceId !== start.library?.instanceId ||
                    address.sourceId !== context.sourceId
                );
            })
        )
            throw new Error('Shared favorite scope mismatch.');
        const known = new Set(
            entries.map((entry) => favoriteReferenceKey(entry.address.content))
        );
        for (const item of start.favorites.filter(
            (m) => m.sourceId === source.id
        )) {
            const content = await mediaFavoriteReference(item, source);
            if (!content || known.has(favoriteReferenceKey(content))) continue;
            const key = favoriteAddressKey({
                instanceId: start.library!.instanceId,
                scope: favoritePersonalScope(start),
                sourceId: context.sourceId,
                sourceIncarnation: context.sourceIncarnation,
                content,
            });
            await update((data) => {
                const record = data.sharedFavorites[key]?.record;
                if (
                    !sameFavoriteScope(data, start, source) ||
                    (record &&
                        (record.base.revision > 0 ||
                            record.pending.length > 0 ||
                            record.conflict)) ||
                    !data.favorites.some((favorite) => favorite.id === item.id)
                )
                    return data;
                imported++;
                return queueFavorite(
                    data,
                    source,
                    item,
                    true,
                    context,
                    content,
                    start.favoritesConsent,
                    data.favoritesDeviceId,
                    true
                ).data;
            });
            known.add(favoriteReferenceKey(content));
        }
    }
    return imported;
}
