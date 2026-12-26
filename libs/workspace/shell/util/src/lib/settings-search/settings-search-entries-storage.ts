import { SettingsSearchEntry } from './settings-search.types';

/** Storage section rows, in page order. */
export const STORAGE_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] =
    [
        {
            id: 'storage-usage',
            section: 'storage',
            labelKey: 'SETTINGS.NAV_STORAGE',
            descriptionKey: 'SETTINGS.STORAGE.SUBTITLE',
            keywords: [
                'storage',
                'disk',
                'space',
                'size',
                'usage',
                'cache',
                'compact',
                'vacuum',
                'database',
            ],
            requires: ['storage-usage'],
        },
    ];
