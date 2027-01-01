import { inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import {
    PlaylistActions,
    resolveChannelEpgLookupKey,
} from '@iptvnator/m3u-state';
import { buildCollectionUid } from '@iptvnator/portal/shared/util';
import { ParentalLockService, PlaylistsService } from '@iptvnator/services';
import {
    emptyChannelVisibility,
    m3uChannelIdentity,
    NEW_CHANNEL_MS,
    playlistDisplayLabel,
    type Channel,
    type Playlist,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import type {
    EditorCatalog,
    EditorCategory,
    EditorChannel,
} from './channel-editor-catalog.model';

@Injectable({ providedIn: 'root' })
export class M3uEditorCatalogLoader {
    private readonly locks = inject(ParentalLockService);
    private readonly playlists = inject(PlaylistsService);
    private readonly store = inject(Store);

    load(
        playlist: Playlist,
        enabled?: (title: string) => boolean
    ): EditorCatalog {
        const items: Channel[] = playlist.playlist?.items ?? [];
        const visibility =
            playlist.channelVisibility ?? emptyChannelVisibility();
        const raw = new Map<string, Channel>();
        /** Group titles as the playlist spells them, by their trimmed key. */
        const titles = new Map<string, Set<string>>();
        const allKeys = new Set<string>();
        const channels: EditorChannel[] = [];
        for (const item of items) {
            const title = item.group?.title ?? '';
            const identity = m3uChannelIdentity(item);
            allKeys.add(identity.category);
            if (enabled && !enabled(title)) continue;
            if (this.locks.isM3uGroupLocked(playlist._id, title)) continue;
            const addedAt = visibility.added?.[identity.key];
            raw.set(identity.key, item);
            titles.set(
                identity.category,
                (titles.get(identity.category) ?? new Set()).add(title)
            );
            channels.push({
                ...identity,
                logo: item.tvg?.logo || undefined,
                isNew:
                    addedAt !== undefined &&
                    Date.now() - addedAt < NEW_CHANNEL_MS,
                guideId: identity.tvgId,
            });
        }
        let hiddenTitles = new Set(playlist.hiddenGroupTitles ?? []);
        const categories: EditorCategory[] = [...titles].map(
            ([key, spellings]) => ({
                key,
                name: key,
                hidden:
                    !enabled &&
                    [...spellings].every((title) => hiddenTitles.has(title)),
            })
        );
        const sourceName = playlistDisplayLabel(
            playlist.title || playlist.filename,
            'M3U'
        );
        return {
            sourceId: playlist._id,
            sourceName,
            categoriesManagedRemotely: !!enabled,
            categories,
            allCategoryKeys: [...allKeys],
            channels,
            visibility,
            toFavorite: ({ key }) => {
                const item = raw.get(key);
                const streamUrl = item?.url?.trim();
                return item && streamUrl
                    ? {
                          uid: buildCollectionUid(
                              'm3u',
                              playlist._id,
                              streamUrl
                          ),
                          sourceType: 'm3u',
                          contentType: 'live',
                          playlistId: playlist._id,
                          playlistName: sourceName,
                          name: item.name,
                          logo: item.tvg?.logo,
                          streamUrl: item.url,
                          channelId: item.id,
                          radio: item.radio,
                          m3uChannel: item,
                      }
                    : null;
            },
            guideMappingKey: ({ key }) => {
                const item = raw.get(key);
                return item ? resolveChannelEpgLookupKey(item) || null : null;
            },
            setCategoriesHidden: async (keys, hidden) => {
                const next = new Set(hiddenTitles);
                for (const key of keys) {
                    for (const title of titles.get(key) ?? []) {
                        if (hidden) next.add(title);
                        else next.delete(title);
                    }
                }
                await this.saveHiddenGroups(playlist._id, [...next]);
                // A failed save must not ride along with the next one.
                hiddenTitles = next;
            },
        };
    }

    private async saveHiddenGroups(
        playlistId: string,
        hiddenGroupTitles: string[]
    ): Promise<void> {
        const playlist = {
            _id: playlistId,
            hiddenGroupTitles,
        } as PlaylistMeta;
        await firstValueFrom(this.playlists.updatePlaylistMeta(playlist));
        this.store.dispatch(
            PlaylistActions.updatePlaylistMeta({ playlist, persist: false })
        );
    }
}
