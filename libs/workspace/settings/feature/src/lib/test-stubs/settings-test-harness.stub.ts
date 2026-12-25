import { APP_BUILD_INFO } from '@iptvnator/workspace/runtime/data-access';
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
    PlaylistMeta,
    type TmdbSettings,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { MockModule, MockProvider } from 'ng-mocks';
import { NgxIndexedDBService } from 'ngx-indexed-db';
import { BehaviorSubject, of } from 'rxjs';
import { ElectronServiceStub } from '@iptvnator/workspace/runtime/data-access/testing';
import { SettingsStorageFailure } from '@iptvnator/services';
import {
    SettingsStore,
    SettingsService,
} from '@iptvnator/workspace/runtime/data-access';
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

import {
    DEFAULT_DASHBOARD_RAILS,
    DEFAULT_SETTINGS,
} from './settings-test-defaults.stub';
export { DEFAULT_DASHBOARD_RAILS, DEFAULT_SETTINGS };

export const DEFAULT_APP_UPDATE_STATUS: ElectronBridgeAppUpdateStatus = {
    currentVersion: '0.22.0',
    manualDownloadUrl: 'https://github.com/4gray/iptvnator/releases/latest',
    status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Idle,
    supportedSelfUpdate: true,
    channel: 'stable',
    installedChannel: 'stable',
};

export class LazySnackBarStub {
    open = vi.fn().mockResolvedValue(null);
}

export class MockRouter {
    navigate = vi.fn().mockResolvedValue(true);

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

    loadSettings = vi.fn().mockResolvedValue(undefined);

    /**
     * Applies the patch like the real store: in memory first (merging the
     * TMDB group), so Save mirrors and re-reads the merged settings.
     */
    updateSettings = vi.fn<
        (
            patch: Record<string, unknown>,
            options?: SettingsUpdateOptions,
            onPersisted?: () => void
        ) => Promise<void>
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
        this._settings.set({ ...this._settings(), ...newSettings });
    }
}

export class MockSettingsService {
    changeTheme = vi.fn();
    changeThemeAccent = vi.fn();
    changeSystemThemes = vi.fn();
    appliedThemePresetId = signal('light');
}

export function createEpgBridgeStub(): Partial<EpgRuntimeBridgeService> {
    return {
        clearRevision: signal(0).asReadonly(),
        clearEpgData: vi.fn().mockResolvedValue({ success: true }),
        clearEpgDataForSource: vi.fn().mockResolvedValue({ success: true }),
        forceFetchEpg: vi.fn().mockResolvedValue({ success: true }),
        pickEpgFile: vi.fn().mockResolvedValue(null),
        supportsDataManagement: true,
        supportsFilePicker: true,
        supportsImport: true,
    };
}

/** The full desktop bridge the settings page expects to be present */
export function createElectronStub(): typeof window.electron {
    return {
        resetHostConnectivityGuard: vi
            .fn()
            .mockResolvedValue({ success: true }),
        checkEpgFreshness: vi.fn().mockResolvedValue({
            freshUrls: [],
            staleUrls: [],
        }),
        clearEpgData: vi.fn().mockResolvedValue({ success: true }),
        clearEpgDataForSource: vi.fn().mockResolvedValue({ success: true }),
        fetchEpg: vi.fn().mockResolvedValue({ success: true }),
        forceFetchEpg: vi.fn().mockResolvedValue({ success: true }),
        getAppVersion: vi.fn().mockResolvedValue('1.0.0'),
        getAppUpdateStatus: vi
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        getChannelPrograms: vi.fn().mockResolvedValue([]),
        getEpgProgramsForChannels: vi.fn().mockResolvedValue({}),
        getEpgProgramCoverage: vi.fn().mockResolvedValue([]),
        getLocalIpAddresses: vi.fn().mockResolvedValue([]),
        checkForAppUpdate: vi
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        downloadAppUpdate: vi
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        installAppUpdate: vi
            .fn()
            .mockResolvedValue(DEFAULT_APP_UPDATE_STATUS),
        onAppUpdateStatusChange: vi.fn(() => vi.fn()),
        onWindowCloseRequested: vi.fn(() => vi.fn()),
        setWindowCloseGuard: vi.fn().mockResolvedValue(undefined),
        confirmWindowClose: vi.fn().mockResolvedValue(undefined),
        cancelWindowClose: vi.fn().mockResolvedValue(undefined),
        openInMpv: vi.fn(),
        openInVlc: vi.fn(),
        platform: 'linux',
        searchEpgPrograms: vi.fn().mockResolvedValue([]),
        saveFileDialog: vi.fn().mockResolvedValue('/tmp/backup.json'),
        setMpvPlayerPath: vi.fn().mockResolvedValue(undefined),
        setVlcPlayerPath: vi.fn().mockResolvedValue(undefined),
        updateSettings: vi.fn().mockResolvedValue(undefined),
        writeFile: vi.fn().mockResolvedValue({ success: true }),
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
/** Settings reads the build through APP_BUILD_INFO; specs flip the PWA case here. */
export const settingsTestBuildInfo = {
    commit: '',
    serviceWorkerEnabled: vi.fn(() => false),
};

export function settingsTestProviders(
    epgBridge: Partial<EpgRuntimeBridgeService>
) {
    return [
        UntypedFormBuilder,
        { provide: SettingsStore, useClass: MockSettingsStore },
        MockProvider(EpgService, { fetchEpg: vi.fn() }),
        { provide: EpgRuntimeBridgeService, useValue: epgBridge },
        MockProvider(DialogService, { openConfirmDialog: vi.fn() }),
        MockProvider(MatDialog, { open: vi.fn() }),
        { provide: SettingsService, useClass: MockSettingsService },
        { provide: LazySnackBar, useClass: LazySnackBarStub },
        { provide: DataService, useClass: ElectronServiceStub },
        { provide: APP_BUILD_INFO, useValue: settingsTestBuildInfo },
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
            getAllData: vi.fn().mockReturnValue(of([])),
            removeAll: vi.fn(),
        }),
        MockProvider(DatabaseService, {
            createOperationId: vi.fn().mockReturnValue('delete-all-op'),
            deleteAllPlaylists: vi.fn().mockResolvedValue(true),
        }),
        MockProvider(PlaylistBackupService, {
            exportBackup: vi.fn().mockResolvedValue(BACKUP_EXPORT_RESULT),
            importBackup: vi.fn().mockResolvedValue({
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
): Promise<void> {
    return TestBed.configureTestingModule({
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
    vi.spyOn(
        settingsComponent.appUpdate,
        'checkAppVersion'
    ).mockImplementation(() => undefined);
    vi.spyOn(
        settingsComponent.remoteControl,
        'fetchLocalIpAddresses'
    ).mockResolvedValue(undefined);
}
