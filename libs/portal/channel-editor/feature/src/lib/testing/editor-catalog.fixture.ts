import { emptyChannelVisibility } from '@iptvnator/shared/interfaces';
import type {
    EditorCatalog,
    EditorChannel,
} from '../catalog/channel-editor-catalog.model';

export function editorChannel(
    key: string,
    category: string,
    fields: Partial<EditorChannel> = {}
): EditorChannel {
    return { key, name: `Synthetic ${key}`, category, isNew: false, ...fields };
}

/** Two visible categories and a hidden one. */
export function editorCatalog(
    fields: Partial<EditorCatalog> = {}
): EditorCatalog {
    return {
        sourceId: 'synthetic-source',
        sourceName: 'Synthetic source',
        categories: [
            { key: 'news', name: 'News', hidden: false },
            { key: 'sports', name: 'Sports', hidden: false },
            { key: 'kids', name: 'Kids', hidden: true },
        ],
        allCategoryKeys: ['news', 'sports', 'kids'],
        channels: [
            editorChannel('n1', 'news', { name: 'Alpha HD', guideId: 'a' }),
            editorChannel('n2', 'news', { name: 'Alpha SD', isNew: true }),
            editorChannel('n3', 'news', { name: 'Beta' }),
            editorChannel('s1', 'sports', { name: 'Gamma SD' }),
            editorChannel('s2', 'sports', { name: 'Delta' }),
            editorChannel('k1', 'kids', { name: 'Epsilon SD' }),
        ],
        visibility: emptyChannelVisibility(),
        toFavorite: () => null,
        guideMappingKey: () => null,
        setCategoriesHidden: async () => undefined,
        ...fields,
    };
}
