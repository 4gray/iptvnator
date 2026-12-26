import {
    type Mp4Box,
    findChildBox,
    readChildBoxes,
    readUint16,
    readUint32,
} from './fmp4-boxes';

/** The audio track an fMP4 init segment (`moov`) describes. */
export interface Fmp4AudioTrack {
    readonly trackId: number;
    /** Units per second of the track's decode times. */
    readonly timescale: number;
    /** Sample entry type: `mp4a`, `.mp3`, `ac-3`, `ec-3`, `Opus`, `fLaC`… */
    readonly format: string;
    readonly sampleRate: number;
    readonly channels: number;
    /** MPEG-4 `objectTypeIndication` of an `mp4a` entry (0x40 = AAC). */
    readonly objectType: number | null;
    /** `AudioSpecificConfig` of an AAC entry. */
    readonly description: Uint8Array | null;
    readonly defaultSampleDuration: number;
    readonly defaultSampleSize: number;
}

interface TrackDefaults {
    duration: number;
    size: number;
}

const AUDIO_SAMPLE_ENTRY_BYTES = 28;

/** Finds the first audio track of an init segment's `moov` box. */
export function parseFmp4AudioTrack(
    bytes: Uint8Array,
    moov: Mp4Box
): Fmp4AudioTrack | null {
    const children = readChildBoxes(bytes, moov.payload, moov.end);
    const defaults = readTrackDefaults(bytes, children);
    for (const trak of children) {
        if (trak.type !== 'trak') {
            continue;
        }
        const track = readAudioTrak(bytes, trak, defaults);
        if (track) {
            return track;
        }
    }
    return null;
}

function readTrackDefaults(
    bytes: Uint8Array,
    moovChildren: readonly Mp4Box[]
): Map<number, TrackDefaults> {
    const defaults = new Map<number, TrackDefaults>();
    const mvex = moovChildren.find((box) => box.type === 'mvex');
    if (!mvex) {
        return defaults;
    }
    for (const trex of readChildBoxes(bytes, mvex.payload, mvex.end)) {
        if (trex.type !== 'trex' || trex.end - trex.payload < 24) {
            continue;
        }
        defaults.set(readUint32(bytes, trex.payload + 4), {
            duration: readUint32(bytes, trex.payload + 12),
            size: readUint32(bytes, trex.payload + 16),
        });
    }
    return defaults;
}

function readAudioTrak(
    bytes: Uint8Array,
    trak: Mp4Box,
    defaults: Map<number, TrackDefaults>
): Fmp4AudioTrack | null {
    const boxes = findAudioTrackBoxes(bytes, trak);
    if (!boxes) {
        return null;
    }
    const trackId = readUint32(bytes, afterTimes(bytes, boxes.tkhd));
    const timescale = readUint32(bytes, afterTimes(bytes, boxes.mdhd));
    if (!timescale) {
        return null;
    }
    const entryStart = boxes.stsd.payload + 8;
    const entryEnd = Math.min(
        boxes.stsd.end,
        entryStart + readUint32(bytes, entryStart)
    );
    const fields = entryStart + 8;
    const esds = readChildBoxes(
        bytes,
        fields + AUDIO_SAMPLE_ENTRY_BYTES,
        entryEnd
    ).find((box) => box.type === 'esds');
    const config = esds ? readEsds(bytes, esds) : null;
    const trackDefaults = defaults.get(trackId);

    return {
        trackId,
        timescale,
        format: readFourCc(bytes, entryStart + 4),
        sampleRate: readUint16(bytes, fields + 24),
        channels: readUint16(bytes, fields + 16),
        objectType: config?.objectType ?? null,
        description: config?.description ?? null,
        defaultSampleDuration: trackDefaults?.duration ?? 0,
        defaultSampleSize: trackDefaults?.size ?? 0,
    };
}

/** The boxes of a sound track that carry its id, timescale and format. */
function findAudioTrackBoxes(
    bytes: Uint8Array,
    trak: Mp4Box
): { tkhd: Mp4Box; mdhd: Mp4Box; stsd: Mp4Box } | null {
    const tkhd = findChildBox(bytes, trak, 'tkhd');
    const mdia = findChildBox(bytes, trak, 'mdia');
    const mdhd = mdia && findChildBox(bytes, mdia, 'mdhd');
    const hdlr = mdia && findChildBox(bytes, mdia, 'hdlr');
    if (!tkhd || !mdia || !mdhd || !hdlr) {
        return null;
    }
    if (readFourCc(bytes, hdlr.payload + 8) !== 'soun') {
        return null;
    }
    const minf = findChildBox(bytes, mdia, 'minf');
    const stbl = minf && findChildBox(bytes, minf, 'stbl');
    const stsd = stbl && findChildBox(bytes, stbl, 'stsd');
    if (!stsd || stsd.end - stsd.payload < 8 + 8 + AUDIO_SAMPLE_ENTRY_BYTES) {
        return null;
    }
    return { tkhd, mdhd, stsd };
}

/** Offset of the field after the two time stamps of a `tkhd` or `mdhd`. */
function afterTimes(bytes: Uint8Array, box: Mp4Box): number {
    return box.payload + (bytes[box.payload] === 1 ? 20 : 12);
}

function readFourCc(bytes: Uint8Array, offset: number): string {
    return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

/** Reads an MPEG-4 descriptor header: tag, payload offset and payload end. */
function readDescriptor(
    bytes: Uint8Array,
    offset: number,
    limit: number
): { tag: number; payload: number; end: number } | null {
    if (offset + 2 > limit) {
        return null;
    }
    const tag = bytes[offset];
    let size = 0;
    let cursor = offset + 1;
    for (let count = 0; count < 4 && cursor < limit; count += 1) {
        const byte = bytes[cursor];
        cursor += 1;
        size = (size << 7) | (byte & 0x7f);
        if ((byte & 0x80) === 0) {
            break;
        }
    }
    return { tag, payload: cursor, end: Math.min(limit, cursor + size) };
}

function readEsds(
    bytes: Uint8Array,
    esds: Mp4Box
): { objectType: number; description: Uint8Array | null } | null {
    const es = readDescriptor(bytes, esds.payload + 4, esds.end);
    if (!es || es.tag !== 0x03) {
        return null;
    }
    const flags = bytes[es.payload + 2];
    let cursor = es.payload + 3;
    if (flags & 0x80) {
        cursor += 2;
    }
    if (flags & 0x40) {
        cursor += 1 + bytes[cursor];
    }
    if (flags & 0x20) {
        cursor += 2;
    }
    const decoder = readDescriptor(bytes, cursor, es.end);
    if (!decoder || decoder.tag !== 0x04 || decoder.payload >= decoder.end) {
        return null;
    }
    const objectType = bytes[decoder.payload];
    const specific = readDescriptor(bytes, decoder.payload + 13, decoder.end);
    return {
        objectType,
        description:
            specific && specific.tag === 0x05 && specific.end > specific.payload
                ? bytes.slice(specific.payload, specific.end)
                : null,
    };
}

/** What a WebCodecs `AudioDecoder` is configured with for a track. */
export interface Fmp4AudioDecoderConfig {
    readonly codec: string;
    readonly description?: Uint8Array;
}

/**
 * The decoder configuration for a track, or `null` for a format the tap
 * does not decode. AAC and MP3 cover what Chromium itself can play.
 */
export function fmp4AudioDecoderConfig(
    track: Fmp4AudioTrack
): Fmp4AudioDecoderConfig | null {
    if (track.format === '.mp3') {
        return { codec: 'mp3' };
    }
    if (track.format !== 'mp4a') {
        return null;
    }
    if (track.objectType === 0x6b || track.objectType === 0x69) {
        return { codec: 'mp3' };
    }
    const aac =
        track.objectType === 0x40 ||
        track.objectType === 0x66 ||
        track.objectType === 0x67 ||
        track.objectType === 0x68;
    if (!aac || !track.description || track.description.length < 2) {
        return null;
    }
    const description = withoutIdleSbr(track.description);
    // Audio object type: the first five bits of the AudioSpecificConfig,
    // or 32 plus the next six when those five are the escape value.
    const [first, second] = description;
    const audioObjectType =
        first >> 3 === 31
            ? 32 + (((first & 0x07) << 3) | (second >> 5))
            : first >> 3;
    return { codec: `mp4a.40.${audioObjectType}`, description };
}

/**
 * mpegts.js labels every AAC stream HE-AAC, with an extension sample rate
 * equal to the core rate: spectral band replication that replicates
 * nothing. The media element plays that as plain AAC-LC, but WebCodecs
 * runs the replication and returns distorted audio. Such a config is
 * rewritten to the AAC-LC one it stands for.
 */
function withoutIdleSbr(config: Uint8Array): Uint8Array {
    if (config.length < 4) {
        return config;
    }
    const bits =
        (config[0] << 24) | (config[1] << 16) | (config[2] << 8) | config[3];
    const objectType = bits >>> 27;
    const rateIndex = (bits >>> 23) & 0x0f;
    const channels = (bits >>> 19) & 0x0f;
    const extensionRateIndex = (bits >>> 15) & 0x0f;
    const coreObjectType = (bits >>> 10) & 0x1f;
    const idleSbr =
        (objectType === 5 || objectType === 29) &&
        rateIndex !== 15 &&
        extensionRateIndex === rateIndex &&
        coreObjectType === 2;
    if (!idleSbr) {
        return config;
    }
    return new Uint8Array([
        (2 << 3) | (rateIndex >> 1),
        ((rateIndex & 1) << 7) | (channels << 3),
    ]);
}
