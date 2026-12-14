/**
 * Which settings page each top-level form control is edited on. The save
 * bar counts staged changes and the navigation marks their pages with it.
 */
export const SETTINGS_CONTROL_SECTIONS: Readonly<Record<string, string>> = {
    language: 'general',
    theme: 'appearance',
    themeAccent: 'appearance',
    systemLightTheme: 'appearance',
    systemDarkTheme: 'appearance',
    coverSize: 'appearance',
    showCoverTitles: 'appearance',
    groupMovieVersions: 'appearance',
    startupBehavior: 'general',
    startupWindowMode: 'general',
    hideWindowControls: 'general',
    stripCountryPrefix: 'general',
    collectionScope: 'general',
    portalConnectivityGuard: 'general',
    couchMode: 'general',
    couchChannelOffset: 'general',
    couchResumeLastChannel: 'general',
    player: 'playback',
    streamFormat: 'playback',
    showCaptions: 'playback',
    webPlayerSharedControls: 'playback',
    miniPlayerEnabled: 'playback',
    playerAmbientMode: 'playback',
    playerUpNextRail: 'playback',
    seriesAutoplay: 'playback',
    playerUpNextCard: 'playback',
    playerSkipIntro: 'playback',
    playerAutoSkipIntro: 'playback',
    playerSkipIntroOnline: 'playback',
    playerAudioLanguage: 'playback',
    playerSubtitleLanguage: 'playback',
    playerRememberTrackLanguage: 'playback',
    detailTrailerBackdrop: 'playback',
    fullscreenChannelPanel: 'playback',
    vodAutoFailover: 'playback',
    openStreamOnDoubleClick: 'playback',
    showExternalPlaybackBar: 'playback',
    embeddedMpvNativeView: 'playback',
    embeddedMpvExtraOptions: 'playback',
    embeddedMpvScreenResolution: 'playback',
    embeddedMpvAutoReconnect: 'playback',
    recordingFolder: 'playback',
    mpvPlayerPath: 'playback',
    mpvPlayerArguments: 'playback',
    mpvReuseInstance: 'playback',
    vlcPlayerPath: 'playback',
    vlcPlayerArguments: 'playback',
    vlcReuseInstance: 'playback',
    epgEnabled: 'epg',
    epgUrl: 'epg',
    epgViewMode: 'epg',
    epgOffsetMinutes: 'epg',
    preferUploadedEpgOverXtream: 'epg',
    preferEpgChannelLogos: 'epg',
    showDashboard: 'dashboard',
    channelFrameCovers: 'dashboard',
    dashboardRails: 'dashboard',
    remoteControl: 'remote-control',
    remoteControlPort: 'remote-control',
    tmdb: 'tmdb',
    ageRatingCountry: 'tmdb',
    m3uVodDetails: 'tmdb',
    updateChannel: 'about',
    checkForUpdatesOnStartup: 'about',
};

/**
 * Controls whose saved value only takes effect after the app restarts,
 * with the label of the row that carries the restart chip.
 */
export const SETTINGS_RESTART_CONTROLS: Readonly<Record<string, string>> = {
    startupWindowMode: 'SETTINGS.STARTUP_WINDOW_MODE',
    couchMode: 'SETTINGS.COUCH_MODE',
    // Named after the engine, not the row: picking Embedded MPV for the
    // first time waits for a restart too, with the switch left untouched.
    embeddedMpvNativeView: 'SETTINGS.EMBEDDED_MPV_ENGINE',
};

/**
 * Dotted paths of the leaf values that differ between the staged form value
 * and the saved one. Nested groups (dashboard rails, TMDB) count per leaf,
 * so "3 unsaved changes" means three switches, not one group.
 */
export function diffSettingsValues(
    current: unknown,
    saved: unknown,
    path = ''
): string[] {
    if (isPlainObject(current) && isPlainObject(saved)) {
        const keys = new Set([...Object.keys(current), ...Object.keys(saved)]);
        const changed: string[] = [];
        for (const key of keys) {
            changed.push(
                ...diffSettingsValues(
                    current[key],
                    saved[key],
                    path ? `${path}.${key}` : key
                )
            );
        }
        return changed;
    }
    return JSON.stringify(current ?? null) === JSON.stringify(saved ?? null)
        ? []
        : [path];
}

/** Section page of a changed path, `null` for an unmapped control. */
export function sectionOfSettingsPath(path: string): string | null {
    return SETTINGS_CONTROL_SECTIONS[path.split('.')[0]] ?? null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
