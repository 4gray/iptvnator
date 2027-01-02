import {
    activePersonalScope,
    capturePersonalScopeGuard,
} from '@iptvnator/services/profiles/active-scope';
import { sourceVerificationEpoch } from '@iptvnator/services/source-sync/connection';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import { Injectable, Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { DataService, ParentalLockService } from '@iptvnator/services';
import {
    ExternalPlayerSession,
    OPEN_MPV_PLAYER,
    OPEN_VLC_PLAYER,
    PlayerContentInfo,
    ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { ExternalPlayerName } from '@iptvnator/shared/interfaces';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { SettingsStore } from '@iptvnator/workspace/runtime/data-access';
import { createLogger } from '@iptvnator/shared/logging';

import type { ExternalEpisodeNavigationService } from './external-episode-navigation.service';
import type { SeriesNavigationContext } from '@iptvnator/ui/playback/mini-player';

const logger = createLogger('Player');

@Injectable({
    providedIn: 'root',
})
export class PlayerService {
    private readonly activity = inject(PLAYBACK_ACTIVITY_EVENTS, {
        optional: true,
    });
    private lazyDialog = inject(LazyMatDialog);
    private dataService = inject(DataService);
    private settingsStore = inject(SettingsStore);
    private readonly injector = inject(Injector);
    private episodeNavigation?: ExternalEpisodeNavigationService;
    private externalLaunchGeneration = 0;

    // The external MPV episode resolver is not required by app startup,
    // embedded playback, movies or a client's first VLC launch.
    loadExternalEpisodeNavigation = () =>
        import('./external-episode-navigation.service');

    isEmbeddedPlayer(
        player = this.settingsStore.player() ?? VideoPlayer.VideoJs
    ): boolean {
        return (
            player === VideoPlayer.VideoJs ||
            player === VideoPlayer.Html5Player ||
            player === VideoPlayer.ArtPlayer ||
            player === VideoPlayer.EmbeddedMpv
        );
    }

    openPlayer(
        streamUrl: string,
        title: string,
        thumbnail?: string,
        hideExternalInfoDialog = true,
        isLiveContent = false,
        userAgent?: string,
        referer?: string,
        origin?: string,
        contentInfo?: PlayerContentInfo,
        startTime?: number,
        headers?: Record<string, string>,
        launchId?: string
    ): Promise<ExternalPlayerSession | void> {
        return this.openResolvedPlayback(
            {
                streamUrl,
                title,
                thumbnail,
                isLive: isLiveContent,
                startTime,
                launchId,
                contentInfo,
                headers,
                userAgent,
                referer,
                origin,
            },
            hideExternalInfoDialog
        );
    }

    async openResolvedPlayback(
        playback: ResolvedPortalPlayback,
        hideExternalInfoDialog = true
    ): Promise<ExternalPlayerSession | void> {
        const player = this.settingsStore.player() ?? VideoPlayer.VideoJs;

        if (player === VideoPlayer.MPV) {
            if (!hideExternalInfoDialog) {
                this.showExternalPlayerInfoDialog();
            }
            return await this.openExternalPlayback(playback, 'mpv');
        } else if (player === VideoPlayer.VLC) {
            if (!hideExternalInfoDialog) {
                this.showExternalPlayerInfoDialog();
            }
            return await this.openExternalPlayback(playback, 'vlc');
        }

        return;
    }

    /**
     * Loaded on demand: the dialog's Material checkbox brings @angular/forms,
     * and this service is created with the app, so a static import would put
     * both, and Material's dialog, on the initial path. Playback does not
     * wait for the dialog.
     */
    private showExternalPlayerInfoDialog(): void {
        Promise.all([
            this.lazyDialog.resolve(),
            this.loadExternalPlayerInfoDialog(),
        ])
            .then(([dialog, { ExternalPlayerInfoDialogComponent }]) =>
                dialog.open(ExternalPlayerInfoDialogComponent, dialogSize('sm'))
            )
            .catch((error: unknown) => {
                // Informational only: playback is already starting.
                logger.error(
                    'Could not load the external player info dialog:',
                    error
                );
            });
    }

    /** The dynamic import; a field so specs can substitute it. */
    loadExternalPlayerInfoDialog = () =>
        import('./external-player-info-dialog.lazy');

    private needsEpisodeNavigation(
        player: ExternalPlayerName,
        playback: ResolvedPortalPlayback
    ): boolean {
        return (
            !this.episodeNavigation &&
            !!window.electron?.onExternalPlayerNavigation &&
            player === 'mpv' &&
            playback.contentInfo?.contentType === 'episode'
        );
    }
    async openExternalPlayback(
        playback: ResolvedPortalPlayback,
        player: ExternalPlayerName,
        origin?: Pick<SeriesNavigationContext, 'returnUrl' | 'returnState'>
    ): Promise<ExternalPlayerSession | void> {
        const generation = ++this.externalLaunchGeneration;
        let navigation = this.episodeNavigation;
        navigation?.retire();
        if (this.needsEpisodeNavigation(player, playback)) {
            origin ??= {
                returnUrl: this.injector.get(Router).url,
                returnState: window.history.state,
            };
            const requireScope = capturePersonalScopeGuard();
            const sourceEpoch = sourceVerificationEpoch();
            const lock = this.injector.get(ParentalLockService);
            const lockVersion = lock.version();
            const loaded = await this.loadExternalEpisodeNavigation();
            // A newer playback, profile switch, source replacement, or parental
            // policy change during chunk loading invalidates the pending launch.
            if (generation !== this.externalLaunchGeneration) return;
            requireScope();
            if (
                sourceEpoch !== sourceVerificationEpoch() ||
                lock.version() !== lockVersion
            )
                return;
            navigation = this.episodeNavigation = this.injector.get(
                loaded.ExternalEpisodeNavigationService
            );
        }
        if (playback.contentInfo) {
            const scope = activePersonalScope();
            // Default keeps its historic payload; the native echo carries other launch owners.
            if (scope === 'shared') delete playback.contentInfo.personalScope;
            else playback.contentInfo.personalScope = scope;
            void this.activity
                ?.begin(
                    playback.contentInfo,
                    playback.startTime,
                    playback.title
                )
                .catch(() => undefined);
        }

        const launchId =
            player === 'mpv'
                ? (navigation?.begin(
                      playback,
                      (next, context) =>
                          this.openExternalPlayback(next, 'mpv', context),
                      origin
                  ) ?? playback.launchId)
                : playback.launchId;
        const ipcEvent = player === 'mpv' ? OPEN_MPV_PLAYER : OPEN_VLC_PLAYER;

        try {
            const result =
                await this.dataService.sendIpcEvent<ExternalPlayerSession>(
                    ipcEvent,
                    {
                        url: playback.streamUrl,
                        title: playback.title,
                        thumbnail: playback.thumbnail,
                        'user-agent': playback.userAgent,
                        referer: playback.referer,
                        origin: playback.origin,
                        headers: playback.headers,
                        contentInfo: playback.contentInfo,
                        startTime: playback.startTime,
                        launchId,
                    }
                );
            navigation?.finish(launchId, result);
            return result;
        } catch (error) {
            navigation?.finish(launchId, undefined);
            throw error;
        }
    }
}
