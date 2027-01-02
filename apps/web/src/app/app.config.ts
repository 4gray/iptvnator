import { HISTORY_PLAYLIST_BRIDGE } from '@iptvnator/services/history-events';
import {
    historyPlaylistBridgeFactory,
    favoritesPlaylistBridgeFactory,
    m3uFavoriteAddressMovesFactory,
    activityDataSourceFactory,
    activityEventsFactory,
    getInitialLanguage,
    APP_BUILD_INFO,
} from '@iptvnator/workspace/runtime/data-access';
import {
    FAVORITES_PLAYLIST_BRIDGE,
    M3U_FAVORITE_ADDRESS_MOVES,
} from '@iptvnator/services/favorites-events';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import {
    HttpClient,
    provideHttpClient,
    withInterceptorsFromDi,
    withInterceptors,
    withFetch,
    withXhr,
} from '@angular/common/http';
import {
    FullscreenOverlayContainer,
    OverlayContainer,
} from '@angular/cdk/overlay';
import {
    ApplicationConfig,
    inject,
    importProvidersFrom,
    provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { provideEffects } from '@ngrx/effects';
import { provideStore } from '@ngrx/store';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import { PlaylistEffects, playlistReducer } from '@iptvnator/m3u-state';
import { NgxIndexedDBModule } from 'ngx-indexed-db';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util/tokens';
import { STALKER_PLAYLIST_CONNECTION_EDITOR } from '@iptvnator/playlist/shared/ui/stalker-connection-editor';
import { provideXtreamDataSource } from '@iptvnator/portal/xtream/data-access/data-sources';
import {
    provideChannelFramesPlaylistCleanup,
    provideParentalLockPlaylistCleanup,
    DataService,
    PROFILE_SWITCHER,
    SETTINGS_PROFILES_STATE,
} from '@iptvnator/services';
import { dbConfig } from '@iptvnator/shared/interfaces';
import { storeDevtoolsProviders } from '../environments/store-devtools.providers';
import { routes } from './app.routes';
import { ElectronService } from './services/electron.service';
import { ExternalPlaybackService } from './services/external-playback.service';
import { PlayerService } from './services/player.service';
import { provideParentalLockPrompt } from './services/parental-lock-prompt.service';
import { lazyProfileSwitcherFactory } from './services/profile-switcher-lazy';
import { profilesAvailabilityFactory } from './services/profiles-availability';
import { providePortalPlaybackPositions } from './services/portal-playback-positions.service';
import { provideAndroidPlaybackCheckpoint } from './services/android-playback-checkpoint.providers';
import { AUDIO_RELAY } from '@iptvnator/services/audio-relay';
import { PwaAudioRelay } from './services/pwa-audio-relay';
import { PwaService } from './services/pwa.service';
import { shouldEnableServiceWorker } from './services/runtime-config';
import { BUILD_COMMIT } from '../environments/build-commit';
import { LazyStalkerPlaylistConnectionEditor } from './services/lazy-stalker-playlist-connection-editor';
import { provideWorkspaceShellActions } from './services/workspace-shell-actions.service';
import {
    provideSourceSync,
    sourceAuthInterceptor,
} from './services/source-sync.providers';

// AoT requires an exported function for factories
export function HttpLoaderFactory(http: HttpClient): TranslateHttpLoader {
    return new TranslateHttpLoader(http, './assets/i18n/', '.json');
}

/**
 * Synchronously read the user's preferred language from localStorage so the
 * very first render uses the right locale instead of flashing English first
 * and re-rendering once the IDB-backed settings finish loading.
 *
 * AppDateLocaleService writes the hint when a saved language is applied,
 * including after saving settings, so first-ever boots use English (no hint
 * present yet) and every subsequent boot uses the saved language.
 */
export {
    getInitialLanguage,
    PREFERRED_LANGUAGE_STORAGE_KEY,
} from '@iptvnator/workspace/runtime/data-access';

/**
 * Conditionally provides the necessary service based on the current environment
 */
export function DataFactory() {
    if (window.electron) {
        return inject(ElectronService);
    }
    return inject(PwaService);
}

export const appConfig: ApplicationConfig = {
    providers: [
        {
            provide: APP_BUILD_INFO,
            useValue: {
                commit: BUILD_COMMIT,
                serviceWorkerEnabled: () => shouldEnableServiceWorker(),
            },
        },
        provideZonelessChangeDetection(),
        provideRouter(routes, withComponentInputBinding()),
        // No provideAnimations(): nothing declares an Angular animation
        // trigger, and Material 22 animates with CSS, reading
        // prefers-reduced-motion itself. The provider only put the 66 KB
        // animation engine on the initial path, and its renderer deferred
        // every DOM removal, so a routed page stayed beside the next one
        // until the following tick (workspace-shell.md, "Route swaps").
        // CDK overlays (menus, tooltips, dialogs) live in a container under
        // <body>, which the browser hides behind an element in DOM fullscreen.
        // This container follows the fullscreen element instead, so the
        // fullscreen channel panel's sort/context menus and the controls'
        // tooltips render while the player is fullscreen.
        { provide: OverlayContainer, useClass: FullscreenOverlayContainer },
        provideHttpClient(
            ...('HostedAccessApi' in window ? [withFetch()] : [withXhr()]),
            withInterceptorsFromDi(),
            withInterceptors([sourceAuthInterceptor])
        ),
        provideStore({
            playlistState: playlistReducer,
        }),
        provideEffects([PlaylistEffects]),
        ...storeDevtoolsProviders,
        provideServiceWorker('ngsw-worker.js', {
            enabled: shouldEnableServiceWorker(),
            registrationStrategy: 'registerWhenStable:30000',
        }),
        importProvidersFrom(
            NgxIndexedDBModule.forRoot(dbConfig),
            TranslateModule.forRoot({
                defaultLanguage: getInitialLanguage(),
                loader: {
                    provide: TranslateLoader,
                    useFactory: HttpLoaderFactory,
                    deps: [HttpClient],
                },
            })
        ),
        {
            provide: DataService,
            useFactory: DataFactory,
        },
        {
            provide: AUDIO_RELAY,
            useFactory: () => (window.electron ? null : inject(PwaAudioRelay)),
        },
        {
            provide: PORTAL_PLAYER,
            useExisting: PlayerService,
        },
        {
            provide: PORTAL_EXTERNAL_PLAYBACK,
            useExisting: ExternalPlaybackService,
        },
        ...providePortalPlaybackPositions(),
        provideAndroidPlaybackCheckpoint(),
        {
            provide: STALKER_PLAYLIST_CONNECTION_EDITOR,
            useExisting: LazyStalkerPlaylistConnectionEditor,
        },
        ...provideWorkspaceShellActions(),
        ...provideParentalLockPrompt(),
        provideParentalLockPlaylistCleanup(),
        provideChannelFramesPlaylistCleanup(),
        {
            provide: HISTORY_PLAYLIST_BRIDGE,
            useFactory: historyPlaylistBridgeFactory,
        },
        {
            provide: FAVORITES_PLAYLIST_BRIDGE,
            useFactory: favoritesPlaylistBridgeFactory,
        },
        {
            provide: M3U_FAVORITE_ADDRESS_MOVES,
            useFactory: m3uFavoriteAddressMovesFactory,
        },
        ...provideXtreamDataSource(activityDataSourceFactory),
        {
            provide: PLAYBACK_ACTIVITY_EVENTS,
            useFactory: activityEventsFactory,
        },
        ...provideSourceSync(),
        {
            provide: SETTINGS_PROFILES_STATE,
            useFactory: profilesAvailabilityFactory,
        },
        {
            provide: PROFILE_SWITCHER,
            useFactory: lazyProfileSwitcherFactory,
        },
    ],
};
