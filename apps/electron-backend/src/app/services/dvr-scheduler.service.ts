import {
    DVR_ERROR_CODES,
    type DvrScheduleRecordingPayload,
    type DvrScheduleRecordingResult,
    type DvrScheduledSourceRef,
} from '@iptvnator/shared/interfaces';
import { and, eq, inArray } from 'drizzle-orm';
import { getDatabase } from '../database/connection';
import * as schema from '../database/schema';
import { parseStoredHeaders } from '../events/database/download-request-headers';
import { broadcastRecordingsUpdate } from '../events/database/recording-broadcast';
import {
    DvrError,
    normalizeChannelName,
    redactDvrErrorMessage,
    serializeStoredDvrHeaders,
} from './dvr-channel-key';
import { resolveRecordingDirectory } from './dvr-file-reservation';
import { resolveStalkerDvrStream } from './dvr-stalker-resolver';
import { resolveXtreamDvrStream, type ResolvedDvrStream } from './dvr-xtream-resolver';
import { dvrService, type DvrService } from './dvr.service';

const POLL_INTERVAL_MS = 15_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

export class DvrSchedulerService {
    private readonly scheduledIds = new Set<number>();
    private readonly stopTimers = new Map<number, ReturnType<typeof setTimeout>>();
    private pollTimer: ReturnType<typeof setInterval> | undefined;
    private nextTimer: ReturnType<typeof setTimeout> | undefined;
    private tickPromise: Promise<void> | null = null;
    private tickQueued = false;
    private started = false;

    constructor(private readonly dvr: DvrService = dvrService) {}

    scheduledCount(): number {
        return this.scheduledIds.size;
    }

    hasScheduledRecordings(): boolean {
        return this.scheduledIds.size > 0;
    }

    start(): void {
        if (this.started) return;
        this.started = true;
        this.pollTimer = setInterval(() => {
            void this.tick();
        }, POLL_INTERVAL_MS);
        this.pollTimer.unref?.();
        void this.tick();
    }

    stop(): void {
        this.started = false;
        if (this.pollTimer !== undefined) {
            clearInterval(this.pollTimer);
            this.pollTimer = undefined;
        }
        if (this.nextTimer !== undefined) {
            clearTimeout(this.nextTimer);
            this.nextTimer = undefined;
        }
        for (const timer of this.stopTimers.values()) {
            clearTimeout(timer);
        }
        this.stopTimers.clear();
    }

    cancelTimerOnly(recordingId: number): void {
        this.scheduledIds.delete(recordingId);
        const timer = this.stopTimers.get(recordingId);
        if (timer !== undefined) {
            clearTimeout(timer);
            this.stopTimers.delete(recordingId);
        }
    }

    async cancelScheduled(recordingId: number): Promise<boolean> {
        this.cancelTimerOnly(recordingId);
        const db = await getDatabase();
        const res = await db
            .delete(schema.recordings)
            .where(
                and(
                    eq(schema.recordings.id, recordingId),
                    eq(schema.recordings.status, 'scheduled')
                )
            );
        const deleted =
            res && typeof res === 'object' && 'changes' in res
                ? Number((res as { changes?: number }).changes) > 0
                : true;
        if (deleted) {
            broadcastRecordingsUpdate();
        }
        return deleted;
    }

    async scheduleRecording(
        payload: DvrScheduleRecordingPayload
    ): Promise<DvrScheduleRecordingResult> {
        const startMs = Date.parse(payload.scheduledStart);
        const stopMs = Date.parse(payload.scheduledStop);
        const now = Date.now();
        if (
            !Number.isFinite(startMs) ||
            !Number.isFinite(stopMs) ||
            stopMs <= startMs ||
            stopMs <= now
        ) {
            return {
                success: false,
                errorCode: DVR_ERROR_CODES.SCHEDULE_INVALID_RANGE,
                error: DVR_ERROR_CODES.SCHEDULE_INVALID_RANGE,
            };
        }

        if (payload.directory?.trim()) {
            try {
                await resolveRecordingDirectory(payload.directory);
            } catch (error) {
                return {
                    success: false,
                    errorCode: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
                    error: redactDvrErrorMessage(
                        error,
                        DVR_ERROR_CODES.INVALID_RECORDING_FOLDER
                    ),
                };
            }
        }

        const startIso = new Date(startMs).toISOString();
        const stopIso = new Date(stopMs).toISOString();
        const db = await getDatabase();
        const meta = payload.metadata;
        const existingRows = await db
            .select()
            .from(schema.recordings)
            .where(inArray(schema.recordings.status, ['scheduled', 'recording']));
        const duplicate = existingRows.find((row) => {
            if (!row.scheduledStart || Date.parse(row.scheduledStart) !== startMs) {
                return false;
            }
            if ((row.playlistId ?? '') !== (meta.playlistId ?? '')) return false;
            if (meta.epgChannelId && row.epgChannelId) {
                return row.epgChannelId === meta.epgChannelId;
            }
            return (
                normalizeChannelName(row.channelName) ===
                normalizeChannelName(meta.channelName)
            );
        });
        if (duplicate) {
            return {
                success: false,
                id: duplicate.id,
                reason: 'already-scheduled',
            };
        }

        const persistedUrl =
            payload.source.sourceType === 'm3u'
                ? payload.source.streamUrl
                : null;
        const storedHeaders = serializeStoredDvrHeaders(payload);
        const res = await db.insert(schema.recordings).values({
            status: 'scheduled',
            recorderKind: 'dvr-scheduled',
            filePath: '',
            channelName: meta.channelName,
            channelLogoUrl: meta.channelLogoUrl,
            playlistId: meta.playlistId,
            playlistName: meta.playlistName,
            sourceType: meta.sourceType,
            epgChannelId: meta.epgChannelId,
            programTitle: meta.currentProgram?.title,
            programDescription: meta.currentProgram?.description,
            programStart: meta.currentProgram?.start ?? startIso,
            programStop: meta.currentProgram?.stop ?? stopIso,
            startedAt: startIso,
            streamUrl: persistedUrl,
            requestHeaders: storedHeaders,
            dvrSourceJson: JSON.stringify(payload.source),
            scheduledStart: startIso,
            scheduledStop: stopIso,
            recordingDirectory: payload.directory?.trim() || null,
            sourceItemKey: meta.sourceItemKey ?? null,
        });
        const id = Number(res.lastInsertRowid);
        this.scheduledIds.add(id);
        broadcastRecordingsUpdate();

        if (startMs <= Date.now()) {
            await this.tick();
        } else {
            this.armNextTimer(startMs);
        }

        return { success: true, id };
    }

    async tick(): Promise<void> {
        if (this.tickPromise) {
            this.tickQueued = true;
            return this.tickPromise;
        }

        this.tickPromise = this.runTickPass().finally(() => {
            this.tickPromise = null;
            if (this.tickQueued) {
                this.tickQueued = false;
                void this.tick();
            }
        });
        return this.tickPromise;
    }

    private async runTickPass(): Promise<void> {
        const db = await getDatabase();
        const rows = await db
            .select()
            .from(schema.recordings)
            .where(eq(schema.recordings.status, 'scheduled'));

        this.scheduledIds.clear();
        for (const row of rows) {
            this.scheduledIds.add(row.id);
        }

        const now = Date.now();
        let nextStartMs = Number.POSITIVE_INFINITY;
        let missedAny = false;

        for (const row of rows) {
            const startMs = row.scheduledStart
                ? Date.parse(row.scheduledStart)
                : Number.NaN;
            const stopMs = row.scheduledStop
                ? Date.parse(row.scheduledStop)
                : Number.NaN;
            if (
                !Number.isFinite(startMs) ||
                !Number.isFinite(stopMs) ||
                stopMs <= now ||
                stopMs <= startMs
            ) {
                await db
                    .update(schema.recordings)
                    .set({
                        status: 'failed',
                        errorMessage: DVR_ERROR_CODES.MISSED_SCHEDULE,
                        updatedAt: new Date().toISOString(),
                    })
                    .where(
                        and(
                            eq(schema.recordings.id, row.id),
                            eq(schema.recordings.status, 'scheduled')
                        )
                    );
                this.scheduledIds.delete(row.id);
                missedAny = true;
                continue;
            }

            if (startMs <= now) {
                this.scheduledIds.delete(row.id);
                await this.launchDueRow(row, stopMs);
            } else if (startMs < nextStartMs) {
                nextStartMs = startMs;
            }
        }

        if (missedAny) {
            broadcastRecordingsUpdate();
        }
        if (Number.isFinite(nextStartMs)) {
            this.armNextTimer(nextStartMs);
        }
    }

    private armNextTimer(targetMs: number): void {
        if (this.nextTimer !== undefined) {
            clearTimeout(this.nextTimer);
        }
        const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, targetMs - Date.now()));
        this.nextTimer = setTimeout(() => {
            this.nextTimer = undefined;
            void this.tick();
        }, delay);
        this.nextTimer.unref?.();
    }

    private async launchDueRow(
        row: schema.Recording,
        stopMs: number
    ): Promise<void> {
        const existing = this.dvr.findActiveJobByChannel({
            sourceItemKey: row.sourceItemKey,
            playlistId: row.playlistId,
            epgChannelId: row.epgChannelId,
            channelName: row.channelName,
        });
        if (existing) {
            await this.dvr.stopRecording(existing.id);
        }

        const db = await getDatabase();
        const nowIso = new Date().toISOString();
        const claim = await db
            .update(schema.recordings)
            .set({
                status: 'recording',
                ownerPid: process.pid,
                startedAt: nowIso,
                updatedAt: nowIso,
            })
            .where(
                and(
                    eq(schema.recordings.id, row.id),
                    eq(schema.recordings.status, 'scheduled')
                )
            );
        if (
            claim &&
            typeof claim === 'object' &&
            'changes' in claim &&
            (claim as { changes?: number }).changes === 0
        ) {
            return;
        }

        let resolved: ResolvedDvrStream;
        try {
            resolved = await this.resolveScheduledStream(db, row);
        } catch (error) {
            const code =
                error instanceof DvrError
                    ? error.code
                    : DVR_ERROR_CODES.STREAM_UNREACHABLE;
            await db
                .update(schema.recordings)
                .set({
                    status: 'failed',
                    endedAt: new Date().toISOString(),
                    errorMessage: redactDvrErrorMessage(error, code),
                    updatedAt: new Date().toISOString(),
                })
                .where(
                    and(
                        eq(schema.recordings.id, row.id),
                        eq(schema.recordings.status, 'recording')
                    )
                );
            broadcastRecordingsUpdate();
            return;
        }

        const job = await this.dvr.startScheduledCapture(row, resolved);
        if (!job) return;

        const stopDelay = Math.max(0, stopMs - Date.now());
        const timer = setTimeout(() => {
            this.stopTimers.delete(row.id);
            void this.dvr.stopRecording(row.id);
        }, Math.min(MAX_TIMEOUT_MS, stopDelay));
        timer.unref?.();
        this.stopTimers.set(row.id, timer);
        void job.donePromise.finally(() => {
            const active = this.stopTimers.get(row.id);
            if (active === timer) {
                clearTimeout(timer);
                this.stopTimers.delete(row.id);
            }
        });
    }

    private async resolveScheduledStream(
        db: Awaited<ReturnType<typeof getDatabase>>,
        row: schema.Recording
    ): Promise<ResolvedDvrStream> {
        const storedHeaders = parseStoredHeaders(row.requestHeaders);
        const source = row.dvrSourceJson
            ? (JSON.parse(row.dvrSourceJson) as DvrScheduledSourceRef)
            : null;
        if (!source) {
            if (row.streamUrl) {
                return { streamUrl: row.streamUrl, headers: storedHeaders ?? {} };
            }
            throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, 'Missing DVR source');
        }
        if (source.sourceType === 'm3u') {
            const url = row.streamUrl || source.streamUrl;
            if (!url) {
                throw new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, 'Missing M3U URL');
            }
            return { streamUrl: url, headers: storedHeaders ?? {} };
        }
        if (source.sourceType === 'xtream') {
            return resolveXtreamDvrStream(db, source, storedHeaders);
        }
        return resolveStalkerDvrStream(db, source, storedHeaders);
    }
}

export const dvrSchedulerService = new DvrSchedulerService();
