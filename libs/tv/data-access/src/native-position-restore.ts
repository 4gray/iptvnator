import { nativeSeekable, restoreTarget } from './native-player-source';

/** Owns bounded resume attempts; a media event must confirm a seek. */
export class NativePositionRestore {
    pending?: {
        target: number;
        deadline: number;
        lastAttempt: number;
        attempted: boolean;
        failed: boolean;
    };
    private timer?: ReturnType<typeof setInterval>;
    constructor(
        private video: HTMLVideoElement,
        private hasItem: () => boolean,
        private confirmed: () => boolean,
        private onConfirm: () => void,
        private onTimeout: () => void,
        private beforeSeek: () => void = () => undefined
    ) {}

    cancel() {
        clearInterval(this.timer);
        this.timer = undefined;
        this.pending = undefined;
    }
    start(target: number) {
        this.cancel();
        this.pending = {
            target,
            deadline: Date.now() + 30000,
            lastAttempt: -Infinity,
            attempted: false,
            failed: false,
        };
        this.timer = setInterval(() => this.tryRestore(), 250);
    }
    tryRestore(confirm = false) {
        const pending = this.pending;
        const v = this.video;
        if (!pending || pending.failed || !this.hasItem()) return;
        // A setter may be accepted before the native pipeline actually seeks.
        // Keep the old saved progress until a media event confirms the result.
        const target = restoreTarget(v, pending.target);
        if (
            confirm &&
            pending.attempted &&
            !v.seeking &&
            v.readyState >= 2 &&
            Math.abs(v.currentTime - target) <= Math.min(2, target / 4)
        ) {
            this.onConfirm();
            this.cancel();
            return;
        }
        if (Date.now() >= pending.deadline) {
            pending.failed = true;
            clearInterval(this.timer);
            this.onTimeout();
            return;
        }
        // webOS may report metadata long before it accepts a VOD seek.
        if (
            !this.confirmed() ||
            v.readyState < 2 ||
            v.seeking ||
            Date.now() - pending.lastAttempt < 750
        )
            return;
        if (!nativeSeekable(v, target)) return;
        pending.lastAttempt = Date.now();
        try {
            this.beforeSeek();
            v.currentTime = target;
            pending.attempted = true;
        } catch {
            // Readiness events and the bounded timer retry rejected early seeks.
        }
    }
}
