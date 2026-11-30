import { useMemo } from 'preact/hooks';
import {
    scopeFavoriteSelection,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import type { UserData, Media, Catalog } from '@iptvnator/tv/util';

export function useViewingContent<
    T extends { home: Media[]; episodes: Media[]; catalog: Catalog },
>(content: T, data: UserData) {
    const selections = (items: Media[]) =>
        items.map((item) =>
            item.kind === 'episode' ? item : scopeFavoriteSelection(item, data)
        );
    const home = useMemo(
        () => scopeViewingItems(selections(content.home), data),
        [content.home, data]
    );
    const episodes = useMemo(
        () => scopeViewingItems(content.episodes, data),
        [content.episodes, data]
    );
    const catalog = useMemo(
        () => ({
            ...content.catalog,
            items: scopeViewingItems(selections(content.catalog.items), data),
        }),
        [content.catalog, data]
    );
    return { ...content, home, episodes, catalog };
}
