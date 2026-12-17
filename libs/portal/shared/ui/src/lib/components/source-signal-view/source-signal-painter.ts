/**
 * What a source that cannot show its catalog puts on screen, as a broken TV
 * picture: one look per cause, so the reason reads at a glance.
 *
 * - `no-signal`: the server did not answer (live static).
 * - `off-air`: the account expired (a dim test card).
 * - `scrambled`: the provider refused the login or the account is inactive.
 * - `interference`: the server answered with an error.
 */
export type SourceSignalKind =
    'no-signal' | 'off-air' | 'scrambled' | 'interference';

/** Test card bars: the app's accent family, so the card reads as ours. */
const BARS = [
    '#e6eaf2',
    '#ffcf5c',
    '#78adff',
    '#3fd0c4',
    '#a99bff',
    '#ff6b6b',
    '#161b26',
] as const;
const CASTELLATIONS = [
    '#161b26',
    '#e6eaf2',
    '#161b26',
    '#78adff',
    '#161b26',
    '#3fd0c4',
    '#161b26',
] as const;

/** Frames per second for each look: static moves, a test card only shimmers. */
export const SOURCE_SIGNAL_FPS: Readonly<Record<SourceSignalKind, number>> = {
    'no-signal': 24,
    'off-air': 8,
    scrambled: 15,
    interference: 24,
};

export type SignalRandom = () => number;

// Frames are read back for grain, so keep the pixels on the CPU side.
function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
    return canvas.getContext('2d', { willReadFrequently: true });
}

/** The clean test card each scrambled canvas slices from, drawn once. */
const scrambleSources = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

function paintNoise(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    random: SignalRandom,
    tint: number
): void {
    const frame = ctx.createImageData(width, height);
    const data = frame.data;
    for (let i = 0; i < data.length; i += 4) {
        const grey = random() * 190;
        data[i] = grey;
        data[i + 1] = grey;
        data[i + 2] = grey + tint;
        data[i + 3] = 255;
    }
    ctx.putImageData(frame, 0, 0);
}

function paintCard(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number
): void {
    const barWidth = width / BARS.length;
    BARS.forEach((color, index) => {
        ctx.fillStyle = color;
        ctx.fillRect(
            Math.floor(index * barWidth),
            0,
            Math.ceil(barWidth),
            height * 0.72
        );
    });
    CASTELLATIONS.forEach((color, index) => {
        ctx.fillStyle = color;
        ctx.fillRect(
            Math.floor(index * barWidth),
            height * 0.72,
            Math.ceil(barWidth),
            height * 0.08
        );
    });
    const ramp = ctx.createLinearGradient(0, 0, width, 0);
    ramp.addColorStop(0, '#05070b');
    ramp.addColorStop(1, '#e6eaf2');
    ctx.fillStyle = ramp;
    ctx.fillRect(0, height * 0.8, width, height * 0.2);
}

function paintBars(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    random: SignalRandom
): void {
    paintCard(ctx, width, height);
    addGrain(ctx, width, height, random, 38);
}

function addGrain(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    random: SignalRandom,
    amount: number
): void {
    const frame = ctx.getImageData(0, 0, width, height);
    const data = frame.data;
    for (let i = 0; i < data.length; i += 4) {
        const grain = (random() - 0.5) * amount;
        data[i] += grain;
        data[i + 1] += grain;
        data[i + 2] += grain;
    }
    ctx.putImageData(frame, 0, 0);
}

function paintScrambled(
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
    random: SignalRandom,
    time: number
): void {
    const { width, height } = canvas;
    let source = scrambleSources.get(canvas);
    if (!source || source.width !== width || source.height !== height) {
        source = canvas.ownerDocument.createElement('canvas');
        source.width = width;
        source.height = height;
        const sourceCtx = source.getContext('2d');
        if (!sourceCtx) return;
        paintCard(sourceCtx, width, height);
        scrambleSources.set(canvas, source);
    }

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    // Each line slides sideways by its own amount, as a scrambled analogue
    // channel does; a second copy fills the side the line slid away from.
    for (let y = 0; y < height; y += 2) {
        const shift =
            Math.sin(y * 0.11 + time * 0.9) * width * 0.28 +
            (random() - 0.5) * width * 0.18;
        const wrap = shift > 0 ? shift - width : shift + width;
        ctx.drawImage(source, 0, y, width, 2, shift, y, width, 2);
        ctx.drawImage(source, 0, y, width, 2, wrap, y, width, 2);
    }

    const frame = ctx.getImageData(0, 0, width, height);
    const data = frame.data;
    for (let i = 0; i < data.length; i += 4) {
        const grain = (random() - 0.5) * 60;
        data[i] = data[i + 2] * 0.6 + grain;
        data[i + 1] = data[i + 1] * 0.5 + grain;
        data[i + 2] += grain;
    }
    ctx.putImageData(frame, 0, 0);
}

function paintInterference(
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
    random: SignalRandom
): void {
    const { width, height } = canvas;
    paintNoise(ctx, width, height, random, 6);
    const tears = 1 + Math.floor(random() * 3);
    for (let tear = 0; tear < tears; tear++) {
        const y = Math.floor(random() * height);
        const band = 2 + Math.floor(random() * 10);
        const offset = Math.floor((random() - 0.5) * width * 0.4);
        ctx.drawImage(canvas, 0, y, width, band, offset, y, width, band);
        ctx.fillStyle = 'rgba(255, 90, 90, 0.35)';
        ctx.fillRect(0, y, width, 1);
    }
}

/**
 * Draws one frame of `kind` on `canvas`. `time` (seconds) drives the
 * scrambled look's slow drift. Does nothing where the canvas has no 2D
 * context (a test DOM, a refused context).
 */
export function paintSourceSignal(
    canvas: HTMLCanvasElement,
    kind: SourceSignalKind,
    time = 0,
    random: SignalRandom = Math.random
): void {
    const ctx = context(canvas);
    if (!ctx) return;
    const { width, height } = canvas;
    switch (kind) {
        case 'off-air':
            paintBars(ctx, width, height, random);
            return;
        case 'scrambled':
            paintScrambled(canvas, ctx, random, time);
            return;
        case 'interference':
            paintInterference(canvas, ctx, random);
            return;
        case 'no-signal':
        default:
            paintNoise(ctx, width, height, random, 12);
    }
}
