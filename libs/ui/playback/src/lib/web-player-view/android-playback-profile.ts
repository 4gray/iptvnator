import { signal, type DestroyRef } from '@angular/core';
import { activePersonalScope } from '@iptvnator/services/profiles';
import {
    stopAndroidNativePlayback,
    type AndroidPlaybackWindow,
} from './android-native-playback-request';
import type { AndroidPlaybackSession } from './android-native-playback-result';

/** Profile ownership and checkpoint compatibility for native Android handoffs. */
export class AndroidPlaybackProfile {
    readonly scope = signal(activePersonalScope());
    readonly scopedCheckpoints;
    postedId?: string;
    constructor(
        private readonly window: AndroidPlaybackWindow | null,
        destroy: DestroyRef,
        retire: () => void
    ) {
        this.scopedCheckpoints = signal(
            window?.iptvnatorAndroidScopedCheckpoints === true
        );
        if (!window?.TvShell?.postMessage) return;
        const switched = () => {
            this.scope.set(activePersonalScope());
            retire();
        };
        window.addEventListener('iptvnator-profile-switched', switched);
        destroy.onDestroy(() =>
            window.removeEventListener('iptvnator-profile-switched', switched)
        );
    }
    availability(): void {
        this.scopedCheckpoints.set(
            this.window?.iptvnatorAndroidScopedCheckpoints === true
        );
    }
    canOpen(): boolean {
        return this.scope() === 'shared' || this.scopedCheckpoints();
    }
    stop(session: AndroidPlaybackSession | null): void {
        if (session?.pending && session.refresh !== 'web')
            stopAndroidNativePlayback(
                this.window,
                session.id,
                this.postedId === session.id &&
                    session.personalScope !== activePersonalScope()
            );
        this.postedId = undefined;
    }
}
