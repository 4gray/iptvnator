import { TestBed } from '@angular/core/testing';
import type { Router } from '@angular/router';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';

type AppRoutesModule = typeof import('./app.routes');

class MockSettingsComponent {}

class MockContextPanelLoader {
    static release: () => void = () => undefined;
    readonly load = jest.fn(
        () =>
            new Promise<void>((resolve) => {
                MockContextPanelLoader.release = resolve;
            })
    );
}

class MockPortalStores {
    readonly preloadXtream = jest.fn(() => Promise.resolve());
    readonly preloadStalker = jest.fn(() => Promise.resolve());
}

describe('app routes', () => {
    let workspaceRoute: import('@angular/router').Route | undefined;
    let workspaceChildren: Array<{
        canActivate?: unknown[];
        data?: Record<string, unknown>;
        loadChildren?: unknown;
        loadComponent?: unknown;
        path?: string;
        redirectTo?: unknown;
    }> = [];
    let resolveElectronOnlyGlobalSearchRoute: AppRoutesModule['resolveElectronOnlyGlobalSearchRoute'];
    let resolveRecordingsCapabilityRoute: AppRoutesModule['resolveRecordingsCapabilityRoute'];
    let resolveLabRoute: AppRoutesModule['resolveLabRoute'];

    beforeAll(async () => {
        jest.unstable_mockModule(
            '@iptvnator/playlist/m3u/feature-player',
            () => ({
                createM3uWorkspaceRoutes: () => [
                    {
                        path: '',
                        pathMatch: 'full',
                        redirectTo: 'all',
                    },
                    {
                        path: 'favorites',
                        data: {
                            mode: 'favorites',
                            portalType: 'm3u',
                            defaultScope: 'playlist',
                        },
                    },
                    {
                        path: 'recent',
                        data: {
                            mode: 'recent',
                            portalType: 'm3u',
                            defaultScope: 'playlist',
                        },
                    },
                    {
                        path: ':view',
                    },
                ],
            })
        );

        jest.unstable_mockModule('@iptvnator/portal/xtream/feature', () => ({
            createXtreamRoutes: () => [{ path: 'xtreams/:id' }],
        }));
        jest.unstable_mockModule('@iptvnator/portal/stalker/feature', () => ({
            createStalkerRoutes: () => [{ path: 'stalker/:id' }],
        }));
        jest.unstable_mockModule(
            '@iptvnator/workspace/shell/feature/context-panel-loader',
            () => ({ WorkspaceContextPanelLoader: MockContextPanelLoader })
        );
        jest.unstable_mockModule(
            '@iptvnator/workspace/shell/feature/portal-stores',
            () => ({ WorkspacePortalStoresService: MockPortalStores })
        );

        jest.unstable_mockModule(
            '@iptvnator/workspace/settings/feature',
            () => ({
                SettingsComponent: MockSettingsComponent,
            })
        );

        const appRoutes = await import('./app.routes');
        const { routes } = appRoutes;
        workspaceRoute = routes.find((route) => route.path === 'workspace');
        workspaceChildren = workspaceRoute?.children ?? [];
        resolveElectronOnlyGlobalSearchRoute =
            appRoutes.resolveElectronOnlyGlobalSearchRoute;
        resolveRecordingsCapabilityRoute =
            appRoutes.resolveRecordingsCapabilityRoute;
        resolveLabRoute = appRoutes.resolveLabRoute;
    });

    it('opens Explore only while its lab is on', () => {
        // The redirect URL itself stands in for the UrlTree.
        const router = {
            parseUrl: jest.fn((url: string) => url),
        } as unknown as Pick<Router, 'parseUrl'>;
        expect(
            resolveLabRoute(() => ({ explore: true }), 'explore', router)
        ).toBe(true);
        expect(
            resolveLabRoute(() => ({ explore: false }), 'explore', router)
        ).toBe('/workspace/settings/labs');
        expect(
            workspaceChildren.find((child) => child.path === 'explore')
                ?.canActivate
        ).toHaveLength(1);
        // Every lab screen is closed the same way while its switch is off.
        expect(
            resolveLabRoute(() => ({ explore: true }), 'sports', router)
        ).toBe('/workspace/settings/labs');
        expect(
            resolveLabRoute(() => ({ sports: true }), 'sports', router)
        ).toBe(true);
        expect(
            workspaceChildren.find((child) => child.path === 'sports')
                ?.canActivate
        ).toHaveLength(1);
        expect(
            resolveLabRoute(() => ({ sports: true }), 'forYou', router)
        ).toBe('/workspace/settings/labs');
        expect(
            resolveLabRoute(() => ({ forYou: true }), 'forYou', router)
        ).toBe(true);
        expect(
            workspaceChildren.find((child) => child.path === 'for-you')
                ?.canActivate
        ).toHaveLength(1);
    });

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('waits for the parental lock state before activating workspace children', async () => {
        let releaseLock!: () => void;
        const lockPending = new Promise<void>((resolve) => {
            releaseLock = resolve;
        });
        const initialize = jest.fn(() => lockPending);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        loadSettings: jest.fn().mockResolvedValue(undefined),
                    },
                },
                { provide: ParentalLockService, useValue: { initialize } },
            ],
        });
        const settingsReadyResolver =
            workspaceRoute?.resolve?.['settingsReady'];
        if (typeof settingsReadyResolver !== 'function') {
            throw new Error('resolver missing');
        }
        let resolved = false;
        const resolution = TestBed.runInInjectionContext(() =>
            Promise.resolve(
                (
                    settingsReadyResolver as import('@angular/router').ResolveFn<void>
                )(
                    {} as import('@angular/router').ActivatedRouteSnapshot,
                    {} as import('@angular/router').RouterStateSnapshot
                )
            )
        ).then(() => {
            resolved = true;
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(initialize).toHaveBeenCalled();
        expect(resolved).toBe(false);

        releaseLock();
        await resolution;
        expect(resolved).toBe(true);
    });

    it('waits for settings before activating workspace children', async () => {
        let releaseSettings!: () => void;
        const settingsPending = new Promise<void>((resolve) => {
            releaseSettings = resolve;
        });
        const loadSettings = jest.fn(() => settingsPending);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { loadSettings },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        initialize: jest.fn().mockResolvedValue(undefined),
                    },
                },
            ],
        });
        const settingsReadyResolver =
            workspaceRoute?.resolve?.['settingsReady'];

        expect(typeof settingsReadyResolver).toBe('function');
        if (typeof settingsReadyResolver !== 'function') {
            return;
        }

        const resolution = TestBed.runInInjectionContext(() =>
            Promise.resolve(
                (
                    settingsReadyResolver as import('@angular/router').ResolveFn<void>
                )(
                    {} as import('@angular/router').ActivatedRouteSnapshot,
                    {} as import('@angular/router').RouterStateSnapshot
                )
            )
        );
        let resolved = false;
        void resolution.then(() => {
            resolved = true;
        });

        await Promise.resolve();

        expect(loadSettings).toHaveBeenCalledTimes(1);
        expect(resolved).toBe(false);

        releaseSettings();

        await expect(resolution).resolves.toBeUndefined();
        expect(resolved).toBe(true);
    });

    it('lazy-loads M3U workspace routes through the feature boundary', async () => {
        const playlistRoute = workspaceChildren.find(
            (route) => route.path === 'playlists/:id'
        );
        const loadChildren = playlistRoute?.loadChildren as
            (() => Promise<typeof workspaceChildren>) | undefined;
        const m3uRoutes = (await loadChildren?.()) ?? [];
        const defaultRoute = m3uRoutes.find((route) => route.path === '');
        const favoritesRoute = m3uRoutes.find(
            (route) => route.path === 'favorites'
        );
        const recentRoute = m3uRoutes.find((route) => route.path === 'recent');
        const playerRoute = m3uRoutes.find((route) => route.path === ':view');

        expect(defaultRoute?.redirectTo).toBe('all');
        expect(favoritesRoute?.data).toEqual({
            mode: 'favorites',
            portalType: 'm3u',
            defaultScope: 'playlist',
        });
        expect(recentRoute?.data).toEqual({
            mode: 'recent',
            portalType: 'm3u',
            defaultScope: 'playlist',
        });

        expect(playerRoute).toBeDefined();
    });

    it('lazy-loads every settings section from the settings feature', async () => {
        const settingsRoute = workspaceChildren.find(
            (route) => route.path === 'settings'
        ) as import('@angular/router').Route | undefined;
        const sectionRoute = settingsRoute?.children?.find(
            (route) => route.path === ':section'
        );
        const loadComponent = sectionRoute?.loadComponent as
            (() => Promise<unknown>) | undefined;

        expect(sectionRoute?.canDeactivate).toHaveLength(1);
        await expect(loadComponent?.()).resolves.toBe(MockSettingsComponent);
    });

    it('adds a shared /workspace/global-recent route', async () => {
        const globalRecentRoute = workspaceChildren.find(
            (route) => route.path === 'global-recent'
        );

        expect(globalRecentRoute?.data).toEqual({
            mode: 'recent',
            defaultScope: 'all',
        });
        expect(typeof globalRecentRoute?.loadComponent).toBe('function');
    });

    it('adds a routed /workspace/search global search view', async () => {
        const globalSearchRoute = workspaceChildren.find(
            (route) => route.path === 'search'
        );

        expect(globalSearchRoute?.data).toEqual({
            isGlobalSearch: true,
        });
        expect(globalSearchRoute?.canActivate).toHaveLength(1);
        expect(typeof globalSearchRoute?.loadComponent).toBe('function');
    });

    it('redirects the Electron-only global search route in the web runtime', async () => {
        const redirectTree = { url: '/workspace/sources' };
        const parseUrl = jest.fn().mockReturnValue(redirectTree);

        const result = resolveElectronOnlyGlobalSearchRoute(
            { isElectron: false },
            { parseUrl }
        );

        expect(parseUrl).toHaveBeenCalledWith('/workspace/sources');
        expect(result).toBe(redirectTree);
    });

    it('guards the focused recording detail behind the recordings capability', async () => {
        const recordingRoute = workspaceChildren.find(
            (route) => route.path === 'downloads/recording/:recordingId'
        );

        expect(recordingRoute?.canActivate).toHaveLength(1);
    });

    it('redirects the recording detail to the manager without the capability', async () => {
        const redirectTree = { url: '/workspace/downloads' };
        const parseUrl = jest.fn().mockReturnValue(redirectTree);

        const result = resolveRecordingsCapabilityRoute(
            { supportsRecordings: false },
            { parseUrl }
        );

        expect(parseUrl).toHaveBeenCalledWith('/workspace/downloads');
        expect(result).toBe(redirectTree);
        expect(
            resolveRecordingsCapabilityRoute(
                { supportsRecordings: true },
                { parseUrl }
            )
        ).toBe(true);
    });

    it('uses a dynamic redirect for the default /workspace child route', async () => {
        const workspaceDefaultRoute = workspaceChildren.find(
            (route) => route.path === ''
        );

        expect(typeof workspaceDefaultRoute?.redirectTo).toBe('function');
    });

    it('protects the dashboard route behind a visibility guard', async () => {
        const dashboardRoute = workspaceChildren.find(
            (route) => route.path === 'dashboard'
        );

        expect(dashboardRoute?.canActivate).toHaveLength(1);
    });

    it.each([
        ['Xtream', 'xtreams/:id'],
        ['Stalker', 'stalker/:id'],
    ])(
        'resolves the %s routes only once the context panel and the store have loaded',
        async (_name, path) => {
            TestBed.configureTestingModule({
                providers: [MockContextPanelLoader, MockPortalStores],
            });
            const loader = TestBed.inject(MockContextPanelLoader);
            const route = workspaceChildren.find(
                (child) =>
                    child.path === '' &&
                    typeof child.loadChildren === 'function' &&
                    String(child.loadChildren).includes(
                        path.startsWith('x') ? 'xtream' : 'stalker'
                    )
            );
            expect(route).toBeDefined();

            let settled = false;
            const loaded = TestBed.runInInjectionContext(() =>
                (route?.loadChildren as () => Promise<unknown>)()
            ).then((routes) => {
                settled = true;
                return routes;
            });
            await new Promise((resolve) => setTimeout(resolve));

            expect(loader.load).toHaveBeenCalledTimes(1);
            const stores = TestBed.inject(MockPortalStores);
            expect(
                path.startsWith('x')
                    ? stores.preloadXtream
                    : stores.preloadStalker
            ).toHaveBeenCalledTimes(1);
            expect(
                path.startsWith('x')
                    ? stores.preloadStalker
                    : stores.preloadXtream
            ).not.toHaveBeenCalled();
            expect(settled).toBe(false);
            MockContextPanelLoader.release();
            await expect(loaded).resolves.toEqual([{ path }]);
        }
    );
});
