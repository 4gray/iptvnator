import {
    type Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    type CatalogTitleLookup,
    CatalogTitleMatchService,
    groupTitleMatchesByKey,
    pickTitleMatch,
} from '@iptvnator/services/catalog-title-match';
import {
    type CatalogTitleMatch,
    type SourceStatus,
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
} from '@iptvnator/shared/interfaces';
import { keepChosenSourcesChecked } from './source-choice-checks';
import { SourceChoiceService } from './source-choice.service';

/** A source that also holds the title, with the copy it would open. */
export interface TitleInSource {
    readonly match: CatalogTitleMatch;
    readonly status: SourceStatus;
}

/** A handful is a choice; the sources left out answer no better. */
const SHOWN_SOURCES = 4;

/** "Blade Runner 2049": a year still to come is a name, not a release tag. */
function isReleaseYear(year: number): boolean {
    return year <= new Date().getFullYear() + 1;
}

/** What to look for when all that is known is a provider's catalog row. */
export function catalogRowLookup(
    type: CatalogTitleLookup['type'],
    row: {
        title: string;
        release_year?: number | null;
        original_title?: string | null;
    }
): CatalogTitleLookup {
    const { base, trailingYear } = normalizeTitleKeys(row.title);
    // The recorded year settles whether a number that ends the title is a
    // release tag ("Night Ferry 2024") or its name ("Wonder Woman 1984",
    // released in 2020). Without one, a past year is taken as a tag.
    const tagged =
        trailingYear !== null &&
        isReleaseYear(trailingYear) &&
        titleYearsCompatible(row.release_year, trailingYear);
    const tagYear = releaseTagYear(row.title);
    return {
        type,
        // A year in the query is taken as part of the name ("Blade Runner
        // 2049"), so a release tag needs the title without it as well.
        titles: [
            row.title,
            ...(tagged ? [base] : []),
            ...(row.original_title ? [row.original_title] : []),
        ],
        year:
            row.release_year ??
            (tagYear !== null && isReleaseYear(tagYear) ? tagYear : null),
    };
}

/**
 * The user's other sources that hold a title, one copy each, those that
 * answer first (see `SourceChoiceService`). For a page whose own source
 * failed. Electron only: the browser build has no catalog to search.
 *
 * Registers effects, so call it in an injection context.
 */
export function createTitleInOtherSources(options: {
    readonly lookup: () => CatalogTitleLookup | null;
    readonly excludePlaylistId: () => string | null | undefined;
}): Signal<readonly TitleInSource[]> {
    const titleMatch = inject(CatalogTitleMatchService);
    const choice = inject(SourceChoiceService);
    const rankOf = choice.rankOf();
    const matched = signal<readonly CatalogTitleMatch[]>([]);
    let request = 0;

    effect(() => {
        const lookup = options.lookup();
        untracked(() => {
            const current = ++request;
            matched.set([]);
            if (!lookup) {
                return;
            }
            void titleMatch
                .matchTitles([...lookup.titles], { includeStalker: true })
                .then((matches) => {
                    if (current === request) {
                        matched.set(matches);
                    }
                });
        });
    });

    /** One copy per source; the parental lock is applied on every read. */
    const copies = computed(() => {
        const lookup = options.lookup();
        const excluded = options.excludePlaylistId();
        const bySource = new Map<string, CatalogTitleMatch[]>();
        for (const match of titleMatch.visibleMatches(matched())) {
            // A row whose title goes on with such a year is another film.
            const sameName =
                match.trailingYear === null ||
                isReleaseYear(match.trailingYear);
            if (match.playlistId !== excluded && sameName) {
                const rows = bySource.get(match.playlistId) ?? [];
                bySource.set(match.playlistId, [...rows, match]);
            }
        }
        return [...bySource.values()]
            .map(
                (rows) =>
                    lookup &&
                    pickTitleMatch(lookup, groupTitleMatchesByKey(rows))
            )
            .filter((match) => !!match);
    });

    const shown = computed<readonly TitleInSource[]>(() =>
        copies()
            .map((match) => ({ match, rank: rankOf(match) }))
            .filter(({ rank }) => rank !== null)
            .sort(
                (a, b) =>
                    (a.rank?.group ?? 0) - (b.rank?.group ?? 0) ||
                    (a.rank?.order ?? 0) - (b.rank?.order ?? 0)
            )
            .slice(0, SHOWN_SOURCES)
            .map(({ match }) => ({
                match,
                status: choice.sources().get(match.playlistId)?.status ?? {
                    reachability: 'unknown',
                },
            }))
    );
    keepChosenSourcesChecked({
        chosen: () => shown().map(({ match }) => match),
        candidates: copies,
    });
    return shown;
}
