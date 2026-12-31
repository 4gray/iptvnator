import { computed, inject, type Signal } from '@angular/core';
import { keepChosenSourcesChecked } from '../source-choice-checks';
import { SourceChoiceService } from '../source-choice.service';
import {
    isVodSourceUnreachable,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';

/** The copy in use, a pinned one, playlists that answer, unchecked, failed. */
function order(source: VodSourceDescriptor): number {
    if (source.isActive) return 0;
    if (isVodSourceUnreachable(source)) return 4;
    if (source.isPinned) return 1;
    return source.playlistStatus?.reachability === 'ok' ||
        source.probe.status === 'ok'
        ? 2
        : 3;
}

/**
 * The copies as every list shows them: decorated with the current state of
 * their playlists, those that do not answer last. Playlists that hold an
 * alternative are checked while the page is open. Call it in an injection
 * context.
 */
export function createSourceAvailability(
    copies: Signal<VodSourceDescriptor[]>
): Signal<VodSourceDescriptor[]> {
    const choice = inject(SourceChoiceService);
    // One playlist has nothing to choose from, so nothing to ask it.
    const compared = computed(() =>
        new Set(copies().map((copy) => copy.playlistId)).size > 1
            ? copies()
            : []
    );
    keepChosenSourcesChecked({ chosen: compared, candidates: compared });

    return computed(() => {
        if (compared().length === 0) {
            return copies();
        }
        return copies()
            .map((copy) => ({
                ...copy,
                playlistStatus: choice.knownStatus(copy.playlistId),
            }))
            .sort((a, b) => order(a) - order(b));
    });
}
