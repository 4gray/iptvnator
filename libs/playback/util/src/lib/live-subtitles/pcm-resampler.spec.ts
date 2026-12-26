import {
    LIVE_SUBTITLE_SAMPLE_RATE,
    PcmResampler,
    floatToPcm16,
} from './pcm-resampler';

function tone(hertz: number, rate: number, seconds: number): Float32Array {
    const samples = new Float32Array(Math.round(rate * seconds));
    for (let index = 0; index < samples.length; index += 1) {
        samples[index] = Math.sin((2 * Math.PI * hertz * index) / rate);
    }
    return samples;
}

function rms(samples: Float32Array, from = 0): number {
    let sum = 0;
    for (let index = from; index < samples.length; index += 1) {
        sum += samples[index] * samples[index];
    }
    return Math.sqrt(sum / (samples.length - from));
}

describe('PcmResampler', () => {
    it('brings 48 kHz down to 16 kHz and keeps a speech-band tone', () => {
        const output = new PcmResampler().process(tone(1000, 48000, 1), 48000);
        expect(
            Math.abs(output.length - LIVE_SUBTITLE_SAMPLE_RATE)
        ).toBeLessThan(20);
        expect(rms(output, 200)).toBeCloseTo(Math.SQRT1_2, 1);
    });

    it('removes what 16 kHz cannot carry', () => {
        const output = new PcmResampler().process(tone(11000, 48000, 1), 48000);
        expect(rms(output, 200)).toBeLessThan(0.05);
    });

    it('leaves no seam between chunks', () => {
        const input = tone(440, 44100, 1);
        const whole = new PcmResampler().process(input, 44100);
        const chunked = new PcmResampler();
        const parts: number[] = [];
        for (let offset = 0; offset < input.length; offset += 1024) {
            parts.push(
                ...chunked.process(input.subarray(offset, offset + 1024), 44100)
            );
        }
        expect(Math.abs(parts.length - whole.length)).toBeLessThanOrEqual(1);
        const compared = Math.min(parts.length, whole.length);
        let worst = 0;
        for (let index = 0; index < compared; index += 1) {
            worst = Math.max(worst, Math.abs(parts[index] - whole[index]));
        }
        // Nearest-phase rounding may differ by one phase; a seam would be
        // a hundred times larger.
        expect(worst).toBeLessThan(5e-3);
    });

    it('starts over when the source rate changes', () => {
        const resampler = new PcmResampler();
        resampler.process(tone(440, 48000, 0.1), 48000);
        const output = resampler.process(tone(440, 32000, 1), 32000);
        expect(
            Math.abs(output.length - LIVE_SUBTITLE_SAMPLE_RATE)
        ).toBeLessThan(20);
        expect(resampler.process(new Float32Array(0), 32000)).toHaveLength(0);
    });
});

describe('floatToPcm16', () => {
    it('scales and clips', () => {
        expect([
            ...floatToPcm16(new Float32Array([0, 1, -1, 2, -2, 0.5])),
        ]).toEqual([0, 32767, -32768, 32767, -32768, 16384]);
    });
});
