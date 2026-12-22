import { LAB_DEFINITIONS } from '@iptvnator/shared/interfaces';
import { SettingsSearchEntry } from './settings-search.types';

/** Labs toggles and the pages of enabled experiments. */
export const LABS_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
    // One row per registered lab; the Labs page renders the same list.
    ...LAB_DEFINITIONS.map((lab): SettingsSearchEntry => ({
        id: `labs-${lab.id}`,
        section: 'labs',
        labelKey: lab.titleKey,
        descriptionKey: lab.descriptionKey,
        keywords: [
            'labs',
            'experimental',
            'requirements',
            lab.id,
            ...(lab.searchKeywords ?? []),
        ],
        ...(lab.runtime === 'web'
            ? { requires: ['web-version'] as const }
            : {}),
    })),
    {
        id: 'explore-max-links',
        section: 'explore',
        labelKey: 'SETTINGS.EXPLORE.MAX_LINKS',
        descriptionKey: 'SETTINGS.EXPLORE.MAX_LINKS_DESCRIPTION',
        keywords: ['explore', 'links', 'graph', 'map'],
        requires: ['lab-explore'],
    },
    {
        id: 'explore-available-only',
        section: 'explore',
        labelKey: 'SETTINGS.EXPLORE.AVAILABLE_ONLY',
        descriptionKey: 'SETTINGS.EXPLORE.AVAILABLE_ONLY_DESCRIPTION',
        keywords: ['explore', 'available', 'library', 'catalog'],
        requires: ['lab-explore'],
    },
];
