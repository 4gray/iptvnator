import { signal } from '@angular/core';
import type { TranslateService } from '@ngx-translate/core';
import type {
    DvrChannelMatchCriteria,
    RecordingsService,
} from '@iptvnator/services';
import type {
    DvrErrorCode,
    ElectronRecordingItem,
    RecordingStartMetadata,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlayerRecordingState } from './player-controls.model';
import type { WebVideoDvrContext } from './web-video-controls-dvr.context';

const FEEDBACK_DISMISS_MS = 5000;
const RECORDING_TRANSLATION = {
    START_FAILED: 'EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_START',
    STOP_FAILED: 'EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_STOP',
    RECORDING_SAVED: 'EMBEDDED_MPV.PLAYER.RECORDING_SAVED',
    SAVED_TO: 'EMBEDDED_MPV.PLAYER.SAVED_TO',
} as const;
const SENSITIVE_ERROR_PATTERN =
    /https?:\/\/|rtsp:\/\/|rtmp:\/\/|authorization|cookie|bearer\s+|token=|password=/i;

interface ScopedFeedback {
    readonly ownerKey: string;
    readonly message: string;
    readonly error: boolean;
}

function firstTrimmed(...values: (string | undefined)[]): string {
    for (const value of values) {
        const trimmed = value?.trim();
        if (trimmed) return trimmed;
    }
    return '';
}

function resolveChannelIdentity(
    playback: ResolvedPortalPlayback | null,
    metadata: RecordingStartMetadata | null
) {
    if (!playback && !metadata) return null;
    const catalogRawId = playback?.catalogIdentity?.id;
    return {
        playlistId: firstTrimmed(
            metadata?.playlistId,
            playback?.catalogIdentity?.playlistId,
            playback?.contentInfo?.playlistId
        ),
        sourceItemKey: metadata?.sourceItemKey?.trim() || '',
        epgChannelId: metadata?.epgChannelId?.trim() || '',
        channelName: firstTrimmed(metadata?.channelName, playback?.title),
        catalogId: catalogRawId !== undefined ? String(catalogRawId) : '',
    };
}

function buildDvrChannelOwnerKey(
    playback: ResolvedPortalPlayback | null,
    metadata: RecordingStartMetadata | null
): string | null {
    const id = resolveChannelIdentity(playback, metadata);
    if (!id) return null;
    const fallbackStream =
        !id.sourceItemKey && !id.epgChannelId && !id.channelName && !id.catalogId
            ? (playback?.streamUrl?.trim() ?? '')
            : '';
    return JSON.stringify([
        id.playlistId,
        id.sourceItemKey,
        id.epgChannelId.toLowerCase(),
        id.channelName.toLowerCase(),
        id.catalogId,
        fallbackStream,
    ]);
}

function buildDvrChannelMatchCriteria(
    playback: ResolvedPortalPlayback | null,
    metadata: RecordingStartMetadata | null
): DvrChannelMatchCriteria | null {
    const id = resolveChannelIdentity(playback, metadata);
    if (!id || (!id.playlistId && !id.epgChannelId && !id.sourceItemKey && !id.channelName)) {
        return null;
    }
    return {
        playlistId: id.playlistId || null,
        epgChannelId: id.epgChannelId || null,
        sourceItemKey: id.sourceItemKey || null,
        channelName: id.channelName || null,
    };
}

function computeElapsedSeconds(startedAt: string | undefined): number {
    const startedAtMs = startedAt ? Date.parse(startedAt) : Number.NaN;
    return Number.isFinite(startedAtMs)
        ? Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000))
        : 0;
}

export class WebVideoControlsRecording {
    private readonly tick = signal(Date.now());
    private readonly feedback = signal<ScopedFeedback | null>(null);
    private feedbackTimer: number | null = null;
    private pending = false;
    private lastOwnerKey: string | null | undefined;
    private destroyed = false;

    constructor(
        private readonly dvrContext: WebVideoDvrContext | null,
        private readonly recordingsService: RecordingsService | null,
        private readonly translate: TranslateService | null
    ) {}

    isSupported(): boolean {
        return Boolean(this.dvrContext) && this.recordingsService?.supportsDvr() === true;
    }

    ownerKey(): string | null {
        return this.dvrContext
            ? buildDvrChannelOwnerKey(this.dvrContext.playback(), this.dvrContext.recordingMetadata())
            : null;
    }

    activeRecording(): ElectronRecordingItem | undefined {
        if (!this.isSupported() || !this.dvrContext || !this.recordingsService) return undefined;
        const criteria = buildDvrChannelMatchCriteria(
            this.dvrContext.playback(),
            this.dvrContext.recordingMetadata()
        );
        return criteria ? this.recordingsService.findActiveRecordingForChannel(criteria) : undefined;
    }

    isActive(isLive: boolean, attached: boolean): boolean {
        return attached && isLive && this.activeRecording() !== undefined;
    }

    snapshot(isLive: boolean, attached: boolean): PlayerRecordingState {
        const ownerKey = this.ownerKey();
        if (!attached || !isLive || !this.isSupported()) {
            return { active: false, elapsedSeconds: 0, message: null, transitionKey: ownerKey };
        }
        const active = this.activeRecording();
        const fb = this.feedback();
        const scoped = fb && fb.ownerKey === ownerKey ? fb : null;
        const message = scoped?.message ?? null;
        if (!active) {
            return {
                active: false,
                elapsedSeconds: 0,
                message,
                error: scoped?.error === true,
                transitionKey: ownerKey,
            };
        }
        this.tick();
        return {
            active: true,
            elapsedSeconds: computeElapsedSeconds(active.startedAt),
            message,
            error: false,
            transitionKey: ownerKey,
        };
    }

    syncTick(): void {
        this.tick.set(Date.now());
    }

    syncOwner(ownerKey: string | null): void {
        if (this.lastOwnerKey === undefined) {
            this.lastOwnerKey = ownerKey;
            return;
        }
        if (this.lastOwnerKey !== ownerKey) {
            this.lastOwnerKey = ownerKey;
            this.reset();
        }
    }

    reset(): void {
        if (this.feedbackTimer !== null) {
            window.clearTimeout(this.feedbackTimer);
            this.feedbackTimer = null;
        }
        this.feedback.set(null);
    }

    destroy(): void {
        this.destroyed = true;
        this.reset();
    }

    private canToggle(isLive: boolean, hasError: boolean, isAttached: () => boolean): boolean {
        return (
            !this.destroyed &&
            !this.pending &&
            isAttached() &&
            isLive &&
            !hasError &&
            this.isSupported()
        );
    }

    private isStillActiveForOwner(ownerKey: string, isAttached: () => boolean): boolean {
        return !this.destroyed && isAttached() && this.ownerKey() === ownerKey;
    }

    private applyStopResult(
        active: ElectronRecordingItem,
        res: Awaited<ReturnType<RecordingsService['stopRecording']>>,
        metadata: RecordingStartMetadata | null,
        ownerKey: string,
        isAttached: () => boolean
    ): void {
        if (!this.dvrContext || !this.isStillActiveForOwner(ownerKey, isAttached)) {
            return;
        }
        if (!res.success) {
            this.setFeedback(
                ownerKey,
                this.resolveFailure(undefined, res.error, RECORDING_TRANSLATION.STOP_FAILED),
                true
            );
            return;
        }
        this.setFeedback(ownerKey, this.resolveSaved(active.filePath), false);
        if (active.filePath?.trim()) {
            this.dvrContext.emitRecordingStopped({
                targetPath: active.filePath,
                startedAt: active.startedAt || null,
                endedAt: new Date().toISOString(),
                epgChannelId: active.epgChannelId ?? metadata?.epgChannelId ?? null,
                sourceItemKey: active.sourceItemKey ?? metadata?.sourceItemKey ?? null,
            });
        }
    }

    private buildStartRecordingPayload(
        playback: ResolvedPortalPlayback,
        metadata: RecordingStartMetadata | null
    ) {
        if (!this.dvrContext) return null;
        return {
            streamUrl: playback.streamUrl,
            fallbackStreamUrl: playback.liveAutoTsUrl,
            headers: playback.headers,
            userAgent: playback.userAgent,
            referer: playback.referer,
            origin: playback.origin,
            directory: this.dvrContext.recordingFolder(),
            ...(playback.drm ? { drm: playback.drm } : {}),
            title: firstTrimmed(playback.title, metadata?.channelName) || 'Live stream',
            metadata: metadata ?? undefined,
            sourceItemKey: metadata?.sourceItemKey,
        };
    }

    private handleStartFailure(
        res: Awaited<ReturnType<RecordingsService['startDvrRecording']>>,
        ownerKey: string,
        isAttached: () => boolean
    ): void {
        if (!res.success && this.isStillActiveForOwner(ownerKey, isAttached)) {
            this.setFeedback(
                ownerKey,
                this.resolveFailure(res.errorCode, res.error, RECORDING_TRANSLATION.START_FAILED),
                true
            );
        }
    }

    async toggle(isLive: boolean, hasError: boolean, isAttached: () => boolean): Promise<void> {
        if (!this.canToggle(isLive, hasError, isAttached) || !this.dvrContext || !this.recordingsService) {
            return;
        }
        const playback = this.dvrContext.playback();
        const metadata = this.dvrContext.recordingMetadata();
        const ownerKey = buildDvrChannelOwnerKey(playback, metadata);
        if (!ownerKey) return;

        const active = this.activeRecording();
        this.reset();
        this.pending = true;
        try {
            if (active) {
                const res = await this.recordingsService.stopRecording(active.id);
                this.applyStopResult(active, res, metadata, ownerKey, isAttached);
                return;
            }
            const payload = playback.streamUrl?.trim()
                ? this.buildStartRecordingPayload(playback, metadata)
                : null;
            if (!payload) {
                this.setFeedback(
                    ownerKey,
                    this.translateOrFallback(RECORDING_TRANSLATION.START_FAILED, 'Recording failed to start.'),
                    true
                );
                return;
            }
            const res = await this.recordingsService.startDvrRecording(payload);
            this.handleStartFailure(res, ownerKey, isAttached);
        } catch (error) {
            if (this.isStillActiveForOwner(ownerKey, isAttached)) {
                const msg = error instanceof Error ? error.message : undefined;
                const key = active ? RECORDING_TRANSLATION.STOP_FAILED : RECORDING_TRANSLATION.START_FAILED;
                this.setFeedback(ownerKey, this.resolveFailure(undefined, msg, key), true);
            }
        } finally {
            this.pending = false;
        }
    }

    private resolveFailure(errorCode: DvrErrorCode | undefined, rawError: string | undefined, fallbackKey: string): string {
        if (errorCode) return this.translateOrFallback(`RECORDINGS.ERRORS.${errorCode}`, errorCode);
        const trimmed = rawError?.trim();
        if (trimmed && !SENSITIVE_ERROR_PATTERN.test(trimmed)) return trimmed;
        return this.translateOrFallback(
            fallbackKey,
            fallbackKey === RECORDING_TRANSLATION.STOP_FAILED ? 'Recording failed to stop.' : 'Recording failed to start.'
        );
    }

    private resolveSaved(filePath: string | undefined): string {
        const path = filePath?.trim();
        if (path) {
            const key = RECORDING_TRANSLATION.SAVED_TO;
            const translated = this.translate?.instant(key, { path });
            return translated && translated !== key ? translated : `Saved to ${path}`;
        }
        return this.translateOrFallback(RECORDING_TRANSLATION.RECORDING_SAVED, 'Recording saved');
    }

    private translateOrFallback(key: string, fallback: string): string {
        const translated = this.translate?.instant(key);
        return translated && translated !== key ? translated : fallback;
    }

    private setFeedback(ownerKey: string, message: string, error: boolean): void {
        if (this.destroyed) return;
        this.reset();
        const entry: ScopedFeedback = { ownerKey, message, error };
        this.feedback.set(entry);
        const timerId = window.setTimeout(() => {
            if (!this.destroyed && this.feedback() === entry) this.feedback.set(null);
            if (this.feedbackTimer === timerId) this.feedbackTimer = null;
        }, FEEDBACK_DISMISS_MS);
        this.feedbackTimer = timerId;
    }
}
