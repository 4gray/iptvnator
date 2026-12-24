import { inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { buildCollectionUid } from '@iptvnator/portal/shared/util';
import {
    executeStalkerRequest,
    firstNonBlankStalkerIdText,
    stalkerChannelIdentity,
    StalkerItvCacheService,
    StalkerPortalRepairService,
    StalkerSessionService,
    type StalkerItvChannel,
} from '@iptvnator/portal/stalker/data-access';
import {
    DataService,
    ParentalLockService,
    PlaylistsService,
} from '@iptvnator/services';
import {
    buildStalkerEpgMappingKey,
    emptyChannelVisibility,
    playlistDisplayLabel,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import {
    ChannelListUnsupportedError,
    type EditorCatalog,
    type EditorChannel,
} from './channel-editor-catalog.model';

interface GenresResponse {
    js?: { id: string | number; title: string }[];
}

@Injectable({ providedIn: 'root' })
export class StalkerEditorCatalogLoader {
    private readonly channels = inject(StalkerItvCacheService);
    private readonly locks = inject(ParentalLockService);
    private readonly playlists = inject(PlaylistsService);
    private readonly store = inject(Store);
    private readonly requestDeps = {
        dataService: inject(DataService),
        stalkerSession: inject(StalkerSessionService),
        portalRepair: inject(StalkerPortalRepairService),
    };

    async load(
        playlist: Playlist,
        signal: AbortSignal
    ): Promise<EditorCatalog> {
        const playlistId = playlist._id;
        // One after the other: many portals allow a single connection.
        const genres = await executeStalkerRequest<GenresResponse>(
            this.requestDeps,
            playlist,
            { type: 'itv', action: 'get_genres' }
        );
        signal.throwIfAborted();
        await this.channels.ensureLoaded(playlist);
        signal.throwIfAborted();
        const rows = this.channels.getChannels(playlist);
        if (!rows) {
            throw this.channels.isUnsupported(playlist)
                ? new ChannelListUnsupportedError()
                : new Error('Channel list unavailable');
        }
        const isLocked = (genre: string) =>
            this.locks.isStalkerCategoryLocked(playlistId, 'itv', genre);
        const byKey = new Map<string, StalkerItvChannel>();
        const channels: EditorChannel[] = [];
        for (const row of rows) {
            const identity = stalkerChannelIdentity(row);
            if (isLocked(identity.category)) continue;
            byKey.set(identity.key, row);
            const guideId = (row as { xmltv_id?: unknown }).xmltv_id;
            channels.push({
                ...identity,
                logo: row.logo || undefined,
                // Portals do not say when they added a channel.
                isNew: false,
                guideId: guideId ? String(guideId) : undefined,
            });
        }
        const categories = (Array.isArray(genres.js) ? genres.js : [])
            .map(({ id, title }) => ({ key: String(id), name: title }))
            .filter(({ key }) => key !== '*');
        const hiddenGenres = new Set(
            playlist.hiddenStalkerCategories?.itv ?? []
        );
        const sourceName = playlistDisplayLabel(
            playlist.title || playlist.filename,
            'Stalker'
        );
        return {
            sourceId: playlistId,
            sourceName,
            allCategoryKeys: categories.map(({ key }) => key),
            categories: categories
                .filter(({ key }) => !isLocked(key))
                .map((genre) => ({
                    ...genre,
                    hidden: hiddenGenres.has(genre.key),
                })),
            channels,
            visibility: playlist.channelVisibility ?? emptyChannelVisibility(),
            toFavorite: ({ key }) => {
                const row = byKey.get(key);
                const stalkerId =
                    row && firstNonBlankStalkerIdText(row.stream_id, row.id);
                return row && stalkerId
                    ? {
                          uid: buildCollectionUid(
                              'stalker',
                              playlistId,
                              stalkerId
                          ),
                          sourceType: 'stalker',
                          contentType: 'live',
                          playlistId,
                          playlistName: sourceName,
                          name: row.o_name || row.name || '',
                          logo: row.logo,
                          stalkerId,
                          stalkerCmd: row.cmd,
                          categoryId: 'itv',
                          stalkerItem: {
                              ...row,
                              id: stalkerId,
                              favoriteContentType: 'itv',
                          },
                      }
                    : null;
            },
            guideMappingKey: ({ key }) =>
                key ? buildStalkerEpgMappingKey(playlistId, key) : null,
            setCategoriesHidden: (keys, hidden) =>
                this.setGenresHidden(playlistId, keys, hidden),
        };
    }

    private async setGenresHidden(
        playlistId: string,
        keys: readonly string[],
        hidden: boolean
    ): Promise<void> {
        const saved = await firstValueFrom(
            this.playlists.updateStalkerCategoryVisibility(playlistId, {
                itv: {
                    hide: hidden ? [...keys] : [],
                    show: hidden ? [] : [...keys],
                },
            })
        );
        this.store.dispatch(
            PlaylistActions.stalkerCategoryVisibilitySaved({
                playlistId,
                hiddenStalkerCategories: saved.hiddenStalkerCategories ?? {},
            })
        );
    }
}
