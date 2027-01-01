import { Injectable, signal } from '@angular/core';

export const VIDEO_FIT_MODES = ['original', 'crop', 'stretch'] as const;
export type VideoFitMode = (typeof VIDEO_FIT_MODES)[number];

const key = 'playerVideoFit';

function readMode(): VideoFitMode {
    try {
        const value = globalThis.localStorage?.getItem(key);
        if (value === 'crop' || value === 'stretch') return value;
    } catch {
        // Storage can be blocked even when reading the localStorage property.
    }
    return 'original';
}

/** Device preference for the main player. Only a user selection writes it. */
@Injectable({ providedIn: 'root' })
export class PlayerVideoFitStore {
    private readonly current = signal(readMode());
    readonly mode = this.current.asReadonly();

    select(mode: VideoFitMode): void {
        this.current.set(mode);
        try {
            if (mode === 'original') globalThis.localStorage?.removeItem(key);
            else globalThis.localStorage?.setItem(key, mode);
        } catch {
            // Keep the choice in memory for the rest of this app session.
        }
    }
}
