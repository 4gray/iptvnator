import { computed, Injectable, signal } from '@angular/core';
import { channelFrameKey } from './channel-frame-key';
import { ChannelFrameIdb, type ChannelFrameRecord } from './channel-frame-idb';
import { createLogger } from '@iptvnator/shared/logging';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import {
    activePersonalScope,
    observePersonalScope,
} from '../profiles/active-scope';

const logger = createLogger('Channel frames');

/** A stored cover frame, ready for an `<img>`. */
export interface ChannelFrame {
    readonly key: string;
    readonly playlistId: string;
    readonly url: string;
    /** Epoch milliseconds. */
    readonly capturedAt: number;
    readonly score: number;
    readonly bytes: number;
}

export interface ChannelFrameSaveInput {
    readonly playlistId: string;
    readonly title: string;
    readonly blob: Blob;
    readonly score: number;
    readonly capturedAt?: number;
    /** The profile that watched; defaults to the active one. */
    readonly scope?: PersonalScope;
}

/**
 * The stored key of a channel's frame for one profile. Frames tell what a
 * profile watched and when, so each profile keeps its own; the household
 * (`'shared'`) keeps the unprefixed keys that older versions wrote.
 */
export function scopedChannelFrameKey(
    playlistId: string | null | undefined,
    title: string | null | undefined,
    scope: PersonalScope = activePersonalScope()
): string | null {
    const key = channelFrameKey(playlistId, title);
    return key && scope !== 'shared' ? `${scope}|${key}` : key;
}

const HOUR = 60 * 60 * 1000;
/** A channel gets a fresh frame at most once a day. */
export const CHANNEL_FRAME_REFRESH_MS = 20 * HOUR;
/** Frames of channels not watched for this long are dropped. */
export const CHANNEL_FRAME_MAX_AGE_MS = 30 * 24 * HOUR;
/** Total budget; the oldest frames go first past it. */
export const CHANNEL_FRAME_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Cover frames captured from watched live channels (see the player's
 * `ChannelFrameCapture`). Local only: never synced, exported or backed up.
 * Loaded once, lazily, on the first read.
 */
@Injectable({ providedIn: 'root' })
export class ChannelFramesService {
    private readonly idb = new ChannelFrameIdb();
    private readonly framesState = signal<ReadonlyMap<string, ChannelFrame>>(
        new Map()
    );
    private loading: Promise<void> | null = null;

    readonly frames = this.framesState.asReadonly();
    readonly usage = computed(() => {
        let bytes = 0;
        for (const frame of this.framesState().values()) bytes += frame.bytes;
        return { count: this.framesState().size, bytes };
    });

    /** Reads the store once; later calls share the first read. */
    load(): Promise<void> {
        this.loading ??= this.readStore().catch((error) => {
            logger.warn('Reading stored frames failed', error);
        });
        return this.loading;
    }

    /** The frame of a channel, by its source and display name. */
    frameFor(
        playlistId: string | null | undefined,
        title: string | null | undefined
    ): ChannelFrame | null {
        void this.load();
        const key = scopedChannelFrameKey(
            playlistId,
            title,
            observePersonalScope()
        );
        return key ? (this.framesState().get(key) ?? null) : null;
    }

    /** Whether this channel's frame is missing or due for a refresh. */
    async isDue(key: string, now = Date.now()): Promise<boolean> {
        await this.load();
        const frame = this.framesState().get(key);
        return !frame || now - frame.capturedAt >= CHANNEL_FRAME_REFRESH_MS;
    }

    async save(input: ChannelFrameSaveInput): Promise<ChannelFrame | null> {
        const key = scopedChannelFrameKey(
            input.playlistId,
            input.title,
            input.scope
        );
        if (!key) return null;
        await this.load();
        const record: ChannelFrameRecord = {
            key,
            playlistId: input.playlistId,
            title: input.title.trim(),
            capturedAt: input.capturedAt ?? Date.now(),
            score: input.score,
            bytes: input.blob.size,
            blob: input.blob,
        };
        await this.idb.put(record);
        const frame = toFrame(record);
        this.replace((next) => {
            revoke(next.get(key));
            next.set(key, frame);
        });
        await this.prune();
        return frame;
    }

    /** Bumped by `clear`: a capture begun before it must not save. */
    get clearEpoch(): number {
        return this.clears;
    }
    private clears = 0;

    async clear(): Promise<void> {
        this.clears++;
        await this.idb.clear();
        this.replace((next) => {
            for (const frame of next.values()) revoke(frame);
            next.clear();
        });
    }

    async removePlaylist(playlistId: string): Promise<void> {
        await this.load();
        const keys = [...this.framesState().values()]
            .filter((frame) => frame.playlistId === playlistId)
            .map((frame) => frame.key);
        await this.remove(keys);
    }

    /** Drops expired frames, then the oldest ones past the byte budget. */
    async prune(now = Date.now()): Promise<void> {
        const frames = [...this.framesState().values()].sort(
            (a, b) => b.capturedAt - a.capturedAt
        );
        const drop: string[] = [];
        let kept = 0;
        for (const frame of frames) {
            const expired = now - frame.capturedAt > CHANNEL_FRAME_MAX_AGE_MS;
            if (expired || kept + frame.bytes > CHANNEL_FRAME_MAX_BYTES) {
                drop.push(frame.key);
            } else {
                kept += frame.bytes;
            }
        }
        await this.remove(drop);
    }

    private async remove(keys: readonly string[]): Promise<void> {
        if (keys.length === 0) return;
        await this.idb.delete(keys);
        this.replace((next) => {
            for (const key of keys) {
                revoke(next.get(key));
                next.delete(key);
            }
        });
    }

    private async readStore(): Promise<void> {
        const records = await this.idb.readAll();
        const loaded = new Map<string, ChannelFrame>();
        for (const record of records) {
            if (record?.key && record.blob instanceof Blob) {
                loaded.set(record.key, toFrame(record));
            }
        }
        // A frame saved while the read was in flight wins.
        this.replace((next) => {
            for (const [key, frame] of loaded) {
                if (!next.has(key)) next.set(key, frame);
                else revoke(frame);
            }
        });
        await this.prune();
    }

    private replace(mutate: (next: Map<string, ChannelFrame>) => void): void {
        const next = new Map(this.framesState());
        mutate(next);
        this.framesState.set(next);
    }
}

function toFrame(record: ChannelFrameRecord): ChannelFrame {
    return {
        key: record.key,
        playlistId: record.playlistId,
        url: URL.createObjectURL(record.blob),
        capturedAt: record.capturedAt,
        score: record.score,
        bytes: record.bytes,
    };
}

function revoke(frame: ChannelFrame | undefined): void {
    if (frame) URL.revokeObjectURL(frame.url);
}
