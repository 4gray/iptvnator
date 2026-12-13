import Hls from 'hls.js';

/** Kill switch: localStorage value `off` keeps hls.js loading while paused.
 *  Added in December 2026; remove it by 2027-03. */
export const HLS_PAUSED_LIVE_STOP_LOAD_KILL_SWITCH_KEY =
    'iptvnator.hlsPausedLiveStopLoad';

export const PAUSED_LIVE_STOP_LOAD_DELAY_MS = 30_000;

type PausableHls = Pick<Hls, 'on' | 'stopLoad' | 'startLoad'> & {
    readonly latestLevelDetails: { live: boolean } | null;
};

/**
 * hls.js keeps refreshing a live playlist and fetching segments while the
 * video is paused: about one request a second and 10–25 mW of CPU, for as
 * long as the pause lasts. A short pause keeps loading so it resumes where it
 * stopped; after `delayMs` loading stops. Play or a seek restarts it from the
 * paused position, and hls.js moves the playhead to the live edge when that
 * position has left the playlist window. Listeners go when hls.js detaches.
 */
export function stopHlsLoadWhileLivePaused(
    hls: PausableHls,
    video: HTMLMediaElement,
    delayMs = PAUSED_LIVE_STOP_LOAD_DELAY_MS,
    storage: Pick<Storage, 'getItem'> | undefined = safeLocalStorage()
): void {
    if (storage?.getItem(HLS_PAUSED_LIVE_STOP_LOAD_KILL_SWITCH_KEY) === 'off') {
        return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const cancel = () => {
        clearTimeout(timer);
        timer = undefined;
    };
    const onPause = () => {
        cancel();
        if (!hls.latestLevelDetails?.live) return;
        timer = setTimeout(() => {
            timer = undefined;
            if (!video.paused) return;
            hls.stopLoad();
            stopped = true;
        }, delayMs);
    };
    const resume = () => {
        cancel();
        if (!stopped) return;
        stopped = false;
        hls.startLoad(video.currentTime);
    };
    const release = () => {
        cancel();
        video.removeEventListener('pause', onPause);
        video.removeEventListener('play', resume);
        video.removeEventListener('seeking', resume);
    };
    video.addEventListener('pause', onPause);
    video.addEventListener('play', resume);
    video.addEventListener('seeking', resume);
    hls.on(Hls.Events.MEDIA_DETACHING, release);
    hls.on(Hls.Events.DESTROYING, release);
}

function safeLocalStorage(): Pick<Storage, 'getItem'> | undefined {
    try {
        return globalThis.localStorage;
    } catch {
        return undefined; // storage blocked: keep the default
    }
}
