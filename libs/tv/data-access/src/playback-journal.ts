import {
    recordProgress,
    type UserData,
    type Source,
    type Progress,
} from '@iptvnator/tv/util';
import { catalogFingerprint } from './catalog-cache';

type Viewing = Pick<UserData, 'history' | 'positions'>;
type Entry = { fingerprint: string; progress: Progress };
const LIMIT = 512 * 1024;
export const journalKey = (key: string) =>
    JSON.stringify(['playback-checkpoints', key]);
export function checkpointFingerprint(source: Source) {
    return catalogFingerprint({
        ...source,
        username: JSON.stringify([
            source.username,
            source.macAddress,
            source.serialNumber,
            source.deviceId1,
            source.deviceId2,
            source.signature1,
            source.signature2,
            source.endpoint,
            source.full,
            source.userAgent,
            source.referrer,
            source.origin,
            source.libraryId,
            source.m3uItems,
        ]),
    });
}
function entries(raw: unknown, sources: Source[]): Entry[] {
    if (raw === undefined) return [];
    if (
        !Array.isArray(raw) ||
        raw.some(
            (entry) =>
                typeof entry?.progress?.item?.id !== 'string' ||
                typeof entry.progress.item.sourceId !== 'string' ||
                typeof entry.progress.item.providerId !== 'string' ||
                typeof entry.progress.item.title !== 'string' ||
                !['live', 'movie', 'series', 'episode'].includes(
                    entry.progress.item.kind
                ) ||
                !entry.progress.item.raw ||
                typeof entry.progress.item.raw !== 'object' ||
                (entry.progress.revision !== undefined &&
                    (!Number.isSafeInteger(entry.progress.revision) ||
                        entry.progress.revision < 0)) ||
                typeof entry.fingerprint !== 'string' ||
                !Number.isFinite(entry.progress.updated) ||
                !Number.isFinite(entry.progress.seconds) ||
                !Number.isFinite(entry.progress.duration)
        )
    )
        throw new Error('Invalid playback checkpoint journal.');
    return (raw as Entry[]).filter((entry) => {
        const source = sources.find(
            (s) => s.id === entry.progress.item.sourceId
        );
        return !!source && checkpointFingerprint(source) === entry.fingerprint;
    });
}
export function applyCheckpoint<T extends Viewing>(
    data: T,
    progress: Progress
): T {
    return recordProgress(
        data as unknown as UserData,
        progress
    ) as unknown as T;
}
function replayCheckpoint<T extends Viewing>(data: T, progress: Progress): T {
    const prior = data.positions[progress.item.id];
    if (
        prior &&
        (prior.revision ?? 0) === (progress.revision ?? 0) &&
        prior.updated === progress.updated
    )
        return data;
    return recordProgress(
        data as unknown as UserData,
        progress
    ) as unknown as T;
}
export function foldJournal<T extends Viewing>(
    data: T,
    raw: unknown,
    sources: Source[]
): T {
    return entries(raw, sources).reduce(
        (current, entry) => replayCheckpoint(current, entry.progress),
        data
    );
}
export function appendJournal(
    raw: unknown,
    sources: Source[],
    progress: Progress,
    expectedFingerprint: string
) {
    const source = sources.find((s) => s.id === progress.item.sourceId);
    if (!source || checkpointFingerprint(source) !== expectedFingerprint)
        throw new Error('Playback source changed.');
    const next = [
        ...entries(raw, sources).filter(
            (entry) => entry.progress.item.id !== progress.item.id
        ),
        { fingerprint: checkpointFingerprint(source), progress },
    ];
    if (JSON.stringify(next).length > LIMIT)
        throw new Error('Playback checkpoint journal full.');
    return next;
}
/** Queue the operation only after all reads complete within the same IDB transaction. */
export function afterReads(
    store: IDBObjectStore,
    keys: string[],
    done: (values: unknown[]) => void
) {
    const reads = keys.map((key) => store.get(key));
    let remaining = reads.length;
    for (const request of reads)
        request.onsuccess = () => {
            if (--remaining === 0) done(reads.map((read) => read.result));
        };
}
