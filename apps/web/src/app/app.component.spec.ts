import {
    Component,
    EventEmitter,
    input,
    NO_ERRORS_SCHEMA,
} from '@angular/core';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { Router } from '@angular/router';
import { Actions } from '@ngrx/effects';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import {
    DefaultLangChangeEvent,
    LangChangeEvent,
    TranslateService,
} from '@ngx-translate/core';
import {
    EpgRuntimeBridgeService,
    EpgService,
} from '@iptvnator/epg/data-access';
import {
    WorkspaceShellContextDrawerService,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { MockProvider } from 'ng-mocks';
import { of, Subject } from 'rxjs';
import {
    DataService,
    EpgSourceSettingsService,
    ParentalLockService,
    PlaylistsService,
    SettingsStore,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { ParentalLockEnforcementService } from './services/parental-lock-enforcement.service';
import {
    AUTO_UPDATE_PLAYLISTS,
    Language,
    type PlaylistMeta,
    Settings,
    StartupBehavior,
    STORE_KEY,
    StreamFormat,
    Theme,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { AppComponent } from './app.component';
import { AppDateLocaleService } from '@iptvnator/workspace/runtime/data-access';
import { ElectronServiceStub } from '@iptvnator/workspace/runtime/data-access/testing';
import { SettingsService } from '@iptvnator/workspace/runtime/data-access';
import { XtreamStartupRefreshService } from '@iptvnator/services/xtream-startup-refresh';

/** Writable double for the bridge's read-only capability getters. */
type EpgBridgeStub = {
    -readonly [K in keyof EpgRuntimeBridgeService]?: EpgRuntimeBridgeService[K];
};

jest.spyOn(global.console, 'error').mockImplementation(() => {
    // suppress console.error output during tests
});

class MockSettingsService {
    getValueFromLocalStorage = jest.fn().mockReturnValue(of(undefined));
    changeTheme = jest.fn();
    changeThemeAccent = jest.fn();
    changeSystemThemes = jest.fn();
}

@Component({ selector: 'app-startup-status', template: '' })
class StartupStatusStub {
    readonly routeReady = input(false);
    readonly complete = () => true;
}

@Component({ selector: 'app-update-notification-panel', template: '' })
class UpdatePanelStub {
    isVisible = () => false;
}

const DEFAULT_SETTINGS: Settings = {
    player: VideoPlayer.VideoJs,
    epgUrl: [],
    streamFormat: StreamFormat.AutoStreamFormat,
    openStreamOnDoubleClick: false,
    language: Language.ENGLISH,
    showCaptions: false,
    showDashboard: true,
    startupBehavior: StartupBehavior.FirstView,
    showExternalPlaybackBar: true,
    theme: Theme.SystemTheme,
    mpvPlayerPath: '',
    mpvPlayerArguments: '',
    mpvReuseInstance: false,
    vlcPlayerPath: '',
    vlcPlayerArguments: '',
    vlcReuseInstance: false,
    remoteControl: false,
    remoteControlPort: 8765,
    downloadFolder: '',
    recordingFolder: '',
};

describe('AppComponent', () => {
    let component: AppComponent;
    let fixture: ComponentFixture<AppComponent>;
    let epgService: EpgService;
    let router: Router;
    let settingsService: MockSettingsService;
    let snackBar: LazySnackBar;
    let store: MockStore;
    let translateService: TranslateService;
    let runtimeCapabilities: Partial<RuntimeCapabilitiesService>;
    let epgBridge: EpgBridgeStub;
    const refreshLive = jest.fn().mockResolvedValue(false);
    let actions: Subject<
        ReturnType<typeof PlaylistActions.loadPlaylistsSuccess>
    >;

    beforeEach(waitForAsync(() => {
        actions = new Subject();
        refreshLive.mockReset().mockResolvedValue(false);
        runtimeCapabilities = {
            isElectron: true,
            supportsEpgImport: true,
        };
        epgBridge = {
            checkFreshness: jest.fn().mockResolvedValue({
                freshUrls: [],
                staleUrls: [],
            }),
            supportsSourceFreshness: true,
        };

        TestBed.configureTestingModule({
            imports: [AppComponent],
            providers: [
                provideMockStore(),
                MockProvider(PlaylistsService),
                {
                    provide: XtreamStartupRefreshService,
                    useValue: { refreshLive },
                },
                // The parental lock boots from AppComponent; its collaborators
                // (Xtream/Stalker stores, SQLite bridge) are out of scope here.
                MockProvider(ParentalLockService, {
                    initialize: jest.fn().mockResolvedValue(undefined),
                }),
                MockProvider(ParentalLockEnforcementService, {
                    start: jest.fn(),
                }),
                {
                    provide: Actions,
                    useValue: new Actions(actions),
                },
                {
                    provide: DataService,
                    useClass: ElectronServiceStub,
                },
                {
                    provide: SettingsService,
                    useClass: MockSettingsService,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtimeCapabilities as RuntimeCapabilitiesService,
                },
                MockProvider(EpgService, {
                    fetchEpg: jest.fn(),
                }),
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: epgBridge,
                },
                MockProvider(Router, {
                    navigateByUrl: jest.fn(),
                }),
                {
                    // Root-provided in production; stubbed because the spec's
                    // Router mock has no `events` stream for the real service.
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { isOpen: () => false },
                },
                MockProvider(LazySnackBar, {
                    open: jest.fn().mockResolvedValue(null),
                }),
                MockProvider(TranslateService, {
                    instant: jest.fn((key: string) => key),
                    setDefaultLang: jest.fn(),
                    getDefaultLang: jest.fn(() => 'en'),
                    use: jest.fn(),
                    onLangChange: new EventEmitter<LangChangeEvent>(),
                    onDefaultLangChange:
                        new EventEmitter<DefaultLangChangeEvent>(),
                }),
                // The real service imports locale chunks; the language switch
                // is gated on it, so it must resolve deterministically here.
                MockProvider(AppDateLocaleService, {
                    use: jest.fn().mockResolvedValue(undefined),
                }),
                {
                    provide: WORKSPACE_SHELL_ACTIONS,
                    useValue: {
                        openAddPlaylistDialog: jest.fn(),
                        openGlobalRecent: jest.fn(),
                        openGlobalSearch: jest.fn(),
                        openAccountInfo: jest.fn(),
                        openStalkerAccountInfo: jest.fn(),
                    },
                },
            ],
        })
            .overrideComponent(AppComponent, {
                set: {
                    imports: [StartupStatusStub, UpdatePanelStub],
                    schemas: [NO_ERRORS_SCHEMA],
                },
            })
            .compileComponents();
    }));

    beforeEach(() => {
        fixture = TestBed.createComponent(AppComponent);
        epgService = TestBed.inject(EpgService);
        router = TestBed.inject(Router);
        settingsService = TestBed.inject(
            SettingsService
        ) as unknown as MockSettingsService;
        snackBar = TestBed.inject(LazySnackBar);
        store = TestBed.inject(MockStore);
        translateService = TestBed.inject(TranslateService);
        component = fixture.componentInstance;
    });

    describe('couch mode', () => {
        // The couch mode loads on demand; once loaded, it reads the saved setting.
        const start = async () => {
            const couchMode = jest
                .spyOn(TestBed.inject(SettingsStore), 'couchMode')
                .mockReturnValue(false);
            const created = TestBed.createComponent(AppComponent);
            created.detectChanges();
            for (let turn = 0; turn < 5; turn++) {
                await created.whenStable();
                await new Promise((resolve) => setTimeout(resolve));
            }
            return couchMode;
        };

        it('does not load it where the runtime does not support it', async () => {
            Object.assign(runtimeCapabilities, { supportsCouchMode: false });

            expect(await start()).not.toHaveBeenCalled();
        });

        it('starts it where the runtime supports it', async () => {
            Object.assign(runtimeCapabilities, { supportsCouchMode: true });

            expect(await start()).toHaveBeenCalled();
        });
    });

    it('reserves space only for visible custom window controls', () => {
        const settings = unprotected(TestBed.inject(SettingsStore));
        const hasSpace = () =>
            document.body.classList.contains('frameless-platform');
        const controls = () =>
            fixture.nativeElement.querySelector('app-window-controls');

        fixture.detectChanges();
        expect(controls()).toBeNull();
        fixture.destroy();

        Object.assign(runtimeCapabilities, { usesCustomWindowControls: true });
        patchState(settings, { initialReadComplete: false });
        fixture = TestBed.createComponent(AppComponent);
        try {
            fixture.detectChanges();
            expect(controls()).not.toBeNull();
            expect(hasSpace()).toBe(false);

            patchState(settings, { initialReadComplete: true });
            expect(hasSpace()).toBe(true);

            patchState(settings, { hideWindowControls: true });
            expect(hasSpace()).toBe(false);
            fixture.detectChanges();
            expect(controls()).toBeNull();

            patchState(settings, { hideWindowControls: false });
            expect(hasSpace()).toBe(true);
            fixture.detectChanges();
            expect(controls()).not.toBeNull();
        } finally {
            document.body.classList.remove('frameless-platform');
        }
    });

    it.each([true, false])(
        'keeps the server status below the app viewport (Electron: %s)',
        (isElectron) => {
            Object.assign(runtimeCapabilities, { isElectron });
            fixture.detectChanges();

            const root = fixture.nativeElement as HTMLElement;
            const viewport = root.querySelector('.app-viewport');
            const statuses = root.querySelectorAll('app-source-sync-status');
            expect(statuses).toHaveLength(1);
            expect(viewport?.nextElementSibling).toBe(statuses[0]);
        }
    );

    it('should init component', () => {
        const storeDispatchSpy = jest.spyOn(store, 'dispatch');
        jest.spyOn(translateService, 'setDefaultLang');
        jest.spyOn(component, 'initSettings');

        component.ngOnInit();
        expect(storeDispatchSpy).toHaveBeenCalledWith(
            PlaylistActions.loadPlaylists()
        );
        expect(translateService.setDefaultLang).toHaveBeenCalledWith(
            Language.ENGLISH
        );
        expect(component.initSettings).toHaveBeenCalledTimes(1);
    });

    it.each([
        { sqlite: true, startup: true },
        { sqlite: true, startup: false },
        { sqlite: false, startup: false },
    ])(
        'only starts opted-in live Xtream sources on a compatible bridge ($sqlite, $startup)',
        async ({ sqlite, startup }) => {
            Object.assign(runtimeCapabilities, {
                supportsXtreamSqliteDataSource: sqlite,
                supportsXtreamStartupRefresh: startup,
            });
            const m3u: PlaylistMeta = {
                _id: 'synthetic-m3u',
                title: 'Synthetic source',
                autoRefresh: true,
                count: 0,
                importDate: '2026-01-01',
            };
            const xtream: PlaylistMeta = {
                ...m3u,
                _id: 'synthetic-xtream',
                serverUrl: 'https://provider.example',
                username: 'synthetic-user',
                password: 'synthetic-password',
            };
            const playlists: PlaylistMeta[] = [
                m3u,
                xtream,
                { ...xtream, _id: 'offline', autoRefresh: false },
                { ...xtream, _id: 'movies', xtreamContentTypes: ['movie'] },
                {
                    ...xtream,
                    _id: 'stalker',
                    portalUrl: 'https://portal.example',
                },
                { ...xtream, _id: 'missing-login', password: undefined },
            ];
            store.overrideSelector(selectAllPlaylistsMeta, playlists);
            const send = jest.spyOn(
                TestBed.inject(DataService),
                'sendIpcEvent'
            );

            const m3uStarted = new Promise<void>((resolve) => {
                send.mockImplementationOnce(() => resolve());
            });
            const started = new Promise<void>((resolve) => {
                refreshLive.mockImplementationOnce(async () => {
                    resolve();
                    return false;
                });
            });
            component.ngOnInit();
            actions.next(PlaylistActions.loadPlaylistsSuccess({ playlists }));
            actions.next(PlaylistActions.loadPlaylistsSuccess({ playlists }));
            await m3uStarted;
            if (startup) await started;

            expect(send).toHaveBeenCalledTimes(1);
            expect(send).toHaveBeenCalledWith(AUTO_UPDATE_PLAYLISTS, [m3u]);
            expect(refreshLive).toHaveBeenCalledTimes(Number(startup));
            if (startup) expect(refreshLive).toHaveBeenCalledWith(xtream);
        }
    );

    it('should navigate to the provided route', () => {
        const route = '/add-playlists';
        jest.spyOn(router, 'navigateByUrl');

        component.navigateToRoute(route);

        expect(router.navigateByUrl).toHaveBeenCalledWith(route);
    });

    it('should apply system theme when no settings are stored', () => {
        jest.spyOn(settingsService, 'changeTheme');

        component.initSettings();

        expect(settingsService.getValueFromLocalStorage).toHaveBeenCalledWith(
            STORE_KEY.Settings
        );
        expect(settingsService.changeTheme).toHaveBeenCalledWith(
            Theme.SystemTheme
        );
    });

    const guideUrl = 'https://example.test/epg.xml';

    it.each([
        { saved: [guideUrl], format: 'an array' },
        { saved: [null, guideUrl], format: 'an array with a null entry' },
        { saved: guideUrl, format: 'a legacy string' },
    ])(
        'applies saved settings and refreshes EPG stored as $format',
        async ({ saved }) => {
            const urls = [guideUrl];
            const settings = {
                ...DEFAULT_SETTINGS,
                epgUrl: saved,
                language: Language.SPANISH,
                theme: Theme.DarkTheme,
            };
            jest.spyOn(TestBed.inject(SettingsStore), 'epgUrl').mockReturnValue(
                urls
            );
            epgBridge.checkFreshness = jest.fn().mockResolvedValue({
                freshUrls: [],
                staleUrls: urls,
            });
            settingsService.getValueFromLocalStorage.mockReturnValue(
                of(settings)
            );
            jest.spyOn(settingsService, 'changeTheme');
            const dateLocales = TestBed.inject(AppDateLocaleService);

            component.initSettings();
            await fixture.whenStable();

            expect(dateLocales.use).toHaveBeenCalledWith(Language.SPANISH);
            expect(settingsService.changeTheme).toHaveBeenCalledWith(
                Theme.DarkTheme
            );
            expect(epgBridge.checkFreshness).toHaveBeenCalledWith(urls, 12);
            expect(epgService.fetchEpg).toHaveBeenCalledWith(urls);
            expect(snackBar.open).not.toHaveBeenCalled();
        }
    );

    it('normalizes legacy Portuguese before applying the startup language', () => {
        const settings: Settings = {
            ...DEFAULT_SETTINGS,
            language: 'pt' as Language,
        };
        settingsService.getValueFromLocalStorage.mockReturnValue(of(settings));

        component.initSettings();

        expect(TestBed.inject(AppDateLocaleService).use).toHaveBeenCalledWith(
            Language.PORTUGUESE_BRAZIL
        );
    });

    it('does not reimport a deleted source from a late startup freshness response', async () => {
        const settingsStore = TestBed.inject(SettingsStore);
        await settingsStore.loadSettings();
        const urls = [guideUrl];
        jest.spyOn(settingsStore, 'epgUrl').mockReturnValue(urls);
        settingsService.getValueFromLocalStorage.mockReturnValue(
            of({ ...DEFAULT_SETTINGS, epgUrl: urls })
        );
        let finishFreshness!: (value: {
            freshUrls: string[];
            staleUrls: string[];
        }) => void;
        let notifyStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            notifyStarted = resolve;
        });
        epgBridge.checkFreshness = jest.fn(
            () =>
                new Promise((resolve) => {
                    finishFreshness = resolve;
                    notifyStarted();
                })
        );
        component.initSettings();
        await started;
        expect(epgBridge.checkFreshness).toHaveBeenCalledWith(urls, 12);
        const sources = TestBed.inject(EpgSourceSettingsService);
        sources.revision.update((value) => value + 1);
        sources.changed$.next();
        finishFreshness({
            freshUrls: [],
            staleUrls: urls,
        });
        await fixture.whenStable();
        expect(epgService.fetchEpg).not.toHaveBeenCalledWith(urls);
    });

    it('does not fetch EPG settings when the EPG bridge cannot import EPG', async () => {
        const settings: Settings = {
            ...DEFAULT_SETTINGS,
            epgUrl: ['https://example.com/epg.xml'],
        };
        Object.assign(runtimeCapabilities, { supportsEpgImport: false });
        jest.spyOn(TestBed.inject(SettingsStore), 'epgUrl').mockReturnValue(
            settings.epgUrl
        );
        settingsService.getValueFromLocalStorage.mockReturnValue(of(settings));

        component.initSettings();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).not.toHaveBeenCalled();
        expect(epgService.fetchEpg).not.toHaveBeenCalled();
    });
});
