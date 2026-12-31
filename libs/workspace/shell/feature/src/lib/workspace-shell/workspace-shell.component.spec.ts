import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
    Component,
    Directive,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { SettingsStore } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { EmbeddedMpvOverlayVisibilityService } from '@iptvnator/ui/playback';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterOutlet, provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import {
    WorkspaceShellContextDrawerService,
    WorkspacePortalContext,
    WorkspaceShellContextPanel,
} from '@iptvnator/workspace/shell/util';
import { LayoutSlideDirective } from './layout-slide.directive';
import { TrafficLightsClearanceDirective } from './traffic-lights-clearance.directive';
import { WorkspaceShellComponent } from './workspace-shell.component';
import { WorkspaceShellFacade } from './services/workspace-shell.facade';
import { WorkspaceKeyboardShortcutsService } from '../workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service';

@Component({
    selector: 'app-workspace-shell-server-banner',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellServerBannerComponent {}

@Component({
    selector: 'app-workspace-shell-rail',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellRailComponent {
    readonly isMacOS = input(false);
    readonly workspaceLinks = input<unknown[]>([]);
    readonly primaryContextLinks = input<unknown[]>([]);
    readonly secondaryContextLinks = input<unknown[]>([]);
    readonly selectedSection = input<string | null>(null);
    readonly railProviderClass = input('');
    readonly isSettingsRoute = input(false);
}

@Component({
    selector: 'app-workspace-shell-tab-bar',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellTabBarComponent {
    readonly workspaceLinks = input<unknown[]>([]);
    readonly primaryContextLinks = input<unknown[]>([]);
    readonly secondaryContextLinks = input<unknown[]>([]);
    readonly selectedSection = input<string | null>(null);
    readonly isSettingsRoute = input(false);
    readonly addSourceRequested = output<void>();
}

@Component({
    selector: 'app-workspace-shell-header',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellHeaderComponent {
    readonly addSourceInTabBar = input(false);
    readonly backTarget = input<unknown>(null);
    readonly playlistTitle = input('');
    readonly playlistSubtitle = input('');
    readonly searchQuery = input('');
    readonly canUseSearch = input(false);
    readonly searchPlaceholder = input('');
    readonly searchScopeLabel = input('');
    readonly searchStatusLabel = input('');
    readonly canClearCategoryScope = input(false);
    readonly headerShortcut = input<unknown>(null);
    readonly isElectron = input(false);
    readonly hasNoPlaylists = input(false);
    readonly isDownloadsView = input(false);
    readonly activeDownloadsCount = input(0);
    readonly isSettingsRoute = input(false);
    readonly isLibraryRoute = input(false);
    readonly showContextDrawerToggle = input(false);
    readonly isContextDrawerOpen = input(false);
    readonly isFavoriteFolderDrawer = input(false);
    readonly contextDrawerToggleAriaKey = input('');
    readonly contextDrawerTooltipKey = input('');
    readonly catalogSync = input<unknown>(null);
    readonly catalogSyncActionRequested = output<void>();
    readonly headerSidebarToggle = input<unknown>(null);
    readonly parentalLockState = input<'off' | 'locked' | 'unlocked'>('off');
    readonly backRequested = output<void>();
    readonly searchChanged = output<string>();
    readonly searchSubmitted = output<string>();
    readonly commandPaletteRequested = output<void>();
    readonly addPlaylistRequested = output<void>();
    readonly headerShortcutRequested = output<void>();
    readonly downloadsRequested = output<void>();
    readonly headerSidebarToggleRequested = output<void>();
    readonly parentalLockToggleRequested = output<void>();
    readonly contextDrawerToggleRequested = output<void>();
    readonly clearCategoryScopeRequested = output<void>();

    focusSearchInput = jest.fn();
    containsSearchInput = jest.fn(() => false);
    focusContextDrawerToggle = jest.fn(() => true);
}

@Component({
    selector: 'app-workspace-catalog-rail-restore',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceCatalogRailRestoreComponent {}

@Component({
    selector: 'app-workspace-shell-context-sidebar',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellContextSidebarComponent {
    readonly variant = input<WorkspaceShellContextPanel>('none');
    readonly context = input<WorkspacePortalContext | null>(null);
    readonly section = input<string | null>(null);
    readonly hasPlaylists = input(false);
    readonly panelLabel = input('');
    readonly frozen = input(false);
}

@Component({
    selector: 'app-external-playback-dock',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockExternalPlaybackDockComponent {
    readonly session = input<unknown>(null);
    readonly showPreviousAction = input(false);
    readonly previousClicked = output<void>();
    readonly showNextAction = input(false);
    readonly nextClicked = output<void>();
    readonly closeClicked = output<void>();
    readonly dismissClicked = output<void>();
}

@Component({
    selector: 'app-playlist-drop-overlay',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockPlaylistDropOverlayComponent {
    readonly state = input<unknown>({ kind: 'idle' });
}

@Directive({
    selector: '[appPlaylistDropZone]',
    exportAs: 'playlistDropZone',
    standalone: true,
})
class MockPlaylistDropZoneDirective {
    readonly overlayState = signal({ kind: 'idle' });
}

@Component({
    selector: 'app-workspace-shell-import-overlay',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceShellImportOverlayComponent {
    readonly contained = input(false);
}

class MockWorkspaceKeyboardShortcutsService {
    openShortcutsDialog = jest.fn();
}

const mockSettingsStore = {
    provide: SettingsStore,
    useValue: { player: signal(VideoPlayer.VideoJs) },
};

class MockWorkspaceShellFacade {
    readonly backTarget = signal(null);
    goBack = jest.fn();
    readonly workspaceLinks = signal([]);
    readonly primaryContextLinks = signal([]);
    readonly secondaryContextLinks = signal([]);
    readonly currentSection = signal<string | null>(null);
    readonly railProviderClass = signal('rail-context-region');
    readonly isSettingsRoute = signal(false);
    readonly isLibraryRoute = signal(false);
    readonly playlistTitle = signal('Playlist A');
    readonly playlistSubtitle = signal('Subtitle');
    readonly canOpenPlaylistInfo = signal(true);
    readonly canOpenAccountInfo = signal(true);
    readonly searchQuery = signal('');
    readonly canUseSearch = signal(true);
    readonly searchPlaceholder = signal(
        'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER'
    );
    readonly searchScopeLabel = signal('Movies / All Items');
    readonly searchStatusLabel = signal('');
    readonly canClearCategoryScope = signal(false);
    clearCategoryScope = jest.fn();
    readonly headerShortcut = signal(null);
    readonly canRefreshPlaylist = signal(false);
    readonly hasNoPlaylists = signal(false);
    readonly isDownloadsView = signal(false);
    readonly activeDownloadsCount = signal(3);
    readonly headerSidebarToggle = signal(null);
    toggleLiveSidebar = jest.fn();
    readonly parentalLockState = signal<'off' | 'locked' | 'unlocked'>('off');
    toggleParentalLock = jest.fn();
    readonly showContextPanel = signal(true);
    readonly isContextPanelFrozen = signal(false);
    readonly hasContextPanelContent = signal(true);
    readonly contextDrawerLabelKeys = signal({
        aria: 'WORKSPACE.SHELL.CONTEXT_DRAWER_SETTINGS_TOGGLE',
        tooltip: 'WORKSPACE.SHELL.CONTEXT_DRAWER_SETTINGS_TOOLTIP',
    });
    readonly contextPanel = signal<WorkspaceShellContextPanel>('settings');
    readonly currentContext = signal<WorkspacePortalContext | null>(null);
    readonly showExternalPlaybackBar = signal(true);
    readonly externalPlaybackSession = signal({ id: 'session-1' });
    readonly canRequestExternalPrevious = signal(false);
    requestExternalPrevious = jest.fn();
    readonly canRequestExternalNext = signal(false);
    requestExternalNext = jest.fn();
    readonly showXtreamImportOverlay = signal(false);
    readonly catalogSyncView = signal<unknown>(null);
    runCatalogSyncAction = jest.fn();
    readonly xtreamImportCount = signal(0);
    readonly xtreamItemsToImport = signal(0);
    readonly xtreamActiveImportCount = signal(0);
    readonly xtreamActiveItemsToImport = signal(0);
    readonly xtreamImportTitleLabel = signal(
        'WORKSPACE.SHELL.XTREAM_IMPORT_TITLE'
    );
    readonly xtreamImportSourceLabel = signal(
        'WORKSPACE.SHELL.XTREAM_IMPORT_REMOTE_BADGE'
    );
    readonly xtreamImportPhaseLabel = signal(
        'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
    );
    readonly xtreamImportDetailLabel = signal(
        'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_REMOTE'
    );
    readonly xtreamImportProgressLabel = signal('');
    readonly xtreamImportPhaseTone = signal<'remote' | 'local' | null>(
        'remote'
    );
    readonly canCancelXtreamImport = signal(false);
    readonly isCancellingXtreamImport = signal(false);
    readonly isMacOS = true;
    readonly isElectron = true;

    onSearchInput = jest.fn();
    onSearchEnter = jest.fn();
    openCommandPalette = jest.fn();
    openGlobalSearch = jest.fn();
    openAddPlaylistDialog = jest.fn();
    runHeaderShortcut = jest.fn();
    refreshCurrentPlaylist = jest.fn();
    openDownloadsShortcut = jest.fn();
    openPlaylistInfo = jest.fn();
    openAccountInfo = jest.fn();
    openAccountInfoFor = jest.fn();
    closeActiveExternalSession = jest.fn();
    dismissActiveExternalSession = jest.fn();
    cancelXtreamImport = jest.fn();
}

/**
 * The context sidebar, the import overlay and the external playback dock sit
 * in `@defer` blocks, so they appear one async turn after their condition.
 */
async function deferredBlocksRendered(
    fixture: ComponentFixture<unknown>
): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
}

describe('WorkspaceShellComponent', () => {
    it('creates and renders the shell composition with mocked children', async () => {
        const facade = new MockWorkspaceShellFacade();

        await TestBed.configureTestingModule({
            imports: [WorkspaceShellComponent],
            providers: [
                provideRouter([]),
                mockSettingsStore,
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellComponent, {
                set: {
                    imports: [
                        CdkTrapFocus,
                        RouterOutlet,
                        TranslatePipe,
                        MockExternalPlaybackDockComponent,
                        MockPlaylistDropOverlayComponent,
                        MockPlaylistDropZoneDirective,
                        MockWorkspaceCatalogRailRestoreComponent,
                        MockWorkspaceShellContextSidebarComponent,
                        MockWorkspaceShellHeaderComponent,
                        MockWorkspaceShellImportOverlayComponent,
                        MockWorkspaceShellRailComponent,
                        MockWorkspaceShellTabBarComponent,
                        MockWorkspaceShellServerBannerComponent,
                        TrafficLightsClearanceDirective,
                        LayoutSlideDirective,
                    ],
                    providers: [
                        {
                            provide: WorkspaceShellFacade,
                            useValue: facade,
                        },
                        {
                            provide: WorkspaceKeyboardShortcutsService,
                            useClass: MockWorkspaceKeyboardShortcutsService,
                        },
                        {
                            provide: EmbeddedMpvOverlayVisibilityService,
                            useValue: {
                                acquireExternalModalSurface: () => () =>
                                    undefined,
                            },
                        },
                        WorkspaceShellContextDrawerService,
                    ],
                },
            })
            .compileComponents();

        const fixture = TestBed.createComponent(WorkspaceShellComponent);
        fixture.detectChanges();
        await deferredBlocksRendered(fixture);

        expect(fixture.componentInstance).toBeTruthy();
        expect(
            fixture.nativeElement.querySelector('app-workspace-shell-rail')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-workspace-shell-header')
        ).not.toBeNull();
        const header = fixture.debugElement.query(
            By.directive(MockWorkspaceShellHeaderComponent)
        ).componentInstance as MockWorkspaceShellHeaderComponent;
        expect(header.activeDownloadsCount()).toBe(3);
        // macOS: the rail and header read the traffic-light clearance.
        expect(
            (
                fixture.nativeElement.querySelector(
                    '.workspace-shell'
                ) as HTMLElement
            ).style.getPropertyValue('--traffic-lights-clear-x')
        ).toMatch(/px$/);
        expect(
            fixture.nativeElement.querySelector(
                'app-workspace-shell-context-sidebar'
            )
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-external-playback-dock')
        ).not.toBeNull();
        const externalDock = fixture.debugElement.query(
            By.directive(MockExternalPlaybackDockComponent)
        ).componentInstance as MockExternalPlaybackDockComponent;
        externalDock.dismissClicked.emit();
        expect(facade.dismissActiveExternalSession).toHaveBeenCalledTimes(1);
    });

    it('renders the xtream import overlay child only when the facade flag is true', async () => {
        const facade = new MockWorkspaceShellFacade();

        await TestBed.configureTestingModule({
            imports: [WorkspaceShellComponent],
            providers: [
                provideRouter([]),
                mockSettingsStore,
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellComponent, {
                set: {
                    imports: [
                        CdkTrapFocus,
                        RouterOutlet,
                        TranslatePipe,
                        MockExternalPlaybackDockComponent,
                        MockPlaylistDropOverlayComponent,
                        MockPlaylistDropZoneDirective,
                        MockWorkspaceCatalogRailRestoreComponent,
                        MockWorkspaceShellContextSidebarComponent,
                        MockWorkspaceShellHeaderComponent,
                        MockWorkspaceShellImportOverlayComponent,
                        MockWorkspaceShellRailComponent,
                        MockWorkspaceShellTabBarComponent,
                        MockWorkspaceShellServerBannerComponent,
                        TrafficLightsClearanceDirective,
                        LayoutSlideDirective,
                    ],
                    providers: [
                        {
                            provide: WorkspaceShellFacade,
                            useValue: facade,
                        },
                        {
                            provide: WorkspaceKeyboardShortcutsService,
                            useClass: MockWorkspaceKeyboardShortcutsService,
                        },
                        {
                            provide: EmbeddedMpvOverlayVisibilityService,
                            useValue: {
                                acquireExternalModalSurface: () => () =>
                                    undefined,
                            },
                        },
                        WorkspaceShellContextDrawerService,
                    ],
                },
            })
            .compileComponents();

        const fixture = TestBed.createComponent(WorkspaceShellComponent);
        fixture.detectChanges();
        await deferredBlocksRendered(fixture);

        expect(
            fixture.nativeElement.querySelector(
                'app-workspace-shell-import-overlay'
            )
        ).toBeNull();

        facade.showXtreamImportOverlay.set(true);
        fixture.detectChanges();
        await deferredBlocksRendered(fixture);

        // An import or refresh covers only the content pane, so the rail
        // and header stay usable.
        expect(
            fixture.nativeElement.querySelector(
                '.workspace-content-frame app-workspace-shell-import-overlay'
            )
        ).not.toBeNull();
    });

    it('restores the legacy skeleton shimmer behind its kill switch', async () => {
        const facade = new MockWorkspaceShellFacade();

        await TestBed.configureTestingModule({
            imports: [WorkspaceShellComponent],
            providers: [
                provideRouter([]),
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellComponent, {
                set: {
                    imports: [
                        CdkTrapFocus,
                        RouterOutlet,
                        TranslatePipe,
                        MockExternalPlaybackDockComponent,
                        MockPlaylistDropOverlayComponent,
                        MockPlaylistDropZoneDirective,
                        MockWorkspaceCatalogRailRestoreComponent,
                        MockWorkspaceShellContextSidebarComponent,
                        MockWorkspaceShellHeaderComponent,
                        MockWorkspaceShellImportOverlayComponent,
                        MockWorkspaceShellRailComponent,
                        MockWorkspaceShellTabBarComponent,
                        MockWorkspaceShellServerBannerComponent,
                        TrafficLightsClearanceDirective,
                        LayoutSlideDirective,
                    ],
                    providers: [
                        {
                            provide: WorkspaceShellFacade,
                            useValue: facade,
                        },
                        {
                            provide: WorkspaceKeyboardShortcutsService,
                            useClass: MockWorkspaceKeyboardShortcutsService,
                        },
                        {
                            provide: EmbeddedMpvOverlayVisibilityService,
                            useValue: {
                                acquireExternalModalSurface: () => () =>
                                    undefined,
                            },
                        },
                        WorkspaceShellContextDrawerService,
                    ],
                },
            })
            .compileComponents();

        localStorage.setItem('ui:skeleton-shimmer', 'legacy');
        try {
            TestBed.createComponent(WorkspaceShellComponent);
            expect(document.documentElement.dataset['legacyShimmer']).toBe('');
        } finally {
            localStorage.removeItem('ui:skeleton-shimmer');
            delete document.documentElement.dataset['legacyShimmer'];
        }
    });

    it('opens the routed global search and focuses header search on Ctrl/Cmd+F', async () => {
        jest.useFakeTimers();
        const facade = new MockWorkspaceShellFacade();

        await TestBed.configureTestingModule({
            imports: [WorkspaceShellComponent],
            providers: [
                provideRouter([]),
                mockSettingsStore,
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellComponent, {
                set: {
                    imports: [
                        CdkTrapFocus,
                        RouterOutlet,
                        TranslatePipe,
                        MockExternalPlaybackDockComponent,
                        MockPlaylistDropOverlayComponent,
                        MockPlaylistDropZoneDirective,
                        MockWorkspaceCatalogRailRestoreComponent,
                        MockWorkspaceShellContextSidebarComponent,
                        MockWorkspaceShellHeaderComponent,
                        MockWorkspaceShellImportOverlayComponent,
                        MockWorkspaceShellRailComponent,
                        MockWorkspaceShellTabBarComponent,
                        MockWorkspaceShellServerBannerComponent,
                        TrafficLightsClearanceDirective,
                        LayoutSlideDirective,
                    ],
                    providers: [
                        {
                            provide: WorkspaceShellFacade,
                            useValue: facade,
                        },
                        {
                            provide: WorkspaceKeyboardShortcutsService,
                            useClass: MockWorkspaceKeyboardShortcutsService,
                        },
                        {
                            provide: EmbeddedMpvOverlayVisibilityService,
                            useValue: {
                                acquireExternalModalSurface: () => () =>
                                    undefined,
                            },
                        },
                        WorkspaceShellContextDrawerService,
                    ],
                },
            })
            .compileComponents();

        const fixture = TestBed.createComponent(WorkspaceShellComponent);
        fixture.detectChanges();
        const header = fixture.debugElement.query(
            By.directive(MockWorkspaceShellHeaderComponent)
        ).componentInstance as MockWorkspaceShellHeaderComponent;
        const event = new KeyboardEvent('keydown', {
            key: 'f',
            metaKey: true,
            bubbles: true,
            cancelable: true,
        });

        document.dispatchEvent(event);
        jest.runOnlyPendingTimers();

        expect(event.defaultPrevented).toBe(true);
        expect(facade.openGlobalSearch).toHaveBeenCalledWith('');
        expect(header.focusSearchInput).toHaveBeenCalledWith({ select: true });

        // On settings the header search is the settings search, so find
        // focuses it in place instead of leaving for global search.
        facade.openGlobalSearch.mockClear();
        header.focusSearchInput.mockClear();
        facade.isSettingsRoute.set(true);
        const settingsEvent = new KeyboardEvent('keydown', {
            key: 'f',
            metaKey: true,
            bubbles: true,
            cancelable: true,
        });

        document.dispatchEvent(settingsEvent);
        jest.runOnlyPendingTimers();

        expect(settingsEvent.defaultPrevented).toBe(true);
        expect(facade.openGlobalSearch).not.toHaveBeenCalled();
        expect(header.focusSearchInput).toHaveBeenCalledWith({ select: true });
        jest.useRealTimers();
    });

    async function createDrawerFixture(facade: MockWorkspaceShellFacade) {
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellComponent],
            providers: [
                provideRouter([]),
                mockSettingsStore,
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellComponent, {
                set: {
                    imports: [
                        CdkTrapFocus,
                        RouterOutlet,
                        TranslatePipe,
                        MockExternalPlaybackDockComponent,
                        MockPlaylistDropOverlayComponent,
                        MockPlaylistDropZoneDirective,
                        MockWorkspaceCatalogRailRestoreComponent,
                        MockWorkspaceShellContextSidebarComponent,
                        MockWorkspaceShellHeaderComponent,
                        MockWorkspaceShellImportOverlayComponent,
                        MockWorkspaceShellRailComponent,
                        MockWorkspaceShellTabBarComponent,
                        MockWorkspaceShellServerBannerComponent,
                        TrafficLightsClearanceDirective,
                        LayoutSlideDirective,
                    ],
                    providers: [
                        {
                            provide: WorkspaceShellFacade,
                            useValue: facade,
                        },
                        {
                            provide: WorkspaceKeyboardShortcutsService,
                            useClass: MockWorkspaceKeyboardShortcutsService,
                        },
                        {
                            provide: EmbeddedMpvOverlayVisibilityService,
                            useValue: {
                                acquireExternalModalSurface: () => () =>
                                    undefined,
                            },
                        },
                        WorkspaceShellContextDrawerService,
                    ],
                },
            })
            .compileComponents();

        return TestBed.createComponent(WorkspaceShellComponent);
    }

    it('hands off the main landmark and lost focus between handheld settings pages without interrupting search', async () => {
        const fixture = await createDrawerFixture(
            new MockWorkspaceShellFacade()
        );
        const drawer = fixture.componentInstance.contextDrawer;
        const index = signal(true);
        jest.spyOn(drawer, 'handheldSettings').mockReturnValue(true);
        jest.spyOn(drawer, 'settingsIndexOpen').mockImplementation(index);
        fixture.detectChanges();
        const root: HTMLElement = fixture.nativeElement;
        const menu = root.querySelector<HTMLElement>(
            '.handheld-settings-menu'
        )!;
        const content = root.querySelector('main')!;
        expect(menu.getAttribute('role')).toBe('main');
        expect(content.hasAttribute('inert')).toBe(true);

        menu.focus();
        index.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(menu.hasAttribute('role')).toBe(false);
        expect(content.hasAttribute('inert')).toBe(false);
        expect(document.activeElement).toBe(content);

        index.set(true);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(document.activeElement).toBe(menu);
        const search = document.createElement('input');
        root.querySelector('app-workspace-shell-header')!.append(search);
        search.focus();
        index.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(document.activeElement).toBe(search);
    });

    it('opens and closes the context drawer via the toggle, backdrop and Escape', async () => {
        jest.useFakeTimers();
        const facade = new MockWorkspaceShellFacade();
        const fixture = await createDrawerFixture(facade);
        fixture.detectChanges();
        // Fake timers are on, so `whenStable()` would wait for ever: step
        // the deferred sidebar block in by hand.
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        const sidebar = () =>
            fixture.nativeElement.querySelector(
                'app-workspace-shell-context-sidebar'
            ) as HTMLElement;
        const backdrop = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="context-drawer-backdrop"]'
            ) as HTMLElement | null;

        // Closed by default: no backdrop, no drawer-open class.
        expect(backdrop()).toBeNull();
        expect(sidebar().classList.contains('drawer-open')).toBe(false);

        const header = fixture.debugElement.query(
            By.directive(MockWorkspaceShellHeaderComponent)
        ).componentInstance as MockWorkspaceShellHeaderComponent;
        expect(header.showContextDrawerToggle()).toBe(true);

        header.contextDrawerToggleRequested.emit();
        fixture.detectChanges();
        expect(sidebar().classList.contains('drawer-open')).toBe(true);
        expect(header.isContextDrawerOpen()).toBe(true);
        // Assistive technology must hear a named modal surface open —
        // dialog semantics exist only while the drawer is open.
        expect(sidebar().getAttribute('role')).toBe('dialog');
        expect(sidebar().getAttribute('aria-modal')).toBe('true');
        expect(sidebar().getAttribute('aria-label')).toBe(
            'WORKSPACE.SHELL.CONTEXT_DRAWER_SETTINGS_TOOLTIP'
        );
        // The open drawer is modal: everything behind the backdrop leaves
        // the focus order and the accessibility tree via `inert`.
        expect(
            fixture.nativeElement
                .querySelector('.workspace-content')
                .hasAttribute('inert')
        ).toBe(true);
        expect(
            fixture.nativeElement
                .querySelector('app-workspace-shell-header')
                .hasAttribute('inert')
        ).toBe(true);
        expect(
            fixture.nativeElement
                .querySelector('app-workspace-shell-rail')
                .hasAttribute('inert')
        ).toBe(true);

        backdrop()?.click();
        fixture.detectChanges();
        expect(backdrop()).toBeNull();
        expect(sidebar().classList.contains('drawer-open')).toBe(false);
        // Closed again: back to a plain landmark, no dialog semantics.
        expect(sidebar().getAttribute('role')).toBeNull();
        expect(sidebar().getAttribute('aria-modal')).toBeNull();
        expect(
            fixture.nativeElement
                .querySelector('.workspace-content')
                .hasAttribute('inert')
        ).toBe(false);
        // Closing must hand focus back to the toggle: the closed drawer is
        // visibility: hidden, so focus left inside it would drop to <body>.
        // The restore is deferred past the render that un-inerts the header.
        jest.runOnlyPendingTimers();
        expect(header.focusContextDrawerToggle).toHaveBeenCalled();

        header.contextDrawerToggleRequested.emit();
        fixture.detectChanges();
        expect(sidebar().classList.contains('drawer-open')).toBe(true);

        const escapeWhileOpen = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(escapeWhileOpen);
        fixture.detectChanges();
        expect(sidebar().classList.contains('drawer-open')).toBe(false);
        // Consumed, so downstream Escape handlers (inline player close,
        // controls shortcuts) skip it — one keypress must not close both
        // the drawer and the obscured playback surface.
        expect(escapeWhileOpen.defaultPrevented).toBe(true);

        // With the drawer closed the shell must leave Escape alone.
        const escapeWhileClosed = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(escapeWhileClosed);
        expect(escapeWhileClosed.defaultPrevented).toBe(false);

        // Ctrl/Cmd+F must not navigate to global search while the drawer is
        // modal — it would act on the obscured, inert background.
        header.contextDrawerToggleRequested.emit();
        fixture.detectChanges();
        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'f',
                metaKey: true,
                bubbles: true,
                cancelable: true,
            })
        );
        jest.runOnlyPendingTimers();
        expect(facade.openGlobalSearch).not.toHaveBeenCalled();

        // A Favorites tab can hide the panel without emitting NavigationEnd.
        facade.showContextPanel.set(false);
        fixture.detectChanges();
        expect(fixture.componentInstance.contextDrawer.isOpen()).toBe(false);
        expect(header.isContextDrawerOpen()).toBe(false);
        expect(backdrop()).toBeNull();

        jest.runOnlyPendingTimers();
        jest.useRealTimers();
    });
});
