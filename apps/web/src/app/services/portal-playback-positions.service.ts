import type { PlaybackPositionResetScope } from '@iptvnator/shared/interfaces';
import { activityEnabled } from '@iptvnator/workspace/runtime/data-access';
import {
    activePersonalScope,
    requirePlaybackPersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import { Injectable, inject } from '@angular/core';
import {
    PORTAL_PLAYBACK_POSITIONS,
    PortalPlaybackPositions,
} from '@iptvnator/portal/shared/util/tokens';
import {
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    PlaybackPositionData,
    XTREAM_DATA_SOURCE,
} from '@iptvnator/portal/xtream/data-access/data-sources';

@Injectable({
    providedIn: 'root',
})
export class AppPortalPlaybackPositionsService implements PortalPlaybackPositions {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly useRuntimePersistence = inject(RuntimeCapabilitiesService)
        .supportsXtreamSqliteDataSource;
    private readonly runtimeBridge = inject(
        PlaybackPositionRuntimeBridgeService
    );

    async savePlaybackPosition(
        playlistId: string,
        data: PlaybackPositionData
    ): Promise<void> {
        await this.dataSource.savePlaybackPosition(playlistId, data);
    }

    async savePlaybackPositionOrThrow(
        playlistId: string,
        data: PlaybackPositionData
    ): Promise<void> {
        requirePlaybackPersonalScope(data);
        // The bridge writes the household's raw store. Another profile goes
        // through the data source, which refuses it without activity sync.
        if (
            this.useRuntimePersistence &&
            !activityEnabled() &&
            activePersonalScope() === DEFAULT_PERSONAL_SCOPE
        ) {
            await this.runtimeBridge.savePlaybackPositionOrThrow(
                playlistId,
                data
            );
            return;
        }

        await this.dataSource.savePlaybackPosition(playlistId, data);
    }

    async getPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<PlaybackPositionData | null> {
        return this.dataSource.getPlaybackPosition(
            playlistId,
            contentXtreamId,
            contentType
        );
    }

    async getSeriesPlaybackPositions(
        playlistId: string,
        seriesXtreamId: number
    ): Promise<PlaybackPositionData[]> {
        return this.dataSource.getSeriesPlaybackPositions(
            playlistId,
            seriesXtreamId
        );
    }

    async getAllPlaybackPositions(
        playlistId: string
    ): Promise<PlaybackPositionData[]> {
        return this.dataSource.getAllPlaybackPositions(playlistId);
    }

    async clearPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<void> {
        await this.dataSource.clearPlaybackPosition(
            playlistId,
            contentXtreamId,
            contentType
        );
    }

    async clearPlaybackPositionOrThrow(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<void> {
        // The bridge writes the household's raw store. Another profile goes
        // through the data source, which refuses it without activity sync.
        if (
            this.useRuntimePersistence &&
            !activityEnabled() &&
            activePersonalScope() === DEFAULT_PERSONAL_SCOPE
        ) {
            await this.runtimeBridge.clearPlaybackPositionOrThrow(
                playlistId,
                contentXtreamId,
                contentType
            );
            return;
        }

        await this.dataSource.clearPlaybackPosition(
            playlistId,
            contentXtreamId,
            contentType
        );
    }

    async savePlaybackPositionsBatch(
        playlistId: string,
        items: PlaybackPositionData[]
    ): Promise<void> {
        await this.dataSource.savePlaybackPositionsBatch(playlistId, items);
    }

    async clearPlaybackPositionsBatch(
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[],
        scope?: PlaybackPositionResetScope
    ): Promise<void> {
        await this.dataSource.clearPlaybackPositionsBatch(
            playlistId,
            items,
            scope
        );
    }
}

export const providePortalPlaybackPositions = () => [
    {
        provide: PORTAL_PLAYBACK_POSITIONS,
        useExisting: AppPortalPlaybackPositionsService,
    },
];
