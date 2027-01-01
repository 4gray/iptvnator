import Hls from 'hls.js';

/** Kill switch: localStorage value `off` keeps hls.js loading while paused.
 *  Added in December 2026; remove it by 2027-03. */
export const HLS_PAUSED_LIVE_STOP_LOAD_KILL_SWITCH_KEY =
    'iptvnator.hlsPausedLiveStopLoad';

const PAUSED_LIVE_STOP_LOAD_DELAY_MS = 30_000;

type PausableHls = Pick<Hls, 'on' | 'stopLoad' | 'startLoad'> & {
    readonly latestLevelDetails: { live: boolean } | null;
};

/**
 * hls.js keeps refreshing a live playlist and fetching segments while the
 * video is paused: about one request a second and 10–25 mW of CPU, for as
 * long as the pause lasts. A short pause keeps loading so it resumes where it
 * stopped; after `delayMs` loading stops. Play or a seek restarts it from the
 * paused position (a seek that leaves the video paused counts again), and hls.js moves the playhead to the live edge when that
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
    // Liveness is read when the timer fires: a pause can come before the
    // first playlist arrives.
    const arm = () => {
        cancel();
        timer = setTimeout(() => {
            timer = undefined;
            if (!video.paused) return;
            // No playlist yet (slow start, retries): check again later.
            if (!hls.latestLevelDetails) return arm();
            if (!hls.latestLevelDetails.live) return;
            hls.stopLoad();
            stopped = true;
        }, delayMs);
    };
    const restart = () => {
        if (!stopped) return;
        stopped = false;
        hls.startLoad(video.currentTime);
    };
    const onPlay = () => {
        cancel();
        restart();
    };
    // A seek while paused loads around the new position, then counts again.
    const onSeeking = () => {
        restart();
        if (video.paused) arm();
    };
    const release = () => {
        cancel();
        video.removeEventListener('pause', arm);
        video.removeEventListener('play', onPlay);
        video.removeEventListener('seeking', onSeeking);
    };
    video.addEventListener('pause', arm);
    video.addEventListener('play', onPlay);
    video.addEventListener('seeking', onSeeking);
    // Blocked autoplay rejects play() without a pause event: count from attach.
    if (video.paused) arm();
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
