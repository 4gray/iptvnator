import {
    DVR_ERROR_CODES,
    type DvrRecorderKind,
    type DvrStartRecordingPayload,
    type DvrStartRecordingResult,
} from '@iptvnator/shared/interfaces';
import { unlink } from 'node:fs/promises';
import type * as schema from '../database/schema';
import { broadcastRecordingsUpdate } from '../events/database/recording-broadcast';
import {
    buildDvrChannelKey,
    doDvrChannelsMatch,
    DvrError,
    redactDvrErrorMessage,
    resolveRuntimeDvrHeaders,
    serializeStoredDvrHeaders,
    type DvrChannelIdentity,
} from './dvr-channel-key';
import {
    reserveRecordingFile,
    resolveRecordingDirectory,
} from './dvr-file-reservation';
import {
    finalizeDvrRecordingRow,
    insertManualDvrRow,
    statDvrFileBounded,
    updateDvrRowFilePath,
} from './dvr-persistence';
import {
    captureDvrStream,
    type DvrStreamCaptureResult,
} from './dvr-stream-capture';
import { assertSupportedStreamUrl } from './dvr-stream-http';
import type { ResolvedDvrStream } from './dvr-xtream-resolver';

const SHUTDOWN_FLUSH_TIMEOUT_MS = 2_500;

export interface ActiveDvrJob {
    id: number;
    recorderKind: Exclude<DvrRecorderKind, 'mpv'>;
    identity: DvrChannelIdentity;
    filePath: string;
    abortController: AbortController;
    stopRequested: boolean;
    shutdownRequested: boolean;
    donePromise: Promise<void>;
}

export class DvrService {
    private readonly activeJobs = new Map<number, ActiveDvrJob>();
    private readonly finalizingPromises = new Map<number, Promise<void>>();
    private readonly pendingStarts = new Set<string>();
    private dbChain: Promise<void> = Promise.resolve();

    activeCount(): number {
        return this.activeJobs.size;
    }

    hasActiveRecordings(): boolean {
        return this.activeJobs.size > 0;
    }

    async activeRowIds(): Promise<Set<number>> {
        return new Set([...this.activeJobs.keys(), ...this.finalizingPromises.keys()]);
    }

    whenSettled(): Promise<void> {
        return this.dbChain;
    }

    findActiveJobByChannel(identity: DvrChannelIdentity): ActiveDvrJob | undefined {
        for (const job of this.activeJobs.values()) {
            if (doDvrChannelsMatch(job.identity, identity)) return job;
        }
        return undefined;
    }

    async startManualRecording(
        payload: DvrStartRecordingPayload
    ): Promise<DvrStartRecordingResult> {
        try {
            assertSupportedStreamUrl(payload.streamUrl);
        } catch (error) {
            const code =
                error instanceof DvrError
                    ? error.code
                    : DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT;
            return { success: false, errorCode: code, error: redactDvrErrorMessage(error, code) };
        }

        if (payload.drm && !payload.drm.supported) {
            return {
                success: false,
                errorCode: DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
                error: redactDvrErrorMessage(
                    new DvrError(
                        DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
                        `DRM (${payload.drm.licenseType}) is not supported for DVR recording`
                    ),
                    DVR_ERROR_CODES.DRM_NOT_SUPPORTED
                ),
            };
        }

        let validatedDir: string;
        try {
            validatedDir = await resolveRecordingDirectory(payload.directory);
        } catch (error) {
            return {
                success: false,
                errorCode: DVR_ERROR_CODES.INVALID_RECORDING_FOLDER,
                error: redactDvrErrorMessage(error, DVR_ERROR_CODES.INVALID_RECORDING_FOLDER),
            };
        }

        const meta = payload.metadata;
        const sourceItemKey = payload.sourceItemKey ?? meta?.sourceItemKey;
        const channelName =
            meta?.channelName?.trim() || payload.title?.trim() || 'IPTVnator recording';
        const identity: DvrChannelIdentity = {
            sourceItemKey,
            playlistId: meta?.playlistId,
            epgChannelId: meta?.epgChannelId,
            channelName,
        };

        const existing = this.findActiveJobByChannel(identity);
        if (existing) {
            await this.stopRecording(existing.id);
            return { success: true, id: existing.id, filePath: existing.filePath };
        }

        const channelKey = buildDvrChannelKey(identity);
        if (this.pendingStarts.has(channelKey)) {
            return { success: false, error: 'Recording start already in progress for this channel' };
        }
        this.pendingStarts.add(channelKey);

        try {
            const runtimeHeaders = resolveRuntimeDvrHeaders(payload);
            const storedHeaders = serializeStoredDvrHeaders(payload);
            const persistedUrl = meta?.sourceType === 'm3u' ? payload.streamUrl : null;
            const abortController = new AbortController();

            let resolveStart!: (res: DvrStartRecordingResult) => void;
            const startPromise = new Promise<DvrStartRecordingResult>((r) => {
                resolveStart = r;
            });
            let resolveDone!: () => void;
            const donePromise = new Promise<void>((r) => {
                resolveDone = r;
            });
            let jobRef: ActiveDvrJob | null = null;

            void captureDvrStream({
                streamUrl: payload.streamUrl,
                fallbackStreamUrl: payload.fallbackStreamUrl,
                headers: runtimeHeaders,
                ffmpegPath: payload.ffmpegPath,
                drm: payload.drm,
                signal: abortController.signal,
                reserveOutput: async (ext) => {
                    const reserved = await reserveRecordingFile({
                        directory: validatedDir,
                        channelName,
                        programTitle: meta?.currentProgram?.title,
                        ext,
                    });
                    const rowId = await this.enqueueDb(() =>
                        insertManualDvrRow({
                            payload,
                            targetPath: reserved.targetPath,
                            channelName,
                            persistedUrl,
                            storedHeaders,
                            sourceItemKey,
                        })
                    );
                    jobRef = {
                        id: rowId,
                        recorderKind: 'dvr-manual',
                        identity,
                        filePath: reserved.targetPath,
                        abortController,
                        stopRequested: false,
                        shutdownRequested: false,
                        donePromise,
                    };
                    this.activeJobs.set(rowId, jobRef);
                    broadcastRecordingsUpdate();
                    resolveStart({ success: true, id: rowId, filePath: reserved.targetPath });
                    return reserved;
                },
            })
                .then((res) =>
                    jobRef
                        ? this.finalizeJob(jobRef, res)
                        : resolveStart({
                              success: false,
                              errorCode: res.errorCode ?? DVR_ERROR_CODES.STREAM_UNREACHABLE,
                              error: res.errorMessage ?? DVR_ERROR_CODES.STREAM_UNREACHABLE,
                          })
                )
                .catch((err) => {
                    if (jobRef) {
                        return this.finalizeJob(jobRef, {
                            status: 'failed',
                            filePath: null,
                            bytesWritten: 0,
                            errorMessage: redactDvrErrorMessage(err),
                        });
                    }
                    const code =
                        err instanceof DvrError ? err.code : DVR_ERROR_CODES.STREAM_UNREACHABLE;
                    resolveStart({
                        success: false,
                        errorCode: code,
                        error: redactDvrErrorMessage(err, code),
                    });
                    return undefined;
                })
                .finally(() => resolveDone());

            return await startPromise;
        } finally {
            this.pendingStarts.delete(channelKey);
        }
    }

    async startScheduledCapture(
        row: schema.Recording,
        resolved: ResolvedDvrStream
    ): Promise<ActiveDvrJob | null> {
        let validatedDir: string;
        try {
            validatedDir = await resolveRecordingDirectory(row.recordingDirectory);
        } catch (error) {
            await this.failClaimedRow(
                row.id,
                redactDvrErrorMessage(error, DVR_ERROR_CODES.INVALID_RECORDING_FOLDER)
            );
            return null;
        }

        const abortController = new AbortController();
        const identity: DvrChannelIdentity = {
            sourceItemKey: row.sourceItemKey,
            playlistId: row.playlistId,
            epgChannelId: row.epgChannelId,
            channelName: row.channelName,
        };
        let resolveReady!: (job: ActiveDvrJob | null) => void;
        const readyPromise = new Promise<ActiveDvrJob | null>((r) => {
            resolveReady = r;
        });
        let resolveDone!: () => void;
        const donePromise = new Promise<void>((r) => {
            resolveDone = r;
        });
        let jobRef: ActiveDvrJob | null = null;

        void captureDvrStream({
            streamUrl: resolved.streamUrl,
            fallbackStreamUrl: resolved.fallbackStreamUrl,
            headers: resolved.headers,
            signal: abortController.signal,
            reserveOutput: async (ext) => {
                const reserved = await reserveRecordingFile({
                    directory: validatedDir,
                    channelName: row.channelName,
                    programTitle: row.programTitle,
                    ext,
                });
                await this.enqueueDb(() => updateDvrRowFilePath(row.id, reserved.targetPath));
                jobRef = {
                    id: row.id,
                    recorderKind: 'dvr-scheduled',
                    identity,
                    filePath: reserved.targetPath,
                    abortController,
                    stopRequested: false,
                    shutdownRequested: false,
                    donePromise,
                };
                this.activeJobs.set(row.id, jobRef);
                broadcastRecordingsUpdate();
                resolveReady(jobRef);
                return reserved;
            },
        })
            .then(async (res) => {
                if (jobRef) await this.finalizeJob(jobRef, res);
                else {
                    await this.failClaimedRow(
                        row.id,
                        res.errorMessage ?? DVR_ERROR_CODES.STREAM_UNREACHABLE
                    );
                    resolveReady(null);
                }
            })
            .catch(async (err) => {
                if (jobRef) {
                    await this.finalizeJob(jobRef, {
                        status: 'failed',
                        filePath: null,
                        bytesWritten: 0,
                        errorMessage: redactDvrErrorMessage(err),
                    });
                } else {
                    await this.failClaimedRow(row.id, redactDvrErrorMessage(err));
                    resolveReady(null);
                }
            })
            .finally(() => resolveDone());

        return readyPromise;
    }

    async stopRecording(recordingId: number): Promise<void> {
        const job = this.activeJobs.get(recordingId);
        if (job) {
            job.stopRequested = true;
            job.abortController.abort();
            await job.donePromise;
            return;
        }
        await this.finalizingPromises.get(recordingId);
    }

    async shutdown(timeoutMs = SHUTDOWN_FLUSH_TIMEOUT_MS): Promise<void> {
        const pending: Promise<void>[] = [...this.finalizingPromises.values()];
        for (const job of this.activeJobs.values()) {
            job.shutdownRequested = true;
            job.abortController.abort();
            pending.push(job.donePromise);
        }
        if (pending.length === 0) return;

        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
            Promise.allSettled(pending).then(() => undefined),
            new Promise<void>((r) => {
                timer = setTimeout(r, timeoutMs);
            }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
    }

    private async finalizeJob(
        job: ActiveDvrJob,
        result: DvrStreamCaptureResult
    ): Promise<void> {
        const work = (async () => {
            this.activeJobs.delete(job.id);
            const diskBytes = await statDvrFileBounded(job.filePath);
            const bytes = diskBytes !== null ? diskBytes : result.bytesWritten;
            const hasBytes = bytes > 0;
            let status: 'completed' | 'interrupted' | 'failed';
            if (!hasBytes) {
                status = 'failed';
                await unlink(job.filePath).catch(() => undefined);
            } else if (job.shutdownRequested) {
                status = 'interrupted';
            } else if (job.stopRequested) {
                status = 'completed';
            } else {
                status = result.status;
            }
            await this.enqueueDb(() =>
                finalizeDvrRecordingRow({
                    rowId: job.id,
                    status,
                    fileSizeBytes: hasBytes ? bytes : null,
                    errorMessage: result.errorMessage,
                })
            );
            broadcastRecordingsUpdate();
        })();

        this.finalizingPromises.set(job.id, work);
        try {
            await work;
        } finally {
            this.finalizingPromises.delete(job.id);
        }
    }

    private async failClaimedRow(rowId: number, errorMessage: string): Promise<void> {
        await this.enqueueDb(() =>
            finalizeDvrRecordingRow({
                rowId,
                status: 'failed',
                fileSizeBytes: null,
                errorMessage,
            })
        );
        broadcastRecordingsUpdate();
    }

    private enqueueDb<T>(work: () => Promise<T>): Promise<T> {
        const next = this.dbChain.then(work);
        this.dbChain = next.then(
            () => undefined,
            () => undefined
        );
        return next;
    }
}

export const dvrService = new DvrService();
