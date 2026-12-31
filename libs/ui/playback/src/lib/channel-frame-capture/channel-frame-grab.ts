import {
    measureChannelFrame,
    scoreChannelFrame,
    type ChannelFrameScore,
} from '@iptvnator/services';

/** Stored cover size: 16:9 at 480 px wide is ~20-35 KB as WebP. */
export const CHANNEL_FRAME_WIDTH = 480;
const PROBE_WIDTH = 64;
const PROBE_HEIGHT = 36;
const WEBP_QUALITY = 0.72;

/** Embedded MPV's frame-copy engine paints into a canvas the player marks. */
const MPV_FRAME_CANVAS = 'canvas[data-embedded-mpv-frame][data-playing]';
const COMPANION = 'app-second-stream';
/** Animation frames to wait for the MPV canvas to hold a fresh picture. */
const MPV_FRAME_ATTEMPTS = 12;

export interface ChannelFrameCandidate {
    readonly canvas: HTMLCanvasElement;
    readonly score: ChannelFrameScore;
}

/** A picture of the playing channel: a web player's video or MPV's canvas. */
export interface ChannelFrameSource {
    readonly image: HTMLVideoElement | HTMLCanvasElement;
    readonly width: number;
    readonly height: number;
    /**
     * A WebGL canvas drawn without `preserveDrawingBuffer`: its pixels are
     * readable only in the animation frame that drew them.
     */
    readonly drawnPerFrame: boolean;
}

/**
 * Copies the current picture and rates it. Returns `'tainted'` when the
 * browser refuses to expose the pixels (a cross-origin stream played
 * without CORS): no later attempt on that video can succeed.
 */
export function grabChannelFrame(
    source: ChannelFrameSource
): ChannelFrameCandidate | 'tainted' | null {
    const { width: videoWidth, height: videoHeight } = source;
    if (!videoWidth || !videoHeight) return null;
    const width = CHANNEL_FRAME_WIDTH;
    const height = Math.min(
        360,
        Math.max(200, Math.round((width * videoHeight) / videoWidth))
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(source.image, 0, 0, width, height);

    const probe = document.createElement('canvas');
    probe.width = PROBE_WIDTH;
    probe.height = PROBE_HEIGHT;
    const probeContext = probe.getContext('2d', { willReadFrequently: true });
    if (!probeContext) return null;
    probeContext.drawImage(canvas, 0, 0, PROBE_WIDTH, PROBE_HEIGHT);
    let pixels: Uint8ClampedArray;
    try {
        pixels = probeContext.getImageData(
            0,
            0,
            PROBE_WIDTH,
            PROBE_HEIGHT
        ).data;
    } catch {
        return 'tainted';
    }
    return {
        canvas,
        score: scoreChannelFrame(
            measureChannelFrame(pixels, PROBE_WIDTH, PROBE_HEIGHT)
        ),
    };
}

/**
 * `grabChannelFrame` for any source. The MPV canvas is read right after an
 * animation frame, when the frame pump has drawn (its callback was queued
 * first); a frame without a new picture reads black, so it tries a few
 * frames and keeps the first usable picture, or the best one it saw.
 */
export async function grabChannelFrameSource(
    source: ChannelFrameSource
): Promise<ChannelFrameCandidate | 'tainted' | null> {
    if (!source.drawnPerFrame) return grabChannelFrame(source);
    let best: ChannelFrameCandidate | null = null;
    for (let attempt = 0; attempt < MPV_FRAME_ATTEMPTS; attempt++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const candidate = grabChannelFrame(source);
        if (candidate === 'tainted') return candidate;
        if (!candidate) continue;
        if (candidate.score.usable) return candidate;
        if (!best || candidate.score.score > best.score.score) best = candidate;
    }
    return best;
}

export function encodeChannelFrame(
    canvas: HTMLCanvasElement
): Promise<Blob | null> {
    return new Promise((resolve) => {
        try {
            canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY);
        } catch {
            resolve(null);
        }
    });
}

/**
 * The first picture under `host` that is moving: a playing `<video>` of the
 * web players, or the canvas of Embedded MPV's frame-copy engine while the
 * session plays. Multiview companions (`app-second-stream`) are skipped: the
 * picture must belong to the channel the host plays.
 */
export function findPlayingSource(
    host: HTMLElement
): ChannelFrameSource | null {
    const primary = (element: Element) => !element.closest(COMPANION);
    for (const video of Array.from(host.querySelectorAll('video'))) {
        if (
            primary(video) &&
            !video.paused &&
            !video.ended &&
            video.readyState >= 2 &&
            video.videoWidth > 0
        ) {
            return {
                image: video,
                width: video.videoWidth,
                height: video.videoHeight,
                drawnPerFrame: false,
            };
        }
    }
    const canvas = Array.from(
        host.querySelectorAll<HTMLCanvasElement>(MPV_FRAME_CANVAS)
    ).find(primary);
    return canvas && canvas.width > 0 && canvas.height > 0
        ? {
              image: canvas,
              width: canvas.width,
              height: canvas.height,
              drawnPerFrame: true,
          }
        : null;
}
