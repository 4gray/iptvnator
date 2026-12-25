/**
 * What a provider states about a video stream: resolution and codec.
 */

function cleanString(raw: string | null | undefined): string | null {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    return trimmed === '' ? null : trimmed;
}

/** Map ffmpeg-style codec names onto the labels users recognize. */
export function normalizeCodecName(
    raw: string | null | undefined
): string | null {
    const value = cleanString(raw);
    if (!value) {
        return null;
    }

    const lower = value.toLowerCase();
    if (lower === 'hevc' || lower === 'h265') {
        return 'HEVC';
    }
    if (lower === 'h264' || lower === 'avc') {
        return 'H.264';
    }
    return value;
}

/** Standard frame heights, for recognizing an uncropped master. */
const STANDARD_HEIGHTS: ReadonlyArray<[number, string]> = [
    [2160, '2160p'],
    [1440, '1440p'],
    [1080, '1080p'],
    [720, '720p'],
    [576, '576p'],
    [480, '480p'],
];

function isPositiveNumber(value: number | null | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * HD and up, as `[minimum width, frame height, label]`.
 *
 * Ranges are honest here — the standard widths really are far apart — but the
 * height still has to agree, for the same reason it does below: a frame TALLER
 * than the format is a different shape, not a crop of it.
 */
const WIDE_FORMATS: ReadonlyArray<[number, number, string]> = [
    [3400, 2160, '2160p'],
    [2400, 1440, '1440p'],
    [1700, 1080, '1080p'],
    [1200, 720, '720p'],
];

/**
 * The sub-HD formats, matched rather than bucketed.
 *
 * Bucketing only survives above 1200, where the standard widths are far apart.
 * Below that they are not: 960×540 and 1024×576 are two different formats
 * inside what used to be one 900–1199 range, so every 540p encode was published
 * as "576p" with `api` provenance — a measurement the pixels contradict. Lower
 * still, 800×600 and 800×450 are neither 480p nor each other, and 720 is NTSC
 * 480p or PAL 576p depending only on the height.
 *
 * Anything that is not one of these shapes gets no tag at all, because a guess
 * here would be read as a measurement.
 */
const KNOWN_FORMATS: ReadonlyArray<[number, number, string]> = [
    [1024, 576, '576p'],
    [960, 540, '540p'],
    [854, 480, '480p'],
    [720, 576, '576p'],
    [720, 480, '480p'],
    [640, 360, '360p'],
];

function within5Percent(value: number, reference: number): boolean {
    return Math.abs(value - reference) / reference <= 0.05;
}

function knownFormatQuality(
    width: number,
    height: number | null | undefined
): string | null {
    const byWidth = KNOWN_FORMATS.filter(([reference]) =>
        within5Percent(width, reference)
    );
    if (byWidth.length === 0) {
        return null;
    }

    if (byWidth.length > 1) {
        // One width, two formats (720): only the height separates them.
        if (!isPositiveNumber(height)) {
            return null;
        }
        const exact = byWidth.find(([, reference]) =>
            within5Percent(height, reference)
        );
        return exact ? exact[2] : null;
    }

    // A single candidate still has to survive the height, when one is known.
    // Cropping only ever REMOVES lines, so a shorter frame is a letterboxed
    // master of this format and the width still names it — but a TALLER one
    // (640x480 against 640x360) is a different shape entirely, and labelling
    // it would state a measurement the numbers contradict.
    const [, formatHeight, label] = byWidth[0];
    if (isPositiveNumber(height) && height > formatHeight * 1.05) {
        return null;
    }
    return label;
}

/**
 * Derive the quality label from real pixel dimensions.
 *
 * Width is authoritative because letterboxed masters are cropped vertically:
 * a 2.39:1 "1080p" film is 1920×800, and 800 alone is indistinguishable from
 * a 1280×800 720p-class encode. Bucketing that by height would emit "720p"
 * labelled as a FACT — precisely the kind of confident wrongness this feature
 * exists to avoid.
 *
 * With no width, a height is only trusted when it is (near) a standard frame
 * height. Anything else returns null, so the row shows no tag and offers a
 * check instead. Empty beats wrong.
 */
export function qualityFromDimensions(
    width: number | null | undefined,
    height: number | null | undefined
): string | null {
    if (isPositiveNumber(width)) {
        const wide = WIDE_FORMATS.find(([minWidth]) => width >= minWidth);
        if (wide) {
            const [, formatHeight, label] = wide;
            // The same rule the matched formats use. Cropping only ever
            // REMOVES lines, so a shorter frame is a letterboxed master of this
            // format and the width still names it — but a TALLER one is a
            // different shape: 1440x1080 is anamorphic 1080 and 1600x900 is
            // 900p, and calling either "720p" states a measurement its own
            // pixels contradict, under the provenance that means the provider
            // said so.
            return isPositiveNumber(height) && height > formatHeight * 1.05
                ? null
                : label;
        }

        return knownFormatQuality(width, height);
    }

    if (!isPositiveNumber(height)) {
        return null;
    }

    const standard = STANDARD_HEIGHTS.find(
        ([reference]) => Math.abs(height - reference) / reference <= 0.05
    );
    return standard ? standard[1] : null;
}

/** Panels send pixel sizes as numbers, some of them as numeric strings. */
function toPixels(value: unknown): number | undefined {
    const pixels = typeof value === 'string' ? Number(value) : value;
    return typeof pixels === 'number' ? pixels : undefined;
}

/**
 * Xtream panels disagree about `info.video` / `info.audio`.
 *
 * The declared shape is a string array (`['H.264']`), and that is what the
 * mock server and many panels return; others return the ffprobe object with
 * `codec_name`/`width`/`height`. Reading only the object shape silently lost
 * the codec on every array-shaped response — so the source rows showed no
 * provider-stated codec and the "dub may differ" warning could never fire.
 */
export function readStreamInfo(value: unknown):
    | {
          codec_name?: string;
          width?: number;
          height?: number;
          language?: string;
          tags?: { language?: string };
      }
    | undefined {
    if (Array.isArray(value)) {
        const codec = value.find(
            (entry): entry is string =>
                typeof entry === 'string' && entry.trim() !== ''
        );
        return codec ? { codec_name: codec.trim() } : undefined;
    }

    if (typeof value !== 'object' || value === null) {
        return undefined;
    }
    const stream = value as { width?: unknown; height?: unknown };
    return {
        ...stream,
        width: toPixels(stream.width),
        height: toPixels(stream.height),
    };
}

/** "4K · HEVC": the chip form of a resolution and an optional codec. */
export function formatStreamQuality(
    quality: string | null | undefined,
    codec: string | null | undefined
): string | null {
    // A codec alone does not answer "how good is this copy", so it never
    // shows without a resolution.
    if (!quality) {
        return null;
    }
    const label = quality === '2160p' ? '4K' : quality;
    return codec ? `${label} · ${codec}` : label;
}

/**
 * The resolution and codec a provider states for one stream, from the
 * `info.video` of a movie or an episode. Null unless it sent pixel sizes.
 */
export function streamQualityLabel(video: unknown): string | null {
    const stream = readStreamInfo(video);
    return formatStreamQuality(
        qualityFromDimensions(stream?.width, stream?.height),
        normalizeCodecName(stream?.codec_name)
    );
}
