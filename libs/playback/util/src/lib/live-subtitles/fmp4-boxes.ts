/**
 * Minimal ISO BMFF (fragmented MP4) box reading for the live subtitles audio
 * tap. Only what is needed to find the audio track of an init segment and the
 * audio samples of a media segment; nothing here validates a whole file.
 */

export interface Mp4Box {
    /** Four-character type, e.g. `moof`. */
    readonly type: string;
    /** Offset of the box header in the buffer it was read from. */
    readonly start: number;
    /** Offset of the first payload byte. */
    readonly payload: number;
    /** Offset one past the last byte of the box. */
    readonly end: number;
}

/** Larger boxes than this are treated as a parse error, not as data. */
export const MAX_MP4_BOX_BYTES = 512 * 1024 * 1024;

export function readUint32(bytes: Uint8Array, offset: number): number {
    return (
        ((bytes[offset] << 24) |
            (bytes[offset + 1] << 16) |
            (bytes[offset + 2] << 8) |
            bytes[offset + 3]) >>>
        0
    );
}

export function readUint64(bytes: Uint8Array, offset: number): number {
    return readUint32(bytes, offset) * 2 ** 32 + readUint32(bytes, offset + 4);
}

export function readUint16(bytes: Uint8Array, offset: number): number {
    return (bytes[offset] << 8) | bytes[offset + 1];
}

export function readInt32(bytes: Uint8Array, offset: number): number {
    return readUint32(bytes, offset) | 0;
}

function readType(bytes: Uint8Array, offset: number): string {
    return String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
    );
}

/**
 * Reads the box header at `offset`. `null` means the header itself is not
 * complete yet; `'invalid'` means the bytes cannot be a box. The returned
 * `end` may lie beyond `limit` when the box is only partly present.
 */
export function readBoxHeader(
    bytes: Uint8Array,
    offset: number,
    limit: number
): Mp4Box | null | 'invalid' {
    if (offset + 8 > limit) {
        return null;
    }
    let size = readUint32(bytes, offset);
    let payload = offset + 8;
    if (size === 1) {
        if (offset + 16 > limit) {
            return null;
        }
        size = readUint64(bytes, offset + 8);
        payload = offset + 16;
    } else if (size === 0) {
        size = limit - offset;
    }
    if (size < payload - offset || size > MAX_MP4_BOX_BYTES) {
        return 'invalid';
    }
    const type = readType(bytes, offset + 4);
    if (!/^[\x20-\x7e\xa9]{4}$/.test(type)) {
        return 'invalid';
    }
    return { type, start: offset, payload, end: offset + size };
}

/** Complete child boxes between `start` and `end`; stops at the first bad one. */
export function readChildBoxes(
    bytes: Uint8Array,
    start: number,
    end: number
): Mp4Box[] {
    const boxes: Mp4Box[] = [];
    let offset = start;
    while (offset < end) {
        const box = readBoxHeader(bytes, offset, end);
        if (!box || box === 'invalid' || box.end > end) {
            break;
        }
        boxes.push(box);
        offset = box.end;
    }
    return boxes;
}

export function findChildBox(
    bytes: Uint8Array,
    parent: Pick<Mp4Box, 'payload' | 'end'>,
    type: string
): Mp4Box | undefined {
    return readChildBoxes(bytes, parent.payload, parent.end).find(
        (box) => box.type === type
    );
}
