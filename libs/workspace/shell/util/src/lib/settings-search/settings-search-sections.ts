import { LAB_DEFINITIONS, labCapability } from '@iptvnator/shared/interfaces';
import {
    SettingsNavGroup,
    SettingsSectionDefinition,
} from './settings-search.types';

/** Settings navigation groups in display order. */
export const SETTINGS_NAV_GROUPS: readonly {
    readonly id: SettingsNavGroup;
    readonly labelKey: string;
}[] = [
    { id: 'app', labelKey: 'SETTINGS.NAV_GROUP_APP' },
    { id: 'library', labelKey: 'SETTINGS.NAV_GROUP_LIBRARY' },
    { id: 'devices', labelKey: 'SETTINGS.NAV_GROUP_DEVICES' },
    { id: 'labs', labelKey: 'SETTINGS.NAV_GROUP_LABS' },
    { id: 'data', labelKey: 'SETTINGS.NAV_DATA' },
];

/**
 * Settings section pages in navigation order. Single source for the settings
 * page navigation, the settings search index and the command palette.
 * Sections without a group (About) are pinned to the navigation footer.
 */
export const SETTINGS_SECTION_DEFINITIONS: readonly SettingsSectionDefinition[] =
    [
        {
            id: 'general',
            navLabelKey: 'SETTINGS.NAV_GENERAL',
            icon: 'tune',
            group: 'app',
        },
        {
            id: 'appearance',
            navLabelKey: 'SETTINGS.CARD_APPEARANCE',
            icon: 'palette',
            group: 'app',
        },
        {
            id: 'playback',
            navLabelKey: 'SETTINGS.NAV_PLAYBACK',
            icon: 'play_circle',
            group: 'app',
        },
        {
            id: 'proxy',
            navLabelKey: 'SETTINGS.NAV_PROXY',
            icon: 'vpn_lock',
            requires: ['desktop'],
            group: 'app',
        },
        {
            id: 'epg',
            navLabelKey: 'SETTINGS.NAV_EPG',
            icon: 'calendar_month',
            requires: ['epg-display'],
            group: 'app',
        },
        {
            id: 'dashboard',
            navLabelKey: 'SETTINGS.NAV_DASHBOARD',
            icon: 'dashboard',
            group: 'app',
        },
        {
            id: 'tmdb',
            navLabelKey: 'SETTINGS.NAV_TMDB',
            icon: 'movie',
            group: 'library',
        },
        {
            id: 'parental',
            navLabelKey: 'SETTINGS.NAV_PARENTAL',
            icon: 'family_restroom',
            group: 'library',
        },
        {
            id: 'android-device',
            navLabelKey: 'SETTINGS.ANDROID_DEVICE',
            icon: 'smartphone',
            requires: ['android-settings'],
            group: 'devices',
        },
        {
            id: 'remote-control',
            navLabelKey: 'SETTINGS.NAV_REMOTE',
            icon: 'smartphone',
            requires: ['remote-control'],
            group: 'devices',
        },
        {
            id: 'profiles',
            navLabelKey: 'SETTINGS.NAV_PROFILES',
            icon: 'group',
            requires: ['profiles'],
            group: 'devices',
        },
        {
            id: 'labs',
            navLabelKey: 'SETTINGS.NAV_LABS',
            icon: 'science',
            group: 'labs',
        },
        // A lab's own options page joins the navigation while it is on.
        ...LAB_DEFINITIONS.filter((lab) => !!lab.optionsSection).map(
            (lab): SettingsSectionDefinition => ({
                id: lab.optionsSection ?? lab.id,
                navLabelKey: lab.optionsNavLabelKey ?? lab.titleKey,
                icon: lab.icon,
                requires: [labCapability(lab.id)],
                group: 'labs',
            })
        ),
        {
            id: 'server',
            navLabelKey: 'SOURCE_SYNC.TITLE',
            icon: 'dns',
            group: 'data',
        },
        {
            id: 'storage',
            navLabelKey: 'SETTINGS.NAV_STORAGE',
            icon: 'pie_chart',
            requires: ['storage-usage'],
            group: 'data',
        },
        {
            id: 'backup',
            navLabelKey: 'SETTINGS.NAV_BACKUP',
            icon: 'backup',
            group: 'data',
        },
        { id: 'about', navLabelKey: 'SETTINGS.NAV_ABOUT', icon: 'info' },
    ];

export function meetsSettingsRequirements(
    requires: SettingsSectionDefinition['requires'],
    capabilities: Readonly<Record<string, boolean>>
): boolean {
    return (requires ?? []).every((requirement) => capabilities[requirement]);
}
