import { inject, Injector } from '@angular/core';
import { Router, Routes } from '@angular/router';
import {
    ParentalLockService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { isLabEnabled, type LabId } from '@iptvnator/shared/interfaces';
import { WorkspaceStartupPreferencesService } from '@iptvnator/workspace/shell/util';
import {
    serverAccessGuard,
    serverSignInGuard,
} from './server-storage/server-access.guard';
import {
    profilePickerGuard,
    profilePickerRouteGuard,
} from './profiles/profile-picker.guard';
import { settingsUnsavedChangesGuard } from '@iptvnator/workspace/shell/util';

// Portal routes open with the category panel in the shell sidebar and read
// their store through the shell. Both load with the route's own chunk, so
// the route renders with them in the same pass instead of one change
// detection later. A failed load leaves it to the shell's own fallback.
function withPortalShell<T>(
    routes: Promise<T>,
    provider: 'xtreams' | 'stalker'
): Promise<T> {
    const injector = inject(Injector);
    const panel =
        import('@iptvnator/workspace/shell/feature/context-panel-loader').then(
            ({ WorkspaceContextPanelLoader }) =>
                injector.get(WorkspaceContextPanelLoader).load()
        );
    const store =
        import('@iptvnator/workspace/shell/feature/portal-stores').then(
            ({ WorkspacePortalStoresService }): Promise<void> => {
                // Only the chunk: the store itself is created by the shell
                // during the route's first render, in the same pass.
                const stores = injector.get(WorkspacePortalStoresService);
                return provider === 'xtreams'
                    ? stores.preloadXtream()
                    : stores.preloadStalker();
            }
        );
    return Promise.all([routes, panel, store.catch(() => undefined)]).then(
        ([loaded]) => loaded
    );
}

// The workspace activates only once settings AND the parental lock state
// (PIN, lock store) are known: before that the lock reads as off and a
// slower IndexedDB read would let the catalogs admit protected rows.
const settingsReadyResolver = async () => {
    const settingsStore = inject(SettingsStore);
    const parentalLock = inject(ParentalLockService);
    await Promise.all([
        settingsStore.loadSettings(),
        parentalLock.initialize(),
    ]);
};

const workspaceEntryRedirect = async () =>
    inject(WorkspaceStartupPreferencesService).resolveInitialWorkspacePath();

const dashboardAccessGuard = async () => {
    const startupPreferences = inject(WorkspaceStartupPreferencesService);
    const router = inject(Router);
    const redirectPath = await startupPreferences.resolveDashboardPath();

    return redirectPath === '/workspace/dashboard'
        ? true
        : router.parseUrl(redirectPath);
};

export function resolveElectronOnlyGlobalSearchRoute(
    runtime: Pick<RuntimeCapabilitiesService, 'isElectron'>,
    router: Pick<Router, 'parseUrl'>
) {
    return runtime.isElectron ? true : router.parseUrl('/workspace/sources');
}

const electronOnlyGlobalSearchGuard = () => {
    return resolveElectronOnlyGlobalSearchRoute(
        inject(RuntimeCapabilitiesService),
        inject(Router)
    );
};

/**
 * A Settings → Labs experiment's route: with the lab off its URL leads to
 * Settings → Labs, where it can be switched on.
 */
export function resolveLabRoute(
    labs: () => unknown,
    id: LabId,
    router: Pick<Router, 'parseUrl'>
) {
    return isLabEnabled(labs(), id)
        ? true
        : router.parseUrl('/workspace/settings/labs');
}

// Guards run before the workspace's settings resolver: on a cold start the
// lab would still read as off, so wait for the stored settings first.
const labRouteGuard = (id: LabId) => async () => {
    const settingsStore = inject(SettingsStore);
    const router = inject(Router);
    await settingsStore.loadSettings();
    return resolveLabRoute(settingsStore.resolvedLabs, id, router);
};

/**
 * The focused recording detail depends on `RecordingsService`, whose list
 * never becomes authoritative without the recordings capability — the PWA
 * would render a permanently blank workspace instead of the not-found
 * redirect. Send it to the manager, which owns its own unavailable state.
 */
export function resolveRecordingsCapabilityRoute(
    runtime: Pick<RuntimeCapabilitiesService, 'supportsRecordings'>,
    router: Pick<Router, 'parseUrl'>
) {
    return runtime.supportsRecordings
        ? true
        : router.parseUrl('/workspace/downloads');
}

const recordingsCapabilityGuard = () => {
    return resolveRecordingsCapabilityRoute(
        inject(RuntimeCapabilitiesService),
        inject(Router)
    );
};

export const routes: Routes = [
    {
        path: '',
        pathMatch: 'full',
        redirectTo: 'workspace',
    },
    {
        path: 'workspace',
        canActivate: [serverAccessGuard, profilePickerGuard],
        resolve: {
            settingsReady: settingsReadyResolver,
        },
        loadComponent: () =>
            import('@iptvnator/workspace/shell/feature').then(
                (c) => c.WorkspaceShellComponent
            ),
        children: [
            {
                path: '',
                pathMatch: 'full',
                redirectTo: workspaceEntryRedirect,
            },
            {
                path: 'dashboard',
                canActivate: [dashboardAccessGuard],
                loadComponent: () =>
                    import('@iptvnator/workspace/dashboard/feature').then(
                        (c) => c.WorkspaceDashboardRailsComponent
                    ),
            },
            {
                path: 'sources',
                loadComponent: () =>
                    import('@iptvnator/workspace/shell/feature/sources').then(
                        (c) => c.WorkspaceSourcesComponent
                    ),
            },
            {
                path: 'sources/:sourceId/channels',
                loadComponent: () =>
                    import('@iptvnator/portal/channel-editor/feature').then(
                        (c) => c.ChannelEditorPageComponent
                    ),
            },
            {
                path: 'playlists/:id',
                loadChildren: () =>
                    import('@iptvnator/playlist/m3u/feature-player').then((m) =>
                        m.createM3uWorkspaceRoutes()
                    ),
            },
            {
                path: 'global-favorites',
                data: {
                    mode: 'favorites',
                    defaultScope: 'all',
                },
                loadComponent: () =>
                    import('./global-collection-route.component').then(
                        (c) => c.GlobalCollectionRouteComponent
                    ),
            },
            {
                path: 'global-recent',
                data: {
                    mode: 'recent',
                    defaultScope: 'all',
                },
                loadComponent: () =>
                    import('./global-collection-route.component').then(
                        (c) => c.GlobalCollectionRouteComponent
                    ),
            },
            {
                path: 'search',
                canActivate: [electronOnlyGlobalSearchGuard],
                data: {
                    isGlobalSearch: true,
                },
                loadComponent: () =>
                    import('./global-search-route.component').then(
                        (c) => c.GlobalSearchRouteComponent
                    ),
            },
            {
                path: 'explore',
                canActivate: [labRouteGuard('explore')],
                loadComponent: () =>
                    import('./explore-route.component').then(
                        (c) => c.ExploreRouteComponent
                    ),
            },
            {
                path: 'for-you',
                canActivate: [labRouteGuard('forYou')],
                loadComponent: () =>
                    import('@iptvnator/workspace/dashboard/feature').then(
                        (c) => c.ForYouComponent
                    ),
            },
            {
                path: 'library',
                canActivate: [labRouteGuard('library')],
                loadComponent: () =>
                    import('@iptvnator/workspace/dashboard/feature').then(
                        (c) => c.LibraryComponent
                    ),
            },
            {
                path: 'sports',
                canActivate: [labRouteGuard('sports')],
                loadComponent: () =>
                    import('./sports-route.component').then(
                        (c) => c.SportsRouteComponent
                    ),
            },
            {
                path: 'downloads/recording/:recordingId',
                canActivate: [recordingsCapabilityGuard],
                loadComponent: () =>
                    import('@iptvnator/portal/downloads/feature').then(
                        (c) => c.RecordingDetailComponent
                    ),
            },
            {
                path: 'downloads/:downloadId',
                loadComponent: () =>
                    import('@iptvnator/portal/downloads/feature').then(
                        (c) => c.DownloadOfflineDetailComponent
                    ),
            },
            {
                path: 'downloads',
                loadComponent: () =>
                    import('@iptvnator/portal/downloads/feature').then(
                        (c) => c.DownloadsComponent
                    ),
            },
            {
                path: '',
                loadChildren: () =>
                    withPortalShell(
                        import('@iptvnator/portal/xtream/feature').then((m) =>
                            m.createXtreamRoutes()
                        ),
                        'xtreams'
                    ),
            },
            {
                path: '',
                loadChildren: () =>
                    withPortalShell(
                        import('@iptvnator/portal/stalker/feature').then((m) =>
                            m.createStalkerRoutes()
                        ),
                        'stalker'
                    ),
            },
            {
                path: 'settings',
                children: [
                    {
                        path: '',
                        pathMatch: 'full',
                        redirectTo: 'general',
                    },
                    {
                        // One routed component for every section: the same
                        // instance survives :section param changes (default
                        // route reuse), so the settings form — and its dirty
                        // state — persists while the user moves between
                        // section pages. The guard only intercepts leaving
                        // the settings area with unsaved edits.
                        path: ':section',
                        canDeactivate: [settingsUnsavedChangesGuard],
                        loadComponent: () =>
                            import('@iptvnator/workspace/settings/feature').then(
                                (c) => c.SettingsComponent
                            ),
                    },
                ],
            },
        ],
    },
    {
        path: 'profile-picker',
        canActivate: [serverAccessGuard, profilePickerRouteGuard],
        loadComponent: () =>
            import('./profiles/profile-picker.component').then(
                (c) => c.ProfilePickerComponent
            ),
    },
    {
        path: 'server-sign-in',
        canActivate: [serverSignInGuard],
        loadComponent: () =>
            import('./server-storage/server-sign-in.component').then(
                (c) => c.ServerSignInComponent
            ),
    },
    {
        path: 'settings',
        redirectTo: '/workspace/settings',
        pathMatch: 'full',
    },
    {
        path: '**',
        redirectTo: '',
    },
];
