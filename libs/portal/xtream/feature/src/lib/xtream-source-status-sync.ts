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
import type { SourceStatus } from '@iptvnator/shared/interfaces';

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
        const account = store.portalStatus();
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
            if (!agrees(source.status, account)) {
                injector.get(SourceStatusService).recheck(source.playlist);
            }
        });
    });
}

/** Whether the listed status already says what the account check found. */
function agrees(
    { reachability, reason }: SourceStatus,
    account: PortalStatusType
): boolean {
    const failing = reachability === 'bad' || reachability === 'expired';
    switch (account) {
        case 'active':
            return !failing;
        // An account that cannot play excludes its source, silence does not.
        case 'expired':
            return reachability === 'expired';
        case 'inactive':
            return (
                reachability === 'bad' &&
                (reason === 'disabled' || reason === 'auth')
            );
        default:
            return failing;
    }
}
