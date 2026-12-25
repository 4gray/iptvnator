/** The rate speech recognizers take. */
export const LIVE_SUBTITLE_SAMPLE_RATE = 16000;

const TAPS = 32;
const PHASES = 32;

/**
 * Streaming mono resampler to 16 kHz for speech recognition: a windowed-sinc
 * low-pass evaluated at each output instant (polyphase table, nearest
 * phase). Chunks of any size go in; the filter history carries over, so the
 * output has no seams at chunk borders.
 */
export class PcmResampler {
    private readonly targetRate: number;
    private sourceRate = 0;
    private table: Float32Array = new Float32Array(0);
    /** Input samples not consumed yet, starting `TAPS / 2` before `position`. */
    private history: Float32Array = new Float32Array(0);
    /** Next output instant, in input samples from the start of `history`. */
    private position = 0;

    constructor(targetRate: number = LIVE_SUBTITLE_SAMPLE_RATE) {
        this.targetRate = targetRate;
    }

    /** Drops the filter history, e.g. after a gap in the audio. */
    reset(): void {
        this.history = new Float32Array(0);
        this.position = 0;
    }

    process(input: Float32Array, sourceRate: number): Float32Array {
        if (!(sourceRate > 0) || input.length === 0) {
            return new Float32Array(0);
        }
        if (sourceRate !== this.sourceRate) {
            this.sourceRate = sourceRate;
            this.table = buildTable(sourceRate, this.targetRate);
            this.reset();
        }
        if (this.history.length === 0) {
            // Half a filter of silence in front, so the first output sample
            // sits on the first input sample.
            this.history = new Float32Array(TAPS / 2);
            this.position = TAPS / 2;
        }

        const samples = new Float32Array(this.history.length + input.length);
        samples.set(this.history, 0);
        samples.set(input, this.history.length);

        const step = sourceRate / this.targetRate;
        const half = TAPS / 2;
        const count = Math.max(
            0,
            Math.floor((samples.length - half - this.position) / step) + 1
        );
        const output = new Float32Array(count);
        let position = this.position;
        let written = 0;
        while (written < count) {
            const base = Math.floor(position);
            if (base + half >= samples.length) {
                break;
            }
            const phase =
                Math.min(PHASES - 1, Math.round((position - base) * PHASES)) *
                TAPS;
            const first = base - half + 1;
            let sum = 0;
            for (let tap = 0; tap < TAPS; tap += 1) {
                sum += samples[first + tap] * this.table[phase + tap];
            }
            output[written] = sum;
            written += 1;
            position += step;
        }

        const keepFrom = Math.max(0, Math.floor(position) - half);
        this.history = samples.slice(keepFrom);
        this.position = position - keepFrom;
        return written === count ? output : output.subarray(0, written);
    }
}

function buildTable(sourceRate: number, targetRate: number): Float32Array {
    // Cut-off as a fraction of the input Nyquist rate; no filtering is
    // needed when the source is already at or below the target rate.
    const cutoff = Math.min(1, (targetRate / sourceRate) * 0.92);
    const table = new Float32Array(PHASES * TAPS);
    for (let phase = 0; phase < PHASES; phase += 1) {
        const fraction = phase / PHASES;
        let sum = 0;
        for (let tap = 0; tap < TAPS; tap += 1) {
            const distance = tap - (TAPS / 2 - 1) - fraction;
            const x = Math.PI * distance * cutoff;
            const sinc = x === 0 ? 1 : Math.sin(x) / x;
            const window =
                0.54 +
                0.46 * Math.cos((Math.PI * distance) / (TAPS / 2));
            const value = Math.abs(distance) >= TAPS / 2 ? 0 : sinc * window;
            table[phase * TAPS + tap] = value;
            sum += value;
        }
        for (let tap = 0; tap < TAPS; tap += 1) {
            table[phase * TAPS + tap] /= sum;
        }
    }
    return table;
}

/** Float samples in -1..1 to 16-bit PCM, clipped. */
export function floatToPcm16(samples: Float32Array): Int16Array {
    const pcm = new Int16Array(samples.length);
    for (let index = 0; index < samples.length; index += 1) {
        const value = Math.max(-1, Math.min(1, samples[index]));
        pcm[index] = Math.round(value < 0 ? value * 0x8000 : value * 0x7fff);
    }
    return pcm;
}
