import {
    channelFrameHashDistance,
    measureChannelFrame,
    scoreChannelFrame,
} from './channel-frame-score';

const W = 64;
const H = 36;

function frame(paint: (x: number, y: number) => [number, number, number]) {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const [r, g, b] = paint(x, y);
            const i = (y * W + x) * 4;
            data.set([r, g, b, 255], i);
        }
    }
    return data;
}

const score = (data: Uint8ClampedArray) =>
    scoreChannelFrame(measureChannelFrame(data, W, H));

describe('channel frame score', () => {
    it('rejects a black frame', () => {
        expect(score(frame(() => [4, 4, 4])).usable).toBe(false);
    });

    it('rejects a flat slate', () => {
        expect(score(frame(() => [40, 90, 160])).usable).toBe(false);
    });

    it('rejects a mostly letterboxed frame', () => {
        const result = score(
            frame((x, y) =>
                y < 10 || y > 25
                    ? [0, 0, 0]
                    : [(x * 7) % 255, (y * 11) % 255, 120]
            )
        );
        expect(result.darkShare).toBeGreaterThan(0.55);
        expect(result.usable).toBe(false);
    });

    it('accepts a detailed, colourful picture and ranks it above a grey one', () => {
        const colour = score(
            frame((x, y) => [
                (x * 13 + y * 3) % 220,
                (x * 5 + y * 17) % 200,
                (x * 29) % 180,
            ])
        );
        const grey = score(
            frame((x, y) => {
                const v = 40 + ((x * 13 + y * 3) % 160);
                return [v, v, v];
            })
        );
        expect(colour.usable).toBe(true);
        expect(grey.usable).toBe(true);
        expect(colour.score).toBeGreaterThan(grey.score);
    });

    it('hashes identical pictures equally and different ones apart', () => {
        const a = measureChannelFrame(
            frame((x) => [x * 4, x * 4, x * 4]),
            W,
            H
        ).hash;
        const b = measureChannelFrame(
            frame((x) => [255 - x * 4, 255 - x * 4, 255 - x * 4]),
            W,
            H
        ).hash;
        expect(a).toHaveLength(16);
        expect(channelFrameHashDistance(a, a)).toBe(0);
        expect(channelFrameHashDistance(a, b)).toBeGreaterThan(32);
        expect(channelFrameHashDistance(a, '')).toBe(64);
    });
});
