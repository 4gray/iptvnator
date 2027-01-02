import { computed, effect, Injectable, signal } from '@angular/core';

export interface SourcePlaybackStatus {
    readonly playlistId: string;
    readonly result: 'started' | 'failed';
}

/** Only mounted players contribute. This never feeds account health or history. */
@Injectable({ providedIn: 'root' })
export class SourcePlaybackStatusService {
    private readonly reports = signal<readonly SourcePlaybackStatus[]>([]);

    statusOf(playlistId: string) {
        return this.reports().find((report) => report.playlistId === playlistId)
            ?.result;
    }

    /** Bind to the calling player's lifetime, ignoring position-only updates. */
    track(read: () => SourcePlaybackStatus | null): void {
        const current = computed(read, {
            equal: (a, b) =>
                a?.playlistId === b?.playlistId && a?.result === b?.result,
        });
        effect((onCleanup) => {
            const report = current();
            if (!report) return;
            this.reports.update((reports) => [report, ...reports]);
            onCleanup(() =>
                this.reports.update((reports) =>
                    reports.filter((item) => item !== report)
                )
            );
        });
    }
}
