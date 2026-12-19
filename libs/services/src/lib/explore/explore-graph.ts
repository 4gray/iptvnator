import { extractYear } from '@iptvnator/shared/interfaces';
import {
    mapPersonFilmography,
    tmdbPosterUrl,
    tmdbProfileUrl,
    type TmdbMovieDetails,
    type TmdbPersonCredit,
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
    /**
     * A person's whole filmography, newest first: the ring shows only the
     * best-known titles, the panel lists all of these.
     */
    filmography?: ExploreLink[];
}

/** Filmography rows listed (and matched) for one person. */
export const EXPLORE_FILMOGRAPHY_LIMIT = 60;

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

export function explorePersonNode(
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

export function exploreTitleNode(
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

/** TMDB TV genres of programmes people appear in as themselves. */
const APPEARANCE_GENRES = new Set([10763, 10764, 10767]); // News, Reality, Talk
const SELF_CHARACTER = /^(self|himself|herself|themselves)\b/i;

/** Guest spots on talk, news and reality shows, and "Self" roles. */
export function isExploreAppearanceCredit(credit: TmdbPersonCredit): boolean {
    return (
        SELF_CHARACTER.test(credit.character?.trim() ?? '') ||
        (credit.genre_ids ?? []).some((id) => APPEARANCE_GENRES.has(id))
    );
}

/**
 * A person without guest appearances: they are not part of their work, and
 * a talk show's EPG listing would otherwise read as one of their titles.
 */
function withoutAppearances(person: TmdbPersonDetails): TmdbPersonDetails {
    const credits = person.combined_credits;
    if (!credits) return person;
    return {
        ...person,
        combined_credits: {
            ...credits,
            cast: (credits.cast ?? []).filter(
                (credit) => !isExploreAppearanceCredit(credit)
            ),
        },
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
    const centre = exploreTitleNode(details as TmdbSearchResult, 'movie');
    return {
        centre: {
            ...(centre ?? fallbackCentre('movie', details.id)),
            overview: details.overview ?? '',
        },
        links: balanceExploreLinks(
            [
                links(
                    cast.map((member) =>
                        explorePersonNode(member, member.character)
                    ),
                    'cast'
                ),
                links(
                    directors.map((member) => explorePersonNode(member)),
                    'director'
                ),
                links(
                    (details.recommendations?.results ?? []).map((item) =>
                        exploreTitleNode(item, 'movie')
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
            explorePersonNode(member, member.roles?.[0]?.character ?? undefined)
        );
    const cast = aggregate.length
        ? aggregate
        : (details.credits?.cast ?? []).map((member) =>
              explorePersonNode(member, member.character)
          );
    const centre = exploreTitleNode(details as TmdbSearchResult, 'tv');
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
                        explorePersonNode(member)
                    ),
                    'creator'
                ),
                links(
                    (details.recommendations?.results ?? []).map((item) =>
                        exploreTitleNode(item, 'tv')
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
    details: TmdbPersonDetails,
    limit: number
): ExploreGraph {
    const person = withoutAppearances(details);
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
        exploreTitleNode(credit as TmdbSearchResult, 'movie', credit.character)
    );
    const directed = byFame(
        (credits?.crew ?? []).filter(
            (credit) => credit.job === 'Director' || credit.job === 'Creator'
        )
    ).map((credit) => exploreTitleNode(credit as TmdbSearchResult, 'movie'));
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
        filmography: mapPersonFilmography(
            person,
            EXPLORE_FILMOGRAPHY_LIMIT
        ).map((credit) => ({
            relation: credit.crewJob ? 'directed' : 'acted-in',
            node: {
                key: exploreNodeKey(credit.mediaType, credit.tmdbId),
                kind: credit.mediaType,
                tmdbId: credit.tmdbId,
                title: credit.title,
                ...(credit.originalTitle &&
                credit.originalTitle !== credit.title
                    ? { originalTitle: credit.originalTitle }
                    : {}),
                year: credit.year,
                imageUrl: credit.posterUrl,
                ...(credit.character ? { detail: credit.character } : {}),
            },
        })),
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
