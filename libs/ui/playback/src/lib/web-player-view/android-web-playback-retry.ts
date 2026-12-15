import { signal, untracked } from '@angular/core';
import type { FreshLivePlaybackResolver } from './android-native-playback-request';
import {
    ownsAndroidPlayback,
    type AndroidPlaybackOwner,
} from './android-native-playback-result';

export class AndroidWebPlaybackRetry {
    private readonly pending = signal<{
        owner: AndroidPlaybackOwner;
        resolver: FreshLivePlaybackResolver;
        run: () => void;
    } | null>(null);

    queue(
        owner: AndroidPlaybackOwner,
        resolver: FreshLivePlaybackResolver,
        run: () => void
    ): void {
        this.pending.set({ owner, resolver, run });
    }

    flush(
        currentOwner: () => AndroidPlaybackOwner,
        currentResolver: () => FreshLivePlaybackResolver | null | undefined
    ): void {
        const retry = this.pending();
        if (!retry) return;
        if (
            !ownsAndroidPlayback(retry.owner, currentOwner()) ||
            currentResolver() !== retry.resolver
        ) {
            this.clear();
        } else if (retry.resolver.available()) {
            this.clear();
            untracked(retry.run);
        }
    }

    clear(): void {
        this.pending.set(null);
    }
}
