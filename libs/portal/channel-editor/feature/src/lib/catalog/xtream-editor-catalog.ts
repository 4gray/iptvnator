import { inject, Injectable } from '@angular/core';
import { buildXtreamCollectionUid } from '@iptvnator/portal/shared/util';
import {
    createXtreamChannelIdentifier,
    XTREAM_DATA_SOURCE,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    DatabaseService,
    editPwaXtreamVisibility,
    ParentalLockService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    USER_DATA_STORAGE,
} from '@iptvnator/services';
import {
    buildXtreamEpgMappingKey,
    emptyChannelVisibility,
    NEW_CHANNEL_MS,
    playlistDisplayLabel,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import type {
    EditorCatalog,
    EditorChannel,
} from './channel-editor-catalog.model';

/** The fields SQLite rows and provider responses share, by either name. */
interface LiveRow {
    readonly xtream_id?: string | number;
    readonly stream_id?: string | number;
    readonly category_id?: string | number;
    readonly title?: string;
    readonly name?: string;
    readonly poster_url?: string;
    readonly stream_icon?: string;
    readonly added?: string | number;
    readonly epg_channel_id?: string | null;
}

@Injectable({ providedIn: 'root' })
export class XtreamEditorCatalogLoader {
    private readonly activity = inject(SourceActivityService);
    private readonly database = inject(DatabaseService);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly locks = inject(ParentalLockService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly userDataStorage = inject(USER_DATA_STORAGE);
    private readonly xtreamStore = inject(XtreamStore);

    async load(
        playlist: Playlist,
        signal: AbortSignal,
        enabled?: (id: string) => boolean
    ): Promise<EditorCatalog> {
        const playlistId = playlist._id;
        const credentials = await this.dataSource.getPlaylist(playlistId);
        if (!credentials) throw new Error('Source unavailable');
        // On SQLite these two import a source nobody opened yet. Channels are
        // stored by category, so the categories go first.
        await this.dataSource.getCategories(playlistId, credentials, 'live', {
            signal,
        });
        const rows = (await this.dataSource.getContent(
            playlistId,
            credentials,
            'live',
            undefined,
            undefined,
            { signal, includeHidden: true }
        )) as readonly LiveRow[];
        const allCategories = await this.dataSource.getAllCategories(
            playlistId,
            'live'
        );
        const categories = allCategories.filter(
            (category) =>
                (!enabled ||
                    (this.runtime.supportsXtreamSqliteDataSource
                        ? category.rawCategoryId != null &&
                          enabled(category.rawCategoryId)
                        : enabled(
                              category.rawCategoryId ??
                                  String(category.xtream_id)
                          ))) &&
                !this.locks.isXtreamCategoryLocked(
                    playlistId,
                    'live',
                    category.xtream_id
                )
        );
        const allowed = new Set(
            categories.map((category) => String(category.xtream_id))
        );
        const identify = createXtreamChannelIdentifier(
            this.runtime.supportsXtreamSqliteDataSource
                ? allCategories.map(({ id, xtream_id }) => ({ id, xtream_id }))
                : []
        );
        const oldestNew = Date.now() - NEW_CHANNEL_MS;
        const byKey = new Map<string, LiveRow>();
        const channels: EditorChannel[] = [];
        for (const row of rows) {
            const identity = identify(row);
            if (!allowed.has(identity.category)) continue;
            byKey.set(identity.key, row);
            channels.push({
                ...identity,
                logo: row.poster_url || row.stream_icon || undefined,
                isNew: Number(row.added ?? 0) * 1000 > oldestNew,
                guideId: row.epg_channel_id?.trim() || undefined,
            });
        }
        const sourceName = playlistDisplayLabel(playlist.title, 'Xtream');
        const rowIds = new Map(
            allCategories.map((row) => [String(row.xtream_id), row.id])
        );
        return {
            sourceId: playlistId,
            sourceName,
            categoriesManagedRemotely: !!enabled,
            categories: categories.map((category) => ({
                key: String(category.xtream_id),
                name: category.name,
                hidden: !enabled && Boolean(category.hidden),
            })),
            allCategoryKeys: [...rowIds.keys()],
            channels,
            visibility: playlist.channelVisibility ?? emptyChannelVisibility(),
            toFavorite: ({ key, name, category, logo }) => ({
                uid: buildXtreamCollectionUid(playlistId, 'live', key),
                sourceType: 'xtream',
                contentType: 'live',
                playlistId,
                playlistName: sourceName,
                name,
                logo,
                xtreamId: Number(key),
                categoryId: byKey.get(key)?.category_id ?? category,
                epgChannelId: byKey.get(key)?.epg_channel_id,
            }),
            guideMappingKey: ({ key }) =>
                buildXtreamEpgMappingKey(playlistId, Number(key)),
            setCategoriesHidden: (keys, hidden) =>
                this.setCategoriesHidden(playlistId, keys, hidden, rowIds),
        };
    }

    private async setCategoriesHidden(
        playlistId: string,
        keys: readonly string[],
        hidden: boolean,
        rowIds: ReadonlyMap<string, number>
    ): Promise<void> {
        if (this.runtime.supportsXtreamSqliteDataSource) {
            const ids = keys
                .map((key) => rowIds.get(key))
                .filter((id) => id !== undefined);
            // A refresh replaces the rows these ids belong to.
            await this.activity.runWhenIdle(playlistId, async () => {
                if (
                    !(await this.database.updateCategoryVisibility(
                        ids,
                        hidden,
                        true
                    ))
                )
                    throw new Error('Category visibility was not saved');
            });
        } else {
            editPwaXtreamVisibility(
                this.userDataStorage,
                playlistId,
                'live',
                new Map(keys.map((key) => [Number(key), !hidden]))
            );
        }
        // The source may still be loaded behind the editor.
        const isLoaded = () =>
            this.xtreamStore.currentPlaylist()?.id === playlistId;
        if (!isLoaded()) return;
        await this.xtreamStore.reloadCategories(isLoaded);
        if (!this.runtime.supportsXtreamSqliteDataSource && isLoaded())
            await this.xtreamStore.reloadCachedContent(isLoaded);
    }
}
