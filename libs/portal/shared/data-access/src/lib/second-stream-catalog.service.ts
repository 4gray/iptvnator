import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
    DataService,
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import {
    Channel,
    channelHiddenTest,
    isCatalogUnavailable,
    m3uChannelIdentity,
    Playlist,
    PlaylistMeta,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { sourceSortName } from '@iptvnator/playlist/shared/util';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    createXtreamChannelIdentifier,
    XTREAM_DATA_SOURCE,
} from '@iptvnator/portal/xtream/data-access';
import {
    executeStalkerRequest,
    loadStalkerItvGenre,
    StalkerItvChannel,
    stalkerChannelIdentity,
    stalkerSecondStreamType,
    StalkerItvCacheService,
    StalkerPortalRepairService,
    StalkerSessionService,
} from '@iptvnator/portal/stalker/data-access';
import {
    SECOND_STREAM_HISTORY,
    SecondStreamCollectionService,
} from './second-stream-collection.service';
import { StreamResolverService } from './collection/stream-resolver.service';

export interface SecondStreamSource {
    id: string;
    name: string;
    portal?: boolean;
    stalker?: boolean;
}
export interface SecondStreamChannel {
    item: UnifiedCollectionItem;
    group: string;
    epgSourceUrls?: string[];
    catalogRevision?: number;
}
export interface SecondStreamSelection {
    item: UnifiedCollectionItem;
    playback: ResolvedPortalPlayback;
    catalogRevision?: number;
}
export interface SecondStreamCatalog {
    groups: SecondStreamSource[];
    channels: SecondStreamChannel[];
}

/** Browses independently of the active provider store and player selection. */
@Injectable({ providedIn: 'root' })
export class SecondStreamCatalogService {
    private readonly playlists = inject(PlaylistsService);
    private readonly collection = inject(SecondStreamCollectionService);
    private readonly resolver = inject(StreamResolverService);
    private readonly xtream = inject(XTREAM_DATA_SOURCE);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly activity = inject(SourceActivityService);
    private readonly itv = inject(StalkerItvCacheService);
    private readonly locks = inject(ParentalLockService);
    private readonly stalkerDeps = {
        dataService: inject(DataService),
        stalkerSession: inject(StalkerSessionService),
        portalRepair: inject(StalkerPortalRepairService),
    };
    readonly version = this.locks.version;

    async sources(): Promise<SecondStreamSource[]> {
        const metas = await firstValueFrom(this.playlists.getAllPlaylists());
        return metas
            .filter((p) => p._id !== 'global-favorites')
            .map((p) => ({
                id: p._id,
                name: sourceSortName(p),
                portal: Boolean(p.serverUrl || p.macAddress),
                stalker: Boolean(p.macAddress),
            }));
    }

    async load(
        sourceId: string,
        signal: AbortSignal
    ): Promise<SecondStreamCatalog> {
        if (this.locks.withholdsEverything())
            return { groups: [], channels: [] };
        if (!sourceId || sourceId === SECOND_STREAM_HISTORY)
            return this.collection.loadLiveCatalog(
                sourceId,
                await firstValueFrom(this.playlists.getAllPlaylists()),
                signal,
                (item) => this.isAllowed(item)
            );
        const playlist = await firstValueFrom(
            this.playlists.getPlaylistById(sourceId)
        );
        if (!playlist || signal.aborted) throw new Error('Source unavailable');
        if (playlist.macAddress) return this.stalker(playlist, signal);
        if (playlist.serverUrl) {
            const loadCatalog = () => this.xtreamCatalog(playlist, signal);
            return this.runtime.supportsXtreamSqliteDataSource
                ? this.activity.runWhenIdle(playlist._id, loadCatalog)
                : loadCatalog();
        }
        const rows =
            (playlist as unknown as { playlist?: { items?: Channel[] } })
                .playlist?.items ?? [];
        const isHidden = channelHiddenTest(playlist.channelVisibility);
        const channels = rows
            .filter(
                (c) =>
                    c.radio !== 'true' &&
                    !isHidden?.(m3uChannelIdentity(c)) &&
                    !playlist.hiddenGroupTitles?.includes(
                        c.group?.title ?? ''
                    ) &&
                    !this.locks.isM3uGroupLocked(
                        playlist._id,
                        c.group?.title ?? ''
                    )
            )
            .map((c) => ({
                group: c.group?.title ?? '',
                epgSourceUrls: playlist.epgUrls,
                item: {
                    uid: `m3u::${playlist._id}::${c.id}`,
                    name: c.name,
                    logo: c.tvg?.logo,
                    sourceType: 'm3u' as const,
                    contentType: 'live' as const,
                    playlistId: playlist._id,
                    playlistName: sourceSortName(playlist),
                    channelId: c.id,
                    streamUrl: c.url,
                    m3uChannel: c,
                    tvgId: c.tvg?.id?.trim() || c.tvg?.name?.trim(),
                },
            }));
        return {
            groups: [...new Set(channels.map((c) => c.group))].map((id) => ({
                id,
                name: id,
            })),
            channels,
        };
    }

    async loadGroup(
        sourceId: string,
        groupId: string,
        signal: AbortSignal
    ): Promise<SecondStreamChannel[]> {
        if (!sourceId || this.locks.withholdsEverything()) return [];
        const playlist = await firstValueFrom(
            this.playlists.getPlaylistById(sourceId)
        );
        if (
            !playlist?.macAddress ||
            this.locks.isStalkerCategoryLocked(sourceId, 'itv', groupId)
        )
            return [];
        const rows = await loadStalkerItvGenre(
            this.stalkerDeps,
            playlist,
            groupId,
            signal
        );
        return this.stalkerRows(playlist, rows);
    }

    async resolve(row: SecondStreamChannel) {
        const { item, catalogRevision } = row;
        if (!this.isAllowed(item, catalogRevision))
            throw new Error('Channel unavailable');
        const playback = await this.resolver.resolvePlayback(item);
        if (!this.isAllowed(item, catalogRevision))
            throw new Error('Channel unavailable');
        return playback;
    }

    rebindLiveCategory(item: UnifiedCollectionItem) {
        return this.collection.rebindLiveCategory(item);
    }

    isAllowed(item: UnifiedCollectionItem, catalogRevision?: number): boolean {
        this.version();
        if (
            this.locks.withholdsEverything() ||
            isCatalogUnavailable(item) ||
            (catalogRevision !== undefined &&
                catalogRevision !==
                    this.activity.liveCatalogRevision(item.playlistId))
        )
            return false;
        if (item.sourceType === 'm3u')
            return !this.locks.isM3uGroupLocked(
                item.playlistId,
                item.m3uChannel?.group?.title ?? ''
            );
        if (item.sourceType === 'stalker') {
            const raw = item.stalkerItem as
                { tv_genre_id?: string | number } | undefined;
            const type =
                item.contentType === 'live'
                    ? 'itv'
                    : stalkerSecondStreamType(item);
            const id =
                type === 'itv'
                    ? (raw?.tv_genre_id ?? item.categoryId)
                    : item.categoryId;
            if ((id == null || id === type) && this.locks.active()) {
                return (
                    this.locks.lockedStalkerIds(item.playlistId, type)
                        .length === 0
                );
            }
            return !this.locks.isStalkerCategoryLocked(
                item.playlistId,
                type,
                id
            );
        }
        const type = item.contentType === 'movie' ? 'movies' : item.contentType;
        const categoryId = Number(item.categoryId ?? NaN);
        if (!Number.isFinite(categoryId) && this.locks.active()) {
            return (
                this.locks.lockedXtreamIds(item.playlistId, type).length === 0
            );
        }
        return !this.locks.isXtreamCategoryLocked(
            item.playlistId,
            type,
            categoryId
        );
    }

    private async xtreamCatalog(
        playlist: Playlist,
        signal: AbortSignal
    ): Promise<SecondStreamCatalog> {
        signal.throwIfAborted();
        const catalogRevision = this.runtime.supportsXtreamSqliteDataSource
            ? this.activity.liveCatalogRevision(playlist._id)
            : undefined;
        const source = await this.xtream.getPlaylist(playlist._id);
        if (!source) throw new Error('Source unavailable');
        const categories = await this.xtream.getCategories(
            playlist._id,
            source,
            'live',
            { signal }
        );
        const rows = await this.xtream.getContent(
            playlist._id,
            source,
            'live',
            undefined,
            undefined,
            { signal }
        );
        const groups = categories
            .filter((c) => !('hidden' in c && c.hidden))
            .map((c) => ({
                id: String('id' in c ? c.id : c.category_id),
                name: 'name' in c ? c.name : c.category_name,
                providerId: Number(
                    'xtream_id' in c ? c.xtream_id : c.category_id
                ),
            }));
        const allowed = new Map(
            groups
                .filter(
                    (c) =>
                        !this.locks.isXtreamCategoryLocked(
                            playlist._id,
                            'live',
                            c.providerId
                        )
                )
                .map((c) => [c.id, c])
        );
        const isHidden = channelHiddenTest(playlist.channelVisibility);
        const identify = createXtreamChannelIdentifier(
            categories as unknown as Parameters<
                typeof createXtreamChannelIdentifier
            >[0]
        );
        const channels = rows
            .filter(
                (c) =>
                    allowed.has(String(c.category_id)) &&
                    !isHidden?.(
                        identify(c as unknown as Parameters<typeof identify>[0])
                    )
            )
            .map((c) => ({
                group: String(c.category_id),
                catalogRevision,
                item: {
                    uid: `xtream::${playlist._id}::live:${'xtream_id' in c ? c.xtream_id : 'stream_id' in c ? c.stream_id : undefined}`,
                    name: ('title' in c ? c.title : c.name) ?? '',
                    logo:
                        'poster_url' in c
                            ? c.poster_url
                            : 'stream_icon' in c
                              ? c.stream_icon
                              : undefined,
                    sourceType: 'xtream' as const,
                    contentType: 'live' as const,
                    playlistId: playlist._id,
                    playlistName: sourceSortName(playlist),
                    epgChannelId:
                        'epg_channel_id' in c ? c.epg_channel_id : undefined,
                    xtreamId:
                        'xtream_id' in c
                            ? c.xtream_id
                            : 'stream_id' in c
                              ? c.stream_id
                              : undefined,
                    xtreamCategoryRowId:
                        this.runtime.supportsXtreamSqliteDataSource &&
                        'xtream_id' in c
                            ? Number(c.category_id)
                            : undefined,
                    categoryId: allowed.get(String(c.category_id))!.providerId,
                },
            }));
        return { groups: [...allowed.values()], channels };
    }

    private async stalker(
        playlist: PlaylistMeta,
        signal: AbortSignal
    ): Promise<SecondStreamCatalog> {
        const [response] = await Promise.all([
            executeStalkerRequest<{
                js?: { id: string | number; title: string }[];
            }>(this.stalkerDeps, playlist, {
                type: 'itv',
                action: 'get_genres',
            }),
            this.itv.ensureLoaded(playlist),
        ]);
        if (signal.aborted) throw new Error('Cancelled');
        const rows = this.itv.getChannels(playlist) ?? [];
        if (!Array.isArray(response.js))
            throw new Error('Channel list unavailable');
        const groups = response.js
            .filter(
                (g) =>
                    String(g.id) !== '*' &&
                    !this.locks.isStalkerCategoryLocked(
                        playlist._id,
                        'itv',
                        g.id
                    )
            )
            .map((g) => ({ id: String(g.id), name: g.title }));
        return { groups, channels: this.stalkerRows(playlist, rows) };
    }

    private stalkerRows(
        playlist: PlaylistMeta,
        rows: StalkerItvChannel[]
    ): SecondStreamChannel[] {
        const isHidden = channelHiddenTest(playlist.channelVisibility);
        return rows
            .filter(
                (c) =>
                    !isHidden?.(stalkerChannelIdentity(c)) &&
                    !this.locks.isStalkerCategoryLocked(
                        playlist._id,
                        'itv',
                        c.tv_genre_id
                    )
            )
            .map((c) => ({
                group: String(c.tv_genre_id ?? ''),
                item: {
                    uid: `stalker::${playlist._id}::${c.id}`,
                    name: c.name ?? c.o_name ?? '',
                    logo: c.logo,
                    sourceType: 'stalker' as const,
                    contentType: 'live' as const,
                    playlistId: playlist._id,
                    playlistName: sourceSortName(playlist),
                    stalkerId: c.id,
                    stalkerCmd: c.cmd,
                    stalkerItem: c,
                    categoryId: c.tv_genre_id,
                },
            }));
    }
}
