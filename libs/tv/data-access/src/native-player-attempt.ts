import { nativePlayErrorName } from './native-player-source';
import { tvLog } from './tv-log';

export async function attemptNativePlay(
    video: HTMLVideoElement,
    owns: () => boolean,
    confirmed: () => boolean,
    startup?: Promise<undefined>
) {
    const nativeAttempt = async () => {
        try {
            await video.play();
            return undefined;
        } catch (error) {
            return nativePlayErrorName(error);
        }
    };
    const attempt = () =>
        startup ? Promise.race([nativeAttempt(), startup]) : nativeAttempt();
    let reason = await attempt();
    if (!reason || !owns()) return undefined;
    // Older webOS may interrupt play during readiness; retry the same
    // loaded source once without changing the resume position.
    if (reason === 'AbortError') {
        const deadline = Date.now() + 6000;
        do {
            await new Promise<void>((resolve) => setTimeout(resolve, 250));
            if (!owns() || (confirmed() && !video.paused)) return undefined;
            if (video.error) break;
        } while (video.readyState < 2 && Date.now() < deadline);
        if (!video.error && video.readyState >= 2) {
            tvLog().info(
                'player',
                'Retrying interrupted native playback after media becomes ready.'
            );
            reason = await attempt();
        }
    }
    return reason;
}

/** A VOD play promise may hang without an error or playing event. */
export class NativeVodStart {
    private pending?: {
        timer: ReturnType<typeof setTimeout>;
        release: () => void;
    };
    end() {
        const start = this.pending;
        this.pending = undefined;
        if (start) {
            clearTimeout(start.timer);
            start.release();
        }
    }
    watch(owns: () => boolean, onTimeout: () => void) {
        return new Promise<undefined>((resolve) => {
            this.pending = {
                release: () => resolve(undefined),
                timer: setTimeout(() => {
                    if (!owns()) return this.end();
                    onTimeout();
                }, 25000),
            };
        });
    }
}
