import {
    paintSourceSignal,
    SOURCE_SIGNAL_FPS,
    SourceSignalKind,
} from './source-signal-painter';

function fakeCanvas(
    width = 24,
    height = 16
): {
    canvas: HTMLCanvasElement;
    putImageData: jest.Mock;
    data: Uint8ClampedArray;
} {
    const data = new Uint8ClampedArray(width * height * 4);
    const putImageData = jest.fn();
    const context = {
        createImageData: () => ({ data, width, height }),
        getImageData: () => ({ data, width, height }),
        createLinearGradient: () => ({ addColorStop: jest.fn() }),
        putImageData,
        fillRect: jest.fn(),
        drawImage: jest.fn(),
        fillStyle: '',
    };
    const canvas = {
        width,
        height,
        getContext: () => context,
        ownerDocument: {
            createElement: () => fakeCanvas(width, height).canvas,
        },
    } as unknown as HTMLCanvasElement;
    return { canvas, putImageData, data };
}

const KINDS: SourceSignalKind[] = [
    'no-signal',
    'off-air',
    'scrambled',
    'interference',
];

function seeded(): () => number {
    let seed = 0;
    return () => (seed = (seed + 0.37) % 1);
}

describe('paintSourceSignal', () => {
    it.each(KINDS)('paints a %s frame', (kind) => {
        const { canvas, putImageData } = fakeCanvas();
        paintSourceSignal(canvas, kind, 1, seeded());
        expect(putImageData).toHaveBeenCalled();
    });

    it('paints opaque static, so nothing of the app shows through', () => {
        const { canvas, data } = fakeCanvas();
        paintSourceSignal(canvas, 'no-signal', 0, seeded());
        for (let i = 3; i < data.length; i += 4) {
            expect(data[i]).toBe(255);
        }
    });

    it('does nothing without a 2D context', () => {
        const canvas = {
            width: 10,
            height: 10,
            getContext: () => null,
        } as unknown as HTMLCanvasElement;
        expect(() => paintSourceSignal(canvas, 'no-signal')).not.toThrow();
    });

    it('runs the test card slower than live static', () => {
        expect(SOURCE_SIGNAL_FPS['off-air']).toBeLessThan(
            SOURCE_SIGNAL_FPS['no-signal']
        );
    });
});
