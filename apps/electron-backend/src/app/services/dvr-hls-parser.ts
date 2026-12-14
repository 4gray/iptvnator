import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { DvrError } from './dvr-channel-key';

export interface HlsVariant {
    uri: string;
    bandwidth: number;
    resolution?: string;
    audioGroup?: string;
    codecs?: string;
}

export interface HlsKeyInfo {
    method: 'AES-128';
    uri: string;
    iv: Buffer | null;
}

export interface HlsByteRange {
    length: number;
    offset?: number;
}

export interface HlsMapInfo {
    uri: string;
    byteRange?: HlsByteRange;
}

export interface HlsSegment {
    uri: string;
    sequence: number;
    key: HlsKeyInfo | null;
    map: HlsMapInfo | null;
    byteRange?: HlsByteRange;
}

export interface HlsMasterPlaylist {
    kind: 'master';
    variants: HlsVariant[];
}

export interface HlsMediaPlaylist {
    kind: 'media';
    targetDuration: number;
    mediaSequence: number;
    ended: boolean;
    segments: HlsSegment[];
}

export type ParsedHlsPlaylist = HlsMasterPlaylist | HlsMediaPlaylist;

function resolvePlaylistUri(rawUri: string, baseUrl: string): string {
    try {
        return new URL(rawUri.trim(), baseUrl).toString();
    } catch {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Invalid URI inside HLS playlist'
        );
    }
}

export function parseHlsAttributes(input: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    let i = 0;
    while (i < input.length) {
        while (i < input.length && (input[i] === ',' || input[i] === ' ')) i += 1;
        const eq = input.indexOf('=', i);
        if (eq === -1) break;
        const key = input.slice(i, eq).trim().toUpperCase();
        i = eq + 1;
        let value = '';
        if (input[i] === '"') {
            i += 1;
            const end = input.indexOf('"', i);
            value = end === -1 ? input.slice(i) : input.slice(i, end);
            i = end === -1 ? input.length : end + 1;
        } else {
            const comma = input.indexOf(',', i);
            value = (comma === -1 ? input.slice(i) : input.slice(i, comma)).trim();
            i = comma === -1 ? input.length : comma + 1;
        }
        if (key) attrs[key] = value;
    }
    return attrs;
}

function parseByteRange(
    raw: string | undefined,
    previousOffset: number
): { range: HlsByteRange; nextOffset: number } | undefined {
    if (!raw) return undefined;
    const [lenPart, offsetPart] = raw.trim().split('@');
    const length = Number.parseInt(lenPart ?? '', 10);
    const offset =
        offsetPart !== undefined
            ? Number.parseInt(offsetPart, 10)
            : previousOffset;
    if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(offset) || offset < 0) {
        return undefined;
    }
    return { range: { length, offset }, nextOffset: offset + length };
}

function parseAesIv(rawIv: string | undefined): Buffer | null {
    if (!rawIv) return null;
    const hex = rawIv.trim().replace(/^0x/i, '');
    if (!/^[0-9a-f]{1,32}$/i.test(hex)) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Unsupported HLS AES-128 IV format'
        );
    }
    return Buffer.from(hex.padStart(32, '0'), 'hex');
}

export function sequenceToIvBuffer(sequence: number): Buffer {
    const iv = Buffer.alloc(16, 0);
    iv.writeBigUInt64BE(BigInt(Math.max(0, Math.floor(sequence))), 8);
    return iv;
}

export function isMasterPlaylistContent(content: string): boolean {
    return /^#EXT-X-STREAM-INF:/m.test(content);
}

export function selectBestHlsVariant(
    variants: readonly HlsVariant[]
): HlsVariant | null {
    if (variants.length === 0) return null;
    const muxed = variants.filter((variant) => !variant.audioGroup);
    const pool = muxed.length > 0 ? muxed : variants;
    return [...pool].sort((a, b) => b.bandwidth - a.bandwidth)[0] ?? null;
}

export function parseMasterPlaylist(
    content: string,
    baseUrl: string
): HlsMasterPlaylist {
    const variants: HlsVariant[] = [];
    let pendingAttrs: Record<string, string> | null = null;
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('#EXT-X-STREAM-INF:')) {
            pendingAttrs = parseHlsAttributes(
                line.slice('#EXT-X-STREAM-INF:'.length)
            );
            continue;
        }
        if (line.startsWith('#') || !pendingAttrs) continue;
        const bandwidth = Number.parseInt(
            pendingAttrs['BANDWIDTH'] ?? pendingAttrs['AVERAGE-BANDWIDTH'] ?? '0',
            10
        );
        variants.push({
            uri: resolvePlaylistUri(line, baseUrl),
            bandwidth: Number.isFinite(bandwidth) ? bandwidth : 0,
            ...(pendingAttrs['RESOLUTION'] ? { resolution: pendingAttrs['RESOLUTION'] } : {}),
            ...(pendingAttrs['AUDIO'] ? { audioGroup: pendingAttrs['AUDIO'] } : {}),
            ...(pendingAttrs['CODECS'] ? { codecs: pendingAttrs['CODECS'] } : {}),
        });
        pendingAttrs = null;
    }
    return { kind: 'master', variants };
}

const KNOWN_DRM_KEYFORMAT_RE =
    /(?:com\.apple\.streamingkeydelivery|com\.widevine|com\.microsoft\.playready|edef8ba9-79d6-4ace-a3c8-27dcd51d21ed|9a04f079-9840-4286-ab92-e65be0885f95)/i;

function parseKeyDirective(line: string, baseUrl: string): HlsKeyInfo | null {
    const attrs = parseHlsAttributes(line.slice('#EXT-X-KEY:'.length));
    const method = (attrs['METHOD'] ?? '').trim().toUpperCase();
    if (method === 'NONE') return null;
    const keyFormat = `${attrs['KEYFORMAT'] ?? ''} ${attrs['URI'] ?? ''}`;
    if (KNOWN_DRM_KEYFORMAT_RE.test(keyFormat)) {
        throw new DvrError(
            DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
            'DRM-protected HLS stream is not supported'
        );
    }
    if (method === 'AES-128') {
        if (!attrs['URI']) {
            throw new DvrError(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                'AES-128 HLS key missing URI'
            );
        }
        return {
            method: 'AES-128',
            uri: resolvePlaylistUri(attrs['URI'], baseUrl),
            iv: parseAesIv(attrs['IV']),
        };
    }
    throw new DvrError(
        DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
        `Unsupported HLS encryption method: ${method || 'unknown'}`
    );
}

export function parseMediaPlaylist(
    content: string,
    baseUrl: string
): HlsMediaPlaylist {
    let targetDuration = 2;
    let mediaSequence = 0;
    let currentSequence = 0;
    let ended = false;
    let currentKey: HlsKeyInfo | null = null;
    let currentMap: HlsMapInfo | null = null;
    let pendingByteRange: HlsByteRange | undefined;
    let nextByteRangeOffset = 0;
    const segments: HlsSegment[] = [];

    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('#EXT-X-TARGETDURATION:')) {
            const parsed = Number.parseFloat(line.slice('#EXT-X-TARGETDURATION:'.length));
            if (Number.isFinite(parsed) && parsed > 0) targetDuration = parsed;
        } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
            const parsed = Number.parseInt(line.slice('#EXT-X-MEDIA-SEQUENCE:'.length), 10);
            if (Number.isFinite(parsed) && parsed >= 0) {
                mediaSequence = parsed;
                currentSequence = parsed;
            }
        } else if (line === '#EXT-X-ENDLIST') {
            ended = true;
        } else if (line.startsWith('#EXT-X-KEY:')) {
            currentKey = parseKeyDirective(line, baseUrl);
        } else if (line.startsWith('#EXT-X-MAP:')) {
            const attrs = parseHlsAttributes(line.slice('#EXT-X-MAP:'.length));
            if (attrs['URI']) {
                const parsedRange = parseByteRange(attrs['BYTERANGE'], 0);
                currentMap = {
                    uri: resolvePlaylistUri(attrs['URI'], baseUrl),
                    ...(parsedRange ? { byteRange: parsedRange.range } : {}),
                };
            }
        } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
            const parsedRange = parseByteRange(
                line.slice('#EXT-X-BYTERANGE:'.length),
                nextByteRangeOffset
            );
            if (parsedRange) {
                pendingByteRange = parsedRange.range;
                nextByteRangeOffset = parsedRange.nextOffset;
            }
        } else if (!line.startsWith('#')) {
            segments.push({
                uri: resolvePlaylistUri(line, baseUrl),
                sequence: currentSequence,
                key: currentKey,
                map: currentMap,
                ...(pendingByteRange ? { byteRange: pendingByteRange } : {}),
            });
            pendingByteRange = undefined;
            currentSequence += 1;
        }
    }

    return { kind: 'media', targetDuration, mediaSequence, ended, segments };
}

export function parseHlsPlaylist(
    content: string,
    baseUrl: string
): ParsedHlsPlaylist {
    const trimmed = content.trim();
    if (!trimmed.startsWith('#EXTM3U')) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Stream is not a valid M3U8 playlist'
        );
    }
    return isMasterPlaylistContent(trimmed)
        ? parseMasterPlaylist(trimmed, baseUrl)
        : parseMediaPlaylist(trimmed, baseUrl);
}
