import {
    DestroyRef,
    Injector,
    computed,
    effect,
    inject,
    runInInjectionContext,
    signal,
    untracked,
} from '@angular/core';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { SourceChoiceService } from './source-choice.service';
import { keepSourcesChecked } from './source-status-checks';

type CopyInSource = { readonly playlistId: string };

/** A failed source is asked again after this long, so that it can return. */
const FAILURE_RECHECK_MS = 15 * 60_000;
/** How often an open page looks for failures that have become that old. */
const FAILURE_AGE_POLL_MS = 5 * 60_000;

/**
 * Checks, in the background, the sources that a list of titles would open
 * now. A source found not to answer moves its titles to another copy, whose
 * source is checked next. Not every source of the library is asked: a title
 * can have a copy in each of them.
 *
 * Two more sources can join:
 * - one whose copies are passed over because of an old failure, or nothing
 *   on the page would ever ask it again;
 * - when nothing else answers, the last source that did. If it fails too,
 *   the connection is down rather than the sources
 *   (see `SourceChoiceService`).
 *
 * The checks run as long as the caller lives. Call it in an injection
 * context.
 */
export function keepChosenSourcesChecked(titles: {
    /** The copies the titles open now. */
    chosen: () => readonly CopyInSource[];
    /** Every copy that could be chosen. */
    candidates: () => readonly CopyInSource[];
}): void {
    const choice = inject(SourceChoiceService);
    const injector = inject(Injector);
    let control: string | null = null;
    /** Time alone changes no signal, and a page can stay open for hours. */
    const elapsed = signal(0);

    const wanted = computed<PlaylistMeta[]>(() => {
        const polls = elapsed();
        const sources = choice.sources();
        const ids = new Set(titles.chosen().map((match) => match.playlistId));
        const answers = [...ids].some(
            (id) => sources.get(id)?.status.reachability === 'ok'
        );
        let failed = false;
        for (const { playlistId } of titles.candidates()) {
            const status = sources.get(playlistId)?.status;
            failed ||= status?.reachability === 'bad';
            if (
                status?.reachability !== 'bad' &&
                status?.reachability !== 'expired'
            ) {
                continue;
            }
            if (Date.now() - (status.checkedAt ?? 0) > FAILURE_RECHECK_MS) {
                ids.add(playlistId);
            } else if (polls > 0) {
                // A source is asked when it joins the list. One that stays
                // chosen after a failure has to leave it to be asked again.
                ids.delete(playlistId);
            }
        }
        // The candidates count too: a failed source may have lost its titles.
        if (failed && !answers) {
            // Chosen once: offline, every source would take its turn.
            control ??= latestAnswering(sources);
        }
        if (control) {
            ids.add(control);
        }
        return [...ids]
            .map((id) => sources.get(id)?.playlist)
            .filter((playlist) => playlist !== undefined);
    });

    // Nothing to check, and nothing to set up for it, before the first match.
    const start = effect(() => {
        if (titles.candidates().length === 0) {
            return;
        }
        start.destroy();
        untracked(() =>
            runInInjectionContext(injector, () => {
                const timer = setInterval(
                    () => elapsed.update((n) => n + 1),
                    FAILURE_AGE_POLL_MS
                );
                inject(DestroyRef).onDestroy(() => clearInterval(timer));
                keepSourcesChecked(wanted);
            })
        );
    });
}

function latestAnswering(
    sources: SourceChoiceService['sources'] extends () => infer T ? T : never
): string | null {
    let latest: { id: string; checkedAt: number } | null = null;
    for (const [id, { status }] of sources) {
        const checkedAt = status.checkedAt ?? 0;
        if (
            status.reachability === 'ok' &&
            (!latest || checkedAt > latest.checkedAt)
        ) {
            latest = { id, checkedAt };
        }
    }
    return latest?.id ?? null;
}
