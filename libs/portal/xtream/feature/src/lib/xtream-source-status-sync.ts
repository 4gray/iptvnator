import {
    effect,
    inject,
    Injector,
    type Signal,
    untracked,
} from '@angular/core';
import {
    SourceChoiceService,
    SourceStatusService,
} from '@iptvnator/portal/shared/data-access';
import type { PortalStatusType } from '@iptvnator/portal/xtream/data-access';

/**
 * Opening a source checks its account, and the user sees the answer. The
 * status every list of sources shows (and by which titles choose a source)
 * has its own check with the evidence that needs. When the two disagree, the
 * source is asked once: one that has just failed must not stay "Available"
 * elsewhere, and one that came back must not stay "Not responding".
 *
 * An active account of a source nothing is known about asks for nothing.
 * Call it in an injection context.
 */
export function keepSourceStatusInStep(store: {
    readonly playlistId: Signal<string | null>;
    readonly portalStatus: Signal<PortalStatusType>;
    readonly isPortalStatusKnown: Signal<boolean>;
}): void {
    const injector = inject(Injector);
    effect(() => {
        const playlistId = store.playlistId();
        const answers = store.portalStatus() === 'active';
        if (!playlistId || !store.isPortalStatusKnown()) {
            return;
        }
        untracked(() => {
            const source = injector
                .get(SourceChoiceService)
                .sources()
                .get(playlistId);
            if (!source) {
                return;
            }
            const { reachability } = source.status;
            const failing =
                reachability === 'bad' || reachability === 'expired';
            if (answers ? failing : !failing) {
                injector.get(SourceStatusService).recheck(source.playlist);
            }
        });
    });
}
