import { readBoxHeader } from '@iptvnator/playback/util';

/**
 * What the tap hands to a listener for every append to a source buffer of
 * the watched media element. `bytes` is the tap's copy, shared between
 * listeners and the replay window: read it, never write to it.
 */
export interface MediaSourceTapChunk {
    /** Stable per source buffer; a new buffer gets a new id. */
    readonly bufferId: number;
    /** The MIME type the buffer was created with (or last changed to). */
    readonly mimeType: string;
    readonly bytes: Uint8Array;
    /** The buffer's `timestampOffset` when the append was made. */
    readonly timestampOffset: number;
}

export type MediaSourceTapListener = (chunk: MediaSourceTapChunk) => void;

interface TappedBuffer {
    readonly id: number;
    readonly mediaSource: MediaSource;
    mimeType: string;
    /** The last init segment appended, replayed to a late listener. */
    init: Uint8Array | null;
    /** The latest appends, oldest first, replayed to a late listener. */
    recent: RecentAppend[];
    recentBytes: number;
}

interface RecentAppend {
    readonly bytes: Uint8Array;
    readonly timestampOffset: number;
}

interface SourceBufferLike {
    appendBuffer(data: BufferSource): void;
    changeType?(type: string): void;
    timestampOffset: number;
}

interface TapGlobals {
    MediaSource?: { prototype: MediaSource };
    ManagedMediaSource?: { prototype: MediaSource };
    SourceBuffer?: { prototype: SourceBufferLike };
    ManagedSourceBuffer?: { prototype: SourceBufferLike };
    URL: typeof URL;
}

/** Init segments are a few kilobytes; anything larger is not kept. */
const MAX_INIT_BYTES = 256 * 1024;
/**
 * How much of what a player appended is kept for a listener that comes
 * later: subtitles turned on in the middle of a film start from the audio
 * that is already buffered ahead. An audio-only buffer holds minutes in
 * this; a buffer that also carries the picture holds less than a minute.
 */
const REPLAY_BYTES_AUDIO = 6 * 1024 * 1024;
const REPLAY_BYTES_MUXED = 32 * 1024 * 1024;
/** Object URLs remembered at most; dead ones are dropped past this. */
const MAX_TRACKED_URLS = 16;

/**
 * Watches what the web players append to their Media Source buffers, so
 * live subtitles can read a stream's audio as soon as it is buffered, ahead
 * of the picture. It wraps `addSourceBuffer`, `appendBuffer`, `changeType`
 * and `URL.createObjectURL` while installed and puts the originals back on
 * `uninstall()`. With no listener an append costs one map lookup, plus a
 * copy of the init segment when it is one.
 *
 * It must be installed before a player creates its Media Source: the init
 * segment is appended once, at the start.
 */
export class MediaSourceTap {
    private readonly buffers = new WeakMap<object, TappedBuffer>();
    private readonly buffersBySource = new WeakMap<MediaSource, object[]>();
    private readonly sourcesByUrl = new Map<string, MediaSource>();
    private readonly listeners = new Map<
        MediaSource,
        Set<MediaSourceTapListener>
    >();
    private restore: (() => void)[] = [];
    private nextBufferId = 1;

    constructor(
        private readonly globals: TapGlobals = globalThis as unknown as TapGlobals
    ) {}

    get installed(): boolean {
        return this.restore.length > 0;
    }

    install(): void {
        if (this.installed) {
            return;
        }
        const { MediaSource, ManagedMediaSource, URL } = this.globals;
        for (const ctor of [MediaSource, ManagedMediaSource]) {
            if (ctor) {
                this.wrapAddSourceBuffer(ctor.prototype);
            }
        }
        for (const ctor of [
            this.globals.SourceBuffer,
            this.globals.ManagedSourceBuffer,
        ]) {
            if (ctor) {
                this.wrapSourceBuffer(ctor.prototype);
            }
        }
        if (typeof URL?.createObjectURL === 'function') {
            const original = URL.createObjectURL;
            const remember = (url: string, source: unknown) =>
                this.rememberUrl(url, source);
            URL.createObjectURL = function (
                this: unknown,
                object: Blob | MediaSource
            ) {
                const url = original.call(this, object);
                remember(url, object);
                return url;
            };
            this.restore.push(() => {
                URL.createObjectURL = original;
            });
        }
    }

    uninstall(): void {
        for (const restore of this.restore.splice(0)) {
            restore();
        }
        this.listeners.clear();
        this.sourcesByUrl.clear();
    }

    /**
     * Listens to the Media Source that feeds `video`. Returns `null` when
     * the element plays without one, or when its Media Source was created
     * before the tap was installed. What is still in the replay window is
     * delivered at once, in the order it was appended.
     */
    subscribe(
        video: HTMLMediaElement,
        listener: MediaSourceTapListener
    ): (() => void) | null {
        const source = this.findMediaSource(video);
        if (!source) {
            return null;
        }
        let listeners = this.listeners.get(source);
        if (!listeners) {
            listeners = new Set();
            this.listeners.set(source, listeners);
        }
        listeners.add(listener);
        for (const key of this.buffersBySource.get(source) ?? []) {
            const buffer = this.buffers.get(key);
            if (!buffer) {
                continue;
            }
            const first = buffer.recent[0];
            if (buffer.init && !(first && findInitSegmentEnd(first.bytes))) {
                listener({
                    bufferId: buffer.id,
                    mimeType: buffer.mimeType,
                    bytes: buffer.init,
                    timestampOffset: 0,
                });
            }
            for (const append of buffer.recent) {
                listener({
                    bufferId: buffer.id,
                    mimeType: buffer.mimeType,
                    bytes: append.bytes,
                    timestampOffset: append.timestampOffset,
                });
            }
        }
        return () => {
            const current = this.listeners.get(source);
            current?.delete(listener);
            if (current?.size === 0) {
                this.listeners.delete(source);
            }
        };
    }

    private findMediaSource(video: HTMLMediaElement): MediaSource | null {
        const direct = (video as { srcObject?: unknown }).srcObject;
        if (direct && this.buffersBySource.has(direct as MediaSource)) {
            return direct as MediaSource;
        }
        const url = video.currentSrc || video.src;
        return (url && this.sourcesByUrl.get(url)) || null;
    }

    private rememberUrl(url: string, source: unknown): void {
        const { MediaSource, ManagedMediaSource } = this.globals;
        const isMediaSource = [MediaSource, ManagedMediaSource].some(
            (ctor) =>
                ctor &&
                typeof source === 'object' &&
                source !== null &&
                Object.prototype.isPrototypeOf.call(ctor.prototype, source)
        );
        if (!isMediaSource) {
            return;
        }
        // A detached Media Source is small, and the map is short, so the
        // oldest entries simply fall out.
        while (this.sourcesByUrl.size >= MAX_TRACKED_URLS) {
            const oldest = this.sourcesByUrl.keys().next();
            if (oldest.done) {
                break;
            }
            this.sourcesByUrl.delete(oldest.value);
        }
        this.sourcesByUrl.set(url, source as MediaSource);
    }

    private wrapAddSourceBuffer(prototype: MediaSource): void {
        const original = prototype.addSourceBuffer;
        if (typeof original !== 'function') {
            return;
        }
        const track = (source: MediaSource, buffer: object, type: string) => {
            this.buffers.set(buffer, {
                id: this.nextBufferId++,
                mediaSource: source,
                mimeType: type,
                init: null,
                recent: [],
                recentBytes: 0,
            });
            const list = this.buffersBySource.get(source) ?? [];
            list.push(buffer);
            this.buffersBySource.set(source, list);
        };
        prototype.addSourceBuffer = function (this: MediaSource, type: string) {
            const buffer = original.call(this, type);
            track(this, buffer, type);
            return buffer;
        };
        this.restore.push(() => {
            prototype.addSourceBuffer = original;
        });
    }

    private wrapSourceBuffer(prototype: SourceBufferLike): void {
        const originalAppend = prototype.appendBuffer;
        const onAppend = (buffer: SourceBufferLike, data: BufferSource) =>
            this.handleAppend(buffer, data);
        prototype.appendBuffer = function (
            this: SourceBufferLike,
            data: BufferSource
        ) {
            try {
                onAppend(this, data);
            } catch {
                // The tap must never break playback.
            }
            return originalAppend.call(this, data);
        };
        this.restore.push(() => {
            prototype.appendBuffer = originalAppend;
        });

        const originalChangeType = prototype.changeType;
        if (typeof originalChangeType === 'function') {
            const buffers = this.buffers;
            prototype.changeType = function (
                this: SourceBufferLike,
                type: string
            ) {
                const tapped = buffers.get(this);
                if (tapped) {
                    tapped.mimeType = type;
                }
                return originalChangeType.call(this, type);
            };
            this.restore.push(() => {
                prototype.changeType = originalChangeType;
            });
        }
    }

    private handleAppend(buffer: SourceBufferLike, data: BufferSource): void {
        const tapped = this.buffers.get(buffer);
        if (!tapped) {
            return;
        }
        const view = ArrayBuffer.isView(data)
            ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
            : new Uint8Array(data);
        const initEnd = findInitSegmentEnd(view);
        if (initEnd > 0 && initEnd <= MAX_INIT_BYTES) {
            tapped.init = view.slice(0, initEnd);
        }
        const listeners = this.listeners.get(tapped.mediaSource);
        const limit = replayLimit(tapped.mimeType);
        if (!listeners?.size && view.byteLength > limit) {
            return;
        }
        const bytes = view.slice();
        const timestampOffset = Number(buffer.timestampOffset) || 0;
        if (bytes.byteLength <= limit) {
            tapped.recent.push({ bytes, timestampOffset });
            tapped.recentBytes += bytes.byteLength;
            while (tapped.recentBytes > limit && tapped.recent.length > 1) {
                tapped.recentBytes -=
                    tapped.recent.shift()?.bytes.byteLength ?? 0;
            }
        }
        if (!listeners?.size) {
            return;
        }
        const chunk: MediaSourceTapChunk = {
            bufferId: tapped.id,
            mimeType: tapped.mimeType,
            bytes,
            timestampOffset,
        };
        for (const listener of listeners) {
            listener(chunk);
        }
    }
}

const AUDIO_CODEC = /(^|[\s,"'=])(mp4a|mp3|opus|ac-3|ec-3|flac)/i;

/**
 * Bytes of a buffer kept for replay, by its MIME type: nothing for a
 * buffer that declares only a picture, little for one with only sound.
 */
function replayLimit(mimeType: string): number {
    const type = mimeType.trim().toLowerCase();
    if (type.startsWith('audio/')) {
        return REPLAY_BYTES_AUDIO;
    }
    const codecs = /codecs\s*=\s*(.*)$/.exec(type)?.[1];
    if (codecs === undefined || AUDIO_CODEC.test(codecs)) {
        return REPLAY_BYTES_MUXED;
    }
    return 0;
}

/**
 * When `bytes` starts with an init segment (`ftyp`/`styp` … `moov`), the
 * offset just past its `moov` box; otherwise 0.
 */
export function findInitSegmentEnd(bytes: Uint8Array): number {
    let offset = 0;
    for (let boxes = 0; boxes < 8; boxes += 1) {
        const box = readBoxHeader(bytes, offset, bytes.length);
        if (!box || box === 'invalid' || box.end > bytes.length) {
            return 0;
        }
        if (box.type === 'moov') {
            return box.end;
        }
        if (box.type === 'moof' || box.type === 'mdat') {
            return 0;
        }
        offset = box.end;
    }
    return 0;
}
