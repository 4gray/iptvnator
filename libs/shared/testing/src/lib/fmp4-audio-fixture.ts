/**
 * Hand-built fragmented MP4 for specs that read what a player appends to a
 * Media Source: a `moov` with a picture track and an audio track, and
 * `moof` + `mdat` fragments. Every byte is synthetic; nothing here decodes.
 */

const u16 = (value: number) => [(value >>> 8) & 0xff, value & 0xff];
const u32 = (value: number) => [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
];
const text = (value: string) => [...value].map((char) => char.charCodeAt(0));
const zeros = (count: number) => new Array<number>(count).fill(0);

/** One box: size, type, payload. */
export function fmp4Box(type: string, ...payload: number[][]): number[] {
    const body = payload.flat();
    return [...u32(8 + body.length), ...text(type), ...body];
}
const box = fmp4Box;

/** `AudioSpecificConfig` of AAC-LC, 44.1 kHz, stereo. */
export const FMP4_AAC_LC_CONFIG = [0x12, 0x10];
export const FMP4_AUDIO_TRACK_ID = 2;
export const FMP4_VIDEO_TRACK_ID = 1;
export const FMP4_AUDIO_TIMESCALE = 44100;

/** An `esds` box with the given object type and decoder config. */
export function fmp4Esds(objectType: number, config: number[]): number[] {
    const specific = [0x05, config.length, ...config];
    const decoder = [0x04, 13 + specific.length, objectType, 0x15];
    decoder.push(...zeros(11), ...specific);
    const es = [
        0x03,
        3 + decoder.length,
        ...u16(FMP4_AUDIO_TRACK_ID),
        0,
        ...decoder,
    ];
    return box('esds', zeros(4), es);
}

/** An audio sample entry (`mp4a`, `.mp3`, `ac-3`…), 44.1 kHz stereo. */
export function fmp4AudioEntry(format: string, extra: number[] = []): number[] {
    return box(
        format,
        zeros(6),
        u16(1),
        zeros(8),
        u16(2),
        u16(16),
        zeros(4),
        u16(FMP4_AUDIO_TIMESCALE),
        u16(0),
        extra
    );
}

/** A `trak` box with one sample entry. */
export function fmp4Trak(
    id: number,
    handler: string,
    timescale: number,
    entry: number[]
): number[] {
    return box(
        'trak',
        box('tkhd', zeros(12), u32(id), zeros(64)),
        box(
            'mdia',
            box('mdhd', zeros(12), u32(timescale), zeros(8)),
            box('hdlr', zeros(8), text(handler), zeros(13)),
            box('minf', box('stbl', box('stsd', zeros(4), u32(1), entry)))
        )
    );
}

/** A picture-only `trak`. */
export function fmp4VideoTrak(): number[] {
    return fmp4Trak(FMP4_VIDEO_TRACK_ID, 'vide', 90000, box('avc1', zeros(78)));
}

/** `ftyp` + `moov` with a picture track and the given audio entry. */
export function fmp4InitSegment(
    audio: number[] = fmp4AudioEntry(
        'mp4a',
        fmp4Esds(0x40, FMP4_AAC_LC_CONFIG)
    ),
    defaults = { duration: 0, size: 0 }
): Uint8Array {
    return new Uint8Array([
        ...box('ftyp', text('iso5'), zeros(4)),
        ...box(
            'moov',
            box('mvhd', zeros(100)),
            fmp4VideoTrak(),
            fmp4Trak(FMP4_AUDIO_TRACK_ID, 'soun', FMP4_AUDIO_TIMESCALE, audio),
            box(
                'mvex',
                box(
                    'trex',
                    zeros(4),
                    u32(FMP4_AUDIO_TRACK_ID),
                    u32(1),
                    u32(defaults.duration),
                    u32(defaults.size),
                    zeros(4)
                )
            )
        ),
    ]);
}

export interface Fmp4FixtureFrame {
    bytes: number[];
    /** In track timescale units; leave out to use the track default. */
    duration?: number;
}

/**
 * `moof` + `mdat` with one run of the given track, data offset counted
 * from the `moof`. `trailing` bytes follow the frames inside the `mdat`,
 * as the picture does in a buffer that carries both.
 */
export function fmp4Fragment(
    trackId: number,
    decodeTime: number,
    frames: Fmp4FixtureFrame[],
    options: { wideTime?: boolean; trailing?: number[] } = {}
): Uint8Array {
    const withDuration = frames.every((frame) => frame.duration !== undefined);
    const flags = 0x1 | 0x200 | (withDuration ? 0x100 : 0);
    const moof = (dataOffset: number) =>
        box(
            'moof',
            box('mfhd', zeros(4), u32(1)),
            box(
                'traf',
                box('tfhd', u32(0x020000), u32(trackId)),
                options.wideTime
                    ? box('tfdt', [1, 0, 0, 0], u32(0), u32(decodeTime))
                    : box('tfdt', zeros(4), u32(decodeTime)),
                box(
                    'trun',
                    u32(flags),
                    u32(frames.length),
                    u32(dataOffset),
                    ...frames.map((frame) => [
                        ...(withDuration ? u32(frame.duration ?? 0) : []),
                        ...u32(frame.bytes.length),
                    ])
                )
            )
        );
    const header = moof(0);
    return new Uint8Array([
        ...moof(header.length + 8),
        ...box(
            'mdat',
            frames.flatMap((frame) => frame.bytes),
            options.trailing ?? []
        ),
    ]);
}
