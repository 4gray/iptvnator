import { computed, inject, signal } from '@angular/core';
import {
    keepChosenSourcesChecked,
    SourceChoiceService,
} from '@iptvnator/portal/shared/data-access';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    type ExploreGraph,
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

interface ShownGraph {
    readonly graph: ExploreGraph;
    /** "Only titles I have": how many links stay; null shows them all. */
    readonly ownedLinks: number | null;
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

    const shown = signal<ShownGraph | null>(null);
    /**
     * The map's graph. "Only titles I have" applies once the titles are
     * matched, and again when a source's state brings one in or out.
     */
    const graph = computed<ExploreGraph | null>(
        () => {
            const current = shown();
            if (!current || current.ownedLinks === null) {
                return current?.graph ?? null;
            }
            const links =
                matched() === NOTHING
                    ? current.graph.links
                    : current.graph.links.filter(
                          ({ node }) =>
                              node.kind === 'person' ||
                              availability().has(node.key)
                      );
            return {
                ...current.graph,
                links: links.slice(0, current.ownedLinks),
            };
        },
        { equal: isSameGraph }
    );

    return {
        availability,
        graph,

        show(next: ExploreGraph | null, ownedLinks: number | null = null) {
            shown.set(next && { graph: next, ownedLinks });
        },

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

/** A status change that moves no link must not lay the map out again. */
function isSameGraph(a: ExploreGraph | null, b: ExploreGraph | null): boolean {
    return (
        a === b ||
        (!!a &&
            !!b &&
            a.centre === b.centre &&
            a.links.length === b.links.length &&
            a.links.every((link, index) => link === b.links[index]))
    );
}
