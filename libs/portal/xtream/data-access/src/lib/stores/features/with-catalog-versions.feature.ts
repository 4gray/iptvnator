import { computed, type Signal } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    type,
    withMethods,
} from '@ngrx/signals';
import type { ContentType } from '../../xtream-state';
import {
    type CatalogVersionKey,
    catalogVersionKey,
    groupCatalogVersions,
} from './catalog-version-groups.util';
import { categoryVersionTag } from './catalog-version-tags.util';
import {
    CATALOG_INITIAL_WINDOW,
    type CatalogScrollState,
    type XtreamSelectionCategory,
    type XtreamSelectionItem,
} from './with-selection.models';

/** Versions behind one card, by the provider id of the row that is shown. */
export type CatalogVersions = ReadonlyMap<
    number,
    readonly XtreamSelectionItem[]
>;

/** A film in many languages is no placeholder name yet. */
const MAX_COPIES_ACROSS_LANGUAGES = 48;

const NO_VERSIONS: CatalogVersions = new Map();

/** The switch "Group versions" of the movie catalog (#2577). */
export function withCatalogVersions() {
    return signalStoreFeature(
        {
            state: type<{
                groupVersions: boolean;
                visibleCount: number;
                savedCatalogScrolls: CatalogScrollState[];
            }>(),
        },
        withMethods((store) => ({
            setGroupVersions(groupVersions: boolean): void {
                if (store.groupVersions() === groupVersions) return;
                patchState(store, {
                    groupVersions,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                    // Offsets of a list with another number of cards.
                    savedCatalogScrolls: [],
                });
            },
        }))
    );
}

/**
 * One card per film: of the versions a list holds, the first in its order
 * stays and stands for the others. Runs after search, rating and sort, so
 * every list keeps its own order and a film never vanishes from it.
 */
export function createCatalogVersionsState(
    refined: Signal<XtreamSelectionItem[]>,
    groupVersions: Signal<boolean>,
    contentType: Signal<ContentType>,
    categories: () => XtreamSelectionCategory[],
    /** One card for the copies in every language, not a card for each. */
    acrossLanguages: Signal<boolean>
) {
    const enabled = computed(() => groupVersions() && contentType() === 'vod');
    const categoryTags = computed(
        () =>
            new Map(
                categories().map((category) => [
                    Number(category.category_id ?? category.id),
                    categoryVersionTag(category.name ?? category.category_name),
                ])
            )
    );
    // Keys are the slow part and never change for a row: every further
    // search, sort or category change reuses them. New tags start afresh.
    const keyOf = computed(() => {
        const tags = categoryTags();
        const across = acrossLanguages();
        const keys = new WeakMap<XtreamSelectionItem, CatalogVersionKey>();
        return (item: XtreamSelectionItem): CatalogVersionKey => {
            let key = keys.get(item);
            if (!key) {
                key = catalogVersionKey(
                    String(item.title ?? item.name ?? ''),
                    item['poster_url'] ?? item['stream_icon'],
                    tags.get(Number(item.category_id)) ??
                        categoryVersionTag(null),
                    across
                );
                keys.set(item, key);
            }
            return key;
        };
    });
    const limit = () =>
        acrossLanguages() ? MAX_COPIES_ACROSS_LANGUAGES : undefined;
    const films = computed(() =>
        enabled() ? groupCatalogVersions(refined(), keyOf(), limit()) : null
    );

    const grouped = computed(() => toCards(films(), refined()));
    return {
        grouped,
        /** The same for rows read ahead of the list. */
        cardsOf: computed(
            () =>
                (rows: readonly XtreamSelectionItem[]): CatalogCards =>
                    toCards(
                        enabled()
                            ? groupCatalogVersions(rows, keyOf(), limit())
                            : null,
                        rows as XtreamSelectionItem[]
                    )
        ),
    };
}

export interface CatalogCards {
    readonly cards: XtreamSelectionItem[];
    readonly versions: CatalogVersions;
}

function toCards(
    films: XtreamSelectionItem[][] | null,
    rows: XtreamSelectionItem[]
): CatalogCards {
    if (!films) {
        return { cards: rows, versions: NO_VERSIONS };
    }
    const versions = new Map<number, XtreamSelectionItem[]>();
    const cards = films.map((film) => {
        if (film.length > 1) {
            versions.set(catalogItemId(film[0]), film);
        }
        return withEveryGenre(film);
    });
    return { cards, versions };
}

/** Providers fill the genre of some versions only; the bar reads the card. */
function withEveryGenre([first, ...others]: XtreamSelectionItem[]) {
    const genres = new Set<unknown>(
        [first['genre'], ...others.map((item) => item['genre'])].filter(Boolean)
    );
    return genres.size === 0 || (genres.size === 1 && first['genre'])
        ? first
        : { ...first, genre: [...genres].join(', ') };
}

export function catalogItemId(item: XtreamSelectionItem): number {
    return Number(item.xtream_id ?? item.stream_id);
}
