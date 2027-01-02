jest.mock('electron', () => ({
    ipcRenderer: {
        invoke: jest.fn(),
        on: jest.fn(),
    },
}));

jest.mock(
    'embedded-mpv-test-reader',
    () => ({
        open: jest.fn(),
        latestSeq: jest.fn(),
        copyLatest: jest.fn(),
        close: jest.fn(),
        createReader() {
            return this;
        },
    }),
    { virtual: true }
);

jest.mock('./embedded-mpv-frame-visibility', () => ({
    trackFrameVisibility: jest.fn(),
    untrackFrameVisibility: jest.fn(),
}));

import { ipcRenderer } from 'electron';
import {
    EMBEDDED_MPV_FRAME_SOURCE_CHANGED,
    EmbeddedMpvFrameSource,
} from '@iptvnator/shared/interfaces';
import {
    attachEmbeddedMpvFrameView,
    copyStableLatestFrame,
    detachEmbeddedMpvFrameView,
} from './embedded-mpv-frame-pump';
import {
    trackFrameVisibility,
    untrackFrameVisibility,
} from './embedded-mpv-frame-visibility';

describe('embedded MPV frame pump', () => {
    const frame = new ArrayBuffer(16);

    it('drops a torn copy without consuming its sequence so the next tick retries', () => {
        const reader = {
            latestSeq: jest.fn(() => 7),
            copyLatest: jest
                .fn()
                .mockReturnValueOnce({ seq: 7, ageMs: 1, torn: true })
                .mockReturnValueOnce({ seq: 7, ageMs: 1, torn: false }),
        };

        expect(copyStableLatestFrame(reader, frame, 6)).toBeNull();
        expect(copyStableLatestFrame(reader, frame, 6)).toEqual({
            seq: 7,
            ageMs: 1,
            torn: false,
        });
        expect(reader.copyLatest).toHaveBeenCalledTimes(2);
    });

    it('does not copy when the producer has no newer sequence', () => {
        const reader = {
            latestSeq: jest.fn(() => 6),
            copyLatest: jest.fn(),
        };

        expect(copyStableLatestFrame(reader, frame, 6)).toBeNull();
        expect(reader.copyLatest).not.toHaveBeenCalled();
    });

    it('keeps the displayed frame until a stable resized frame is ready', async () => {
        const reader = jest.requireMock<
            jest.Mocked<{
                open(shmName: string): {
                    width: number;
                    height: number;
                    frameBytes: number;
                };
                latestSeq(): number;
                copyLatest(buffer: ArrayBuffer): {
                    seq: number;
                    ageMs: number;
                    torn: boolean;
                };
                close(): void;
            }>
        >('embedded-mpv-test-reader');
        reader.open.mockReturnValueOnce({
            width: 2,
            height: 2,
            frameBytes: 16,
        });
        reader.open.mockReturnValueOnce({
            width: 4,
            height: 3,
            frameBytes: 48,
        });
        reader.latestSeq.mockReturnValue(1);
        reader.copyLatest.mockReturnValue({ seq: 1, ageMs: 0, torn: false });
        const gl = {
            createProgram: jest.fn(() => ({})),
            createShader: jest.fn(() => ({})),
            shaderSource: jest.fn(),
            compileShader: jest.fn(),
            getShaderParameter: jest.fn(() => true),
            attachShader: jest.fn(),
            linkProgram: jest.fn(),
            useProgram: jest.fn(),
            createVertexArray: jest.fn(() => ({})),
            bindVertexArray: jest.fn(),
            createTexture: jest.fn(() => ({})),
            bindTexture: jest.fn(),
            texParameteri: jest.fn(),
            viewport: jest.fn(),
            texImage2D: jest.fn<void, unknown[]>(),
            texSubImage2D: jest.fn(),
            drawArrays: jest.fn(),
            COLOR_BUFFER_BIT: 0x4000,
            clearColor: jest.fn(),
            clear: jest.fn(),
            deleteTexture: jest.fn(),
        };
        const canvas = { width: 300, height: 150, getContext: () => gl };
        const globals = [
            'document',
            'requestAnimationFrame',
            'cancelAnimationFrame',
        ] as const;
        const descriptors = globals.map((name) =>
            Object.getOwnPropertyDescriptor(globalThis, name)
        );
        let nextTick: FrameRequestCallback = () => undefined;
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: { querySelector: () => canvas },
        });
        Object.defineProperty(globalThis, 'requestAnimationFrame', {
            configurable: true,
            value: (callback: FrameRequestCallback) => {
                nextTick = callback;
                return 1;
            },
        });
        Object.defineProperty(globalThis, 'cancelAnimationFrame', {
            configurable: true,
            value: jest.fn(),
        });
        const source = {
            shmName: '/impv-test',
            readerPath: 'embedded-mpv-test-reader',
            colorSpace: 'display-p3' as const,
        };
        jest.mocked(ipcRenderer.invoke).mockResolvedValue(source);
        try {
            expect(await attachEmbeddedMpvFrameView('resize-test')).toBe(true);
            // The helper rendered into Display P3; the canvas must say so.
            expect(
                (gl as { drawingBufferColorSpace?: string })
                    .drawingBufferColorSpace
            ).toBe('display-p3');
            nextTick(0);
            expect(canvas.width).toBe(2);
            gl.texImage2D.mockClear();
            gl.drawArrays.mockClear();
            const listener = jest
                .mocked(ipcRenderer.on)
                .mock.calls.find(
                    ([channel]) => channel === EMBEDDED_MPV_FRAME_SOURCE_CHANGED
                )?.[1] as (
                event: unknown,
                payload: {
                    sessionId: string;
                    source: Partial<EmbeddedMpvFrameSource>;
                }
            ) => void;
            reader.latestSeq.mockReturnValue(0);
            listener(
                {},
                {
                    sessionId: 'resize-test',
                    // The next source is BT.709: same reader, no colour tag.
                    source: {
                        readerPath: source.readerPath,
                        shmName: '/impv-test-g2',
                    },
                }
            );
            expect(
                (gl as { drawingBufferColorSpace?: string })
                    .drawingBufferColorSpace
            ).toBe('srgb');
            nextTick(16);
            expect(canvas.width).toBe(2);
            expect(canvas.height).toBe(2);
            expect(gl.texImage2D).not.toHaveBeenCalled();
            reader.latestSeq.mockReturnValue(1);
            reader.copyLatest.mockReturnValueOnce({
                seq: 1,
                ageMs: 0,
                torn: true,
            });
            nextTick(32);
            expect(canvas.width).toBe(2);
            nextTick(48);
            expect(canvas.width).toBe(4);
            expect(canvas.height).toBe(3);
            expect(gl.texImage2D).toHaveBeenCalledTimes(1);
            expect(gl.texImage2D.mock.calls[0][8]).toBeInstanceOf(Uint8Array);
            expect(gl.drawArrays).toHaveBeenCalledTimes(1);
            reader.open.mockReturnValueOnce({
                width: 5,
                height: 3,
                frameBytes: 60,
            });
            reader.open.mockReturnValueOnce({
                width: 6,
                height: 4,
                frameBytes: 96,
            });
            reader.latestSeq.mockReturnValue(0);
            listener(
                {},
                {
                    sessionId: 'resize-test',
                    source: { ...source, shmName: '/impv-test-g3' },
                }
            );
            listener(
                {},
                {
                    sessionId: 'resize-test',
                    source: { ...source, shmName: '/impv-test-g4' },
                }
            );
            nextTick(64);
            expect(canvas.width).toBe(4);
            reader.latestSeq.mockReturnValue(1);
            nextTick(80);
            expect(canvas.width).toBe(6);
            expect(canvas.height).toBe(4);
            expect(gl.texImage2D).toHaveBeenCalledTimes(2);
            reader.latestSeq.mockReturnValue(2);
            reader.copyLatest.mockReturnValueOnce({
                seq: 2,
                ageMs: 0,
                torn: false,
            });
            nextTick(96);
            expect(gl.texImage2D).toHaveBeenCalledTimes(2);
            expect(gl.texSubImage2D).toHaveBeenCalledTimes(1);
            expect(gl.clear).not.toHaveBeenCalled();
            reader.open.mockReturnValueOnce({
                width: 6,
                height: 4,
                frameBytes: 96,
            });
            reader.latestSeq.mockReturnValue(0);
            gl.drawArrays.mockClear();
            detachEmbeddedMpvFrameView('resize-test');
            const nextAttach = attachEmbeddedMpvFrameView('next-stream-test');
            expect(gl.clearColor).toHaveBeenCalledWith(0, 0, 0, 1);
            expect(gl.clear).toHaveBeenCalledWith(gl.COLOR_BUFFER_BIT);
            expect(await nextAttach).toBe(true);
            nextTick(112);
            expect(gl.drawArrays).not.toHaveBeenCalled();
            reader.latestSeq.mockReturnValue(1);
            nextTick(128);
            expect(gl.drawArrays).toHaveBeenCalledTimes(1);
        } finally {
            detachEmbeddedMpvFrameView();
            globals.forEach((name, index) => {
                const descriptor = descriptors[index];
                if (descriptor)
                    Object.defineProperty(globalThis, name, descriptor);
                else Reflect.deleteProperty(globalThis, name);
            });
        }
    });
    it('keeps two canvas pumps independent when one is detached', async () => {
        const makeReader = () => ({
            open: jest.fn(() => ({ width: 2, height: 2, frameBytes: 16 })),
            latestSeq: jest.fn(() => 1),
            copyLatest: jest.fn(() => ({ seq: 1, ageMs: 0, torn: false })),
            close: jest.fn(),
        });
        const readers = [makeReader(), makeReader()];
        const module = jest.requireMock<{
            createReader(): ReturnType<typeof makeReader>;
        }>('embedded-mpv-test-reader');
        const factory = jest
            .spyOn(module, 'createReader')
            .mockReturnValueOnce(readers[0])
            .mockReturnValueOnce(readers[1]);
        const makeCanvas = () => {
            const gl = {
                createProgram: jest.fn(() => ({})),
                createShader: jest.fn(() => ({})),
                shaderSource: jest.fn(),
                compileShader: jest.fn(),
                getShaderParameter: jest.fn(() => true),
                attachShader: jest.fn(),
                linkProgram: jest.fn(),
                useProgram: jest.fn(),
                createVertexArray: jest.fn(() => ({})),
                bindVertexArray: jest.fn(),
                createTexture: jest.fn(() => ({})),
                bindTexture: jest.fn(),
                texParameteri: jest.fn(),
                viewport: jest.fn(),
                texImage2D: jest.fn(),
                texSubImage2D: jest.fn(),
                drawArrays: jest.fn(),
                clearColor: jest.fn(),
                clear: jest.fn(),
                deleteTexture: jest.fn(),
            };
            return { width: 300, height: 150, getContext: () => gl, gl };
        };
        const canvases = [makeCanvas(), makeCanvas()];
        const names = [
            'document',
            'requestAnimationFrame',
            'cancelAnimationFrame',
        ] as const;
        const descriptors = names.map((name) =>
            Object.getOwnPropertyDescriptor(globalThis, name)
        );
        const frames = new Map<number, FrameRequestCallback>();
        let frameId = 0;
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: {
                querySelector: (selector: string) =>
                    selector.includes('first') ? canvases[0] : canvases[1],
            },
        });
        Object.defineProperty(globalThis, 'requestAnimationFrame', {
            configurable: true,
            value: (callback: FrameRequestCallback) => {
                frames.set(++frameId, callback);
                return frameId;
            },
        });
        Object.defineProperty(globalThis, 'cancelAnimationFrame', {
            configurable: true,
            value: (id: number) => frames.delete(id),
        });
        jest.mocked(ipcRenderer.invoke).mockImplementation(
            async (_channel, id) => ({
                shmName: `/impv-${id}`,
                readerPath: 'embedded-mpv-test-reader',
            })
        );
        try {
            expect(await attachEmbeddedMpvFrameView('first')).toBe(true);
            expect(
                (canvases[0].gl as { drawingBufferColorSpace?: string })
                    .drawingBufferColorSpace
            ).toBe('srgb');
            expect(await attachEmbeddedMpvFrameView('second')).toBe(true);
            expect(trackFrameVisibility).toHaveBeenCalledWith('first');
            expect(trackFrameVisibility).toHaveBeenCalledWith('second');
            for (const callback of [...frames.values()]) callback(0);
            expect(canvases[0].gl.drawArrays).toHaveBeenCalledTimes(1);
            expect(canvases[1].gl.drawArrays).toHaveBeenCalledTimes(1);
            detachEmbeddedMpvFrameView('second');
            expect(untrackFrameVisibility).toHaveBeenLastCalledWith('second');
            expect(readers[1].close).toHaveBeenCalledTimes(1);
            expect(readers[0].close).not.toHaveBeenCalled();
            expect(canvases[0].gl.clear).not.toHaveBeenCalled();
            readers[0].latestSeq.mockReturnValue(2);
            readers[0].copyLatest.mockReturnValue({
                seq: 2,
                ageMs: 0,
                torn: false,
            });
            for (const callback of [...frames.values()]) callback(16);
            expect(canvases[0].gl.drawArrays).toHaveBeenCalledTimes(2);
            expect(canvases[1].gl.drawArrays).toHaveBeenCalledTimes(1);
        } finally {
            detachEmbeddedMpvFrameView();
            factory.mockRestore();
            names.forEach((name, index) => {
                const descriptor = descriptors[index];
                if (descriptor)
                    Object.defineProperty(globalThis, name, descriptor);
                else Reflect.deleteProperty(globalThis, name);
            });
        }
    });
    it.each([
        {
            label: 'the frame reader addon cannot load',
            readerPath: 'embedded-mpv-missing-reader',
            context: {},
            message: 'failed to load reader:',
        },
        {
            label: 'the canvas has no WebGL2 context',
            readerPath: 'embedded-mpv-test-reader',
            context: null,
            message: 'WebGL2 unavailable',
        },
    ])(
        'refuses to attach and logs a scoped error when $label',
        async ({ readerPath, context, message }) => {
            const canvas = { getContext: () => context };
            const descriptor = Object.getOwnPropertyDescriptor(
                globalThis,
                'document'
            );
            Object.defineProperty(globalThis, 'document', {
                configurable: true,
                value: { querySelector: () => canvas },
            });
            jest.mocked(ipcRenderer.invoke).mockResolvedValue({
                shmName: '/impv-test',
                readerPath,
            });
            const consoleError = jest
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);
            try {
                expect(await attachEmbeddedMpvFrameView('broken')).toBe(false);
                expect(consoleError).toHaveBeenCalledWith(
                    '[embedded-mpv-pump]',
                    message,
                    ...(message.endsWith(':') ? [expect.anything()] : [])
                );
            } finally {
                consoleError.mockRestore();
                detachEmbeddedMpvFrameView('broken');
                if (descriptor) {
                    Object.defineProperty(globalThis, 'document', descriptor);
                } else {
                    Reflect.deleteProperty(globalThis, 'document');
                }
            }
        }
    );
});
