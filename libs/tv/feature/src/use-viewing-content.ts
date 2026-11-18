import { useMemo } from 'preact/hooks';
import { scopeViewingItems } from '@iptvnator/tv/data-access';
import type { UserData, Media, Catalog } from '@iptvnator/tv/util';

export function useViewingContent<
    T extends { home: Media[]; episodes: Media[]; catalog: Catalog },
>(content: T, data: UserData) {
    const home = useMemo(
        () => scopeViewingItems(content.home, data),
        [content.home, data]
    );
    const episodes = useMemo(
        () => scopeViewingItems(content.episodes, data),
        [content.episodes, data]
    );
    const catalog = useMemo(
        () => ({
            ...content.catalog,
            items: scopeViewingItems(content.catalog.items, data),
        }),
        [content.catalog, data]
    );
    return { ...content, home, episodes, catalog };
}
