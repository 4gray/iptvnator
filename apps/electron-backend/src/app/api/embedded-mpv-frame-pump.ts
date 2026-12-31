/**
 * Frame pump for the frame-copy embedded MPV engine.
 *
 * Runs inside the preload script (isolated world, full Node access — the
 * frame-copy experiment disables the window sandbox, see
 * getMainWindowWebPreferences). It loads the shm frame-reader addon, copies
 * the newest BGRA frame into a reused ArrayBuffer once per rAF, and uploads
 * it into a WebGL2 texture on the renderer's `<canvas
 * data-embedded-mpv-frame>` element. No frame data ever crosses the
 * contextBridge — the bridge only exposes attach/detach lifecycle calls.
 */
import { ipcRenderer } from 'electron';
import {
    EMBEDDED_MPV_FRAME_SOURCE_CHANGED,
    EMBEDDED_MPV_GET_FRAME_SOURCE,
    EmbeddedMpvFrameSource,
} from '@iptvnator/shared/interfaces';
import {
    trackFrameVisibility,
    untrackFrameVisibility,
} from './embedded-mpv-frame-visibility';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('embedded-mpv-pump');

interface FrameReaderInfo {
    width: number;
    height: number;
    stride: number;
    frameBytes: number;
    generation: number;
}

interface FrameCopyResult {
    seq: number;
    ageMs: number;
    torn: boolean;
}

interface FrameReaderAddon {
    open(shmName: string): FrameReaderInfo;
    latestSeq(): number;
    copyLatest(buffer: ArrayBuffer): FrameCopyResult | null;
    producerAliveMs(): number;
    close(): void;
}

/* Webpack rewrites bare `require`; the addon must go through the runtime
 * require so the .node file is loaded by Node itself. */
declare const __non_webpack_require__: NodeRequire | undefined;
const nodeRequire: NodeRequire =
    typeof __non_webpack_require__ === 'function'
        ? __non_webpack_require__
        : require;

const CANVAS_SELECTOR = 'canvas[data-embedded-mpv-frame]';
const ATTACH_TIMEOUT_MS = 5000;
const ATTACH_POLL_MS = 100;

// Note on orientation: the helper renders with MPV_RENDER_PARAM_FLIP_Y and
// glReadPixels reads rows bottom-up, so the shm buffer arrives in texture
// order already — sampling uses the un-flipped uv (a second flip here would
// show the video upside down).
const VERTEX_SHADER = `#version 300 es
out vec2 v_uv;
void main() {
    vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    v_uv = corner;
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
in vec2 v_uv;
out vec4 o_color;
void main() {
    vec4 c = texture(u_tex, v_uv);
    o_color = vec4(c.b, c.g, c.r, 1.0);
}`;

interface PumpState {
    sessionId: string;
    canvas: HTMLCanvasElement;
    gl: WebGL2RenderingContext;
    texture: WebGLTexture;
    reader: FrameReaderAddon;
    frame: Uint8Array;
    width: number;
    height: number;
    lastSeq: number;
    sourcePending: boolean;
    rafHandle: number;
}

const pumps = new Map<string, PumpState>();
let sourceListenerRegistered = false;
/**
 * Per-session ownership token. Async waits re-check it so a detached or
 * replaced attach cannot install itself over that session's current pump.
 */
const attachEpochs = new Map<string, object>();

export function copyStableLatestFrame(
    reader: Pick<FrameReaderAddon, 'latestSeq' | 'copyLatest'>,
    buffer: ArrayBuffer,
    lastSeq: number
): FrameCopyResult | null {
    if (reader.latestSeq() <= lastSeq) return null;

    const result = reader.copyLatest(buffer);
    // A torn memcpy raced the helper overwriting this ring slot. Keep the
    // previous sequence so the next animation tick retries instead of
    // uploading partially copied pixels or marking the frame consumed.
    return result && !result.torn ? result : null;
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCanvas(
    sessionId: string
): Promise<HTMLCanvasElement | null> {
    const deadline = Date.now() + ATTACH_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const canvas = document.querySelector<HTMLCanvasElement>(
            `${CANVAS_SELECTOR}[data-session-id=${JSON.stringify(sessionId)}]`
        );
        if (canvas) return canvas;
        await delay(ATTACH_POLL_MS);
    }
    return null;
}

async function waitForFrameSource(
    sessionId: string
): Promise<EmbeddedMpvFrameSource | null> {
    const deadline = Date.now() + ATTACH_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const source = (await ipcRenderer.invoke(
            EMBEDDED_MPV_GET_FRAME_SOURCE,
            sessionId
        )) as EmbeddedMpvFrameSource | null;
        if (source?.shmName) return source;
        await delay(ATTACH_POLL_MS);
    }
    return null;
}

/**
 * Tag the canvas with the space the helper rendered into: wide-gamut values
 * in an sRGB canvas look desaturated, and the reverse oversaturated. Assigned
 * only on a change, because it reallocates the drawing buffer.
 */
function tagColorSpace(
    gl: WebGL2RenderingContext,
    colorSpace: EmbeddedMpvFrameSource['colorSpace']
): void {
    const wanted = colorSpace ?? 'srgb';
    if (gl.drawingBufferColorSpace !== wanted) {
        gl.drawingBufferColorSpace = wanted;
    }
}

function createGl(
    canvas: HTMLCanvasElement,
    colorSpace: EmbeddedMpvFrameSource['colorSpace']
): { gl: WebGL2RenderingContext; texture: WebGLTexture } | null {
    const gl = canvas.getContext('webgl2', {
        antialias: false,
        alpha: false,
        preserveDrawingBuffer: false,
    });
    if (!gl) return null;
    tagColorSpace(gl, colorSpace);

    const program = gl.createProgram();
    for (const [type, source] of [
        [gl.VERTEX_SHADER, VERTEX_SHADER],
        [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
    ] as const) {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            logger.error('shader error:', gl.getShaderInfoLog(shader));
            return null;
        }
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { gl, texture: texture as WebGLTexture };
}

function applySource(
    state: PumpState,
    source: EmbeddedMpvFrameSource
): boolean {
    try {
        const info = state.reader.open(source.shmName);
        tagColorSpace(state.gl, source.colorSpace);
        state.width = info.width;
        state.height = info.height;
        state.frame = new Uint8Array(info.frameBytes);
        state.lastSeq = 0;
        state.sourcePending = true;
        return true;
    } catch (error) {
        logger.error('failed to open frame ring:', error);
        return false;
    }
}

function pumpTick(pump: PumpState): void {
    if (pumps.get(pump.sessionId) !== pump) return;
    pump.rafHandle = requestAnimationFrame(() => pumpTick(pump));

    const { gl, reader, frame } = pump;
    const result = copyStableLatestFrame(
        reader,
        frame.buffer as ArrayBuffer,
        pump.lastSeq
    );
    if (result) {
        if (pump.sourcePending) {
            if (pump.canvas.width !== pump.width)
                pump.canvas.width = pump.width;
            if (pump.canvas.height !== pump.height)
                pump.canvas.height = pump.height;
            gl.viewport(0, 0, pump.width, pump.height);
            gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                gl.RGBA,
                pump.width,
                pump.height,
                0,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                frame
            );
            pump.sourcePending = false;
        } else {
            gl.texSubImage2D(
                gl.TEXTURE_2D,
                0,
                0,
                0,
                pump.width,
                pump.height,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                frame
            );
        }
        pump.lastSeq = result.seq;
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
}

function ensureSourceListener(): void {
    if (sourceListenerRegistered) return;
    sourceListenerRegistered = true;
    ipcRenderer.on(
        EMBEDDED_MPV_FRAME_SOURCE_CHANGED,
        (
            _event,
            payload: { sessionId: string; source: EmbeddedMpvFrameSource }
        ) => {
            const pump = pumps.get(payload.sessionId);
            if (!pump) return;
            applySource(pump, payload.source);
        }
    );
}

export async function attachEmbeddedMpvFrameView(
    sessionId: string
): Promise<boolean> {
    detachEmbeddedMpvFrameView(sessionId);
    const epoch = {};
    attachEpochs.set(sessionId, epoch);
    ensureSourceListener();

    const canvas = await waitForCanvas(sessionId);
    if (epoch !== attachEpochs.get(sessionId)) return false;
    if (!canvas) {
        logger.error('frame canvas not found in DOM');
        return false;
    }
    let source = await waitForFrameSource(sessionId);
    if (epoch !== attachEpochs.get(sessionId)) return false;
    if (!source) {
        logger.error('no frame source for', sessionId);
        return false;
    }

    let reader: FrameReaderAddon;
    try {
        reader = (
            nodeRequire(source.readerPath) as {
                createReader(): FrameReaderAddon;
            }
        ).createReader();
    } catch (error) {
        logger.error('failed to load reader:', error);
        return false;
    }

    const glSetup = createGl(canvas, source.colorSpace);
    if (!glSetup) {
        logger.error('WebGL2 unavailable');
        return false;
    }

    const state: PumpState = {
        sessionId,
        canvas,
        gl: glSetup.gl,
        texture: glSetup.texture,
        reader,
        frame: new Uint8Array(0),
        width: 0,
        height: 0,
        lastSeq: 0,
        sourcePending: false,
        rafHandle: 0,
    };
    const deadline = Date.now() + ATTACH_TIMEOUT_MS;
    while (!applySource(state, source)) {
        // The helper may replace its startup ring before the reader maps it.
        await delay(ATTACH_POLL_MS);
        if (epoch !== attachEpochs.get(sessionId) || Date.now() >= deadline) {
            reader.close();
            state.gl.deleteTexture(state.texture);
            return false;
        }
        const current = await waitForFrameSource(sessionId);
        if (epoch !== attachEpochs.get(sessionId) || !current) {
            reader.close();
            state.gl.deleteTexture(state.texture);
            return false;
        }
        source = current;
    }

    pumps.set(sessionId, state);
    state.rafHandle = requestAnimationFrame(() => pumpTick(state));
    trackFrameVisibility(sessionId);
    return true;
}

export function detachEmbeddedMpvFrameView(sessionId?: string): void {
    if (sessionId === undefined) {
        for (const id of attachEpochs.keys()) detachEmbeddedMpvFrameView(id);
        return;
    }
    attachEpochs.delete(sessionId);
    untrackFrameVisibility(sessionId);
    const pump = pumps.get(sessionId);
    if (!pump) return;
    cancelAnimationFrame(pump.rafHandle);
    pump.gl.clearColor(0, 0, 0, 1);
    pump.gl.clear(pump.gl.COLOR_BUFFER_BIT);
    try {
        pump.reader.close();
    } catch {
        // reader may already be gone with the helper; nothing to release
    }
    pump.gl.deleteTexture(pump.texture);
    pumps.delete(sessionId);
}
