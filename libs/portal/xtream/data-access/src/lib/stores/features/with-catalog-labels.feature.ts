import { computed, type Signal } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    type,
    withMethods,
} from '@ngrx/signals';
import {
    buildCatalogLabelFacets,
    type CatalogLabelFacets,
    type CatalogLabelFilter,
    type CatalogLabels,
    type CatalogQuality,
    createCatalogLabelReader,
    labelLanguages,
    LANGUAGE_NOT_STATED,
    matchesCatalogLabels,
} from '@iptvnator/portal/shared/util';
import {
    catalogItemId,
    type CatalogCards,
} from './with-catalog-versions.feature';
import {
    CATALOG_INITIAL_WINDOW,
    type ParentSelectionStoreLike,
    type SelectionState,
    type XtreamSelectionItem,
} from './with-selection.models';

const NO_FACETS: CatalogLabelFacets = {
    languages: [],
    notStated: 0,
    qualities: [],
};

/** The lab "Language and quality labels" of the movie and series catalog. */
export function withCatalogLabels() {
    return signalStoreFeature(
        { state: type<SelectionState>() },
        withMethods((store) => ({
            /** The viewer's languages, or null to switch the labels off. */
            setCatalogLabels(languages: readonly string[] | null): void {
                const current = store.catalogLabels();
                if (
                    current?.languages.join() === languages?.join() &&
                    (current === null) === (languages === null)
                ) {
                    return;
                }
                patchState(store, {
                    catalogLabels: languages && { languages },
                    ...(languages
                        ? {}
                        : { languageFilter: null, qualityFilter: null }),
                    visibleCount: CATALOG_INITIAL_WINDOW,
                    // Offsets of a list with other cards.
                    savedCatalogScrolls: [],
                });
            },
            setLanguageFilter(languageFilter: string | null): void {
                if (store.languageFilter() === languageFilter) return;
                patchState(store, {
                    languageFilter,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },
            setQualityFilter(qualityFilter: CatalogQuality | null): void {
                if (store.qualityFilter() === qualityFilter) return;
                patchState(store, {
                    qualityFilter,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },
        }))
    );
}

/**
 * Labels of the cards, the counts behind the chips and the list narrowed by
 * them. Nothing is stored: the titles in memory are read when a list shows.
 *
 * With the lab off every signal passes the cards through untouched.
 */
export function createCatalogLabelsState(
    source: Signal<CatalogCards>,
    store: {
        catalogLabels: SelectionStateSignal<'catalogLabels'>;
        languageFilter: SelectionStateSignal<'languageFilter'>;
        qualityFilter: SelectionStateSignal<'qualityFilter'>;
        selectedContentType: SelectionStateSignal<'selectedContentType'>;
    }
) {
    const parent = store as ParentSelectionStoreLike;
    const enabled = computed(
        () =>
            store.catalogLabels() !== null &&
            store.selectedContentType() !== 'live'
    );
    // A row's labels depend on what the whole source taught the reader, so
    // the cache lives as long as the reader does.
    const read = computed(() => {
        const vod = store.selectedContentType() === 'vod';
        const rows = (vod ? parent.vodStreams : parent.serialStreams)?.() ?? [];
        const categories =
            (vod ? parent.vodCategories : parent.serialCategories)?.() ?? [];
        const reader = createCatalogLabelReader(
            new Map(
                categories.map((category) => [
                    Number(category.category_id ?? category.id),
                    String(category.name ?? category.category_name ?? ''),
                ])
            ),
            rows.length
                ? rows.map((row) => ({
                      title: titleOf(row),
                      categoryId: Number(row.category_id),
                  }))
                : null
        );
        const known = new WeakMap<XtreamSelectionItem, CatalogLabels>();
        return (row: XtreamSelectionItem): CatalogLabels => {
            let labels = known.get(row);
            if (!labels) {
                labels = reader.read(titleOf(row), Number(row.category_id));
                known.set(row, labels);
            }
            return labels;
        };
    });

    /** The copy in the viewer's language stands for the film. */
    const arrange = computed(() => (grouped: CatalogCards): CatalogCards => {
        const languages = store.catalogLabels()?.languages ?? [];
        if (!enabled() || !languages.length || !grouped.versions.size) {
            return grouped;
        }
        const rank = (row: XtreamSelectionItem) => {
            const ranks = labelLanguages(read()(row))
                .map((language) => languages.indexOf(language))
                .filter((index) => index >= 0);
            return ranks.length ? Math.min(...ranks) : languages.length;
        };
        return pickCopies(grouped, (copies) => {
            const ranks = copies.map(rank);
            const best = ranks.indexOf(Math.min(...ranks));
            return best > 0
                ? [copies[best], ...copies.filter((_, i) => i !== best)]
                : copies;
        });
    });
    const arranged = computed(() => arrange()(source()));

    const labelled = computed(() => {
        const { cards, versions } = arranged();
        return cards.map((card) =>
            (versions.get(catalogItemId(card)) ?? [card]).map(read())
        );
    });
    const allFacets = computed(() =>
        enabled() ? buildCatalogLabelFacets(labelled()) : NO_FACETS
    );
    // Like a genre: a list that does not have the language shows every item.
    const language = computed(() => {
        const chosen = store.languageFilter();
        const { languages, notStated } = allFacets();
        const present =
            chosen === LANGUAGE_NOT_STATED
                ? notStated > 0
                : languages.some(({ key }) => key === chosen);
        return present ? chosen : null;
    });
    const facets = computed((): CatalogLabelFacets => {
        const chosen = language();
        if (chosen === null) return allFacets();
        const filter = { language: chosen, quality: null };
        const { qualities } = buildCatalogLabelFacets(
            labelled()
                .map((copies) =>
                    copies.filter((copy) => matchesCatalogLabels(copy, filter))
                )
                .filter((copies) => copies.length > 0)
        );
        return { ...allFacets(), qualities };
    });
    const quality = computed(() => {
        const chosen = store.qualityFilter();
        return facets().qualities.some(({ key }) => key === chosen)
            ? chosen
            : null;
    });

    const narrowed = computed((): CatalogCards => {
        const filter: CatalogLabelFilter = {
            language: language(),
            quality: quality(),
        };
        if (filter.language === null && filter.quality === null) {
            return arranged();
        }
        return pickCopies(arranged(), (copies) =>
            copies.filter((copy) => matchesCatalogLabels(read()(copy), filter))
        );
    });
    /** Every copy of a film, also those the filter leaves out. */
    const copiesOf = computed(() => {
        const copies = new Map<number, readonly XtreamSelectionItem[]>();
        arranged().versions.forEach((film) =>
            film.forEach((row) => copies.set(catalogItemId(row), film))
        );
        return copies;
    });

    return {
        cards: computed(() => narrowed().cards),
        versions: computed(() => narrowed().versions),
        arrange,
        facets,
        language,
        quality,
        labelsOf: computed(
            () =>
                (
                    card: XtreamSelectionItem,
                    versions?: CatalogCards['versions']
                ): readonly CatalogLabels[] => {
                    if (!enabled()) return [];
                    const id = catalogItemId(card);
                    const others =
                        versions?.get(id) ?? copiesOf().get(id) ?? [];
                    return [
                        read()(
                            others.find((o) => catalogItemId(o) === id) ?? card
                        ),
                        ...others
                            .filter((other) => catalogItemId(other) !== id)
                            .map(read()),
                    ];
                }
        ),
    };
}

type SelectionStateSignal<Key extends keyof SelectionState> = Signal<
    SelectionState[Key]
>;

function titleOf(row: XtreamSelectionItem): string {
    return String(row.title ?? row.name ?? '');
}

/**
 * Cards after `pick` reordered or dropped the copies behind them; a film
 * without copies left disappears. The genre stays the one of the whole film.
 */
function pickCopies(
    { cards, versions }: CatalogCards,
    pick: (
        copies: readonly XtreamSelectionItem[]
    ) => readonly XtreamSelectionItem[]
): CatalogCards {
    const left = new Map<number, readonly XtreamSelectionItem[]>();
    const picked: XtreamSelectionItem[] = [];
    for (const card of cards) {
        const id = catalogItemId(card);
        const copies = versions.get(id) ?? [card];
        const [first, ...others] = pick(copies);
        if (!first) continue;
        if (others.length) left.set(catalogItemId(first), [first, ...others]);
        picked.push(
            catalogItemId(first) === id
                ? card
                : card['genre'] === first['genre']
                  ? first
                  : { ...first, genre: card['genre'] }
        );
    }
    return { cards: picked, versions: left };
}
