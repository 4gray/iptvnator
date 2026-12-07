import { SettingsSearchEntry } from './settings-search.types';

/** Profiles, then Labs toggles and the pages of enabled experiments. */
export const PROFILES_LABS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
    {
        id: 'profiles-enabled',
        section: 'profiles',
        labelKey: 'SETTINGS.PROFILES.ENABLED',
        descriptionKey: 'SETTINGS.PROFILES.ENABLED_DESCRIPTION',
        keywords: ['profiles', 'household', 'family', 'kids', 'users'],
        requires: ['profiles'],
    },
    {
        id: 'profiles-start',
        section: 'profiles',
        labelKey: 'SETTINGS.PROFILES.START',
        descriptionKey: 'SETTINGS.PROFILES.START_DESCRIPTION',
        keywords: ['profiles', "who's watching", 'picker', 'startup', 'last'],
        requires: ['profiles'],
    },
    {
        id: 'labs-explore',
        section: 'labs',
        labelKey: 'SETTINGS.LABS.EXPLORE',
        descriptionKey: 'SETTINGS.LABS.EXPLORE_DESCRIPTION',
        keywords: ['labs', 'experimental', 'explore', 'graph', 'connections'],
    },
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
