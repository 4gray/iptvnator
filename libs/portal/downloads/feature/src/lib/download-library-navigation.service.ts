import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DatabaseService, PlaylistsService } from '@iptvnator/services';
import { type DownloadItem } from '@iptvnator/services/downloads';
import {
    buildStalkerDetailNavigationTarget,
    PROVIDER_ONLY_DETAIL_PRESENTATION,
    PROVIDER_ONLY_DETAIL_PRESENTATION_STATE_KEY,
    type WorkspaceNavigationTarget,
} from '@iptvnator/portal/shared/util';
import { findMatchingStalkerDownloadRecent } from './stalker-download-recent.matcher';

type PortalSource = 'xtream' | 'stalker';
type StalkerCategory = 'vod' | 'series' | 'itv';
type StalkerFallbackCategory = Exclude<StalkerCategory, 'itv'>;
type StalkerOpenItem = Record<string, unknown> & {
    category_id: string;
};

@Injectable()
export class DownloadLibraryNavigationService {
    private readonly router = inject(Router);
    private readonly db = inject(DatabaseService);
    private readonly playlists = inject(PlaylistsService);

    canOpen(
        item: DownloadItem,
        availablePlaylistIds: ReadonlySet<string>
    ): boolean {
        return (
            item.contentType !== 'catchup' &&
            availablePlaylistIds.has(item.playlistId) &&
            this.targetId(item) !== null
        );
    }

    async open(item: DownloadItem): Promise<boolean> {
        const target = await this.resolveProviderTarget(item);
        return target
            ? this.navigateResolvedTarget(target)
            : Promise.resolve(false);
    }

    async resolveProviderTarget(
        item: DownloadItem
    ): Promise<WorkspaceNavigationTarget | null> {
        if (item.contentType === 'catchup') return null;
        const targetId = this.targetId(item);
        if (targetId === null) {
            return null;
        }

        try {
            const source = await this.resolveSourceType(item.playlistId);
            if (source === null) {
                return null;
            }

            return source === 'xtream'
                ? await this.resolveXtreamTarget(item, targetId)
                : await this.resolveStalkerTarget(item, targetId);
        } catch {
            return null;
        }
    }

    async navigateResolvedTarget(
        target: WorkspaceNavigationTarget
    ): Promise<boolean> {
        try {
            return await this.router.navigate(target.link, {
                state: {
                    ...target.state,
                    [PROVIDER_ONLY_DETAIL_PRESENTATION_STATE_KEY]:
                        PROVIDER_ONLY_DETAIL_PRESENTATION,
                },
            });
        } catch {
            return false;
        }
    }

    private targetId(item: DownloadItem): number | null {
        const id =
            item.contentType === 'episode'
                ? (item.seriesXtreamId ?? item.xtreamId)
                : item.xtreamId;

        return Number.isSafeInteger(id) && id > 0 ? id : null;
    }

    private route(
        source: PortalSource,
        playlistId: string,
        segments: string[]
    ): string[] {
        return [
            '/workspace',
            source === 'stalker' ? 'stalker' : 'xtreams',
            playlistId,
            ...segments,
        ];
    }

    private async resolveSourceType(
        playlistId: string
    ): Promise<PortalSource | null> {
        try {
            const playlist = await firstValueFrom(
                this.playlists.getPlaylistById(playlistId)
            );
            if (!playlist) {
                return null;
            }

            return playlist.portalUrl && playlist.macAddress
                ? 'stalker'
                : 'xtream';
        } catch {
            return null;
        }
    }

    private async resolveXtreamTarget(
        item: DownloadItem,
        targetId: number
    ): Promise<WorkspaceNavigationTarget | null> {
        const contentType = item.contentType === 'episode' ? 'series' : 'vod';
        const persistedCategory =
            item.metadataSnapshot?.providerCategoryId?.trim();
        const content = persistedCategory
            ? null
            : await this.db.getContentByXtreamId(
                  targetId,
                  item.playlistId,
                  item.contentType === 'episode' ? 'series' : 'movie'
              );
        const categoryId =
            persistedCategory || String(content?.category_id ?? '').trim();
        if (!categoryId) return null;

        return {
            link: this.route('xtream', item.playlistId, [
                contentType,
                categoryId,
                String(targetId),
            ]),
        };
    }

    private stalkerCategory(value: unknown, fallback: string): string {
        const raw = String(value ?? '').trim();
        const normalized = raw.toLowerCase();
        if (normalized === 'movie') {
            return 'vod';
        }

        if (
            normalized === 'vod' ||
            normalized === 'series' ||
            normalized === 'itv'
        ) {
            return normalized;
        }

        return /^\d+$/.test(raw) ? raw : fallback;
    }

    private isStalkerVodSeries(item: Record<string, unknown>): boolean {
        const seriesFlag = item['is_series'];
        const embeddedSeries = item['series'];

        return (
            seriesFlag === true ||
            seriesFlag === 1 ||
            seriesFlag === '1' ||
            (Array.isArray(embeddedSeries) && embeddedSeries.length > 0)
        );
    }

    private async stalkerOpenState(
        item: DownloadItem,
        targetId: number,
        fallback: StalkerFallbackCategory
    ): Promise<StalkerOpenItem | null> {
        const persistedCategory =
            item.metadataSnapshot?.providerCategoryId?.trim();
        const exactPersistedCategory =
            persistedCategory && /^\d+$/.test(persistedCategory)
                ? persistedCategory
                : null;
        try {
            const recent = await firstValueFrom(
                this.playlists.getPortalRecentlyViewed(item.playlistId)
            );
            const matched = findMatchingStalkerDownloadRecent(
                recent,
                targetId,
                item.contentType === 'episode' ? 'episode' : 'vod'
            );

            if (matched) {
                return {
                    ...matched,
                    id:
                        matched.id ??
                        matched.series_id ??
                        matched.movie_id ??
                        String(targetId),
                    category_id:
                        exactPersistedCategory ??
                        this.stalkerCategory(matched.category_id, fallback),
                    title: matched.title ?? item.title,
                    name: matched.name ?? matched.o_name ?? item.title,
                };
            }
        } catch {
            // Fall through to the safe metadata-only movie target.
        }

        if (item.contentType === 'episode' || !exactPersistedCategory) {
            return null;
        }

        return {
            id: String(targetId),
            category_id: exactPersistedCategory,
            title: item.title,
            name: item.title,
            o_name: item.title,
            cover: item.posterUrl,
            logo: item.posterUrl,
        };
    }

    private async resolveStalkerTarget(
        item: DownloadItem,
        targetId: number
    ): Promise<WorkspaceNavigationTarget | null> {
        const fallback = item.contentType === 'episode' ? 'series' : 'vod';
        const openStalkerItem = await this.stalkerOpenState(
            item,
            targetId,
            fallback
        );
        if (!openStalkerItem) {
            return null;
        }
        const isVodSeries =
            item.contentType === 'episode' &&
            this.isStalkerVodSeries(openStalkerItem);
        const target = buildStalkerDetailNavigationTarget({
            playlistId: item.playlistId,
            type:
                item.contentType === 'episode' && !isVodSeries
                    ? 'series'
                    : 'movie',
            categoryId:
                isVodSeries && openStalkerItem.category_id === 'series'
                    ? 'vod'
                    : openStalkerItem.category_id,
            item: openStalkerItem,
        });

        return target;
    }
}
