import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import type { FavoriteEdit } from './favorites.effect-handler';
import { inject, Injectable, Injector } from '@angular/core';
import { FavoriteChannelMembershipEvents } from '@iptvnator/services/favorites-events';
import { NotificationService } from '@iptvnator/services/notifications';
import { Router } from '@angular/router';
import type { EpgService } from '@iptvnator/epg/data-access';
import {
    applyPlaylistEpgImportPreference,
    getM3uArchiveDays,
    isDashChannel,
    isDashStreamUrl,
    normalizeEpgUrls,
} from '@iptvnator/shared/m3u-utils';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import {
    EMPTY,
    catchError,
    concatMap,
    defer,
    filter,
    firstValueFrom,
    from,
    map,
    mergeMap,
    of,
    retry,
    switchMap,
    takeUntil,
    tap,
    withLatestFrom,
} from 'rxjs';
import {
    DataService,
    EpgSourceSettingsService,
    ParentalLockExternalLaunches,
    PlaylistsService,
    SettingsStore,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    getXtreamContentRoute,
    OPEN_MPV_PLAYER,
    OPEN_VLC_PLAYER,
    Channel,
    Playlist,
    PlaylistMeta,
    STORE_KEY,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import {
    ChannelActions,
    EpgActions,
    FavoritesActions,
    PlaylistActions,
} from './actions';
import {
    selectActive,
    selectActivePlaylist,
    selectActivePlaylistId,
    selectChannels,
    selectFavorites,
    selectFavoritesReady,
} from './selectors';
import { resolveChannelEpgLookupKey } from './channel-epg-lookup.util';
import {
    buildExternalPlayerPayload,
    type ExternalPlayerHeaderFallback,
    shouldAutoLaunchExternalPlayer,
} from './external-player-payload.util';
import { resolvePlaylistScopedEpgFetchPlan } from './playlist-scoped-epg-fetch.util';
import { resolveActiveEpgProgramAction } from './resolve-active-epg-program.util';
import { resolveAdjacentChannel } from './adjacent-channel.util';
import { persistPlaylistUpdate } from './playlist-update.effect-handler';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('PlaylistEffects');

@Injectable({ providedIn: 'any' })
export class PlaylistEffects {
    readonly #actions$ = inject(Actions);
    readonly #playlistsService = inject(PlaylistsService);
    readonly #dataService = inject(DataService);
    readonly #router = inject(Router);
    readonly #notifications = inject(NotificationService);
    readonly #favoriteMembership = inject(FavoriteChannelMembershipEvents);
    readonly #storage = inject(StorageMap);
    readonly #store = inject(Store);
    readonly #settingsStore = inject(SettingsStore);
    readonly #runtime = inject(RuntimeCapabilitiesService);
    readonly #injector = inject(Injector);
    readonly #epgSources = inject(EpgSourceSettingsService);
    #epgService?: Promise<EpgService>;
    readonly #playlistScopedEpgFetchKeys = new Map<string, string>();

    readonly #favoriteEdits = new Map<string, FavoriteEdit>();

    persistFavorites$ = createEffect(
        () =>
            this.#actions$.pipe(
                ofType(
                    FavoritesActions.updateFavorites,
                    FavoritesActions.setFavorites
                ),
                withLatestFrom(
                    this.#store.select(selectFavorites),
                    this.#store.select(selectActivePlaylistId),
                    this.#store.select(selectFavoritesReady)
                ),
                filter(([, , playlistId, ready]) => !!playlistId && ready),
                // Apply the intent to durable state so concurrent additions and removals survive.
                mergeMap(([action, favorites, playlistId]) =>
                    this.#persistFavorites({
                        playlistId,
                        ...('channel' in action
                            ? {
                                  channel: action.channel,
                                  added: favorites.includes(action.channel.url),
                              }
                            : { channelIds: action.channelIds }),
                    })
                )
            ),
        { dispatch: false }
    );

    async #persistFavorites(edit: FavoriteEdit): Promise<void> {
        const playlistId = edit.playlistId;
        this.#favoriteEdits.set(playlistId, edit);
        try {
            const requireOwner = capturePersonalScopeGuard();
            let playlist: Pick<Playlist, '_id' | 'favorites'>;
            try {
                const { persistFavoriteEdit } =
                    await import('./favorites.effect-handler');
                playlist = await persistFavoriteEdit(
                    this.#playlistsService,
                    this.#notifications,
                    this.#favoriteMembership,
                    edit,
                    requireOwner
                );
            } catch {
                try {
                    requireOwner();
                    this.#notifications.error('FAVORITES_SYNC.ERROR');
                    playlist = await firstValueFrom(
                        this.#playlistsService.getProjectedPlaylist(playlistId)
                    );
                } catch {
                    return; /* Never reconcile through the raw household row. */
                }
            }
            if (!playlist || this.#favoriteEdits.get(playlistId) !== edit)
                return;
            try {
                requireOwner();
            } catch {
                return;
            }
            this.#store.dispatch(
                FavoritesActions.hydrateFavorites({
                    playlistId: playlistId,
                    channelIds: (playlist.favorites ?? []).filter(
                        (id): id is string => typeof id === 'string'
                    ),
                })
            );
        } finally {
            if (this.#favoriteEdits.get(playlistId) === edit)
                this.#favoriteEdits.delete(playlistId);
        }
    }

    resolveActiveEpgProgram$ = createEffect(() => {
        return this.#actions$.pipe(
            ofType(EpgActions.setActiveEpgProgram),
            withLatestFrom(this.#store.select(selectActive)),
            map(([action, activeChannel]) =>
                resolveActiveEpgProgramAction(
                    action.program,
                    activeChannel,
                    () =>
                        this.#notifications.error('EPG.TIMELINE.CATCHUP_FAILED')
                )
            )
        );
    });

    openArchivedPlayback$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(EpgActions.setActivePlaybackUrl),
                withLatestFrom(
                    this.#store.select(selectActive),
                    this.#store.select(selectActivePlaylist)
                ),
                tap(([action, activeChannel, activePlaylist]) => {
                    void this.openWithConfiguredExternalPlayer(
                        action.playbackUrl,
                        activeChannel,
                        activePlaylist
                    );
                })
            );
        },
        { dispatch: false }
    );

    returnToLivePlayback$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(EpgActions.returnToLivePlayback),
                withLatestFrom(
                    this.#store.select(selectActive),
                    this.#store.select(selectActivePlaylist)
                ),
                filter(([, activeChannel]) => Boolean(activeChannel?.url)),
                tap(([, activeChannel, activePlaylist]) => {
                    void this.openWithConfiguredExternalPlayer(
                        activeChannel?.url ?? '',
                        activeChannel,
                        activePlaylist
                    );
                })
            );
        },
        { dispatch: false }
    );

    setActiveChannel$ = createEffect(() => {
        return this.#actions$.pipe(
            ofType(ChannelActions.setActiveChannel),
            // Skip the effect entirely when channel is falsy
            filter((action) => !!action.channel),
            withLatestFrom(this.#store.select(selectActivePlaylist)),
            map(([action, activePlaylist]) => {
                const { channel } = action;
                const parentalLaunch = action.skipExternalPlayback
                    ? undefined
                    : this.#captureExternalLaunch();

                // Use modern EPG service to get channel programs
                const channelId = resolveChannelEpgLookupKey(channel);
                void this.withEpgService((epg) => {
                    if (channelId)
                        epg.getChannelPrograms(
                            channelId,
                            getM3uArchiveDays(channel)
                        );
                    else epg.clearSchedule();
                });

                void window.electron
                    ?.setUserAgent(
                        channel.http?.['user-agent'],
                        channel.http?.referrer,
                        channel.url
                    )
                    .catch((error: unknown) => {
                        logger.warn(
                            'Failed to configure Electron request headers:',
                            error
                        );
                    });

                if (!action.skipExternalPlayback) {
                    firstValueFrom(this.#storage.get(STORE_KEY.Settings)).then(
                        (settings: any) => {
                            const payload = buildExternalPlayerPayload(
                                channel,
                                channel.url,
                                activePlaylist
                            );
                            if (!payload) {
                                return;
                            }

                            if (
                                shouldAutoLaunchExternalPlayer(
                                    settings,
                                    action.startPlayback,
                                    channel,
                                    VideoPlayer.MPV
                                )
                            ) {
                                this.#dataService.sendIpcEvent(
                                    OPEN_MPV_PLAYER,
                                    {
                                        ...payload,
                                        parentalLaunch,
                                    }
                                );
                            } else if (
                                shouldAutoLaunchExternalPlayer(
                                    settings,
                                    action.startPlayback,
                                    channel,
                                    VideoPlayer.VLC
                                )
                            ) {
                                this.#dataService.sendIpcEvent(
                                    OPEN_VLC_PLAYER,
                                    {
                                        ...payload,
                                        parentalLaunch,
                                    }
                                );
                            }
                        }
                    );
                }

                return ChannelActions.setActiveChannelSuccess({
                    channel: action.channel,
                });
            })
        );
    });

    loadPlaylists$ = createEffect(() => {
        return this.#actions$.pipe(
            ofType(
                PlaylistActions.loadPlaylists,
                PlaylistActions.loadSharedPlaylists
            ),
            switchMap((action) =>
                defer(() => this.#playlistsService.getAllPlaylists()).pipe(
                    // Recreate the storage request once for transient failures.
                    // A final failure is state, not an empty source inventory.
                    retry({ count: 1, delay: 300 }),
                    switchMap((playlists) =>
                        defer(async () => {
                            // Settings can register initial cleanup after the
                            // faster inventory read has already completed.
                            await this.#settingsStore.loadSettings();
                            await this.#epgSources.retryFailedReconciliation();
                            return playlists;
                        })
                    ),
                    tap((playlists) => {
                        this.fetchPlaylistScopedEpgForPlaylists(playlists);
                    }),
                    map((playlists) =>
                        PlaylistActions.loadPlaylistsSuccess({
                            playlists,
                            ...(action.type ===
                            PlaylistActions.loadSharedPlaylists.type
                                ? { authoritative: true }
                                : {}),
                        })
                    ),
                    catchError(() =>
                        of(PlaylistActions.loadPlaylistsFailure())
                    ),
                    takeUntil(
                        this.#actions$.pipe(
                            ofType(PlaylistActions.personalScopeChanged)
                        )
                    )
                )
            )
        );
    });

    private async openWithConfiguredExternalPlayer(
        playbackUrl: string,
        activeChannel: Channel | undefined | null,
        activePlaylist?: ExternalPlayerHeaderFallback | null
    ): Promise<void> {
        if (isDashStreamUrl(playbackUrl) || isDashChannel(activeChannel)) {
            return;
        }

        const payload = buildExternalPlayerPayload(
            activeChannel,
            playbackUrl,
            activePlaylist
        );
        if (!payload) {
            return;
        }

        const parentalLaunch = this.#captureExternalLaunch();
        const settings: any = await firstValueFrom(
            this.#storage.get(STORE_KEY.Settings)
        );
        if (!settings || Object.keys(settings).length === 0) {
            return;
        }

        if (settings.player === VideoPlayer.MPV) {
            this.#dataService.sendIpcEvent(OPEN_MPV_PLAYER, {
                ...payload,
                parentalLaunch,
            });
            return;
        }

        if (settings.player === VideoPlayer.VLC) {
            this.#dataService.sendIpcEvent(OPEN_VLC_PLAYER, {
                ...payload,
                parentalLaunch,
            });
        }
    }

    #captureExternalLaunch() {
        return this.#runtime.supportsManagedExternalPlayers
            ? this.#injector.get(ParentalLockExternalLaunches).capture()
            : undefined;
    }

    playlistRemovalCommitted$ = createEffect(
        () =>
            this.#actions$.pipe(
                ofType(PlaylistActions.playlistRemovalCommitted),
                tap(({ playlistId }) =>
                    this.#playlistScopedEpgFetchKeys.delete(playlistId)
                )
            ),
        { dispatch: false }
    );

    updatePlaylist$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(PlaylistActions.updatePlaylist),
                tap((action) => {
                    if (action.persist === false) {
                        this.publishRefresh(
                            action.playlist,
                            action.refreshEpg === true
                        );
                    }
                }),
                filter((action) => action.persist !== false),
                switchMap((action) =>
                    persistPlaylistUpdate(this.#playlistsService, action).pipe(
                        tap((persisted) =>
                            this.publishRefresh(
                                persisted,
                                action.refreshEpg === true
                            )
                        )
                    )
                )
            );
        },
        { dispatch: false }
    );

    parsePlaylist$ = createEffect(() => {
        return this.#actions$.pipe(
            ofType(PlaylistActions.parsePlaylist),
            mergeMap((action) =>
                from(
                    this.#playlistsService
                        .handlePlaylistParsing(
                            action.uploadType,
                            action.playlist,
                            action.title,
                            action.path
                        )
                        .then((playlist) =>
                            applyPlaylistEpgImportPreference(
                                playlist,
                                action.autoImportEpg
                            )
                        )
                )
            ),
            map((playlist) =>
                PlaylistActions.addPlaylist({
                    playlist,
                })
            )
        );
    });

    // concatMap, not switchMap: every action carries a *different* playlist,
    // so a newer one must never cancel the previous playlist's write. Under
    // switchMap two adds in quick succession — the OS handing over several
    // playlist files at once is the realistic case — dropped the first
    // playlist's EPG fetch and navigation on the floor. Serialising also keeps
    // the last-added playlist as the one that ends up active.
    addPlaylist$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(
                    PlaylistActions.addPlaylist,
                    PlaylistActions.handleAddingPlaylistByUrl
                ),
                concatMap((action) => {
                    if ('isTemporary' in action && action.isTemporary) {
                        return EMPTY;
                    }
                    const inBackground =
                        'inBackground' in action && action.inBackground;
                    const settle = (saved: boolean) => {
                        if (!inBackground) return;
                        this.#store.dispatch(
                            PlaylistActions.addPlaylistSettled({
                                playlistId: action.playlist._id,
                                saved,
                            })
                        );
                    };
                    return this.#playlistsService
                        .addPlaylist(action.playlist)
                        .pipe(
                            tap((saved) => {
                                const playlist = saved as Playlist;
                                this.fetchPlaylistScopedEpg(playlist);
                                if (!inBackground)
                                    this.navigateToPlaylist(playlist);
                                if (playlist._id !== action.playlist._id) {
                                    this.#store.dispatch(
                                        PlaylistActions.playlistRemovalCommitted(
                                            { playlistId: action.playlist._id }
                                        )
                                    );
                                }
                                if (
                                    playlist.sourceSyncBase ||
                                    playlist._id !== action.playlist._id
                                ) {
                                    this.#store.dispatch(
                                        PlaylistActions.loadSharedPlaylists()
                                    );
                                }
                                settle(true);
                            }),
                            catchError(() => {
                                this.#store.dispatch(
                                    PlaylistActions.playlistRemovalCommitted({
                                        playlistId: action.playlist._id,
                                    })
                                );
                                this.#store.dispatch(
                                    PlaylistActions.loadPlaylists()
                                );
                                settle(false);
                                return EMPTY;
                            })
                        );
                })
            );
        },
        { dispatch: false }
    );

    updatePlaylistMeta$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(PlaylistActions.updatePlaylistMeta),
                tap((action) => {
                    if (
                        action.persist === false &&
                        this.hasPlaylistScopedEpgSourceChange(action.playlist)
                    ) {
                        this.fetchPlaylistScopedEpg(action.playlist);
                    }
                }),
                filter((action) => action.persist !== false),
                switchMap((action) =>
                    this.#playlistsService
                        .updatePlaylistMeta(action.playlist)
                        .pipe(
                            tap(() => {
                                if (
                                    this.hasPlaylistScopedEpgSourceChange(
                                        action.playlist
                                    )
                                ) {
                                    this.fetchPlaylistScopedEpg(
                                        action.playlist
                                    );
                                }
                            })
                        )
                )
            );
        },
        { dispatch: false }
    );

    updatePlaylistPositions$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(PlaylistActions.updatePlaylistPositions),
                switchMap((action) =>
                    this.#playlistsService.updatePlaylistPositions(
                        action.positionUpdates
                    )
                )
            );
        },
        { dispatch: false }
    );

    addManyPlaylists$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(PlaylistActions.addManyPlaylists),
                switchMap((action) =>
                    this.#playlistsService.addManyPlaylists(action.playlists)
                )
            );
        },
        { dispatch: false }
    );

    updateManyPlaylists$ = createEffect(
        () => {
            return this.#actions$.pipe(
                ofType(PlaylistActions.updateManyPlaylists),
                switchMap((action) =>
                    this.#playlistsService
                        .updateManyPlaylists(action.playlists)
                        .pipe(
                            tap((persisted) => {
                                persisted.forEach((playlist) =>
                                    this.publishRefresh(playlist)
                                );
                            })
                        )
                )
            );
        },
        { dispatch: false }
    );

    setAdjacentChannelAsActive$ = createEffect(() => {
        return this.#actions$.pipe(
            ofType(ChannelActions.setAdjacentChannelAsActive),
            withLatestFrom(
                this.#store.select(selectChannels),
                this.#store.select(selectActive)
            ),
            map(([action, channels, activeChannel]) =>
                ChannelActions.setActiveChannelSuccess({
                    channel: resolveAdjacentChannel(
                        channels,
                        activeChannel,
                        action.direction
                    )!,
                })
            )
        );
    });

    private navigateToPlaylist(playlist: Playlist): void {
        if (playlist.serverUrl) {
            const section = this.#runtime.supportsXtreamSqliteDataSource
                ? getXtreamContentRoute(playlist.xtreamContentTypes)
                : null;
            void this.#router.navigate([
                '/workspace',
                'xtreams',
                playlist._id,
                ...(section ? [section] : []),
            ]);
            return;
        }

        if (playlist.macAddress) {
            void this.#router.navigate(['/workspace', 'stalker', playlist._id]);
            return;
        }

        void this.#router.navigate(['/workspace', 'playlists', playlist._id]);
    }

    private publishRefresh(playlist: Playlist, force = false): void {
        if (playlist.playlist)
            this.#store.dispatch(
                PlaylistActions.hydrateSharedPlaylist({
                    playlistId: playlist._id,
                    playlist,
                    catalogOnly: true,
                })
            );
        // Catalog payloads leave the personal state alone; the refresh carried
        // this part of it over to the new channels.
        if (playlist.channelVisibility)
            this.#store.dispatch(
                PlaylistActions.channelVisibilitySaved({
                    playlistId: playlist._id,
                    channelVisibility: playlist.channelVisibility,
                })
            );
        this.fetchPlaylistScopedEpg(playlist, { force });
    }

    private fetchPlaylistScopedEpg(
        playlist: Pick<
            Playlist,
            '_id' | 'epgUrls' | 'macAddress' | 'manualEpgUrls' | 'serverUrl'
        >,
        options: { force?: boolean } = {}
    ): void {
        const plan = resolvePlaylistScopedEpgFetchPlan(
            playlist,
            this.getGlobalEpgUrls(),
            this.#playlistScopedEpgFetchKeys.get(playlist._id),
            options
        );
        this.#playlistScopedEpgFetchKeys.set(playlist._id, plan.key);

        if (!plan.shouldFetch) {
            return;
        }

        this.fetchPlaylistEpg(plan.urls);
    }

    private hasPlaylistScopedEpgSourceChange(playlist: PlaylistMeta): boolean {
        return (
            Object.prototype.hasOwnProperty.call(playlist, 'epgUrls') ||
            Object.prototype.hasOwnProperty.call(playlist, 'detectedEpgUrls') ||
            Object.prototype.hasOwnProperty.call(playlist, 'manualEpgUrls') ||
            Object.prototype.hasOwnProperty.call(playlist, 'disabledEpgUrls')
        );
    }

    private fetchPlaylistScopedEpgForPlaylists(playlists: Playlist[]): void {
        const epgUrls = new Set<string>();
        const globalEpgUrls = this.getGlobalEpgUrls();

        for (const playlist of playlists) {
            const plan = resolvePlaylistScopedEpgFetchPlan(
                playlist,
                globalEpgUrls,
                this.#playlistScopedEpgFetchKeys.get(playlist._id)
            );
            this.#playlistScopedEpgFetchKeys.set(playlist._id, plan.key);

            if (!plan.shouldFetch) {
                continue;
            }

            for (const url of plan.urls) {
                epgUrls.add(url);
            }
        }

        if (epgUrls.size > 0) {
            this.fetchPlaylistEpg(Array.from(epgUrls));
        }
    }

    private fetchPlaylistEpg(urls: string[]): void {
        const revision = this.#epgSources.revision();
        void this.withEpgService((epg) => {
            const current = this.#epgSources.retainCurrentSources(
                urls,
                revision
            );
            return current.length ? epg.fetchEpg(current) : undefined;
        });
    }

    private async withEpgService(
        run: (epg: EpgService) => void | Promise<void>
    ): Promise<void> {
        const loading = (this.#epgService ??=
            import('./playlist-epg-service').then(({ getPlaylistEpgService }) =>
                getPlaylistEpgService(this.#injector)
            ));
        let epg: EpgService;
        try {
            epg = await loading;
        } catch {
            if (this.#epgService === loading) {
                this.#epgService = undefined;
                this.#playlistScopedEpgFetchKeys.clear();
            }
            logger.error('Could not load the EPG service.');
            return;
        }
        try {
            await run(epg);
        } catch {
            logger.error('Could not run an EPG operation.');
        }
    }

    private getGlobalEpgUrls(): string[] {
        return normalizeEpgUrls(this.#settingsStore.getSettings().epgUrl ?? []);
    }
}
