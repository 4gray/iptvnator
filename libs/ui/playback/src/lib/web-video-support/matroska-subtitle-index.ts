// Matroska (RFC 9559 §§5.1.4–5.1.5). Only the indexed, uncompressed
// S_TEXT/UTF8 subset is useful here. Never scan video frames for subtitles.
export interface SubtitlePoint {
    start: number;
    end?: number;
    /** Latest indexed end through this point, including earlier overlaps. */
    latestEnd: number;
    cluster: number;
    relative: number;
}

export interface IndexedSubtitle {
    number: number;
    label: string;
    language: string;
    default: boolean;
    points: SubtitlePoint[];
}

export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;

const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const INFO = 0x1549a966;
const TRACKS = 0x1654ae6b;
const CUES = 0x1c53bb6b;
const CLUSTER = 0x1f43b675;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function requireValid(value: unknown): asserts value {
    if (!value) throw new Error('Unsupported Matroska subtitle index');
}

// The first set bit gives the encoded width. IDs retain it, sizes and
// block track numbers do not.
function vint(data: Uint8Array, offset: number, id = false) {
    const first = data[offset];
    const width = Math.clz32(first) - 23;
    requireValid(width <= (id ? 4 : 8) && offset + width <= data.length);
    let value = id ? first : first & (0xff >> width);
    for (let i = 1; i < width; i++) value = value * 256 + data[offset + i];
    return { value, width };
}

function header(bytes: Uint8Array, offset = 0) {
    const id = vint(bytes, offset, true);
    const size = vint(bytes, offset + id.width);
    const start = offset + id.width + size.width;
    return { id: id.value, start, end: start + size.value };
}

function* children(bytes: Uint8Array, wanted: number) {
    for (let pos = 0; pos < bytes.length;) {
        const { id, start, end } = header(bytes, pos);
        requireValid(end <= bytes.length);
        if (id === wanted) yield bytes.subarray(start, end);
        pos = end;
    }
}

function field(bytes: Uint8Array, id: number): Uint8Array | undefined {
    const result = children(bytes, id).next();
    return result.done ? undefined : result.value;
}

function uint(bytes: Uint8Array | undefined, fallback?: number): number {
    if (!bytes && fallback !== undefined) return fallback;
    requireValid(bytes && bytes.length <= 8);
    let result = 0;
    for (const byte of bytes) result = result * 256 + byte;
    requireValid(Number.isSafeInteger(result));
    return result;
}

function text(bytes?: Uint8Array) {
    return bytes
        ? utf8.decode(bytes.subarray(0, 256)).replace(/\0+$/, '').trim()
        : '';
}

function subtitleEntries(tracks: Uint8Array) {
    const result = new Map<number, IndexedSubtitle>();
    for (const entry of children(tracks, 0xae)) {
        if (
            uint(field(entry, 0x83)) !== 0x11 ||
            text(field(entry, 0x86)) !== 'S_TEXT/UTF8' ||
            field(entry, 0x6d80) ||
            !uint(field(entry, 0xb9), 1)
        )
            continue;
        const number = uint(field(entry, 0xd7));
        const language = text(field(entry, 0x22b59d) ?? field(entry, 0x22b59c));
        result.set(number, {
            number,
            language,
            label:
                text(field(entry, 0x536e)) || language || 'Subtitle ' + number,
            default: !!uint(field(entry, 0x88), 1),
            points: [],
        });
        if (result.size >= 32) break;
    }
    return result;
}

/** All seek positions are relative to the Segment payload, not the file. */
export async function readSubtitleIndex(head: Uint8Array, read: ReadRange) {
    const ebml = header(head);
    requireValid(ebml.id === 0x1a45dfa3);
    const segment = header(head, ebml.end);
    requireValid(segment.id === SEGMENT);
    const seek = field(head.subarray(segment.start), SEEK_HEAD);
    requireValid(seek);
    const offsets = new Map<number, number>();
    for (const entry of children(seek, 0x4dbb)) {
        offsets.set(
            uint(field(entry, 0x53ab)),
            segment.start + uint(field(entry, 0x53ac))
        );
    }
    const section = async (id: number, limit: number) => {
        const offset = offsets.get(id);
        requireValid(offset !== undefined);
        const first = await read(offset, 12);
        const element = header(first);
        requireValid(element.id === id && element.end <= limit);
        const bytes = await read(offset, element.end);
        requireValid(bytes.length === element.end);
        return bytes.subarray(element.start);
    };
    if (!offsets.has(CUES)) return [];
    const tracks = subtitleEntries(await section(TRACKS, 256 * 1024));
    if (!tracks.size) return [];
    const info = await section(INFO, 64 * 1024);
    const secondsPerTick = uint(field(info, 0x2ad7b1), 1_000_000) / 1e9;
    requireValid(secondsPerTick > 0);
    const cues = await section(CUES, 2 * 1024 * 1024);
    let total = 0;
    for (const cue of children(cues, 0xbb)) {
        const start = uint(field(cue, 0xb3)) * secondsPerTick;
        for (const pos of children(cue, 0xb7)) {
            const track = tracks.get(uint(field(pos, 0xf7)));
            if (!track) continue;
            const relative = field(pos, 0xf0);
            if (!relative) continue;
            const previous = track.points[track.points.length - 1];
            requireValid(++total <= 50000 && start >= (previous?.start ?? 0));
            const duration = uint(field(pos, 0xb2), 0) * secondsPerTick;
            const end = duration > 0 ? start + duration : undefined;
            track.points.push({
                start,
                end,
                latestEnd: Math.max(previous?.latestEnd ?? 0, end ?? 0),
                cluster: segment.start + uint(field(pos, 0xf1)),
                relative: uint(relative),
            });
        }
    }
    return Array.from(tracks.values())
        .filter((track) => track.points.length)
        .map((track) => ({
            ...track,
            secondsPerTick,
        }));
}

export type SubtitleIndex = Awaited<
    ReturnType<typeof readSubtitleIndex>
>[number];

export async function readSubtitleCue(
    read: ReadRange,
    track: SubtitleIndex,
    point: SubtitlePoint
) {
    const cluster = header(await read(point.cluster, 12));
    requireValid(cluster.id === CLUSTER);
    const offset = point.cluster + cluster.start + point.relative;
    const bytes = await read(offset, 8192);
    const group = header(bytes);
    requireValid(group.id === 0xa0 && group.end <= bytes.length);
    const payload = bytes.subarray(group.start, group.end);
    const block = field(payload, 0xa1);
    requireValid(block);
    const number = vint(block, 0);
    // Skip the signed relative timestamp and flags. CueTime is absolute.
    requireValid(
        number.value === track.number &&
            block.length > number.width + 3 &&
            !(block[number.width + 2] & 6)
    );
    const duration = uint(field(payload, 0x9b)) * track.secondsPerTick;
    requireValid(duration > 0);
    const body = utf8.decode(block.subarray(number.width + 3));
    return { start: point.start, end: point.start + duration, text: body };
}
