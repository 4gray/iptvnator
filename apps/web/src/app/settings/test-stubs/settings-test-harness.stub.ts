import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    FormsModule,
    ReactiveFormsModule,
    UntypedFormBuilder,
} from '@angular/forms';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { HttpClientTestingModule } from '@angular/common/http/testing';
import {
    ActivatedRoute,
    convertToParamMap,
    ParamMap,
    Router,
} from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import {
    EpgRuntimeBridgeService,
    EpgService,
} from '@iptvnator/epg/data-access';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
    selectIsEpgAvailable,
} from '@iptvnator/m3u-state';
import {
    DatabaseService,
    DataService,
    PlaylistsService,
    type SettingsUpdateOptions,
} from '@iptvnator/services';
import { PlaylistBackupService } from '@iptvnator/services/playlist-backup';
import {
    ELECTRON_BRIDGE_APP_UPDATE_STATUSES,
    ElectronBridgeAppUpdateStatus,
    Language,
    PlaylistMeta,
    StartupBehavior,
    StreamFormat,
    Theme,
    type TmdbSettings,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { MockModule, MockProvider } from 'ng-mocks';
import { NgxIndexedDBService } from 'ngx-indexed-db';
import { BehaviorSubject, of } from 'rxjs';
import { ElectronServiceStub } from '../../services/electron.service.stub';
import { SettingsStorageFailure } from '@iptvnator/services';
import { SettingsStore } from '../../services/settings-store.service';
import { SettingsService } from '../../services/settings.service';
import { SettingsComponent } from '../settings.component';
import { COUCH_SETTINGS_STUB } from './couch-settings.stub';

/**
 * Shared fixtures for the settings specs.
 *
 * Both halves of the name matter: the `.stub.ts` suffix keeps the file out of
 * the Angular app build (`tsconfig.app.json` excludes it), and the
 * `test-stubs/` directory keeps it out of coverage — `collectCoverageFrom`,
 * `tools/coverage/run-tier-a-coverage.mjs` and the integrity checker all
 * exclude that path, so this harness never lands in the coverage ratchet as
 * production source.
 */

export const DEFAULT_DASHBOARD_RAILS = {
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

export const DEFAULT_SETTINGS = {
    player: VideoPlayer.VideoJs,
    webPlayerSharedControls: true,
    playerAmbientMode: false,
    detailTrailerBackdrop: false,
    playerUpNextRail: true,
    seriesAutoplay: true,
    playerUpNextCard: true,
    fullscreenChannelPanel: true,
    vodAutoFailover: false,
    m3uVodDetails: true,
    ageRatingCountry: 'auto',
    streamFormat: StreamFormat.AutoStreamFormat,
    openStreamOnDoubleClick: false,
    language: Language.ENGLISH,
    showCaptions: false,
    showDashboard: true,
    startupBehavior: StartupBehavior.FirstView,
    startupWindowMode: 'normal',
    updateChannel: 'stable',
    showExternalPlaybackBar: true,
    stripCountryPrefix: false,
    theme: Theme.SystemTheme,
    themeAccent: null,
    systemLightTheme: Theme.LightTheme,
    systemDarkTheme: Theme.DarkTheme,
    mpvPlayerPath: '',
    mpvPlayerArguments: '',
    mpvReuseInstance: false,
    vlcPlayerPath: '',
    vlcPlayerArguments: '',
    vlcReuseInstance: false,
    remoteControl: false,
    ...COUCH_SETTINGS_STUB,
    remoteControlPort: 8765,
    epgEnabled: true,
    epgUrl: [] as string[],
    recordingFolder: '',
    embeddedMpvFrameCopy: false,
    embeddedMpvExtraOptions: '',
    embeddedMpvAutoReconnect: true,
    portalConnectivityGuard: true,
    coverSize: 'medium',
    showCoverTitles: true,
    collectionScope: 'switch',
    dashboardRails: DEFAULT_DASHBOARD_RAILS,
    preferUploadedEpgOverXtream: false,
    epgViewMode: 'timeline',
    epgOffsetMinutes: 0,
    tmdb: { enabled: false, apiKey: '' },
};

export const DEFAULT_APP_UPDATE_STATUS: ElectronBridgeAppUpdateStatus = {
    currentVersion: '0.22.0',
    manualDownloadUrl: 'https://github.com/4gray/iptvnator/releases/latest',
    status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Idle,
    supportedSelfUpdate: true,
    channel: 'stable',
    installedChannel: 'stable',
};

export class LazySnackBarStub {
    open = jest.fn().mockResolvedValue(null);
}

export class MockRouter {
    navigate = jest.fn().mockResolvedValue(true);

    navigateByUrl(url: string): string {
        return url;
    }
}

/**
 * Stands in for the `:section` route param the settings page renders from
 * and the shell-owned `q` search param. Specs switch section pages with
 * `setSettingsSection` and search with `setSettingsSearchQuery` below.
 */
export class MockActivatedRoute {
    private readonly params = new BehaviorSubject<ParamMap>(
        convertToParamMap({ section: 'general' })
    );
    private readonly queryParams = new BehaviorSubject<ParamMap>(
        convertToParamMap({})
    );

    readonly paramMap = this.params.asObservable();
    readonly queryParamMap = this.queryParams.asObservable();

    setSection(section: string): void {
        this.params.next(convertToParamMap({ section }));
    }

    setQuery(query: string): void {
        this.queryParams.next(convertToParamMap(query ? { q: query } : {}));
    }
}

/** Routes the rendered settings page to the given section page. */
export function setSettingsSection(section: string): void {
    (
        TestBed.inject(ActivatedRoute) as unknown as MockActivatedRoute
    ).setSection(section);
}

/** Sets the header search term (`q`) the settings page searches for. */
export function setSettingsSearchQuery(query: string): void {
    (TestBed.inject(ActivatedRoute) as unknown as MockActivatedRoute).setQuery(
        query
    );
}

type MockSettings = Omit<typeof DEFAULT_SETTINGS, 'tmdb'> & {
    tmdb: TmdbSettings;
};

export class MockSettingsStore {
    private _settings = signal<MockSettings>(DEFAULT_SETTINGS);

    getSettings = () => this._settings();
    getCommittedEpgUrls = () => this._settings().epgUrl;
    language = () => this._settings().language;
    ageRatingCountry = () => this._settings().ageRatingCountry;
    readonly savedTmdbApiKey = signal<string | undefined>(undefined);

    getTrustOptions = () => ({
        trustedPrivateNetworkEpgUrls:
            (
                this._settings() as typeof DEFAULT_SETTINGS & {
                    trustedPrivateNetworkEpgUrls?: string[];
                }
            ).trustedPrivateNetworkEpgUrls ?? [],
        trustedInsecureTlsHosts:
            (
                this._settings() as typeof DEFAULT_SETTINGS & {
                    trustedInsecureTlsHosts?: string[];
                }
            ).trustedInsecureTlsHosts ?? [],
    });

    loadSettings = jest.fn().mockResolvedValue(undefined);

    /**
     * Applies the patch like the real store: in memory first (merging the
     * TMDB group), so Save mirrors and re-reads the merged settings.
     */
    updateSettings = jest.fn<
        Promise<void>,
        [
            patch: Record<string, unknown>,
            options?: SettingsUpdateOptions,
            onPersisted?: () => void,
        ]
    >(async (patch, _options, onPersisted) => {
        this.applyPatch(patch);
        onPersisted?.();
    });

    /**
     * The next update persists its patch before awaiting runtime side effects.
     */
    applyNextUpdateThen(settle: () => Promise<void>): void {
        this.updateSettings.mockImplementationOnce(
            async (patch, _options, onPersisted) => {
                this.applyPatch(patch);
                onPersisted?.();
                await settle();
            }
        );
    }

    private applyPatch(patch: Record<string, unknown>): void {
        const tmdb = patch['tmdb'] as object | undefined;
        this._setSettings({
            ...patch,
            ...(tmdb && { tmdb: { ...this._settings().tmdb, ...tmdb } }),
        } as Partial<MockSettings>);
    }

    storageFailure = signal<SettingsStorageFailure | null>(null);

    // Helper method for tests to modify settings
    _setSettings(newSettings: Partial<MockSettings>) {
        this._settings.set({
            ...this._settings(),
            ...newSettings,
        });
    }
}

export class MockSettingsService {
    changeTheme = jest.fn();
    changeThemeAccent = jest.fn();
    changeSystemThemes = jest.fn();
    appliedThemePresetId = signal('light');
}

export function createEpgBridgeStub(): Partial<EpgRuntimeBridgeService> {
    return {
        clearEpgData: jest.fn().mockResolvedValue({ success: true }),
        clearEpgDataForSource: jest.fn().mockResolvedValue({ success: true }),
        forceFetchEpg: jest.fn().mockResolvedValue({ success: true }),
        pickEpgFile: jest.fn().mockResolvedValue(null),
        supportsDataManagement: true,
        supportsFilePicker: true,
        supportsImport: true,
    };
}

/** The full desktop bridge the settings page expects to be present */
export function createElectronStub(): typeof window.electron {
    return {
        resetHostConnectivityGuard: jest
            .fn()
            .mockResolvedValue({ success: true }),
        checkEpgFreshness: jest.fn().mockResolvedValue({
            freshUrls: [],
            staleUrls: [],
        }),
        clearEpgData: jest.fn().mockResolvedValue({ success: true }),
        clearEpgDataForSource: jest.fn().mockResolvedValue({ success: true }),
        fetchEpg: jest.fn().mockResolvedValue({ success: true }),
        forceFetchEpg: jest.fn().mockResolvedValue({ success: true }),
        getAppVersion: jest.fn().mockResolvedValue('1.0.0'),
        getAppUpdateStatus: jest
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        getChannelPrograms: jest.fn().mockResolvedValue([]),
        getEpgProgramsForChannels: jest.fn().mockResolvedValue({}),
        getEpgProgramCoverage: jest.fn().mockResolvedValue([]),
        getLocalIpAddresses: jest.fn().mockResolvedValue([]),
        checkForAppUpdate: jest
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        downloadAppUpdate: jest
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        installAppUpdate: jest
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        onAppUpdateStatusChange: jest.fn(() => jest.fn()),
        onWindowCloseRequested: jest.fn(() => jest.fn()),
        setWindowCloseGuard: jest.fn().mockResolvedValue(undefined),
        confirmWindowClose: jest.fn().mockResolvedValue(undefined),
        cancelWindowClose: jest.fn().mockResolvedValue(undefined),
        openInMpv: jest.fn(),
        openInVlc: jest.fn(),
        platform: 'linux',
        searchEpgPrograms: jest.fn().mockResolvedValue([]),
        saveFileDialog: jest.fn().mockResolvedValue('/tmp/backup.json'),
        setMpvPlayerPath: jest.fn().mockResolvedValue(undefined),
        setVlcPlayerPath: jest.fn().mockResolvedValue(undefined),
        updateSettings: jest.fn().mockResolvedValue(undefined),
        writeFile: jest.fn().mockResolvedValue({ success: true }),
    } as unknown as typeof window.electron;
}

export const PLAYLIST_IMPORT_DATE = '2026-04-21T00:00:00.000Z';

export function createPlaylistMeta(
    overrides: Partial<PlaylistMeta> = {}
): PlaylistMeta {
    return {
        _id: overrides._id ?? 'playlist-id',
        title: overrides.title ?? 'Playlist',
        count: overrides.count ?? 10,
        importDate: overrides.importDate ?? PLAYLIST_IMPORT_DATE,
        autoRefresh: overrides.autoRefresh ?? false,
        ...overrides,
    };
}

export function createDialogRef(
    result: boolean
): ReturnType<MatDialog['open']> {
    return {
        afterClosed: () => of(result),
    } as unknown as ReturnType<MatDialog['open']>;
}

export const BACKUP_EXPORT_RESULT = {
    defaultFileName: 'iptvnator-playlist-backup-2026-04-21.json',
    json: '{}',
    manifest: {
        kind: 'iptvnator-playlist-backup',
        version: 1,
        exportedAt: PLAYLIST_IMPORT_DATE,
        includeSecrets: true,
        playlists: [],
    },
};

/** Providers every settings spec needs, whether or not it renders the page */
export function settingsTestProviders(
    epgBridge: Partial<EpgRuntimeBridgeService>
) {
    return [
        UntypedFormBuilder,
        { provide: SettingsStore, useClass: MockSettingsStore },
        MockProvider(EpgService, { fetchEpg: jest.fn() }),
        { provide: EpgRuntimeBridgeService, useValue: epgBridge },
        MockProvider(DialogService, { openConfirmDialog: jest.fn() }),
        MockProvider(MatDialog, { open: jest.fn() }),
        { provide: SettingsService, useClass: MockSettingsService },
        { provide: LazySnackBar, useClass: LazySnackBarStub },
        { provide: DataService, useClass: ElectronServiceStub },
        { provide: Router, useClass: MockRouter },
        { provide: ActivatedRoute, useClass: MockActivatedRoute },
        provideMockStore({
            selectors: [
                { selector: selectPlaylistsLoadingFlag, value: true },
                { selector: selectAllPlaylistsMeta, value: [] },
                { selector: selectIsEpgAvailable, value: false },
            ],
        }),
        { provide: NgxIndexedDBService, useValue: {} },
        MockProvider(PlaylistsService, {
            getAllData: jest.fn().mockReturnValue(of([])),
            removeAll: jest.fn(),
        }),
        MockProvider(DatabaseService, {
            createOperationId: jest.fn().mockReturnValue('delete-all-op'),
            deleteAllPlaylists: jest.fn().mockResolvedValue(true),
        }),
        MockProvider(PlaylistBackupService, {
            exportBackup: jest.fn().mockResolvedValue(BACKUP_EXPORT_RESULT),
            importBackup: jest.fn().mockResolvedValue({
                imported: 0,
                merged: 0,
                skipped: 0,
                failed: 0,
                errors: [],
            }),
        }),
    ];
}

/** TestBed setup for specs that render the whole settings page */
export function configureSettingsComponentTestBed(
    epgBridge: Partial<EpgRuntimeBridgeService>
): void {
    TestBed.configureTestingModule({
        providers: settingsTestProviders(epgBridge),
        imports: [
            SettingsComponent,
            HttpClientTestingModule,
            FormsModule,
            MockModule(MatSelectModule),
            MockModule(MatIconModule),
            MockModule(MatTooltipModule),
            ReactiveFormsModule,
            MockModule(RouterTestingModule),
            MockModule(MatCardModule),
            MockModule(MatListModule),
            MockModule(MatFormFieldModule),
            MockModule(MatCheckboxModule),
            MockModule(MatDividerModule),
            TranslateModule.forRoot(),
        ],
    }).compileComponents();
}

/**
 * `ngOnInit` kicks off a version check and a LAN address lookup; both are
 * stubbed on the owning facades so tests stay deterministic.
 */
export function stubSettingsSideEffects(
    settingsComponent: SettingsComponent
): void {
    jest.spyOn(
        settingsComponent.appUpdate,
        'checkAppVersion'
    ).mockImplementation();
    jest.spyOn(
        settingsComponent.remoteControl,
        'fetchLocalIpAddresses'
    ).mockResolvedValue(undefined);
}
