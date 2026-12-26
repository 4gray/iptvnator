import { computed, inject, signal } from '@angular/core';
import {
    keepChosenSourcesChecked,
    SourceChoiceService,
} from '@iptvnator/portal/shared/data-access';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    ExploreGraphService,
    type ExploreKnownTitle,
    type ExploreNode,
    indexKnownTitles,
    matchKnownTitles,
} from '@iptvnator/shared/tmdb-runtime';

interface MatchedTitles {
    readonly nodes: readonly ExploreNode[];
    readonly rows: readonly CatalogTitleMatch[];
    readonly known: readonly ExploreKnownTitle[];
}

const NOTHING: MatchedTitles = { nodes: [], rows: [], known: [] };

/**
 * Where the titles on the Explore map open: the copy whose source answers
 * goes first, and a title moves when a source's state changes (see
 * `SourceChoiceService`). The map says what the library holds, so a copy in
 * a source that does not answer still counts when it is the only one. Call
 * it in an injection context.
 */
export function createExploreAvailability() {
    const explore = inject(ExploreGraphService);
    const rankOf = inject(SourceChoiceService).rankOf({
        allowUnreachable: true,
    });
    const matched = signal(NOTHING);

    const availability = computed(() => {
        const { nodes, rows, known } = matched();
        return explore.availability(nodes, rows, known, rankOf);
    });
    keepChosenSourcesChecked({
        chosen: () => [...availability().values()],
        candidates: computed(() => {
            const { nodes, rows, known } = matched();
            const index = indexKnownTitles(known);
            const copies: { readonly playlistId: string }[] = [...rows];
            for (const node of nodes) {
                copies.push(...matchKnownTitles(node, index));
            }
            return copies;
        }),
    });

    return {
        availability,

        reset(): void {
            matched.set(NOTHING);
        },

        /** Adds `nodes` to the matched titles; false when no longer current. */
        async match(
            nodes: readonly ExploreNode[],
            known: readonly ExploreKnownTitle[],
            current: () => boolean
        ): Promise<boolean> {
            const rows = await explore.catalogRows(nodes);
            if (!current()) return false;
            matched.update((previous) => ({
                nodes: [...previous.nodes, ...nodes],
                rows: [...previous.rows, ...rows],
                known,
            }));
            return true;
        },
    };
}
