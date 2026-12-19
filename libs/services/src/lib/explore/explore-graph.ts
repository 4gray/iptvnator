import { extractYear } from '@iptvnator/shared/interfaces';
import {
    tmdbPosterUrl,
    tmdbProfileUrl,
    type TmdbMovieDetails,
    type TmdbPersonDetails,
    type TmdbSearchResult,
    type TmdbTvDetails,
} from '@iptvnator/shared/tmdb';

/**
 * Explore (Settings → Labs): a one-hop map around one centre. The model is
 * deliberately small: titles and people from TMDB, each link labelled with
 * how it connects. Availability in the user's own sources is added later by
 * `ExploreGraphService`, so these builders stay pure.
 */
export type ExploreNodeKind = 'movie' | 'tv' | 'person';

export type ExploreRelation =
    'cast' | 'director' | 'creator' | 'similar' | 'acted-in' | 'directed';

export interface ExploreNode {
    /** `movie:603`, `tv:1399`, `person:287` */
    key: string;
    kind: ExploreNodeKind;
    tmdbId: number;
    title: string;
    originalTitle?: string;
    year: number | null;
    imageUrl: string | null;
    /** Character name, job or other short context for this link */
    detail?: string;
}

export interface ExploreLink {
    node: ExploreNode;
    relation: ExploreRelation;
}

export interface ExploreCentre extends ExploreNode {
    overview: string;
}

export interface ExploreGraph {
    centre: ExploreCentre;
    links: ExploreLink[];
}

export const EXPLORE_NODE_KINDS: readonly ExploreNodeKind[] = [
    'movie',
    'tv',
    'person',
];

export function exploreNodeKey(kind: ExploreNodeKind, tmdbId: number): string {
    return `${kind}:${tmdbId}`;
}

/** `movie:603` → kind and id; null for anything else. */
export function parseExploreNodeKey(
    value: string | null | undefined
): { kind: ExploreNodeKind; tmdbId: number } | null {
    const match = /^(movie|tv|person):(\d{1,10})$/.exec(value?.trim() ?? '');
    if (!match) return null;
    const tmdbId = Number(match[2]);
    return tmdbId > 0 ? { kind: match[1] as ExploreNodeKind, tmdbId } : null;
}

/**
 * Picks links for the ring so every kind of relation is represented before
 * any one of them fills it: people first (the reason to explore), then
 * similar titles, round-robin within the cap.
 */
export function balanceExploreLinks(
    groups: readonly (readonly ExploreLink[])[],
    limit: number
): ExploreLink[] {
    const seen = new Set<string>();
    const queues = groups.map((group) => [...group]);
    const picked: ExploreLink[] = [];
    while (picked.length < limit && queues.some((queue) => queue.length)) {
        for (const queue of queues) {
            let link = queue.shift();
            while (link && seen.has(link.node.key)) link = queue.shift();
            if (!link) continue;
            seen.add(link.node.key);
            picked.push(link);
            if (picked.length >= limit) break;
        }
    }
    return picked;
}

function personNode(
    person: { id?: number; name: string; profile_path?: string | null },
    detail?: string
): ExploreNode | null {
    if (!person.id || !person.name?.trim()) return null;
    return {
        key: exploreNodeKey('person', person.id),
        kind: 'person',
        tmdbId: person.id,
        title: person.name.trim(),
        year: null,
        imageUrl: tmdbProfileUrl(person.profile_path),
        ...(detail?.trim() ? { detail: detail.trim() } : {}),
    };
}

function titleNode(
    result: TmdbSearchResult & { media_type?: string },
    fallbackKind: 'movie' | 'tv',
    detail?: string
): ExploreNode | null {
    const kind =
        result.media_type === 'movie' || result.media_type === 'tv'
            ? result.media_type
            : fallbackKind;
    const title = (result.title ?? result.name ?? '').trim();
    if (!result.id || !title) return null;
    const originalTitle = result.original_title ?? result.original_name;
    return {
        key: exploreNodeKey(kind, result.id),
        kind,
        tmdbId: result.id,
        title,
        ...(originalTitle && originalTitle !== title ? { originalTitle } : {}),
        year: extractYear(result.release_date ?? result.first_air_date),
        imageUrl: tmdbPosterUrl(result.poster_path),
        ...(detail?.trim() ? { detail: detail.trim() } : {}),
    };
}

function links(
    nodes: readonly (ExploreNode | null)[],
    relation: ExploreRelation
): ExploreLink[] {
    return nodes
        .filter((node): node is ExploreNode => node !== null)
        .map((node) => ({ node, relation }));
}

export function buildMovieExploreGraph(
    details: TmdbMovieDetails,
    limit: number
): ExploreGraph {
    const cast = [...(details.credits?.cast ?? [])].sort(
        (a, b) => (a.order ?? 999) - (b.order ?? 999)
    );
    const directors = (details.credits?.crew ?? []).filter(
        (member) => member.job === 'Director'
    );
    const centre = titleNode(details as TmdbSearchResult, 'movie');
    return {
        centre: {
            ...(centre ?? fallbackCentre('movie', details.id)),
            overview: details.overview ?? '',
        },
        links: balanceExploreLinks(
            [
                links(
                    cast.map((member) => personNode(member, member.character)),
                    'cast'
                ),
                links(
                    directors.map((member) => personNode(member)),
                    'director'
                ),
                links(
                    (details.recommendations?.results ?? []).map((item) =>
                        titleNode(item, 'movie')
                    ),
                    'similar'
                ),
            ],
            limit
        ),
    };
}

export function buildTvExploreGraph(
    details: TmdbTvDetails,
    limit: number
): ExploreGraph {
    // Series-wide cast first; plain `credits` covers only the latest season.
    const aggregate = [...(details.aggregate_credits?.cast ?? [])]
        .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
        .map((member) =>
            personNode(member, member.roles?.[0]?.character ?? undefined)
        );
    const cast = aggregate.length
        ? aggregate
        : (details.credits?.cast ?? []).map((member) =>
              personNode(member, member.character)
          );
    const centre = titleNode(details as TmdbSearchResult, 'tv');
    return {
        centre: {
            ...(centre ?? fallbackCentre('tv', details.id)),
            overview: details.overview ?? '',
        },
        links: balanceExploreLinks(
            [
                links(cast, 'cast'),
                links(
                    (details.created_by ?? []).map((member) =>
                        personNode(member)
                    ),
                    'creator'
                ),
                links(
                    (details.recommendations?.results ?? []).map((item) =>
                        titleNode(item, 'tv')
                    ),
                    'similar'
                ),
            ],
            limit
        ),
    };
}

/**
 * A person's ring: their best-known titles (by vote count, so a cameo in a
 * blockbuster does not crowd out a lead role), acting and directing kept
 * as separate relations.
 */
export function buildPersonExploreGraph(
    person: TmdbPersonDetails,
    limit: number
): ExploreGraph {
    const byFame = <T extends { vote_count?: number; popularity?: number }>(
        items: readonly T[]
    ) =>
        [...items].sort(
            (a, b) =>
                (b.vote_count ?? 0) - (a.vote_count ?? 0) ||
                (b.popularity ?? 0) - (a.popularity ?? 0)
        );
    const credits = person.combined_credits;
    const acted = byFame(credits?.cast ?? []).map((credit) =>
        titleNode(credit as TmdbSearchResult, 'movie', credit.character)
    );
    const directed = byFame(
        (credits?.crew ?? []).filter(
            (credit) => credit.job === 'Director' || credit.job === 'Creator'
        )
    ).map((credit) => titleNode(credit as TmdbSearchResult, 'movie'));
    return {
        centre: {
            key: exploreNodeKey('person', person.id),
            kind: 'person',
            tmdbId: person.id,
            title: person.name?.trim() || '',
            year: null,
            imageUrl: tmdbProfileUrl(person.profile_path),
            overview: person.biography ?? '',
        },
        links: balanceExploreLinks(
            [links(acted, 'acted-in'), links(directed, 'directed')],
            limit
        ),
    };
}

function fallbackCentre(kind: 'movie' | 'tv', tmdbId: number): ExploreNode {
    return {
        key: exploreNodeKey(kind, tmdbId),
        kind,
        tmdbId,
        title: '',
        year: null,
        imageUrl: null,
    };
}

/** Search hits shown at once, best first. */
export const EXPLORE_SEARCH_LIMIT = 8;

/**
 * Explore's search results: titles and people merged by TMDB popularity,
 * with hits that start with the query ahead of the rest.
 */
export function buildExploreSearchResults(
    query: string,
    movies: readonly TmdbSearchResult[],
    series: readonly TmdbSearchResult[],
    people: readonly {
        id: number;
        name?: string;
        profile_path?: string | null;
        known_for_department?: string;
        popularity?: number;
    }[],
    limit = EXPLORE_SEARCH_LIMIT
): ExploreNode[] {
    const needle = query.trim().toLocaleLowerCase();
    const scored: { node: ExploreNode; score: number }[] = [];
    const add = (node: ExploreNode | null, popularity: number | undefined) => {
        if (!node || scored.some((entry) => entry.node.key === node.key))
            return;
        const starts = node.title.toLocaleLowerCase().startsWith(needle);
        scored.push({ node, score: (popularity ?? 0) + (starts ? 1000 : 0) });
    };
    for (const movie of movies)
        add(titleNode(movie, 'movie'), movie.popularity);
    for (const show of series) add(titleNode(show, 'tv'), show.popularity);
    for (const person of people) {
        add(
            personNode(
                { ...person, name: person.name ?? '' },
                person.known_for_department
            ),
            person.popularity
        );
    }
    return scored
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((entry) => entry.node);
}
