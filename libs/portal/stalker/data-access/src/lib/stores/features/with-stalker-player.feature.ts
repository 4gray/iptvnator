import { ProfileStateUnavailableError } from '@iptvnator/services/profiles';
import { captureHistoryOwner } from '@iptvnator/services/history-events';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { stalkerSessionFingerprint } from '@iptvnator/shared/interfaces/stalker-session';
import { StalkerFavoritePlaybackResolver } from '../../stalker-favorite-playback.service';
import { inject, Injector } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { signalStoreFeature, withMethods } from '@ngrx/signals';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { PORTAL_PLAYER, createLogger } from '@iptvnator/portal/shared/util';
import { DataService, PlaylistsService } from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    PlaylistMeta,
    ResolvedPortalPlayback,
    StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import {
    buildStalkerExternalPlaybackHeaders,
    getStalkerPortalOrigin,
    isCrossOriginStalkerStream,
    STALKER_MAG_USER_AGENT,
} from '../../stalker-live-playback.utils';
import { StalkerPortalRepairService } from '../../stalker-portal-repair.service';
import { StalkerSessionService } from '../../stalker-session.service';
import {
    isStalkerSeriesFlag,
    normalizeStalkerEntityId,
    normalizeStalkerEntityIdAsNumber,
} from '../../stalker-vod.utils';
import {
    StalkerPlayerFeatureStoreContract,
    StalkerRecentlyViewedItem,
} from '../stalker-store.contracts';
import {
    buildStalkerRecentlyViewedPayload,
    dispatchStalkerPlaylistMetaUpdate,
    fetchStalkerExpireDate,
    fetchStalkerMovieFileId,
    fetchStalkerPlaybackLink,
    hasStalkerLinkFlagEvidence,
    shouldResolveMovieFileId,
    resolveStalkerPlaybackLink,
    type StalkerLinkFlagSource,
} from '../utils';

type StalkerPlayableItem = StalkerPortalItem &
    StalkerLinkFlagSource & {
        cmd?: string;
        has_files?: unknown;
    };

/**
 * Playback/link/player concern methods.
 */
export function withStalkerPlayer() {
    const logger = createLogger('withStalkerPlayer');

    return signalStoreFeature(
        withMethods(
            (
                store,
                dataService = inject(DataService),
                playlistService = inject(PlaylistsService),
                playerService = inject(PORTAL_PLAYER),
                stalkerSession = inject(StalkerSessionService),
                portalRepair = inject(StalkerPortalRepairService),
                notifications = inject(NotificationService),
                translate = inject(TranslateService),
                ngrxStore = inject(Store),
                historyGate = inject(PlaybackHistoryGate)
            ) => {
                const storeState = store as typeof store &
                    StalkerPlayerFeatureStoreContract;
                const requestDeps = {
                    dataService,
                    stalkerSession,
                    portalRepair,
                };

                const createRequestPlaylist = (
                    portalUrl: string,
                    macAddress: string
                ): PlaylistMeta => {
                    const playlist = storeState.currentPlaylist();

                    return {
                        ...playlist,
                        _id: playlist?._id ?? 'stalker-player',
                        title: playlist?.title ?? 'Stalker Portal',
                        count: playlist?.count ?? 0,
                        autoRefresh: playlist?.autoRefresh ?? false,
                        importDate: playlist?.importDate ?? '',
                        portalUrl,
                        macAddress,
                    };
                };

                const persistRecentlyViewed = (
                    playlistId: string,
                    recentItem: StalkerRecentlyViewedItem
                ): void => {
                    playlistService
                        .addPortalRecentlyViewed(playlistId, recentItem)
                        .subscribe({
                            next: (updatedPlaylist) => {
                                dispatchStalkerPlaylistMetaUpdate(
                                    ngrxStore,
                                    playlistId,
                                    {
                                        recentlyViewed:
                                            updatedPlaylist?.recentlyViewed,
                                    },
                                    false
                                );
                            },
                            error: (error) => {
                                if (
                                    !(
                                        error instanceof
                                        ProfileStateUnavailableError
                                    )
                                )
                                    logger.error(
                                        'Failed to record playback history',
                                        error
                                    );
                            },
                        });
                };

                // Capture source ownership before link resolution can outlive a portal edit or switch.
                const captureRecentlyViewed = () => {
                    const playlistId = storeState.currentPlaylist()?._id;
                    const contentType = storeState.selectedContentType();
                    const current = captureHistoryOwner(
                        sourceConnection()?.instanceId,
                        playlistId ?? '',
                        () => sourceConnection()?.instanceId
                    );
                    return (
                        streamUrl: string,
                        item: StalkerPlayableItem | null | undefined,
                        cmd?: string,
                        cover?: string,
                        title?: string
                    ): void => {
                        if (!item || !playlistId || !current()) return;
                        const recentItem = buildStalkerRecentlyViewedPayload(
                            { ...item, cmd, cover, title },
                            contentType
                        );
                        historyGate.defer(
                            { sourceId: playlistId, streamUrls: [streamUrl] },
                            () =>
                                persistRecentlyViewed(playlistId, {
                                    ...recentItem,
                                    added_at: Date.now(),
                                })
                        );
                    };
                };

                const injector = inject(Injector);
                const resolveVodPlaybackInternal = async (
                    cmd?: string,
                    title?: string,
                    thumbnail?: string,
                    episodeNum?: number,
                    episodeId?: number,
                    startTime?: number
                ): Promise<ResolvedPortalPlayback> => {
                    let item = storeState.selectedItem() as
                        StalkerPlayableItem | null | undefined;
                    const playlist = storeState.currentPlaylist();
                    const recordRecent = captureRecentlyViewed();
                    if (!cmd && !item?.cmd && item?.id && playlist) {
                        item = (await injector
                            .get(StalkerFavoritePlaybackResolver)
                            .resolve(playlist, {
                                ...item,
                                favoriteContentType:
                                    storeState.selectedContentType() as
                                        'vod' | 'series' | 'itv' | 'radio',
                            })) as StalkerPlayableItem;
                        if (
                            storeState.currentPlaylist()?._id !==
                                playlist._id ||
                            stalkerSessionFingerprint(
                                storeState.currentPlaylist()!
                            ) !== stalkerSessionFingerprint(playlist)
                        )
                            throw new Error('nothing_to_play');
                    }
                    let cmdToUse = cmd || item?.cmd;
                    if (!cmdToUse) throw new Error('nothing_to_play');
                    if (!playlist?.portalUrl || !playlist.macAddress) {
                        throw new Error('nothing_to_play');
                    }

                    if (
                        !isStalkerSeriesFlag(item?.is_series) &&
                        shouldResolveMovieFileId(item, cmdToUse)
                    ) {
                        const itemId = normalizeStalkerEntityId(item?.id);
                        const fileId = await fetchStalkerMovieFileId(
                            requestDeps,
                            playlist,
                            itemId
                        );
                        if (fileId) {
                            cmdToUse = `/media/file_${fileId}.mpg`;
                        }
                    }

                    const { streamUrl, requiresFreshStreamUrl } =
                        await resolveStalkerPlaybackLink(requestDeps, {
                            playlist,
                            selectedContentType:
                                storeState.selectedContentType(),
                            cmd: cmdToUse,
                            series: episodeNum,
                            linkFlags: item,
                        });

                    recordRecent(streamUrl, item, cmd, thumbnail, title);

                    const isEpisode =
                        episodeNum !== undefined || episodeId !== undefined;
                    const selectedItemId =
                        normalizeStalkerEntityIdAsNumber(item?.id) ?? 0;

                    // VOD and series streams sit behind the same portal gate
                    // as ITV: without the mac cookie/Bearer token an
                    // auth-enforcing portal answers 403 (they previously
                    // carried no portal headers at all — audit finding 5).
                    const token = stalkerSession.getCachedToken(playlist._id);
                    const headers = buildStalkerExternalPlaybackHeaders(
                        playlist,
                        token,
                        streamUrl
                    );
                    const crossOriginStream = isCrossOriginStalkerStream(
                        playlist,
                        streamUrl
                    );
                    const portalOrigin = getStalkerPortalOrigin(playlist);

                    return {
                        streamUrl,
                        requiresFreshStreamUrl:
                            isEpisode || requiresFreshStreamUrl,
                        title: title ?? '',
                        thumbnail,
                        startTime,
                        headers,
                        userAgent:
                            headers['User-Agent'] ||
                            playlist.userAgent ||
                            STALKER_MAG_USER_AGENT,
                        referer: crossOriginStream
                            ? undefined
                            : playlist.referrer || portalOrigin,
                        origin: crossOriginStream
                            ? undefined
                            : playlist.origin || portalOrigin,
                        catalogIdentity:
                            !isEpisode &&
                            item?.id != null &&
                            selectedItemId === 0
                                ? {
                                      playlistId: playlist._id,
                                      type: 'vod',
                                      id: item.id,
                                  }
                                : undefined,
                        contentInfo: {
                            playlistId: playlist._id,
                            contentXtreamId:
                                isEpisode && episodeId
                                    ? episodeId
                                    : selectedItemId,
                            contentType: isEpisode ? 'episode' : 'vod',
                            seriesXtreamId: isEpisode
                                ? selectedItemId
                                : undefined,
                        },
                    };
                };

                const resolveItvPlaybackInternal = async (
                    item: StalkerPlayableItem,
                    freshLink = false
                ): Promise<ResolvedPortalPlayback> => {
                    const playlist = storeState.currentPlaylist();
                    const recordRecent = freshLink
                        ? null
                        : captureRecentlyViewed();
                    if (!item.cmd && playlist) {
                        item = (await injector
                            .get(StalkerFavoritePlaybackResolver)
                            .resolve(playlist, {
                                ...item,
                                favoriteContentType: 'itv' as
                                    'vod' | 'series' | 'itv' | 'radio',
                            })) as StalkerPlayableItem;
                        if (
                            storeState.currentPlaylist()?._id !==
                                playlist._id ||
                            stalkerSessionFingerprint(
                                storeState.currentPlaylist()!
                            ) !== stalkerSessionFingerprint(playlist)
                        )
                            throw new Error('nothing_to_play');
                    }
                    if (
                        !playlist?.portalUrl ||
                        !playlist.macAddress ||
                        !item.cmd
                    ) {
                        throw new Error('nothing_to_play');
                    }

                    const { streamUrl, requiresFreshStreamUrl } =
                        await resolveStalkerPlaybackLink(requestDeps, {
                            playlist,
                            selectedContentType:
                                storeState.selectedContentType(),
                            cmd: item.cmd,
                            forcedContentType: 'itv',
                            linkFlags: item,
                            freshLink,
                        });

                    const playbackPlaylist = freshLink
                        ? portalRepair.applyOverride(playlist)
                        : playlist;
                    const token = stalkerSession.getCachedToken(playlist._id);
                    const headers = buildStalkerExternalPlaybackHeaders(
                        playbackPlaylist,
                        token,
                        streamUrl
                    );
                    const crossOriginStream = isCrossOriginStalkerStream(
                        playbackPlaylist,
                        streamUrl
                    );
                    const portalOrigin =
                        getStalkerPortalOrigin(playbackPlaylist);

                    recordRecent?.(
                        streamUrl,
                        item,
                        item.cmd,
                        item.logo ?? item.cover,
                        item.o_name || item.name || item.title
                    );

                    return {
                        streamUrl,
                        requiresFreshStreamUrl,
                        title: item.o_name || item.name || item.title || '',
                        thumbnail: item.logo ?? item.cover ?? null,
                        isLive: true,
                        catalogIdentity: {
                            playlistId: playlist._id,
                            type: 'live',
                            id:
                                normalizeStalkerEntityId(item.id) ||
                                normalizeStalkerEntityId(item.stream_id),
                        },
                        headers,
                        userAgent:
                            headers['User-Agent'] ||
                            playbackPlaylist.userAgent ||
                            STALKER_MAG_USER_AGENT,
                        referer: crossOriginStream
                            ? undefined
                            : playbackPlaylist.referrer || portalOrigin,
                        origin: crossOriginStream
                            ? undefined
                            : playbackPlaylist.origin || portalOrigin,
                    };
                };

                const resolveRadioPlaybackInternal = async (
                    item: StalkerPlayableItem
                ): Promise<ResolvedPortalPlayback> => {
                    const playlist = storeState.currentPlaylist();
                    const recordRecent = captureRecentlyViewed();
                    if (!item.cmd && playlist) {
                        item = (await injector
                            .get(StalkerFavoritePlaybackResolver)
                            .resolve(playlist, {
                                ...item,
                                favoriteContentType: 'radio' as
                                    'vod' | 'series' | 'itv' | 'radio',
                            })) as StalkerPlayableItem;
                        if (
                            storeState.currentPlaylist()?._id !==
                                playlist._id ||
                            stalkerSessionFingerprint(
                                storeState.currentPlaylist()!
                            ) !== stalkerSessionFingerprint(playlist)
                        )
                            throw new Error('nothing_to_play');
                    }
                    if (
                        !playlist?.portalUrl ||
                        !playlist.macAddress ||
                        !item.cmd
                    ) {
                        throw new Error('nothing_to_play');
                    }

                    // Radio has always skipped `create_link` for a directly
                    // playable command. Handing the row to the shared decision
                    // adds the flags, so a station the portal proxies now gets
                    // its temporary link instead of a dead static URL — but a
                    // row carrying no flags at all must keep the old rule
                    // rather than start minting, or a portal whose radio
                    // `create_link` never worked would lose playback it has.
                    // ITV and VOD have no such history and stay conservative.
                    const radioLinkFlags = hasStalkerLinkFlagEvidence(item)
                        ? item
                        : {
                              ...item,
                              use_http_tmp_link: '0',
                              use_load_balancing: '0',
                          };
                    const streamUrl = await fetchStalkerPlaybackLink(
                        requestDeps,
                        {
                            playlist,
                            selectedContentType:
                                storeState.selectedContentType(),
                            cmd: item.cmd,
                            forcedContentType: 'radio',
                            linkFlags: radioLinkFlags,
                        }
                    );

                    recordRecent(
                        streamUrl,
                        item,
                        item.cmd,
                        item.logo ?? item.cover,
                        item.o_name || item.name || item.title
                    );

                    // Radio streams come off the same portal as ITV and are
                    // gated the same way — give them the identical header set
                    // (they previously carried no portal headers at all).
                    const token = stalkerSession.getCachedToken(playlist._id);
                    const headers = buildStalkerExternalPlaybackHeaders(
                        playlist,
                        token,
                        streamUrl
                    );
                    const crossOriginStream = isCrossOriginStalkerStream(
                        playlist,
                        streamUrl
                    );
                    const portalOrigin = getStalkerPortalOrigin(playlist);

                    return {
                        streamUrl,
                        title: item.o_name || item.name || item.title || '',
                        thumbnail: item.logo ?? item.cover ?? null,
                        headers,
                        userAgent:
                            headers['User-Agent'] ||
                            playlist.userAgent ||
                            STALKER_MAG_USER_AGENT,
                        referer: crossOriginStream
                            ? undefined
                            : playlist.referrer || portalOrigin,
                        origin: crossOriginStream
                            ? undefined
                            : playlist.origin || portalOrigin,
                    };
                };

                return {
                    async fetchLinkToPlay(
                        portalUrl: string,
                        macAddress: string,
                        cmd: string,
                        series?: number,
                        linkFlags?: StalkerLinkFlagSource | null
                    ) {
                        return fetchStalkerPlaybackLink(requestDeps, {
                            playlist: createRequestPlaylist(
                                portalUrl,
                                macAddress
                            ),
                            selectedContentType:
                                storeState.selectedContentType(),
                            cmd,
                            series,
                            linkFlags,
                        });
                    },
                    async getExpireDate() {
                        const playlist = storeState.currentPlaylist();
                        if (!playlist) {
                            return 'Unknown';
                        }

                        try {
                            return await fetchStalkerExpireDate(
                                requestDeps,
                                playlist
                            );
                        } catch (error) {
                            logger.error('Failed to fetch expire date', error);
                            return 'Error fetching data';
                        }
                    },
                    async fetchMovieFileId(
                        movieId: string
                    ): Promise<string | null> {
                        const playlist = storeState.currentPlaylist();
                        if (!playlist) {
                            return null;
                        }

                        return fetchStalkerMovieFileId(
                            requestDeps,
                            playlist,
                            movieId
                        );
                    },
                    async resolveVodPlayback(
                        cmd?: string,
                        title?: string,
                        thumbnail?: string,
                        episodeNum?: number,
                        episodeId?: number,
                        startTime?: number
                    ): Promise<ResolvedPortalPlayback> {
                        return resolveVodPlaybackInternal(
                            cmd,
                            title,
                            thumbnail,
                            episodeNum,
                            episodeId,
                            startTime
                        );
                    },
                    async resolveItvPlayback(
                        item: StalkerPlayableItem,
                        { freshLink = false }: { freshLink?: boolean } = {}
                    ): Promise<ResolvedPortalPlayback> {
                        return resolveItvPlaybackInternal(item, freshLink);
                    },
                    async resolveRadioPlayback(
                        item: StalkerPlayableItem
                    ): Promise<ResolvedPortalPlayback> {
                        return resolveRadioPlaybackInternal(item);
                    },
                    async createLinkToPlayVod(
                        cmd?: string,
                        title?: string,
                        thumbnail?: string,
                        episodeNum?: number,
                        episodeId?: number,
                        startTime?: number
                    ) {
                        try {
                            const playback = await resolveVodPlaybackInternal(
                                cmd,
                                title,
                                thumbnail,
                                episodeNum,
                                episodeId,
                                startTime
                            );

                            void playerService.openResolvedPlayback(
                                playback,
                                true
                            );
                        } catch (error) {
                            logger.error('Failed to get playback URL', error);
                            notifications.error(
                                error instanceof Error &&
                                    error.message === 'nothing_to_play'
                                    ? 'PORTALS.CONTENT_NOT_AVAILABLE'
                                    : 'PORTALS.PLAYBACK_ERROR'
                            );
                        }
                    },
                };
            }
        )
    );
}
