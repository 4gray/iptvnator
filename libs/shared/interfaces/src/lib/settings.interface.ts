import type { AppUpdateChannel } from './app-update-channel.util';
import type { LabsSettings } from './labs-settings';
import type { OnlineSkipLookupConsent } from './skip-segment-online.util';
import { Language } from './language.enum';
import { StreamFormat } from './stream-format.enum';
import { ThemeAccent } from './theme-accent';
import { Theme } from './theme.enum';
import { TmdbSettings } from './tmdb.interface';

/**
 * Contains all types of supported video players
 */
export enum VideoPlayer {
    VideoJs = 'videojs',
    Html5Player = 'html5',
    EmbeddedMpv = 'embedded-mpv',
    MPV = 'mpv',
    VLC = 'vlc',
    ArtPlayer = 'artplayer',
}

/**
 * Whether a failed stream on this player reaches the app at all.
 *
 * Only the built-in web players raise a playback diagnostic: Embedded MPV has
 * its diagnostics suppressed, and MPV/VLC play outside the app entirely. On
 * those, anything keyed off a playback failure — VOD auto-failover above all —
 * can never fire, so offering the control there promises a feature that does
 * nothing.
 */
export function reportsPlaybackFailures(
    player: VideoPlayer | null | undefined
): boolean {
    return (
        player === VideoPlayer.VideoJs ||
        player === VideoPlayer.Html5Player ||
        player === VideoPlayer.ArtPlayer
    );
}

export type CollectionScopeSetting = 'all' | 'switch';

export enum StartupBehavior {
    FirstView = 'first-view',
    RestoreLastView = 'restore-last-view',
}

/**
 * How the desktop window is presented when the app launches. Electron only.
 *
 * Persisted like every other setting in the renderer and mirrored into the
 * main-process config file by the `SETTINGS_UPDATE` handler, because the
 * window is created before the renderer exists — so a change applies on the
 * next launch. `--fullscreen` on the command line forces `'fullscreen'` for
 * that launch only, and F11 toggles fullscreen at any time.
 */
export type StartupWindowMode = 'normal' | 'maximized' | 'fullscreen';

const STARTUP_WINDOW_MODES: readonly StartupWindowMode[] = [
    'normal',
    'maximized',
    'fullscreen',
];

/**
 * Collapses anything that is not a known mode to `'normal'`. Shared by the
 * renderer form and the main-process mirror so junk never reaches the
 * config file or the window options.
 */
export function normalizeStartupWindowMode(value: unknown): StartupWindowMode {
    return STARTUP_WINDOW_MODES.includes(value as StartupWindowMode)
        ? (value as StartupWindowMode)
        : 'normal';
}

export type CoverSize = 'small' | 'medium' | 'large';

/** Rendering of the live EPG panel under the player. */
export type EpgViewMode = 'timeline' | 'list';

export interface DashboardRailsSettings {
    hero: boolean;
    continueWatching: boolean;
    liveFavorites: boolean;
    recentlyWatchedLive: boolean;
    favoriteMoviesAndSeries: boolean;
    recentSources: boolean;
    xtreamRecentlyAdded: boolean;
    /** TMDB "Trending this week" rail (needs the TMDB opt-in; Electron) */
    tmdbTrending: boolean;
    /**
     * TMDB "Because you watched" rail seeded from recently watched
     * movies/series (needs the TMDB opt-in; Electron)
     */
    tmdbRecommendations: boolean;
}

export const DEFAULT_DASHBOARD_RAILS_SETTINGS: DashboardRailsSettings = {
    hero: true,
    continueWatching: true,
    liveFavorites: true,
    recentlyWatchedLive: true,
    favoriteMoviesAndSeries: true,
    recentSources: true,
    xtreamRecentlyAdded: true,
    tmdbTrending: true,
    tmdbRecommendations: true,
};

export type DashboardRailsSettingsInput = Partial<
    Record<keyof DashboardRailsSettings, boolean | null | undefined>
>;

export function normalizeDashboardRailsSettings(
    settings?: DashboardRailsSettingsInput | null
): DashboardRailsSettings {
    const normalized = { ...DEFAULT_DASHBOARD_RAILS_SETTINGS };

    if (!settings) {
        return normalized;
    }

    const keys = Object.keys(
        DEFAULT_DASHBOARD_RAILS_SETTINGS
    ) as (keyof DashboardRailsSettings)[];
    for (const key of keys) {
        if (typeof settings[key] === 'boolean') {
            normalized[key] = settings[key];
        }
    }

    return normalized;
}

/**
 * Describes all available settings options of the application
 */
export interface Settings {
    player: VideoPlayer;
    /**
     * Use IPTVnator's shared controls in HTML5, Video.js, and ArtPlayer.
     * Default ON: a missing value means the user never chose, and gets the
     * shared controls; only an explicit false keeps the legacy vendor chrome.
     */
    webPlayerSharedControls?: boolean;
    /** Keep playing in a small window when leaving the page. On by default. */
    miniPlayerEnabled?: boolean;
    /**
     * Fill the empty space around the inline VOD/series player with a blurred,
     * dimmed copy of the poster (YouTube "Ambient mode" style) instead of plain
     * black bars. Off by default; only affects the built-in web players.
     */
    playerAmbientMode?: boolean;
    /**
     * Play a title's trailer, muted, behind the movie or series details a
     * few seconds after the page opens. Off by default.
     */
    detailTrailerBackdrop?: boolean;
    /** Automatically play the next Xtream or Stalker episode inline. Default on. */
    seriesAutoplay?: boolean;
    /**
     * Dock the inline series player to the left and show an "Up Next"
     * episode rail in the leftover stage column on wide windows. On by
     * default (the rail only appears when there is genuinely unused space);
     * missing values mean enabled. Only affects the built-in web players.
     */
    playerUpNextRail?: boolean;
    /**
     * Show the "Up next" card in the shared player controls shortly before a
     * series episode ends. On by default; missing values mean enabled.
     */
    playerUpNextCard?: boolean;
    /**
     * Show the "Skip intro" / "Skip recap" button in the shared player
     * controls while an episode's opening titles or recap play. The times
     * come from the file's own chapters (Embedded MPV) or, with
     * `playerSkipIntroOnline`, from an online lookup. On by default;
     * missing values mean enabled.
     */
    playerSkipIntro?: boolean;
    /**
     * Jump past the intro / recap automatically, once per episode, and offer
     * "Undo" instead of the button. Off by default; only applies while
     * `playerSkipIntro` is on.
     */
    playerAutoSkipIntro?: boolean;
    /**
     * Whether intro and recap times of a series episode may be looked up at
     * TheIntroDB when the file has no chapters. The request names the
     * series, season and episode being watched, so nothing is sent until
     * the viewer agrees: `ask` (the default, also for missing values) makes
     * the player ask once, `on` / `off` hold the answer.
     */
    playerSkipIntroOnline?: OnlineSkipLookupConsent;
    /**
     * Preferred audio language as an ISO 639-1 code; '' or missing means
     * none. When a stream offers an audio track in it, the shared player
     * controls select that track.
     */
    playerAudioLanguage?: string;
    /**
     * Preferred subtitle language as an ISO 639-1 code; '' or missing means
     * none. A video that has subtitles in it opens with them on, whatever
     * `showCaptions` says. Not applied to live streams.
     */
    playerSubtitleLanguage?: string;
    /**
     * A track picked in the player updates the two languages above, and
     * turning subtitles off clears the subtitle language. On by default;
     * missing values mean enabled.
     */
    playerRememberTrackLanguage?: boolean;
    /**
     * Slide the live channel list over the video in fullscreen — resting the
     * mouse on the left edge, tapping that edge on touch, or pressing `C` —
     * so a channel can be switched without leaving fullscreen. On by
     * default; missing values mean enabled. Applies to the shared player
     * controls (HTML5, Video.js, ArtPlayer, Embedded MPV frame-copy).
     */
    fullscreenChannelPanel?: boolean;
    /**
     * When a movie fails to play and the same film exists in another imported
     * playlist, switch to it automatically instead of showing the error.
     *
     * Off by default and deliberately opt-in: another source can carry a
     * different dub or cut, so switching is never silent — the toast always
     * announces it and offers an undo. Each source is tried at most once per
     * session, so this cannot loop.
     */
    vodAutoFailover?: boolean;
    /**
     * Present M3U entries recognized as movie files (by URL shape) in the
     * VOD detail view with TMDB metadata instead of the EPG zone. On by
     * default; missing values mean enabled. Only takes effect while TMDB
     * enrichment itself is enabled — without it there is no metadata to
     * show, so recognition never runs.
     */
    m3uVodDetails?: boolean;
    /** Global programme guide opt-out; missing means enabled. */
    epgEnabled?: boolean;
    epgUrl: string[];
    streamFormat: StreamFormat;
    openStreamOnDoubleClick: boolean;
    language: Language;
    showCaptions: boolean;
    showDashboard: boolean;
    startupBehavior: StartupBehavior;
    /**
     * Desktop window presentation at launch: normal (last size), maximized,
     * or fullscreen. Electron only and applied on the next launch; a missing
     * value means `'normal'`. F11 leaves or re-enters fullscreen.
     */
    startupWindowMode?: StartupWindowMode;
    /**
     * Hide the custom renderer-drawn title bar controls (menu, minimize,
     * maximize, close) on Windows and Linux. Useful on tiling window managers
     * such as Hyprland, Sway, or i3. Missing means `false`.
     */
    hideWindowControls?: boolean;
    /**
     * Desktop update channel: `stable` (tagged releases) or `nightly`
     * (prereleases published from every master merge). Electron only;
     * a missing value means `stable`. Mirrored into the main-process config
     * on Save so the startup update check already uses it. Forward-only:
     * switching back to stable keeps the installed nightly until a newer
     * stable release exists.
     */
    updateChannel?: AppUpdateChannel;
    /**
     * Desktop: look for a new release once at launch. Electron only; a
     * missing value means `true`. Mirrored into the main-process config on
     * Save because the startup check runs before any renderer exists. The
     * manual check in Settings → About keeps working when this is off.
     */
    checkForUpdatesOnStartup?: boolean;
    /** Show the desktop footer bar for external playback status */
    showExternalPlaybackBar?: boolean;
    /** Strip country/group prefixes like "US | " or "UK - " from channel names */
    stripCountryPrefix?: boolean;
    theme: Theme;
    /**
     * Accent colour laid over the theme (`THEME_ACCENTS` id). A missing or
     * `null` value keeps the theme's own selection colour.
     */
    themeAccent?: ThemeAccent | null;
    /**
     * Presets "System" shows while the device is light or dark. Missing or
     * of the wrong mode, they fall back to the original Light and Dark.
     */
    systemLightTheme?: Theme;
    systemDarkTheme?: Theme;
    mpvPlayerPath: string;
    /**
     * Extra MPV CLI arguments entered one argument per line. Applied only when
     * starting a new external MPV process.
     */
    mpvPlayerArguments: string;
    mpvReuseInstance: boolean;
    vlcPlayerPath: string;
    /**
     * Extra VLC CLI arguments entered one argument per line. Applied only when
     * starting a new external VLC process.
     */
    vlcPlayerArguments: string;
    vlcReuseInstance: boolean;
    remoteControl: boolean;
    remoteControlPort: number;
    /**
     * Desktop couch mode: navigation with a TV remote's arrows, OK and Back.
     * Switching it on applies at once, switching it off at the next start.
     */
    couchMode?: boolean;
    /**
     * Couch mode: typed channel number = position in the live list + offset.
     * -1 when the list starts with an entry that is not channel 1.
     */
    couchChannelOffset?: number;
    /** Couch mode: play the last live channel again at start. On by default. */
    couchResumeLastChannel?: boolean;
    /** Custom download folder path (uses system Downloads folder if not set) */
    downloadFolder?: string;
    /** Custom live recording folder path (uses system Downloads folder if not set) */
    recordingFolder?: string;
    /**
     * Embedded MPV compatibility mode: keep the native-view engine instead
     * of frame-copy, the default wherever its runtime is usable (macOS Apple
     * Silicon, Windows, Linux x64). Applied on the next app start —
     * frame-copy relaxes the window sandbox for its preload frame pump,
     * which is fixed at window creation.
     */
    embeddedMpvNativeView?: boolean;
    /**
     * Extra libmpv options for the embedded engine, one `key=value` per line
     * (no leading `--`), applied on every engine after the built-in options
     * and the network defaults, so a line here overrides them. Keys the
     * embed depends on (`EMBEDDED_MPV_FORBIDDEN_OPTION_KEYS`) are refused by
     * the form and skipped at session creation. Mirrored into the
     * main-process config like `embeddedMpvNativeView`; a change applies to
     * the next embedded session.
     */
    embeddedMpvExtraOptions?: string;
    /**
     * Frame-copy engine: always render at the viewport's (screen) size.
     * Off by default: while no subtitle track is selected, the helper
     * renders at the video's own size and the canvas scales it up, which
     * saves most of the copy and upload energy on large windows. Mirrored
     * into the main-process config; applies to the next session.
     */
    embeddedMpvScreenResolution?: boolean;
    /**
     * Reload a dropped embedded MPV stream automatically (mpv error, or EOF
     * on a live stream) with capped backoff. Default on; only a stream that
     * already played is retried, so a dead URL stays on the manual Retry.
     * Captured per session, so a change applies to the next session.
     */
    embeddedMpvAutoReconnect?: boolean;
    /** Desktop Xtream/Stalker request cooldown. Default on; applies on Save. */
    portalConnectivityGuard?: boolean;
    /** Cover/poster sizing preset applied across grids and rails */
    coverSize?: CoverSize;
    /**
     * Titles under movie/series covers. Default on; only an explicit false
     * switches VOD, series, favorites and recent grids to a posters-only
     * wall whose title appears as an overlay on hover/focus. Live channel
     * grids, search results and the dashboard rails always keep their
     * labels: logos are often missing, a search answers by name, and rails
     * carry meta rows the overlay cannot hold.
     */
    showCoverTitles?: boolean;
    /**
     * Xtream movie grids: one card for the versions (HD, 4K, a second upload)
     * of a film. Off by default. Desktop only, where the movie page offers
     * the versions behind the card.
     */
    groupMovieVersions?: boolean;
    /**
     * Dashboard covers from watched live channels: once a day the built-in
     * web players keep one good frame of a channel being watched (small
     * WebP, local only, never synced or backed up) and the dashboard shows
     * it instead of the bare logo. A missing value means `true`.
     */
    channelFrameCovers?: boolean;
    /**
     * Favorites, Recently viewed and Watched: a "This source / All sources"
     * switch in their header while a source is open (default), or always
     * every source. A link that names a scope, such as "See all", wins.
     */
    collectionScope?: CollectionScopeSetting;
    /** Live EPG panel layout: horizontal timeline (default) or vertical list */
    epgViewMode?: EpgViewMode;
    /**
     * Display-only correction, in whole minutes, for guides whose provider
     * labels programme times with the wrong timezone. Clamped to ±720 by
     * `normalizeEpgOffsetMinutes`; the two equivalent ways of applying it are
     * documented in `epg-display-offset.util.ts`. Shown wherever a guide
     * exists, XMLTV or a portal's own (`SettingsFormFacade.supportsEpgDisplay`),
     * like `epgViewMode`.
     */
    epgOffsetMinutes?: number;
    /** Per-rail dashboard visibility preferences. Missing keys default on. */
    dashboardRails?: DashboardRailsSettings;
    /**
     * When true, the locally-parsed XMLTV programs (loaded from `epgUrl`)
     * take precedence over the Xtream provider's EPG for live TV channels.
     * When false (default), the Xtream provider's EPG is preferred and
     * XMLTV is consulted only when the provider returns no programs.
     * Only meaningful for Xtream playlists in Electron.
     */
    preferUploadedEpgOverXtream?: boolean;
    /**
     * When true, a channel logo from the XMLTV guide (`<channel><icon>`)
     * replaces the logo the playlist or provider supplies. When false
     * (default), the guide's logo only fills channels that have none.
     * Applies to M3U playlists and Xtream live channels.
     */
    preferEpgChannelLogos?: boolean;
    /**
     * Legacy: the switch of web catch-up before it became the `webCatchUp`
     * lab. Only read once, by `labsWithLegacySwitches`.
     */
    webXtreamCatchUp?: boolean;
    /**
     * Legacy: the switch of the Stalker catalog copy before it became the
     * `stalkerCatalog` lab. Only read once, by `labsWithLegacySwitches`.
     */
    stalkerLocalCatalog?: boolean;
    /**
     * Exact EPG source URLs the user has allowed to resolve to private/LAN
     * network addresses. Kept source-scoped instead of disabling SSRF
     * protection globally.
     */
    trustedPrivateNetworkEpgUrls?: string[];
    /**
     * Lowercase hostnames whose invalid TLS certificates the user has chosen
     * to trust. This is host-scoped and does not disable TLS validation for
     * unrelated playlist or EPG hosts.
     */
    trustedInsecureTlsHosts?: string[];
    /**
     * Opt-in TMDB metadata enrichment for VOD/series detail views.
     * Disabled by default because enrichment sends content titles to TMDB.
     */
    tmdb?: TmdbSettings;
    /** ISO country for age classifications; auto follows the UI language. */
    ageRatingCountry?: string;
    /**
     * Parental lock: locked categories disappear from the whole app until
     * the PIN is entered. Off by default; may only be on while a PIN exists
     * (the hash lives outside `Settings`, see `parental-lock-pin.util.ts`).
     * Mirrored into the main-process config so the SQLite worker filters
     * before the renderer has announced its lock state.
     */
    parentalLockEnabled?: boolean;
    /**
     * Minutes without user interaction after which the app locks itself
     * again; `0` keeps it unlocked until the next restart. Active playback
     * counts as interaction. Default 15.
     */
    parentalLockRelockMinutes?: ParentalLockRelockMinutes;
    /**
     * Settings → Labs: experimental features, all off by default and
     * switched immediately (not through the staged settings form). See
     * `labs-settings.ts`.
     */
    labs?: LabsSettings;
}

export type ParentalLockRelockMinutes = 0 | 5 | 15 | 30 | 60;

export const PARENTAL_LOCK_RELOCK_MINUTES_OPTIONS: readonly ParentalLockRelockMinutes[] =
    [0, 5, 15, 30, 60];

export const DEFAULT_PARENTAL_LOCK_RELOCK_MINUTES: ParentalLockRelockMinutes = 15;

/** Collapses anything outside the offered choices to the default. */
export function normalizeParentalLockRelockMinutes(
    value: unknown
): ParentalLockRelockMinutes {
    return PARENTAL_LOCK_RELOCK_MINUTES_OPTIONS.includes(
        value as ParentalLockRelockMinutes
    )
        ? (value as ParentalLockRelockMinutes)
        : DEFAULT_PARENTAL_LOCK_RELOCK_MINUTES;
}
