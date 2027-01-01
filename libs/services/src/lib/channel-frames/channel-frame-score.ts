/**
 * Picks frames worth showing as a channel cover: not black, not blown out,
 * not a flat slate. Works on a tiny RGBA thumbnail (64×36 is plenty), so it
 * costs well under a millisecond.
 */

export interface ChannelFrameMetrics {
    /** Mean luma, 0-255. */
    readonly luma: number;
    /** Luma standard deviation: overall contrast. */
    readonly contrast: number;
    /** Share of pixels darker than 24: black frames and letterboxing. */
    readonly darkShare: number;
    /** Mean luma step between horizontal neighbours: detail. */
    readonly detail: number;
    /** Mean chroma spread: grey studio shots score lower than colour. */
    readonly colour: number;
    /** 64-bit difference hash, as 16 hex digits. */
    readonly hash: string;
}

export interface ChannelFrameScore extends ChannelFrameMetrics {
    readonly usable: boolean;
    readonly score: number;
}

const DARK_LUMA = 24;

export function measureChannelFrame(
    rgba: ArrayLike<number>,
    width: number,
    height: number
): ChannelFrameMetrics {
    const count = width * height;
    const luma = new Float32Array(count);
    let sum = 0;
    let dark = 0;
    let colour = 0;
    for (let i = 0; i < count; i++) {
        const r = rgba[i * 4];
        const g = rgba[i * 4 + 1];
        const b = rgba[i * 4 + 2];
        const y = 0.299 * r + 0.587 * g + 0.114 * b;
        luma[i] = y;
        sum += y;
        if (y < DARK_LUMA) dark++;
        colour += Math.max(r, g, b) - Math.min(r, g, b);
    }
    const mean = count > 0 ? sum / count : 0;
    let variance = 0;
    let detail = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const value = luma[y * width + x];
            variance += (value - mean) ** 2;
            if (x > 0) detail += Math.abs(value - luma[y * width + x - 1]);
        }
    }
    return {
        luma: mean,
        contrast: count > 0 ? Math.sqrt(variance / count) : 0,
        darkShare: count > 0 ? dark / count : 1,
        detail: count > width ? detail / (count - height) : 0,
        colour: count > 0 ? colour / count : 0,
        hash: differenceHash(luma, width, height),
    };
}

/** Rejects what never makes a cover; ranks the rest. */
export function scoreChannelFrame(
    metrics: ChannelFrameMetrics
): ChannelFrameScore {
    const usable =
        metrics.luma >= 30 &&
        metrics.luma <= 225 &&
        metrics.contrast >= 22 &&
        metrics.darkShare <= 0.55 &&
        metrics.detail >= 4;
    const score = usable
        ? metrics.contrast * 0.8 +
          Math.min(metrics.detail, 30) * 1.5 +
          Math.min(metrics.colour, 90) * 0.35 -
          Math.abs(metrics.luma - 115) * 0.25 -
          metrics.darkShare * 40
        : 0;
    return { ...metrics, usable, score };
}

/**
 * Bits that differ between two difference hashes. Two candidates taken
 * a minute apart that are this close are a still image: a slate, a "no
 * signal" card or test bars, which make poor covers.
 */
export function channelFrameHashDistance(a: string, b: string): number {
    if (a.length !== b.length) return 64;
    let distance = 0;
    for (let i = 0; i < a.length; i++) {
        let bits = parseInt(a[i], 16) ^ parseInt(b[i], 16);
        while (bits) {
            distance += bits & 1;
            bits >>= 1;
        }
    }
    return distance;
}

/** dHash: 9×8 luma grid, one bit per "left brighter than right". */
function differenceHash(
    luma: Float32Array,
    width: number,
    height: number
): string {
    if (width < 9 || height < 8) return '';
    let hex = '';
    for (let row = 0; row < 8; row++) {
        let nibbleHigh = 0;
        let nibbleLow = 0;
        for (let col = 0; col < 8; col++) {
            const left = cell(luma, width, height, col, row);
            const right = cell(luma, width, height, col + 1, row);
            const bit = left > right ? 1 : 0;
            if (col < 4) nibbleHigh = (nibbleHigh << 1) | bit;
            else nibbleLow = (nibbleLow << 1) | bit;
        }
        hex += nibbleHigh.toString(16) + nibbleLow.toString(16);
    }
    return hex;
}

/** Mean luma of one cell of a 9×8 grid laid over the thumbnail. */
function cell(
    luma: Float32Array,
    width: number,
    height: number,
    col: number,
    row: number
): number {
    const x0 = Math.floor((col * width) / 9);
    const x1 = Math.max(x0 + 1, Math.floor(((col + 1) * width) / 9));
    const y0 = Math.floor((row * height) / 8);
    const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * height) / 8));
    let sum = 0;
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) sum += luma[y * width + x];
    }
    return sum / ((x1 - x0) * (y1 - y0));
}
