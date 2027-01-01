import { SettingsSearchEntry } from './settings-search.types';

/** General rows about how the desktop app opens and is driven, in page order. */
export const DESKTOP_WINDOW_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
    {
        id: 'couch-mode',
        section: 'general',
        labelKey: 'SETTINGS.COUCH_MODE',
        descriptionKey: 'SETTINGS.COUCH_MODE_DESCRIPTION',
        keywords: ['remote control', 'tv', 'arrows', 'htpc', 'big picture'],
        requires: ['couch-mode'],
    },
    {
        id: 'couch-channel-offset',
        section: 'general',
        labelKey: 'SETTINGS.COUCH_CHANNEL_OFFSET',
        descriptionKey: 'SETTINGS.COUCH_CHANNEL_OFFSET_DESCRIPTION',
        keywords: ['remote control', 'channel number', 'digits'],
        requires: ['couch-mode'],
    },
    {
        id: 'couch-resume',
        section: 'general',
        labelKey: 'SETTINGS.COUCH_RESUME',
        descriptionKey: 'SETTINGS.COUCH_RESUME_DESCRIPTION',
        keywords: ['remote control', 'resume', 'last channel', 'startup'],
        requires: ['couch-mode'],
    },
    {
        id: 'startup-window-mode',
        section: 'general',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE',
        descriptionKey: 'SETTINGS.STARTUP_WINDOW_MODE_DESCRIPTION',
        keywords: ['startup', 'window', 'fullscreen', 'maximized'],
        requires: ['startup-window-mode'],
    },
];
