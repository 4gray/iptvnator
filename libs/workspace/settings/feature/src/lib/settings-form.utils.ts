import { normalizeAgeRatingCountry } from '@iptvnator/shared/interfaces/age-rating';
import { epgSourceReferenceIdentity } from '@iptvnator/services/playlist-backup';
import {
    AbstractControl,
    FormArray,
    FormBuilder,
    FormControl,
    ValidationErrors,
    Validators,
} from '@angular/forms';
import {
    DEFAULT_COUCH_CHANNEL_OFFSET,
    AppUpdateChannel,
    CoverSize,
    DEFAULT_APP_UPDATE_CHANNEL,
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
    DEFAULT_TMDB_SETTINGS,
    EpgViewMode,
    Language,
    normalizeAppUpdateChannel,
    normalizeDashboardRailsSettings,
    normalizeEmbeddedMpvExtraOptions,
    normalizeExternalPlayerArguments,
    normalizeEpgOffsetMinutes,
    normalizeLabsSettings,
    normalizeParentalLockRelockMinutes,
    normalizeStartupWindowMode,
    normalizeSystemTheme,
    normalizeThemeAccent,
    type OnlineSkipLookupConsent,
    onlineSkipLookupConsent,
    Settings,
    CollectionScopeSetting,
    StartupBehavior,
    StartupWindowMode,
    StreamFormat,
    Theme,
    ThemeAccent,
    validateEmbeddedMpvExtraOptions,
    validateEpgSourceReferenceControl,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';

/**
 * Rejects malformed lines and the option keys the embed depends on, so a
 * value that the main process would have to drop never gets saved.
 */
function embeddedMpvExtraOptionsValidator(
    control: AbstractControl
): ValidationErrors | null {
    // Only the embedded MPV player consumes these lines. While another player
    // is selected the field is hidden, and a stale error must not keep the
    // whole settings form unsaveable.
    if (control.parent?.get('player')?.value !== VideoPlayer.EmbeddedMpv) {
        return null;
    }
    return validateEmbeddedMpvExtraOptions(control.value);
}

/**
 * An EPG source is a remote XMLTV link or a local file (absolute path or
 * `file:` URL); the accepted shapes live in `@iptvnator/shared/interfaces`
 * so the playlist dialog validates identically.
 */
export function createEpgUrlControl(value = ''): FormControl<string | null> {
    return new FormControl(value, [validateEpgSourceReferenceControl]);
}

export function createSettingsForm(
    formBuilder: FormBuilder,
    supportsEpg: boolean,
    supportsEpgDisplay = supportsEpg
) {
    const form = formBuilder.group({
        player: [VideoPlayer.VideoJs],
        webPlayerSharedControls: true,
        miniPlayerEnabled: true,
        playerAmbientMode: false,
        detailTrailerBackdrop: false,
        seriesAutoplay: true,
        playerUpNextRail: true,
        playerUpNextCard: true,
        playerSkipIntro: true,
        playerAutoSkipIntro: false,
        playerSkipIntroOnline: 'ask' as OnlineSkipLookupConsent,
        playerAudioLanguage: '',
        playerSubtitleLanguage: '',
        playerRememberTrackLanguage: true,
        fullscreenChannelPanel: true,
        vodAutoFailover: false,
        m3uVodDetails: true,
        ageRatingCountry: 'auto',
        ...(supportsEpg
            ? { epgUrl: new FormArray<FormControl<string | null>>([]) }
            : {}),
        streamFormat: StreamFormat.AutoStreamFormat,
        openStreamOnDoubleClick: false,
        language: Language.ENGLISH,
        showCaptions: false,
        showDashboard: true,
        channelFrameCovers: true,
        dashboardRails: formBuilder.group({
            hero: DEFAULT_DASHBOARD_RAILS_SETTINGS.hero,
            continueWatching: DEFAULT_DASHBOARD_RAILS_SETTINGS.continueWatching,
            liveFavorites: DEFAULT_DASHBOARD_RAILS_SETTINGS.liveFavorites,
            recentlyWatchedLive:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.recentlyWatchedLive,
            favoriteMoviesAndSeries:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.favoriteMoviesAndSeries,
            recentSources: DEFAULT_DASHBOARD_RAILS_SETTINGS.recentSources,
            xtreamRecentlyAdded:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.xtreamRecentlyAdded,
            tmdbTrending: DEFAULT_DASHBOARD_RAILS_SETTINGS.tmdbTrending,
            tmdbRecommendations:
                DEFAULT_DASHBOARD_RAILS_SETTINGS.tmdbRecommendations,
        }),
        startupBehavior: StartupBehavior.FirstView,
        startupWindowMode: 'normal' as StartupWindowMode,
        hideWindowControls: false,
        updateChannel: DEFAULT_APP_UPDATE_CHANNEL as AppUpdateChannel,
        checkForUpdatesOnStartup: true,
        showExternalPlaybackBar: true,
        stripCountryPrefix: false,
        theme: Theme.SystemTheme,
        themeAccent: null as ThemeAccent | null,
        systemLightTheme: Theme.LightTheme as Theme,
        systemDarkTheme: Theme.DarkTheme as Theme,
        mpvPlayerPath: '',
        mpvPlayerArguments: '',
        mpvReuseInstance: false,
        vlcPlayerPath: '',
        vlcPlayerArguments: '',
        vlcReuseInstance: false,
        remoteControl: false,
        couchMode: false,
        couchChannelOffset: [
            DEFAULT_COUCH_CHANNEL_OFFSET,
            [
                Validators.min(-1000),
                Validators.max(1000),
                Validators.pattern(/^-?\d+$/),
            ],
        ],
        couchResumeLastChannel: true,
        remoteControlPort: [
            8765,
            [
                Validators.required,
                Validators.min(1),
                Validators.max(65535),
                Validators.pattern(/^\d+$/),
            ],
        ],
        recordingFolder: '',
        embeddedMpvNativeView: false,
        embeddedMpvExtraOptions: ['', [embeddedMpvExtraOptionsValidator]],
        embeddedMpvScreenResolution: false,
        embeddedMpvAutoReconnect: true,
        portalConnectivityGuard: true,
        coverSize: 'medium' as CoverSize,
        showCoverTitles: true,
        groupMovieVersions: false,
        collectionScope: 'switch' as CollectionScopeSetting,
        ...(supportsEpg
            ? {
                  preferUploadedEpgOverXtream: false,
                  preferEpgChannelLogos: false,
              }
            : {}),
        // View mode and offset shape every guide, a portal's own included.
        ...(supportsEpgDisplay
            ? {
                  epgEnabled: true,
                  epgViewMode: 'timeline' as EpgViewMode,
                  epgOffsetMinutes: new FormControl<number>(0, [
                      Validators.required,
                      Validators.min(-720),
                      Validators.max(720),
                      Validators.pattern(/^-?\d+$/),
                  ]),
              }
            : {}),
        tmdb: formBuilder.group({
            enabled: DEFAULT_TMDB_SETTINGS.enabled,
            apiKey: DEFAULT_TMDB_SETTINGS.apiKey ?? '',
        }),
    });
    // The extra-options validator reads the sibling `player` control, which
    // Angular does not track as a dependency: re-validate on player changes
    // so a hidden field's stale error cannot block Save.
    form.get('player')?.valueChanges.subscribe(() =>
        form.get('embeddedMpvExtraOptions')?.updateValueAndValidity()
    );
    const syncEpgControls = (enabled: boolean): void => {
        for (const name of [
            'epgUrl',
            'epgViewMode',
            'epgOffsetMinutes',
            'preferUploadedEpgOverXtream',
            'preferEpgChannelLogos',
        ]) {
            const control = form.get(name);
            if (enabled) control?.enable({ emitEvent: false });
            else control?.disable({ emitEvent: false });
        }
    };
    form.get('epgEnabled')?.valueChanges.subscribe((enabled) =>
        syncEpgControls(enabled !== false)
    );
    return form;
}

export type SettingsForm = ReturnType<typeof createSettingsForm>;

export function applyEpgUrlsToFormArray(
    epgUrl: FormArray,
    epgUrls: string[] | string
): void {
    const urls = Array.isArray(epgUrls) ? epgUrls : [epgUrls];
    const filteredUrls = urls
        .map((url) => url.trim())
        .filter((url) => url !== '');

    const disabled = epgUrl.disabled;
    filteredUrls.forEach((url) => {
        const control = createEpgUrlControl(url);
        if (disabled) control.disable({ emitEvent: false });
        epgUrl.push(control);
    });
}

/** Reuses source controls so an open file picker and unfinished rows survive a rebase. */
export function reconcileEpgFormArray(
    formArray: FormArray,
    urls: readonly (string | null)[] = []
): (string | null)[] {
    const controlsBySource = new Map<string, AbstractControl[]>();
    const unfinished: { index: number; control: AbstractControl }[] = [];
    formArray.controls.forEach((control, index) => {
        const url = (control.value as string | null)?.trim();
        if (!url) {
            unfinished.push({ index, control });
            return;
        }
        const identity = epgSourceReferenceIdentity(url);
        const controls = controlsBySource.get(identity) ?? [];
        controls.push(control);
        controlsBySource.set(identity, controls);
    });

    const disabled = formArray.disabled;
    const restored = urls
        .filter((url): url is string => Boolean(url))
        .map((url) => {
            const control = controlsBySource
                .get(epgSourceReferenceIdentity(url))
                ?.shift();
            if (control) {
                control.setValue(url, { onlySelf: true, emitEvent: false });
                return control;
            }
            const created = createEpgUrlControl(url);
            if (disabled) created.disable({ emitEvent: false });
            return created;
        });
    for (const { index, control } of unfinished)
        restored.splice(index, 0, control);
    formArray.clear({ emitEvent: false });
    formArray.push(restored);
    return formArray.getRawValue();
}

/** Desktop-only EPG toggles: absent controls keep the saved value. */
function epgPreferenceFlags(
    value: {
        preferUploadedEpgOverXtream?: boolean | null;
        preferEpgChannelLogos?: boolean | null;
    },
    current: Settings
): Pick<Settings, 'preferUploadedEpgOverXtream' | 'preferEpgChannelLogos'> {
    return {
        preferUploadedEpgOverXtream:
            value.preferUploadedEpgOverXtream ??
            current.preferUploadedEpgOverXtream ??
            false,
        preferEpgChannelLogos:
            value.preferEpgChannelLogos ??
            current.preferEpgChannelLogos ??
            false,
    };
}

/** The couch mode settings of the form value (a function of its own to keep
 * `createSettingsFromFormValue` within the size limit). */
function couchSettings(
    value: ReturnType<SettingsForm['getRawValue']>
): Pick<
    Settings,
    'couchMode' | 'couchChannelOffset' | 'couchResumeLastChannel'
> {
    return {
        couchMode: value.couchMode ?? false,
        couchChannelOffset: Number(
            value.couchChannelOffset ?? DEFAULT_COUCH_CHANNEL_OFFSET
        ),
        couchResumeLastChannel: value.couchResumeLastChannel ?? true,
    };
}

/**
 * The audio and subtitle language rows ('' means no preference) and the
 * answer about looking intro times up online.
 */
function trackLanguageSettings(value: {
    playerAudioLanguage?: string | null;
    playerSubtitleLanguage?: string | null;
    playerRememberTrackLanguage?: boolean | null;
    playerSkipIntroOnline?: string | null;
}): Partial<Settings> {
    return {
        playerSkipIntroOnline: onlineSkipLookupConsent(
            value.playerSkipIntroOnline
        ),
        playerAudioLanguage: value.playerAudioLanguage ?? '',
        playerSubtitleLanguage: value.playerSubtitleLanguage ?? '',
        playerRememberTrackLanguage:
            value.playerRememberTrackLanguage !== false,
    };
}

export function createSettingsFromFormValue(
    settingsForm: SettingsForm,
    currentSettings: Settings
): Settings {
    const value = settingsForm.getRawValue();
    const epgUrl = Array.isArray(value.epgUrl)
        ? value.epgUrl.filter((url): url is string => typeof url === 'string')
        : (currentSettings.epgUrl ?? []);

    return {
        player: value.player ?? VideoPlayer.VideoJs,
        webPlayerSharedControls: value.webPlayerSharedControls ?? true,
        miniPlayerEnabled: value.miniPlayerEnabled !== false,
        playerAmbientMode: value.playerAmbientMode ?? false,
        detailTrailerBackdrop: value.detailTrailerBackdrop ?? false,
        seriesAutoplay: value.seriesAutoplay !== false,
        playerUpNextRail: value.playerUpNextRail ?? true,
        playerUpNextCard: value.playerUpNextCard ?? true,
        playerSkipIntro: value.playerSkipIntro !== false,
        playerAutoSkipIntro: value.playerAutoSkipIntro === true,
        ...trackLanguageSettings(value),
        fullscreenChannelPanel: value.fullscreenChannelPanel ?? true,
        vodAutoFailover: value.vodAutoFailover ?? false,
        m3uVodDetails: value.m3uVodDetails ?? true,
        ageRatingCountry: normalizeAgeRatingCountry(value.ageRatingCountry),
        streamFormat: value.streamFormat ?? StreamFormat.AutoStreamFormat,
        openStreamOnDoubleClick: value.openStreamOnDoubleClick ?? false,
        language: value.language ?? Language.ENGLISH,
        showCaptions: value.showCaptions ?? false,
        showDashboard: value.showDashboard ?? true,
        channelFrameCovers: value.channelFrameCovers !== false,
        dashboardRails: normalizeDashboardRailsSettings(value.dashboardRails),
        startupBehavior: value.startupBehavior ?? StartupBehavior.FirstView,
        startupWindowMode: normalizeStartupWindowMode(value.startupWindowMode),
        hideWindowControls: value.hideWindowControls === true,
        updateChannel: normalizeAppUpdateChannel(value.updateChannel),
        checkForUpdatesOnStartup: value.checkForUpdatesOnStartup !== false,
        showExternalPlaybackBar: value.showExternalPlaybackBar ?? true,
        stripCountryPrefix: value.stripCountryPrefix ?? false,
        theme: value.theme ?? Theme.SystemTheme,
        themeAccent: normalizeThemeAccent(value.themeAccent),
        systemLightTheme: normalizeSystemTheme(value.systemLightTheme, 'light'),
        systemDarkTheme: normalizeSystemTheme(value.systemDarkTheme, 'dark'),
        mpvPlayerPath: normalizeExternalPlayerPath(value.mpvPlayerPath),
        mpvPlayerArguments: normalizeExternalPlayerArguments(
            value.mpvPlayerArguments
        ),
        mpvReuseInstance: value.mpvReuseInstance ?? false,
        vlcPlayerPath: normalizeExternalPlayerPath(value.vlcPlayerPath),
        vlcPlayerArguments: normalizeExternalPlayerArguments(
            value.vlcPlayerArguments
        ),
        vlcReuseInstance: value.vlcReuseInstance ?? false,
        remoteControl: value.remoteControl ?? false,
        ...couchSettings(value),
        remoteControlPort: Number(value.remoteControlPort ?? 8765),
        recordingFolder: value.recordingFolder ?? '',
        embeddedMpvNativeView: value.embeddedMpvNativeView ?? false,
        embeddedMpvExtraOptions: normalizeEmbeddedMpvExtraOptions(
            value.embeddedMpvExtraOptions
        ),
        embeddedMpvScreenResolution: value.embeddedMpvScreenResolution === true,
        embeddedMpvAutoReconnect: value.embeddedMpvAutoReconnect ?? true,
        portalConnectivityGuard: value.portalConnectivityGuard !== false,
        coverSize: value.coverSize ?? 'medium',
        showCoverTitles: value.showCoverTitles !== false,
        groupMovieVersions: value.groupMovieVersions === true,
        collectionScope: value.collectionScope === 'all' ? 'all' : 'switch',
        epgEnabled: value.epgEnabled ?? currentSettings.epgEnabled ?? true,
        epgUrl,
        ...epgPreferenceFlags(value, currentSettings),
        epgViewMode:
            value.epgViewMode ?? currentSettings.epgViewMode ?? 'timeline',
        epgOffsetMinutes: normalizeEpgOffsetMinutes(
            value.epgOffsetMinutes ?? currentSettings.epgOffsetMinutes
        ),
        trustedPrivateNetworkEpgUrls:
            currentSettings.trustedPrivateNetworkEpgUrls ?? [],
        trustedInsecureTlsHosts: currentSettings.trustedInsecureTlsHosts ?? [],
        tmdb: {
            enabled: value.tmdb?.enabled ?? DEFAULT_TMDB_SETTINGS.enabled,
            apiKey: value.tmdb?.apiKey?.trim() ?? '',
        },
        // Not on the form: the parental lock section applies its changes
        // immediately (they gate on the PIN), so Save must not undo them.
        parentalLockEnabled: currentSettings.parentalLockEnabled === true,
        parentalLockRelockMinutes: normalizeParentalLockRelockMinutes(
            currentSettings.parentalLockRelockMinutes
        ),
        // Not on the form either: Settings → Labs switches apply at once.
        labs: normalizeLabsSettings(currentSettings.labs),
    };
}

function normalizeExternalPlayerPath(
    playerPath: string | null | undefined
): string {
    return playerPath?.trim() ?? '';
}
