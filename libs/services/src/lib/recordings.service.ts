import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import type {
    DvrScheduleRecordingPayload,
    DvrScheduleRecordingResult,
    DvrStartRecordingPayload,
    DvrStartRecordingResult,
    ElectronBridgeErrorResult,
    ElectronRecordingItem,
    RecordingProgramSnapshot,
} from '@iptvnator/shared/interfaces';
import { DownloadListLoadState } from './download-list-load-state';
import type { RecordingItem } from './recordings.models';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

export type { RecordingItem } from './recordings.models';

export interface DvrChannelMatchCriteria {
    playlistId?: string | null;
    epgChannelId?: string | null;
    sourceItemKey?: string | null;
    channelName?: string | null;
}

export interface DvrScheduledMatchCriteria extends DvrChannelMatchCriteria {
    scheduledStartMs?: number;
    programStart?: string | null;
}

const SCHEDULE_START_TOLERANCE_MS = 60_000;

function normalizeMatchKey(value: string | null | undefined): string {
    return value?.trim().toLowerCase() ?? '';
}

function isWithinTolerance(leftMs: number, rightMs: number): boolean {
    return (
        Number.isFinite(leftMs) &&
        Number.isFinite(rightMs) &&
        Math.abs(leftMs - rightMs) <= SCHEDULE_START_TOLERANCE_MS
    );
}

/**
 * Global store for live-TV recordings, mirroring DownloadsService: one
 * authoritative list refreshed on RECORDINGS_UPDATE_EVENT pings, with
 * overlapping loads coalesced behind one serialized trailing refresh.
 */
@Injectable({ providedIn: 'root' })
export class RecordingsService implements OnDestroy {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private unsubscribe?: () => void;
    private readonly listLoadState = new DownloadListLoadState();

    readonly recordings = signal<RecordingItem[]>([]);
    readonly isLoadingRecordings = this.listLoadState.isLoading;
    readonly hasLoadedRecordings = this.listLoadState.hasLoaded;
    readonly hasAuthoritativeRecordingList =
        this.listLoadState.hasAuthoritativeList;

    /** Whether the recordings feature is available (Electron only). */
    readonly isAvailable = computed(() => this.runtime.supportsRecordings);

    /** Whether pure-Node DVR capture and scheduling are available. */
    readonly supportsDvr = computed(() => this.runtime.supportsDvrRecording);

    readonly hasRecordings = computed(() => this.recordings().length > 0);

    /** All recordings currently in progress. */
    readonly activeRecordings = computed(() =>
        this.recordings().filter((r) => r.status === 'recording')
    );

    /** All recordings currently scheduled for future/pending capture. */
    readonly scheduledRecordings = computed(() =>
        this.recordings().filter((r) => r.status === 'scheduled')
    );

    /** The first recording currently in progress, if any. */
    readonly activeRecording = computed(
        () => this.recordings().find((r) => r.status === 'recording') ?? null
    );

    constructor() {
        this.init();
    }

    private async init() {
        if (!this.isAvailable()) {
            return;
        }

        // Subscribe BEFORE the initial load: a recording transition during
        // that request pings while the response still reflects the older
        // database state, and the load-state coalescing can only queue the
        // trailing refresh if the listener already exists. Recording pings
        // are rare, so a missed one would not self-heal until the 15 s poll
        // (armed only once an active row is already visible).
        this.unsubscribe = window.electron.onRecordingsUpdate?.(() => {
            this.loadRecordings();
        });
        await this.loadRecordings();
    }

    ngOnDestroy() {
        this.unsubscribe?.();
    }

    async loadRecordings(): Promise<void> {
        if (!this.isAvailable()) return;

        return this.listLoadState.run(async () => {
            try {
                const list = await window.electron.recordingsGetList?.();
                this.recordings.set(list ?? []);
                this.listLoadState.markSucceeded();
            } catch (error) {
                console.error(
                    '[RecordingsService] Error loading recordings:',
                    error
                );
                this.listLoadState.markFailed();
            }
        });
    }

    async getRecording(recordingId: number): Promise<RecordingItem | null> {
        if (!this.isAvailable()) return null;
        try {
            return (await window.electron.recordingsGet?.(recordingId)) ?? null;
        } catch (error) {
            console.error(
                '[RecordingsService] Error getting recording:',
                error
            );
            return null;
        }
    }

    async stopRecording(
        recordingId: number
    ): Promise<ElectronBridgeErrorResult> {
        return this.runAction('stop', () =>
            window.electron.recordingsStop?.(recordingId)
        );
    }

    async removeRecording(
        recordingId: number
    ): Promise<ElectronBridgeErrorResult> {
        return this.runAction(
            'remove',
            () => window.electron.recordingsRemove?.(recordingId),
            // The ping fires from the backend too, but refreshing directly
            // keeps the UI honest if the broadcast is missed.
            true
        );
    }

    async updatePrograms(
        targetPath: string,
        programs: RecordingProgramSnapshot[]
    ): Promise<ElectronBridgeErrorResult> {
        return this.runAction('update programs', () =>
            window.electron.recordingsUpdatePrograms?.(targetPath, programs)
        );
    }

    async revealFile(filePath: string): Promise<ElectronBridgeErrorResult> {
        return this.runAction('reveal', () =>
            window.electron.recordingsRevealFile?.(filePath)
        );
    }

    async playFile(filePath: string): Promise<ElectronBridgeErrorResult> {
        return this.runAction('play', () =>
            window.electron.recordingsPlayFile?.(filePath)
        );
    }

    async startDvrRecording(
        payload: DvrStartRecordingPayload
    ): Promise<DvrStartRecordingResult> {
        return this.runDvrAction('startDvr', () =>
            window.electron.recordingsStartDvr?.(payload)
        );
    }

    async scheduleDvrRecording(
        payload: DvrScheduleRecordingPayload
    ): Promise<DvrScheduleRecordingResult> {
        return this.runDvrAction('scheduleDvr', () =>
            window.electron.recordingsScheduleDvr?.(payload)
        );
    }

    findActiveRecordingForChannel(
        criteria: DvrChannelMatchCriteria
    ): ElectronRecordingItem | undefined {
        return this.activeRecordings().find((item) =>
            this.matchesChannel(item, criteria)
        );
    }

    findScheduledRecordingId(
        criteria: DvrScheduledMatchCriteria
    ): number | undefined {
        const matches = (item: RecordingItem) =>
            this.matchesChannel(item, criteria) &&
            this.matchesScheduledTime(
                item,
                criteria.scheduledStartMs,
                criteria.programStart
            );
        return (
            this.scheduledRecordings().find(matches)?.id ??
            this.activeRecordings().find(
                (item) =>
                    (item.recorderKind === 'dvr-scheduled' ||
                        Boolean(item.scheduledStart)) &&
                    matches(item)
            )?.id
        );
    }

    private hasPlaylistMismatch(
        leftPlaylistId: string | null | undefined,
        rightPlaylistId: string | null | undefined
    ): boolean {
        const left = leftPlaylistId?.trim() ?? '';
        const right = rightPlaylistId?.trim() ?? '';
        return Boolean(left || right) && left !== right;
    }

    private matchesChannel(
        item: RecordingItem,
        criteria: DvrChannelMatchCriteria
    ): boolean {
        const playlistMismatch = this.hasPlaylistMismatch(
            criteria.playlistId,
            item.playlistId
        );
        const criteriaSourceKey = criteria.sourceItemKey?.trim() ?? '';
        const itemSourceKey = item.sourceItemKey?.trim() ?? '';

        if (criteriaSourceKey && itemSourceKey) {
            const bothPlaylists = Boolean(
                criteria.playlistId?.trim() && item.playlistId?.trim()
            );
            return (!bothPlaylists || !playlistMismatch) && criteriaSourceKey === itemSourceKey;
        }
        if (playlistMismatch) return false;

        const criteriaEpgId = normalizeMatchKey(criteria.epgChannelId);
        const itemEpgId = normalizeMatchKey(item.epgChannelId);
        if (criteriaEpgId && itemEpgId) return criteriaEpgId === itemEpgId;

        const criteriaName = normalizeMatchKey(criteria.channelName);
        const itemName = normalizeMatchKey(item.channelName);
        return Boolean(criteriaName && itemName && criteriaName === itemName);
    }

    private matchesScheduledTime(
        item: RecordingItem,
        scheduledStartMs?: number,
        programStart?: string | null
    ): boolean {
        const hasStartMs =
            typeof scheduledStartMs === 'number' &&
            Number.isFinite(scheduledStartMs);
        const itemScheduledMs = item.scheduledStart
            ? Date.parse(item.scheduledStart)
            : Number.NaN;
        if (hasStartMs && Number.isFinite(itemScheduledMs)) {
            if (isWithinTolerance(itemScheduledMs, scheduledStartMs)) {
                return true;
            }
        } else if (
            hasStartMs &&
            item.programStart &&
            isWithinTolerance(Date.parse(item.programStart), scheduledStartMs)
        ) {
            return true;
        }

        const criteriaProgramStart = programStart?.trim();
        if (!criteriaProgramStart) {
            return false;
        }
        if (criteriaProgramStart === item.programStart?.trim()) {
            return true;
        }
        return (
            !hasStartMs &&
            Number.isFinite(itemScheduledMs) &&
            isWithinTolerance(itemScheduledMs, Date.parse(criteriaProgramStart))
        );
    }

    private async runDvrAction<T extends { success: boolean; error?: string }>(
        label: string,
        action: () => Promise<T> | undefined
    ): Promise<T> {
        if (!this.isAvailable() || !this.supportsDvr()) {
            return {
                error: 'DVR recording is not available',
                success: false,
            } as T;
        }
        try {
            const result =
                (await action()) ??
                ({
                    error: 'DVR bridge unavailable',
                    success: false,
                } as T);
            if (result.success) {
                await this.loadRecordings();
            }
            return result;
        } catch (error) {
            console.error(`[RecordingsService] Error (${label}):`, error);
            return {
                error: error instanceof Error ? error.message : String(error),
                success: false,
            } as T;
        }
    }

    private async runAction(
        label: string,
        action: () => Promise<ElectronBridgeErrorResult> | undefined,
        refreshAfter = false
    ): Promise<ElectronBridgeErrorResult> {
        if (!this.isAvailable()) {
            return { error: 'Recordings are not available', success: false };
        }
        try {
            const result = (await action()) ?? {
                error: 'Recordings bridge unavailable',
                success: false,
            };
            if (refreshAfter && result.success) {
                await this.loadRecordings();
            }
            return result;
        } catch (error) {
            console.error(`[RecordingsService] Error (${label}):`, error);
            return {
                error: error instanceof Error ? error.message : String(error),
                success: false,
            };
        }
    }
}
