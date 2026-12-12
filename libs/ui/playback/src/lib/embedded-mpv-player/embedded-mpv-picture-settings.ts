import type { PlayerPictureAdjustments } from '@iptvnator/shared/interfaces';
import type { PlayerPictureStore } from '@iptvnator/services/player-picture';

export interface EmbeddedMpvPictureTarget {
    setPictureAdjustments(values: PlayerPictureAdjustments): Promise<void>;
}

/**
 * Applies the app-wide picture adjustments to the active Embedded MPV
 * session. The values themselves live in {@link PlayerPictureStore}; a new
 * session already receives them as session options (no unadjusted first
 * frame), gets the current values once more when it appears, and this class
 * keeps the running session in step with live slider changes.
 *
 * Slider drags produce many values per second. Only one IPC call is in
 * flight at a time; values arriving meanwhile collapse into the latest one,
 * which is sent when the call settles.
 */
export class EmbeddedMpvPictureSettings {
    private sessionId: string | null = null;
    private applied: PlayerPictureAdjustments | null = null;
    private inFlight = false;
    private pending: PlayerPictureAdjustments | null = null;

    constructor(
        private readonly target: EmbeddedMpvPictureTarget,
        private readonly store: Pick<PlayerPictureStore, 'values'>
    ) {}

    /**
     * Called from an effect with the active session id, the live values and
     * whether the engine supports picture adjustments.
     */
    sync(
        sessionId: string | null,
        values: PlayerPictureAdjustments,
        supported: boolean
    ): void {
        if (sessionId !== this.sessionId) {
            this.sessionId = sessionId;
            this.pending = null;
            // Always send once: the values passed at creation were read
            // before the session existed and may be stale by now (a reset
            // from another multiview tile while this one was starting).
            this.applied = null;
        }
        if (!sessionId || !supported || sameValues(this.applied, values)) {
            return;
        }
        this.send(values);
    }

    private send(values: PlayerPictureAdjustments): void {
        if (this.inFlight) {
            this.pending = values;
            return;
        }
        this.inFlight = true;
        const sessionId = this.sessionId;
        void this.target
            .setPictureAdjustments(values)
            .catch(() => undefined)
            .then(() => {
                this.inFlight = false;
                if (sessionId === this.sessionId) {
                    this.applied = values;
                }
                const next = this.pending ?? this.store.values();
                this.pending = null;
                if (this.sessionId && !sameValues(this.applied, next)) {
                    this.send(next);
                }
            });
    }
}

function sameValues(
    a: PlayerPictureAdjustments | null,
    b: PlayerPictureAdjustments
): boolean {
    return (
        a !== null &&
        a.brightness === b.brightness &&
        a.contrast === b.contrast &&
        a.saturation === b.saturation &&
        a.gamma === b.gamma &&
        a.hue === b.hue
    );
}
