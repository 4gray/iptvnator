import { DESKTOP_WINDOW_SEARCH_ENTRIES } from './settings-search-entries-desktop';
import { ABOUT_SETTINGS_SEARCH_ENTRIES } from './settings-search-entries-about';
import { EPG_SETTINGS_SEARCH_ENTRIES } from './settings-search-entries-epg';
import { PROFILES_SETTINGS_SEARCH_ENTRIES } from './settings-search-entries-profiles';
import { LABS_SETTINGS_SEARCH_ENTRIES } from './settings-search-entries-labs';
import { PLAYBACK_SETTINGS_SEARCH_ENTRIES } from './settings-search-entries-playback';
import { STORAGE_SETTINGS_SEARCH_ENTRIES } from './settings-search-entries-storage';
import { SettingsSearchEntry } from './settings-search.types';

const DASHBOARD_KEYWORDS = ['dashboard', 'home', 'rail', 'row'];
const SERVER_KEYWORDS = ['server', 'self-hosted', 'nas', 'sync', 'docker'];

function dashboardRail(
    id: string,
    key: string,
    keywords: readonly string[]
): SettingsSearchEntry {
    return {
        id: `dashboard-rail-${id}`,
        section: 'dashboard',
        labelKey: `SETTINGS.DASHBOARD_RAIL_${key}`,
        descriptionKey: `SETTINGS.DASHBOARD_RAIL_${key}_DESCRIPTION`,
        keywords: [...DASHBOARD_KEYWORDS, ...keywords],
        fallbackId: 'show-dashboard',
    };
}

/**
 * Every searchable settings row, in page order (section order, then row
 * order). Ties in search ranking keep this order, so results read like the
 * settings page itself. A unit test in the web app checks this list against
 * the `data-setting-id` anchors in the section templates.
 */
// One line keeps this file under the max-lines limit.
const EDITOR_THEME_NAMES =
    'catppuccin, tokyo night, dracula, nord, gruvbox, rose pine, monokai, everforest, kanagawa'.split(
        ', '
    );

export const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
    {
        id: 'language',
        section: 'general',
        labelKey: 'SETTINGS.LANGUAGE',
        descriptionKey: 'SETTINGS.LANGUAGE_DESCRIPTION',
        keywords: ['language', 'locale', 'translation'],
    },
    {
        id: 'startup-behavior',
        section: 'general',
        labelKey: 'SETTINGS.STARTUP_BEHAVIOR',
        descriptionKey: 'SETTINGS.STARTUP_BEHAVIOR_DESCRIPTION',
        keywords: ['startup', 'launch', 'restore', 'last view'],
    },
    ...DESKTOP_WINDOW_SEARCH_ENTRIES,
    {
        id: 'hide-window-controls',
        section: 'general',
        labelKey: 'SETTINGS.HIDE_WINDOW_CONTROLS',
        descriptionKey: 'SETTINGS.HIDE_WINDOW_CONTROLS_DESCRIPTION',
        keywords: [
            'titlebar',
            'title bar',
            'window controls',
            'window buttons',
            'minimize',
            'maximize',
            'close',
            'menu',
            'tiling',
            'hyprland',
        ],
        requires: ['custom-window-controls'],
    },
    {
        id: 'strip-country-prefix',
        section: 'general',
        labelKey: 'SETTINGS.STRIP_COUNTRY_PREFIX',
        descriptionKey: 'SETTINGS.STRIP_COUNTRY_PREFIX_DESCRIPTION',
        keywords: ['channel name', 'country', 'prefix', 'tag'],
    },
    {
        id: 'collection-scope',
        section: 'general',
        labelKey: 'SETTINGS.COLLECTION_SCOPE',
        descriptionKey: 'SETTINGS.COLLECTION_SCOPE_DESCRIPTION',
        keywords: ['favorites', 'recent', 'history', 'watched', 'sources'],
    },
    {
        id: 'portal-connectivity-guard',
        section: 'general',
        labelKey: 'SETTINGS.PORTAL_CONNECTIVITY_GUARD',
        descriptionKey: 'SETTINGS.PORTAL_CONNECTIVITY_GUARD_DESCRIPTION',
        keywords: ['network', 'offline', 'connection', 'internet', 'vpn'],
        requires: ['portal-connectivity-guard'],
    },
    {
        id: 'keyboard-shortcuts',
        section: 'general',
        labelKey: 'SETTINGS.KEYBOARD_SHORTCUTS',
        descriptionKey: 'SETTINGS.KEYBOARD_SHORTCUTS_DESCRIPTION',
        keywords: ['keyboard', 'shortcuts', 'hotkeys', 'keys', 'help'],
    },
    {
        id: 'theme',
        section: 'appearance',
        labelKey: 'SETTINGS.THEME',
        descriptionKey: 'SETTINGS.THEME_DESCRIPTION',
        keywords: [
            'theme',
            'dark',
            'light',
            'cream',
            'mocha',
            'night owl',
            'black oled',
            'high contrast',
            ...EDITOR_THEME_NAMES,
            'accessibility',
            'appearance',
            'color',
            'system',
            'automatic',
        ],
    },
    {
        id: 'theme-accent',
        section: 'appearance',
        labelKey: 'SETTINGS.THEME_ACCENT',
        descriptionKey: 'SETTINGS.THEME_ACCENT_DESCRIPTION',
        keywords: ['accent', 'color', 'highlight', 'selection', 'theme'],
    },
    {
        id: 'cover-size',
        section: 'appearance',
        labelKey: 'SETTINGS.COVER_SIZE',
        descriptionKey: 'SETTINGS.COVER_SIZE_DESCRIPTION',
        keywords: ['poster', 'cover', 'grid', 'card', 'size'],
    },
    {
        id: 'cover-titles',
        section: 'appearance',
        labelKey: 'SETTINGS.COVER_TITLES',
        descriptionKey: 'SETTINGS.COVER_TITLES_DESCRIPTION',
        keywords: ['poster', 'cover', 'title', 'caption'],
    },
    {
        id: 'android-external-player',
        section: 'playback',
        labelKey: 'SETTINGS.ANDROID_EXTERNAL_PLAYER',
        keywords: ['android', 'external player', 'vlc', 'playback'],
        requires: ['android-settings'],
    },
    ...PLAYBACK_SETTINGS_SEARCH_ENTRIES,
    {
        id: 'proxy-mode',
        section: 'proxy',
        labelKey: 'SETTINGS.PROXY_MODE',
        descriptionKey: 'SETTINGS.PROXY_MODE_DESCRIPTION',
        keywords: ['proxy', 'vpn', 'socks', 'socks5', 'http proxy', 'network'],
        requires: ['desktop'],
    },
    {
        id: 'proxy-url',
        section: 'proxy',
        labelKey: 'SETTINGS.PROXY_URL',
        descriptionKey: 'SETTINGS.PROXY_URL_HINT',
        keywords: ['proxy', 'socks5', 'host', 'port'],
        requires: ['desktop'],
        fallbackId: 'proxy-mode',
    },
    {
        id: 'proxy-username',
        section: 'proxy',
        labelKey: 'SETTINGS.PROXY_USERNAME',
        keywords: ['proxy', 'login', 'credentials'],
        requires: ['desktop'],
        fallbackId: 'proxy-mode',
    },
    {
        id: 'proxy-password',
        section: 'proxy',
        labelKey: 'SETTINGS.PROXY_PASSWORD',
        descriptionKey: 'SETTINGS.PROXY_PASSWORD_HINT',
        keywords: ['proxy', 'login', 'credentials'],
        requires: ['desktop'],
        fallbackId: 'proxy-mode',
    },
    {
        id: 'proxy-bypass',
        section: 'proxy',
        labelKey: 'SETTINGS.PROXY_BYPASS',
        descriptionKey: 'SETTINGS.PROXY_BYPASS_HINT',
        keywords: ['proxy', 'no_proxy', 'exceptions', 'direct'],
        requires: ['desktop'],
        fallbackId: 'proxy-mode',
    },
    ...EPG_SETTINGS_SEARCH_ENTRIES,
    {
        id: 'show-dashboard',
        section: 'dashboard',
        labelKey: 'SETTINGS.SHOW_DASHBOARD',
        descriptionKey: 'SETTINGS.SHOW_DASHBOARD_DESCRIPTION',
        keywords: ['dashboard', 'home', 'start page'],
    },
    {
        id: 'dashboard-hero',
        section: 'dashboard',
        labelKey: 'SETTINGS.DASHBOARD_HERO',
        descriptionKey: 'SETTINGS.DASHBOARD_HERO_DESCRIPTION',
        keywords: [...DASHBOARD_KEYWORDS, 'banner', 'featured'],
        fallbackId: 'show-dashboard',
    },
    dashboardRail('continue-watching', 'CONTINUE', ['resume', 'progress']),
    dashboardRail('live-favorites', 'LIVE_FAVORITES', ['favorites', 'live']),
    dashboardRail('recent-live', 'RECENT_LIVE', ['recent', 'live']),
    dashboardRail('favorite-vod', 'FAVORITE_VOD', ['favorites', 'movies']),
    dashboardRail('sources', 'SOURCES', ['playlists', 'sources']),
    dashboardRail('xtream-added', 'XTREAM_ADDED', ['xtream', 'new']),
    dashboardRail('tmdb-trending', 'TMDB_TRENDING', ['tmdb', 'trending']),
    dashboardRail('tmdb-recommendations', 'TMDB_RECOMMENDATIONS', [
        'tmdb',
        'recommendations',
    ]),
    {
        id: 'remote-control',
        section: 'remote-control',
        labelKey: 'SETTINGS.REMOTE_CONTROL',
        descriptionKey: 'SETTINGS.REMOTE_CONTROL_DESCRIPTION',
        keywords: ['remote', 'phone', 'mobile', 'companion'],
        requires: ['remote-control'],
    },
    {
        id: 'remote-control-port',
        section: 'remote-control',
        labelKey: 'SETTINGS.REMOTE_CONTROL_PORT',
        descriptionKey: 'SETTINGS.REMOTE_CONTROL_PORT_DESCRIPTION',
        keywords: ['remote', 'port', 'network'],
        requires: ['remote-control'],
        fallbackId: 'remote-control',
    },
    {
        id: 'remote-control-url',
        section: 'remote-control',
        labelKey: 'SETTINGS.REMOTE_CONTROL_URL',
        descriptionKey: 'SETTINGS.REMOTE_CONTROL_URL_DESCRIPTION',
        keywords: ['remote', 'qr code', 'address', 'ip'],
        requires: ['remote-control'],
        fallbackId: 'remote-control',
    },
    {
        id: 'tmdb-enable',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_ENABLE',
        descriptionKey: 'SETTINGS.TMDB_ENABLE_DESCRIPTION',
        keywords: ['tmdb', 'themoviedb', 'metadata', 'posters', 'ratings'],
    },
    {
        id: 'tmdb-key-transfer',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_TRANSFER.ACTION',
        descriptionKey: 'SETTINGS.TMDB_TRANSFER.DESCRIPTION',
        keywords: ['pairing', 'copy', 'device', 'api key'],
    },
    {
        id: 'tmdb-api-key',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_API_KEY',
        descriptionKey: 'SETTINGS.TMDB_API_KEY_DESCRIPTION',
        keywords: ['tmdb', 'api key', 'token'],
        fallbackId: 'tmdb-enable',
    },
    {
        id: 'tmdb-m3u-vod-details',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_M3U_VOD_DETAILS',
        descriptionKey: 'SETTINGS.TMDB_M3U_VOD_DETAILS_DESCRIPTION',
        keywords: ['tmdb', 'm3u', 'movies', 'details'],
        fallbackId: 'tmdb-enable',
    },
    {
        id: 'age-rating-country',
        section: 'tmdb',
        labelKey: 'SETTINGS.AGE_RATING_COUNTRY_LABEL',
        descriptionKey: 'SETTINGS.AGE_RATING_COUNTRY_DESCRIPTION',
        keywords: [
            'age',
            'rating',
            'classification',
            'country',
            'parental',
            'FSK',
            'MPAA',
        ],
    },
    {
        id: 'tmdb-cache',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_CACHE',
        descriptionKey: 'SETTINGS.TMDB_CACHE_DESCRIPTION',
        keywords: ['tmdb', 'cache', 'clear', 'storage'],
    },
    {
        id: 'parental-lock-enable',
        section: 'parental',
        labelKey: 'SETTINGS.PARENTAL_LOCK.ENABLE',
        descriptionKey: 'SETTINGS.PARENTAL_LOCK.ENABLE_DESCRIPTION',
        keywords: ['parental', 'lock', 'pin', 'kids', 'children', 'adult'],
    },
    {
        id: 'parental-lock-status',
        section: 'parental',
        labelKey: 'SETTINGS.PARENTAL_LOCK.STATUS',
        keywords: ['parental', 'lock now', 'unlock'],
        fallbackId: 'parental-lock-enable',
    },
    {
        id: 'parental-lock-relock',
        section: 'parental',
        labelKey: 'SETTINGS.PARENTAL_LOCK.RELOCK',
        descriptionKey: 'SETTINGS.PARENTAL_LOCK.RELOCK_DESCRIPTION',
        keywords: ['parental', 'idle', 'timeout', 'relock'],
        fallbackId: 'parental-lock-enable',
    },
    {
        id: 'parental-lock-change-pin',
        section: 'parental',
        labelKey: 'SETTINGS.PARENTAL_LOCK.CHANGE_PIN',
        descriptionKey: 'SETTINGS.PARENTAL_LOCK.CHANGE_PIN_DESCRIPTION',
        keywords: ['parental', 'pin', 'password'],
        fallbackId: 'parental-lock-enable',
    },
    {
        id: 'parental-lock-how-to',
        section: 'parental',
        labelKey: 'SETTINGS.PARENTAL_LOCK.HOW_TO_LOCK',
        descriptionKey: 'SETTINGS.PARENTAL_LOCK.HOW_TO_LOCK_DESCRIPTION',
        keywords: ['parental', 'lock categories', 'groups', 'right-click'],
        fallbackId: 'parental-lock-enable',
    },
    {
        id: 'android-device-advanced',
        section: 'android-device',
        labelKey: 'SETTINGS.ANDROID_DEVICE_ADVANCED',
        descriptionKey: 'SETTINGS.ANDROID_DEVICE_ADVANCED_DESCRIPTION',
        keywords: ['android', 'layout', 'diagnostics', 'debugging', 'reset'],
        requires: ['android-settings'],
    },
    ...STORAGE_SETTINGS_SEARCH_ENTRIES,
    {
        id: 'import-export-data',
        section: 'backup',
        labelKey: 'SETTINGS.IMPORT_EXPORT_DATA',
        descriptionKey: 'SETTINGS.IMPORT_EXPORT_DATA_DESCRIPTION',
        keywords: ['backup', 'restore', 'import', 'export', 'migrate'],
    },
    ...PROFILES_SETTINGS_SEARCH_ENTRIES,
    ...LABS_SETTINGS_SEARCH_ENTRIES,
    {
        id: 'source-server',
        section: 'server',
        labelKey: 'SOURCE_SYNC.TITLE',
        descriptionKey: 'SOURCE_SYNC.DESCRIPTION',
        keywords: [...SERVER_KEYWORDS, 'NAS', 'sync', 'sources'],
    },
    {
        id: 'remove-all-playlists',
        section: 'backup',
        labelKey: 'SETTINGS.REMOVE_ALL',
        descriptionKey: 'SETTINGS.REMOVE_ALL_DESCRIPTION',
        keywords: ['reset', 'delete', 'remove', 'wipe', 'playlists'],
    },
    ...ABOUT_SETTINGS_SEARCH_ENTRIES,
];
