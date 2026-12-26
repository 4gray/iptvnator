import { type Fmp4AudioTrack, parseFmp4AudioTrack } from './fmp4-audio-track';
import {
    type Mp4Box,
    readBoxHeader,
    readChildBoxes,
    readInt32,
    readUint32,
    readUint64,
} from './fmp4-boxes';

/** One encoded audio frame with its position on the track timeline. */
interface Fmp4AudioSample {
    readonly data: Uint8Array;
    /** Decode time in seconds (the buffer's `timestampOffset` not included). */
    readonly time: number;
    readonly duration: number;
}

export interface Fmp4DemuxResult {
    /** Set when this chunk carried an init segment: the new audio track or none. */
    readonly track?: Fmp4AudioTrack | null;
    readonly samples: Fmp4AudioSample[];
}

/** Bytes kept while waiting for the rest of a box; beyond it the data is dropped. */
const MAX_PENDING_BYTES = 96 * 1024 * 1024;

const TFHD_BASE_DATA_OFFSET = 0x1;
const TFHD_SAMPLE_DESCRIPTION = 0x2;
const TFHD_DEFAULT_DURATION = 0x8;
const TFHD_DEFAULT_SIZE = 0x10;
const TRUN_DATA_OFFSET = 0x1;
const TRUN_FIRST_SAMPLE_FLAGS = 0x4;
const TRUN_DURATION = 0x100;
const TRUN_SIZE = 0x200;
const TRUN_FLAGS = 0x400;
const TRUN_COMPOSITION_OFFSET = 0x800;

interface SampleSpan {
    /** Relative to the start of the `moof` box. */
    offset: number;
    size: number;
    time: number;
    duration: number;
}

/**
 * Pulls the audio frames out of fragmented MP4 as a player appends it to a
 * `SourceBuffer`: an init segment (`moov`) followed by `moof` + `mdat` pairs,
 * in chunks of any size. The buffer may also carry video; only the first
 * audio track is read. Sample data offsets are taken relative to the `moof`
 * box, which is what every MSE remuxer writes.
 */
export class Fmp4AudioDemuxer {
    private pending: Uint8Array | null = null;
    /** Bytes of a partly received `mdat` that hold nothing more to read. */
    private skipBytes = 0;
    private audioTrack: Fmp4AudioTrack | null = null;

    get track(): Fmp4AudioTrack | null {
        return this.audioTrack;
    }

    /** Forgets partly received boxes; the known track stays. */
    reset(): void {
        this.pending = null;
        this.skipBytes = 0;
    }

    push(input: Uint8Array): Fmp4DemuxResult {
        const samples: Fmp4AudioSample[] = [];
        const skipped = Math.min(this.skipBytes, input.length);
        this.skipBytes -= skipped;
        const chunk = skipped > 0 ? input.subarray(skipped) : input;
        if (chunk.length === 0) {
            return { samples };
        }
        const bytes = this.pending ? concat(this.pending, chunk) : chunk;
        this.pending = null;
        let track: Fmp4AudioTrack | null | undefined;
        let offset = 0;

        while (offset < bytes.length) {
            const box = readBoxHeader(bytes, offset, bytes.length);
            if (box === 'invalid') {
                // Not at a box boundary: nothing after it can be trusted.
                return { track, samples };
            }
            if (!box) {
                break;
            }
            if (box.type === 'moof') {
                if (box.end > bytes.length) {
                    break;
                }
                const spans = this.readFragment(bytes, box);
                const dataEnd = spans.reduce(
                    (end, span) => Math.max(end, span.offset + span.size),
                    0
                );
                if (box.start + dataEnd > bytes.length) {
                    break;
                }
                for (const span of spans) {
                    const start = box.start + span.offset;
                    samples.push({
                        data: bytes.slice(start, start + span.size),
                        time: span.time,
                        duration: span.duration,
                    });
                }
                offset = box.end;
                continue;
            }
            if (box.type === 'mdat' && box.end > bytes.length) {
                // The audio of this fragment is already out; the rest of the
                // box is video. Skip what is here and the remainder later.
                this.skipBytes = box.end - bytes.length;
                return { track, samples };
            }
            if (box.end > bytes.length) {
                break;
            }
            if (box.type === 'moov') {
                this.audioTrack = parseFmp4AudioTrack(bytes, box);
                track = this.audioTrack;
            }
            offset = box.end;
        }

        if (offset < bytes.length) {
            this.pending =
                bytes.length - offset <= MAX_PENDING_BYTES
                    ? bytes.slice(offset)
                    : null;
        }
        return { track, samples };
    }

    private readFragment(bytes: Uint8Array, moof: Mp4Box): SampleSpan[] {
        const track = this.audioTrack;
        if (!track) {
            return [];
        }
        const spans: SampleSpan[] = [];
        for (const traf of readChildBoxes(bytes, moof.payload, moof.end)) {
            if (traf.type === 'traf') {
                this.readTrackFragment(bytes, moof, traf, track, spans);
            }
        }
        return spans;
    }

    private readTrackFragment(
        bytes: Uint8Array,
        moof: Mp4Box,
        traf: Mp4Box,
        track: Fmp4AudioTrack,
        spans: SampleSpan[]
    ): void {
        const children = readChildBoxes(bytes, traf.payload, traf.end);
        const tfhd = children.find((box) => box.type === 'tfhd');
        if (!tfhd || readUint32(bytes, tfhd.payload + 4) !== track.trackId) {
            return;
        }
        const tfdt = children.find((box) => box.type === 'tfdt');
        const cursor: RunCursor = {
            ...readFragmentDefaults(bytes, tfhd, track),
            decodeTime: tfdt ? readDecodeTime(bytes, tfdt) : 0,
            // Without a data offset, a run continues where the previous one ended.
            dataOffset: moof.end - moof.start + 8,
        };
        for (const trun of children) {
            if (
                trun.type === 'trun' &&
                !readRun(bytes, trun, cursor, track.timescale, spans)
            ) {
                return;
            }
        }
    }
}

/** Where the next sample of a track fragment is, and what it defaults to. */
interface RunCursor {
    defaultDuration: number;
    defaultSize: number;
    decodeTime: number;
    dataOffset: number;
}

function readFragmentDefaults(
    bytes: Uint8Array,
    tfhd: Mp4Box,
    track: Fmp4AudioTrack
): Pick<RunCursor, 'defaultDuration' | 'defaultSize'> {
    const flags = readUint32(bytes, tfhd.payload) & 0xffffff;
    let cursor = tfhd.payload + 8;
    if (flags & TFHD_BASE_DATA_OFFSET) {
        cursor += 8;
    }
    if (flags & TFHD_SAMPLE_DESCRIPTION) {
        cursor += 4;
    }
    let defaultDuration = track.defaultSampleDuration;
    if (flags & TFHD_DEFAULT_DURATION) {
        defaultDuration = readUint32(bytes, cursor);
        cursor += 4;
    }
    const defaultSize =
        flags & TFHD_DEFAULT_SIZE
            ? readUint32(bytes, cursor)
            : track.defaultSampleSize;
    return { defaultDuration, defaultSize };
}

function readDecodeTime(bytes: Uint8Array, tfdt: Mp4Box): number {
    return bytes[tfdt.payload] === 1
        ? readUint64(bytes, tfdt.payload + 4)
        : readUint32(bytes, tfdt.payload + 4);
}

/** Adds one run's samples to `spans`; `false` when the run is cut short. */
function readRun(
    bytes: Uint8Array,
    trun: Mp4Box,
    cursor: RunCursor,
    timescale: number,
    spans: SampleSpan[]
): boolean {
    const flags = readUint32(bytes, trun.payload) & 0xffffff;
    const count = readUint32(bytes, trun.payload + 4);
    let entry = trun.payload + 8;
    if (flags & TRUN_DATA_OFFSET) {
        cursor.dataOffset = readInt32(bytes, entry);
        entry += 4;
    }
    if (flags & TRUN_FIRST_SAMPLE_FLAGS) {
        entry += 4;
    }
    const hasDuration = (flags & TRUN_DURATION) !== 0;
    const hasSize = (flags & TRUN_SIZE) !== 0;
    const skipped =
        (flags & TRUN_FLAGS ? 4 : 0) +
        (flags & TRUN_COMPOSITION_OFFSET ? 4 : 0);
    const entryBytes = (hasDuration ? 4 : 0) + (hasSize ? 4 : 0) + skipped;
    if (entry + count * entryBytes > trun.end) {
        return false;
    }
    for (let index = 0; index < count; index += 1) {
        let duration = cursor.defaultDuration;
        let size = cursor.defaultSize;
        if (hasDuration) {
            duration = readUint32(bytes, entry);
            entry += 4;
        }
        if (hasSize) {
            size = readUint32(bytes, entry);
            entry += 4;
        }
        entry += skipped;
        if (size > 0) {
            spans.push({
                offset: cursor.dataOffset,
                size,
                time: cursor.decodeTime / timescale,
                duration: duration / timescale,
            });
        }
        cursor.dataOffset += size;
        cursor.decodeTime += duration;
    }
    return true;
}

function concat(pending: Uint8Array, chunk: Uint8Array): Uint8Array {
    const joined = new Uint8Array(pending.length + chunk.length);
    joined.set(pending, 0);
    joined.set(chunk, pending.length);
    return joined;
}
