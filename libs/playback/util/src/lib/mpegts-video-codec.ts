const PACKET_BYTES = 188;
const SYNC_BYTE = 0x47;
const PAT_PID = 0;
const PAT_TABLE_ID = 0x00;
const PMT_TABLE_ID = 0x02;

const H264_STREAM_TYPE = 0x1b;
const HEVC_STREAM_TYPE = 0x24;

export type MpegTsVideoCodec = 'h264' | 'hevc';

/**
 * Reads which video codec an MPEG-TS segment declares in its program map.
 * H.264 wins when a program carries both, because every engine can play it.
 *
 * Returns `null` when the bytes are not MPEG-TS (fMP4, an encrypted segment),
 * hold no program map, or declare neither codec, such as an audio rendition.
 */
export function readMpegTsVideoCodec(
    bytes: Uint8Array
): MpegTsVideoCodec | null {
    let pmtPid: number | null = null;
    for (
        let packet = findFirstPacket(bytes);
        packet >= 0 && packet + PACKET_BYTES <= bytes.length;
        packet += PACKET_BYTES
    ) {
        if (bytes[packet] !== SYNC_BYTE) return null;
        const pid = read13Bits(bytes, packet + 1);
        if (pid !== PAT_PID && pid !== pmtPid) continue;
        const section = readSection(bytes, packet);
        if (!section) continue;
        if (pid === PAT_PID) {
            pmtPid = readPmtPid(section) ?? pmtPid;
        } else if (section[0] === PMT_TABLE_ID) {
            return readVideoCodec(section);
        }
    }
    return null;
}

function findFirstPacket(bytes: Uint8Array): number {
    for (let offset = 0; offset < PACKET_BYTES; offset++) {
        if (
            bytes[offset] === SYNC_BYTE &&
            bytes[offset + PACKET_BYTES] === SYNC_BYTE
        )
            return offset;
    }
    return -1;
}

/** The table section starting in this packet, without its CRC. */
function readSection(bytes: Uint8Array, packet: number): Uint8Array | null {
    const startsSection = (bytes[packet + 1] & 0x40) !== 0;
    const hasPayload = (bytes[packet + 3] & 0x10) !== 0;
    if (!startsSection || !hasPayload) return null;
    const packetEnd = packet + PACKET_BYTES;
    let offset = packet + 4;
    const hasAdaptationField = (bytes[packet + 3] & 0x20) !== 0;
    if (hasAdaptationField) offset += 1 + bytes[offset];
    offset += 1 + bytes[offset]; // pointer_field
    if (offset + 3 > packetEnd) return null;
    const sectionEnd = offset + 3 + read12Bits(bytes, offset + 1) - 4;
    return bytes.subarray(offset, Math.min(sectionEnd, packetEnd));
}

function readPmtPid(section: Uint8Array): number | null {
    if (section[0] !== PAT_TABLE_ID) return null;
    for (let entry = 8; entry + 4 <= section.length; entry += 4) {
        const programNumber = (section[entry] << 8) | section[entry + 1];
        // Program 0 points at the network table.
        if (programNumber !== 0) return read13Bits(section, entry + 2);
    }
    return null;
}

function readVideoCodec(section: Uint8Array): MpegTsVideoCodec | null {
    let codec: MpegTsVideoCodec | null = null;
    let entry = 12 + read12Bits(section, 10);
    while (entry + 5 <= section.length) {
        if (section[entry] === H264_STREAM_TYPE) return 'h264';
        if (section[entry] === HEVC_STREAM_TYPE) codec = 'hevc';
        entry += 5 + read12Bits(section, entry + 3);
    }
    return codec;
}

function read13Bits(bytes: Uint8Array, offset: number): number {
    return ((bytes[offset] & 0x1f) << 8) | bytes[offset + 1];
}

function read12Bits(bytes: Uint8Array, offset: number): number {
    return ((bytes[offset] & 0x0f) << 8) | bytes[offset + 1];
}
