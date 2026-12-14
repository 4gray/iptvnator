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

export interface ChannelFrameCandidate {
    readonly canvas: HTMLCanvasElement;
    readonly score: ChannelFrameScore;
}

/**
 * Copies the current picture of a playing `<video>` and rates it. Returns
 * `'tainted'` when the browser refuses to expose the pixels (a cross-origin
 * stream played without CORS): no later attempt on that video can succeed.
 */
export function grabChannelFrame(
    video: HTMLVideoElement
): ChannelFrameCandidate | 'tainted' | null {
    const { videoWidth, videoHeight } = video;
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
    context.drawImage(video, 0, 0, width, height);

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

/** The first `<video>` under `host` that is showing moving pictures. */
export function findPlayingVideo(host: HTMLElement): HTMLVideoElement | null {
    for (const video of Array.from(host.querySelectorAll('video'))) {
        if (
            !video.paused &&
            !video.ended &&
            video.readyState >= 2 &&
            video.videoWidth > 0
        ) {
            return video;
        }
    }
    return null;
}
