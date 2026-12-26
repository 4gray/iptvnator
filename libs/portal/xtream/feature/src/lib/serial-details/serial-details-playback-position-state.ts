import { personalScopeGeneration } from '@iptvnator/services/profiles/active-scope';
import { computed, signal } from '@angular/core';
import {
    stampPlaybackPositionNow,
    type SeriesResumeTarget,
} from '@iptvnator/portal/shared/util';
import type {
    ExternalPlayerSession,
    PlaybackPositionData,
    ResolvedPortalPlayback,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('SerialDetailsPlayback');

interface ResumeEpisodeRequest {
    playlistId: string;
    selectedItem: XtreamSerieDetailsView;
    target: SeriesResumeTarget;
}

export class SerialDetailsPlaybackPositionState {
    readonly positions = signal<Map<number, PlaybackPositionData>>(new Map());

    private loadRequestId = 0;
    private readonly loadedKey = signal<string | null>(null);
    private readonly consumedResumeKey = signal<string | null>(null);
    /** The stored positions of the current series are in hand. */
    readonly loaded = computed(() => this.loadedKey() !== null);

    reset(): void {
        this.loadRequestId++;
        this.positions.set(new Map());
        this.loadedKey.set(null);
    }

    async load(
        playlistId: string,
        seriesXtreamId: number,
        loader: () => Promise<PlaybackPositionData[]>
    ): Promise<void> {
        const requestId = ++this.loadRequestId;
        this.loadedKey.set(null);
        let positions: PlaybackPositionData[] = [];
        let loadSucceeded = true;

        try {
            positions = await loader();
        } catch (error) {
            loadSucceeded = false;
            logger.warn('Failed to load series playback positions', error);
        }

        if (requestId !== this.loadRequestId) {
            return;
        }

        this.positions.set(
            new Map(
                positions.map((position) => [
                    position.contentXtreamId,
                    position,
                ])
            )
        );
        // A failed load must not mark the series resume-ready: without the
        // persisted offsets a dashboard handoff would start the target
        // episode from the beginning instead of its saved position.
        if (loadSucceeded) {
            this.loadedKey.set(this.createKey(playlistId, seriesXtreamId));
        }
    }

    takeResumeEpisode(
        request: ResumeEpisodeRequest
    ): XtreamSerieEpisode | null {
        const seriesXtreamId = Number(request.selectedItem.series_id);
        if (
            request.target.seriesXtreamId !== seriesXtreamId ||
            this.loadedKey() !==
                this.createKey(request.playlistId, seriesXtreamId)
        ) {
            return null;
        }

        const resumeKey = [
            request.playlistId,
            request.target.seriesXtreamId,
            request.target.contentXtreamId,
            request.target.seasonNumber,
            request.target.episodeNumber,
        ].join(':');
        if (this.consumedResumeKey() === resumeKey) {
            return null;
        }

        const episodes: XtreamSerieEpisode[] = [];
        Object.values(request.selectedItem.episodes ?? {}).forEach(
            (seasonEpisodes) => episodes.push(...seasonEpisodes)
        );
        const episode =
            episodes.find(
                (item) => Number(item.id) === request.target.contentXtreamId
            ) ??
            episodes.find(
                (item) =>
                    Number(item.season) === request.target.seasonNumber &&
                    Number(item.episode_num) === request.target.episodeNumber
            ) ??
            null;

        if (episode) {
            this.consumedResumeKey.set(resumeKey);
        }
        return episode;
    }

    update(position: PlaybackPositionData): void {
        const updated = new Map(this.positions());
        updated.set(
            position.contentXtreamId,
            stampPlaybackPositionNow(position)
        );
        this.positions.set(updated);
    }

    updateMany(positions: PlaybackPositionData[]): void {
        if (positions.length === 0) {
            return;
        }
        const updated = new Map(this.positions());
        for (const position of positions) {
            updated.set(
                position.contentXtreamId,
                stampPlaybackPositionNow(position)
            );
        }
        this.positions.set(updated);
    }

    remove(contentXtreamId: number): void {
        const updated = new Map(this.positions());
        updated.delete(contentXtreamId);
        this.positions.set(updated);
    }

    removeMany(contentXtreamIds: number[]): void {
        if (contentXtreamIds.length === 0) {
            return;
        }
        const updated = new Map(this.positions());
        for (const contentXtreamId of contentXtreamIds) {
            updated.delete(contentXtreamId);
        }
        this.positions.set(updated);
    }

    async recordExternalLaunch(
        playback: ResolvedPortalPlayback,
        launch: Promise<ExternalPlayerSession | void>,
        save: (
            playlistId: string,
            position: PlaybackPositionData
        ) => Promise<void>,
        /** The page still shows the series; checked again after the save. */
        stillShown: () => boolean = () => true
    ): Promise<void> {
        const scopeGeneration = personalScopeGeneration();
        const current = () =>
            scopeGeneration === personalScopeGeneration() && stillShown();
        const session = await launch;
        if (!session || !current()) {
            return;
        }

        const contentInfo = playback.contentInfo;
        if (!contentInfo || contentInfo.contentType !== 'episode') {
            return;
        }

        const existing = this.positions().get(contentInfo.contentXtreamId);
        const requestedPosition =
            playback.startTime ?? existing?.positionSeconds ?? 0;
        const positionSeconds = Number.isFinite(requestedPosition)
            ? Math.max(0, Math.floor(requestedPosition))
            : 0;
        const position: PlaybackPositionData = {
            ...contentInfo,
            playlistId: contentInfo.playlistId,
            positionSeconds,
            durationSeconds: existing?.durationSeconds || undefined,
            updatedAt: new Date().toISOString(),
        };

        try {
            await save(contentInfo.playlistId, position);
        } catch (error) {
            if (current()) throw error;
            return;
        }
        if (!current()) {
            return;
        }
        this.update(position);
    }

    private createKey(playlistId: string, seriesXtreamId: number): string {
        return `${playlistId}:${seriesXtreamId}`;
    }
}
