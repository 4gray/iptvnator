import type { LivePlaybackVariant } from '@iptvnator/tv/util';

/** The stream's file type from its path, never the address itself. */
export function mediaType(url: string) {
    try {
        return (
            /\.([a-z0-9]{2,5})$/i
                .exec(new URL(url).pathname)?.[1]
                .toLowerCase() ?? 'no file type'
        );
    } catch {
        return 'unreadable address';
    }
}
/** Report a known media error name, never a provider-controlled error string. */
export function nativePlayErrorName(error: unknown) {
    const name = (error as { name?: unknown } | null)?.name;
    switch (name) {
        case 'AbortError':
        case 'NotAllowedError':
        case 'NotSupportedError':
        case 'SecurityError':
        case 'InvalidStateError':
        case 'NetworkError':
            return name;
        default:
            return 'MediaError';
    }
}
export function setNativeSource(
    video: HTMLVideoElement,
    url: string,
    onError: () => void
) {
    let hls = false;
    try {
        hls = /\.m3u8$/i.test(new URL(url).pathname);
    } catch {
        // Keep the native URL handling for sources without a known format.
    }
    if (!hls) {
        video.src = url;
        return;
    }
    // webOS 5 needs explicit HLS transport selection. Keep the standard
    // <source> path on Tizen too; native Samsung playback needs device acceptance.
    const source = video.ownerDocument.createElement('source');
    source.src = url;
    source.type = 'application/vnd.apple.mpegurl';
    source.addEventListener('error', () => {
        // A rejected <source> need not emit an error on <video>.
        if (source.parentNode === video) onError();
    });
    video.appendChild(source);
}
export function clearNativeSource(video: HTMLVideoElement) {
    video.removeAttribute('src');
    video.querySelectorAll('source').forEach((source) => source.remove());
}

/** Own only the alternatives explicitly resolved for the current live item. */
export class LiveFormatSwitch {
    private variants: LivePlaybackVariant[] = [];
    private tried = false;
    switching = false;
    reset(variants: LivePlaybackVariant[] = []) {
        this.variants = variants;
        this.tried = false;
        this.switching = false;
    }
    choices(current?: string) {
        return this.variants.map(({ format, url }) => ({
            format,
            selected: url === current,
        }));
    }
    select(format: LivePlaybackVariant['format'], current?: string) {
        if (this.switching) return undefined;
        const variant = this.variants.find(
            (v) => v.format === format && v.url !== current
        );
        if (variant) {
            this.tried = true;
            this.switching = true;
        }
        return variant;
    }
    alternative(current?: string) {
        return !this.tried && !this.switching
            ? this.variants.find((v) => v.url !== current)
            : undefined;
    }
    finish() {
        this.switching = false;
    }
}

export function nativeSourceMatches(video: HTMLVideoElement) {
    const source = video.getAttribute('src')
        ? video.src
        : video.querySelector('source')?.src;
    return !!source && video.currentSrc === source;
}
export function nativeSourcePlaying(video: HTMLVideoElement) {
    return (
        nativeSourceMatches(video) &&
        video.readyState >= 2 &&
        !video.paused &&
        !video.ended
    );
}
export function restoreTarget(video: HTMLVideoElement, target: number) {
    return Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(target, Math.max(0, video.duration - 1))
        : target;
}
export function nativeSeekable(video: HTMLVideoElement, target: number) {
    for (let i = 0; i < video.seekable.length; i++)
        if (
            video.seekable.start(i) <= target &&
            video.seekable.end(i) >= target
        )
            return true;
    return (
        !video.seekable.length &&
        video.readyState >= 3 &&
        Number.isFinite(video.duration) &&
        video.duration > 0
    );
}
export function nativeStartupFailure(reason: string, resuming: boolean) {
    return resuming
        ? 'Playback could not resume.'
        : `Playback did not start (${reason}). Press Play to retry. This stream may need unsupported media headers or codecs.`;
}
