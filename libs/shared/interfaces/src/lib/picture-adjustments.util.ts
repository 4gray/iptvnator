/**
 * Canonical picture-adjustment contract shared by the renderer controls
 * (`libs/ui/playback`), the settings store and the Electron main process.
 * Like `subtitle-style.util.ts`, the clamp/normalize rules live here so the
 * renderer and the main process validate IPC payloads with one
 * implementation.
 *
 * The five values use mpv's video equalizer scale: integers from -100 to 100,
 * 0 meaning "unchanged". Web engines map the same numbers onto an SVG filter
 * with mpv's math, so one stored preference looks the same everywhere.
 */
export interface PlayerPictureAdjustments {
    brightness: number;
    contrast: number;
    saturation: number;
    gamma: number;
    hue: number;
}

export type PlayerPictureAdjustmentKey = keyof PlayerPictureAdjustments;

/** Display and mpv property order. */
export const PICTURE_ADJUSTMENT_KEYS: readonly PlayerPictureAdjustmentKey[] = [
    'brightness',
    'contrast',
    'saturation',
    'gamma',
    'hue',
];

export const PICTURE_ADJUSTMENT_MIN = -100;
export const PICTURE_ADJUSTMENT_MAX = 100;

export const DEFAULT_PICTURE_ADJUSTMENTS: PlayerPictureAdjustments = {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    gamma: 0,
    hue: 0,
};

export function clampPictureAdjustment(value: unknown): number {
    const numeric =
        typeof value === 'string' && value.trim() !== ''
            ? Number(value)
            : value;
    if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
        return 0;
    }
    const rounded = Math.round(numeric);
    return Math.max(
        PICTURE_ADJUSTMENT_MIN,
        Math.min(PICTURE_ADJUSTMENT_MAX, rounded === 0 ? 0 : rounded)
    );
}

export function normalizePictureAdjustments(
    value: unknown
): PlayerPictureAdjustments {
    const candidate =
        typeof value === 'object' && value !== null
            ? (value as Partial<Record<PlayerPictureAdjustmentKey, unknown>>)
            : {};
    const normalized = { ...DEFAULT_PICTURE_ADJUSTMENTS };
    for (const key of PICTURE_ADJUSTMENT_KEYS) {
        normalized[key] = clampPictureAdjustment(candidate[key]);
    }
    return normalized;
}

export function isDefaultPictureAdjustments(
    value: PlayerPictureAdjustments
): boolean {
    return PICTURE_ADJUSTMENT_KEYS.every((key) => value[key] === 0);
}

/**
 * `key=value` libmpv options for session creation. All five keys are always
 * emitted: they follow the user's extra options, so the sliders stay the one
 * source of truth even when an extra-options line sets the same property.
 */
export function pictureAdjustmentsToMpvOptions(
    value: PlayerPictureAdjustments
): string[] {
    const normalized = normalizePictureAdjustments(value);
    return PICTURE_ADJUSTMENT_KEYS.map((key) => `${key}=${normalized[key]}`);
}

/**
 * Picture values set through "Extra embedded MPV options" lines, for the
 * one-time move into the sliders. Later lines win, as they do in mpv.
 * Returns null when no line sets a picture property.
 */
export function readPictureAdjustmentsFromExtraOptions(
    text: string | null | undefined
): PlayerPictureAdjustments | null {
    if (typeof text !== 'string' || text.trim() === '') {
        return null;
    }
    const found: Partial<PlayerPictureAdjustments> = {};
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim().replace(/^--/, '');
        const separator = line.indexOf('=');
        if (separator <= 0) {
            continue;
        }
        const key = line.slice(0, separator).trim();
        if (!(PICTURE_ADJUSTMENT_KEYS as readonly string[]).includes(key)) {
            continue;
        }
        const raw = line.slice(separator + 1).trim();
        if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) {
            continue;
        }
        found[key as PlayerPictureAdjustmentKey] = clampPictureAdjustment(raw);
    }
    return Object.keys(found).length > 0
        ? normalizePictureAdjustments(found)
        : null;
}
