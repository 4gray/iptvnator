import {
    CollectionScopeSetting,
    CoverSize,
    EpgViewMode,
    labCapabilities,
    StartupBehavior,
    Theme,
    THEME_ACCENTS,
    THEME_PRESETS,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import {
    meetsSettingsRequirements,
    SETTINGS_SECTION_DEFINITIONS,
} from '@iptvnator/workspace/shell/util/settings-search';
import {
    CoverSizeOption,
    EpgViewModeOption,
    SettingsPlayerOption,
    SettingsSection,
    StartupBehaviorOption,
    StartupWindowModeOption,
    ThemeAccentOption,
    ThemeOption,
    UpdateChannelOption,
} from './settings.models';

export const SETTINGS_THEME_OPTIONS: ThemeOption[] = [
    ...THEME_PRESETS.map((preset) => ({
        value: preset.value,
        presetId: preset.id,
        labelKey: `THEMES.${preset.value}`,
    })),
    {
        value: Theme.SystemTheme,
        labelKey: 'THEMES.SYSTEM_THEME',
    },
];

export const SETTINGS_THEME_ACCENT_OPTIONS: ThemeAccentOption[] = [
    { value: null, labelKey: 'THEMES.ACCENT_THEME' },
    ...THEME_ACCENTS.map((accent) => ({
        value: accent.id,
        labelKey: `THEMES.ACCENT_${accent.id.toUpperCase()}`,
    })),
];

export const SETTINGS_COVER_SIZE_OPTIONS: CoverSizeOption[] = [
    {
        value: 'small' satisfies CoverSize,
        icon: 'view_module',
        labelKey: 'SETTINGS.COVER_SIZE_SMALL',
    },
    {
        value: 'medium' satisfies CoverSize,
        icon: 'view_comfy',
        labelKey: 'SETTINGS.COVER_SIZE_MEDIUM',
    },
    {
        value: 'large' satisfies CoverSize,
        icon: 'view_quilt',
        labelKey: 'SETTINGS.COVER_SIZE_LARGE',
    },
];

export const SETTINGS_EPG_VIEW_MODE_OPTIONS: EpgViewModeOption[] = [
    {
        value: 'timeline' satisfies EpgViewMode,
        icon: 'view_timeline',
        labelKey: 'SETTINGS.EPG_VIEW_MODE_TIMELINE',
    },
    {
        value: 'list' satisfies EpgViewMode,
        icon: 'view_list',
        labelKey: 'SETTINGS.EPG_VIEW_MODE_LIST',
    },
];

export const SETTINGS_COLLECTION_SCOPE_OPTIONS: readonly {
    value: CollectionScopeSetting;
    labelKey: string;
}[] = [
    { value: 'switch', labelKey: 'SETTINGS.COLLECTION_SCOPE_SWITCH' },
    { value: 'all', labelKey: 'SETTINGS.COLLECTION_SCOPE_ALL' },
];

export const SETTINGS_STARTUP_BEHAVIOR_OPTIONS: StartupBehaviorOption[] = [
    {
        value: StartupBehavior.FirstView,
        labelKey: 'SETTINGS.STARTUP_BEHAVIOR_FIRST_VIEW',
    },
    {
        value: StartupBehavior.RestoreLastView,
        labelKey: 'SETTINGS.STARTUP_BEHAVIOR_RESTORE_LAST_VIEW',
    },
];

export const SETTINGS_STARTUP_WINDOW_MODE_OPTIONS: StartupWindowModeOption[] = [
    {
        value: 'normal',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE_NORMAL',
    },
    {
        value: 'maximized',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE_MAXIMIZED',
    },
    {
        value: 'fullscreen',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE_FULLSCREEN',
    },
];

export const SETTINGS_UPDATE_CHANNEL_OPTIONS: UpdateChannelOption[] = [
    {
        value: 'stable',
        labelKey: 'SETTINGS.APP_UPDATE_CHANNEL_STABLE',
    },
    {
        value: 'nightly',
        labelKey: 'SETTINGS.APP_UPDATE_CHANNEL_NIGHTLY',
    },
];

const SETTINGS_OS_PLAYER_OPTIONS: SettingsPlayerOption[] = [
    {
        id: VideoPlayer.MPV,
        labelKey: 'SETTINGS.PLAYER_MPV',
    },
    {
        id: VideoPlayer.VLC,
        labelKey: 'SETTINGS.PLAYER_VLC',
    },
];

const SETTINGS_EMBEDDED_PLAYER_OPTIONS: SettingsPlayerOption[] = [
    {
        id: VideoPlayer.Html5Player,
        labelKey: 'SETTINGS.PLAYER_HTML5',
    },
    {
        id: VideoPlayer.VideoJs,
        labelKey: 'SETTINGS.PLAYER_VIDEOJS',
    },
    {
        id: VideoPlayer.ArtPlayer,
        labelKey: 'SETTINGS.PLAYER_ARTPLAYER',
    },
];

export interface SettingsPlayerAvailability {
    supportsEmbeddedMpv: boolean;
    supportsManagedExternalPlayers: boolean;
}

/**
 * Built-in web players are always offered; the OS-backed ones only show up
 * when the current runtime can actually launch them.
 */
export function buildSettingsPlayerOptions({
    supportsEmbeddedMpv,
    supportsManagedExternalPlayers,
}: SettingsPlayerAvailability): SettingsPlayerOption[] {
    return [
        ...SETTINGS_EMBEDDED_PLAYER_OPTIONS,
        ...(supportsEmbeddedMpv
            ? [
                  {
                      id: VideoPlayer.EmbeddedMpv,
                      labelKey: 'SETTINGS.PLAYER_EMBEDDED_MPV',
                  },
              ]
            : []),
        ...(supportsManagedExternalPlayers ? SETTINGS_OS_PLAYER_OPTIONS : []),
    ];
}

export interface SettingsSectionVisibility {
    /** The EPG page renders: its display settings at least. */
    supportsEpg: boolean;
    supportsRemoteControl: boolean;
    supportsServerStorage: boolean;
    supportsAndroidSettings?: boolean;
    /** The connected server supports profiles (on or off). */
    supportsProfiles?: boolean;
    /** Stored Settings → Labs: an enabled lab's options page joins the nav. */
    labs?: unknown;
    /** The desktop bridge measures disk usage. */
    supportsStorageUsage?: boolean;
    /** Running in the Electron desktop shell (gates desktop-only sections). */
    supportsDesktop?: boolean;
}

export function buildSettingsSectionNavItems({
    supportsEpg,
    supportsRemoteControl,
    supportsServerStorage,
    supportsAndroidSettings = false,
    supportsProfiles = false,
    labs,
    supportsStorageUsage = false,
    supportsDesktop = false,
}: SettingsSectionVisibility): SettingsSection[] {
    const capabilities = {
        'epg-display': supportsEpg,
        'remote-control': supportsRemoteControl,
        'server-storage': supportsServerStorage,
        'android-settings': supportsAndroidSettings,
        profiles: supportsProfiles,
        ...labCapabilities(labs),
        'storage-usage': supportsStorageUsage,
        desktop: supportsDesktop,
    };
    return SETTINGS_SECTION_DEFINITIONS.map((section) => ({
        id: section.id,
        label: section.navLabelKey,
        icon: section.icon,
        visible: meetsSettingsRequirements(section.requires, capabilities),
        ...(section.group ? { group: section.group } : {}),
    }));
}
