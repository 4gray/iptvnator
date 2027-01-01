import { tmdbPosterUrl, tmdbProfileUrl } from './tmdb-config';
import { extractYear, normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import { TmdbPersonDetails } from './tmdb.types';

/**
 * View-friendly projection of a TMDB person + combined filmography, shared
 * by the portal actor pages.
 */

export interface ActorProfile {
    tmdbId: number;
    name: string;
    biography: string;
    birthday: string | null;
    deathday: string | null;
    placeOfBirth: string | null;
    photoUrl: string | null;
}

export type ActorCrewJob = 'Director' | 'Creator';

export interface ActorFilmographyCredit {
    tmdbId: number;
    mediaType: 'movie' | 'tv';
    title: string;
    originalTitle?: string;
    /**
     * The title in other TMDB languages (see
     * {@link filmographyTitleLanguages}), only for catalog matching: a
     * provider names files in its own language, not the app's.
     */
    translatedTitles?: string[];
    year: number | null;
    posterUrl: string | null;
    /** Character name for acting credits, null for crew-only credits */
    character: string | null;
    /**
     * Crew role for directing-only credits — kept separate from
     * `character` so the UI can render it through translated labels
     * instead of TMDB's raw English job string.
     */
    crewJob: ActorCrewJob | null;
}

const MAX_FILMOGRAPHY_CREDITS = 80;
/** Crew jobs worth showing on the person page (directors, TV creators) */
const FILMOGRAPHY_CREW_JOBS = new Set<string>([
    'Director',
    'Creator',
] satisfies ActorCrewJob[]);

export function mapPersonProfile(person: TmdbPersonDetails): ActorProfile {
    return {
        tmdbId: person.id,
        name: person.name ?? '',
        biography: person.biography ?? '',
        birthday: person.birthday ?? null,
        deathday: person.deathday ?? null,
        placeOfBirth: person.place_of_birth ?? null,
        photoUrl: tmdbProfileUrl(person.profile_path),
    };
}

/**
 * Deduplicated acting + directing credits in one merged list, newest
 * first (undated entries last), capped at {@link MAX_FILMOGRAPHY_CREDITS}.
 * Acting credits win the dedup so "Actor — Character" survives when a
 * person both starred in and directed the same title; directing-only
 * titles carry the crew role in `crewJob` for translated rendering.
 */
export function mapPersonFilmography(
    person: TmdbPersonDetails,
    limit = MAX_FILMOGRAPHY_CREDITS
): ActorFilmographyCredit[] {
    const seen = new Set<string>();
    const credits: ActorFilmographyCredit[] = [];

    const castCredits = (person.combined_credits?.cast ?? []).map((credit) => ({
        credit,
        crewJob: null as ActorCrewJob | null,
    }));
    const crewCredits = (person.combined_credits?.crew ?? [])
        .filter((credit) => credit.job && FILMOGRAPHY_CREW_JOBS.has(credit.job))
        .map((credit) => ({ credit, crewJob: credit.job as ActorCrewJob }));

    for (const { credit, crewJob } of [...castCredits, ...crewCredits]) {
        const mediaType =
            credit.media_type === 'movie' || credit.media_type === 'tv'
                ? credit.media_type
                : null;
        const title = (credit.title ?? credit.name ?? '').trim();
        const key = `${mediaType}:${credit.id}`;
        if (
            !mediaType ||
            !title ||
            !Number.isInteger(credit.id) ||
            credit.id <= 0 ||
            seen.has(key)
        ) {
            continue;
        }
        seen.add(key);

        credits.push({
            tmdbId: credit.id,
            mediaType,
            title,
            ...(credit.original_title || credit.original_name
                ? {
                      originalTitle:
                          credit.original_title || credit.original_name,
                  }
                : {}),
            year: extractYear(credit.release_date ?? credit.first_air_date),
            posterUrl: tmdbPosterUrl(credit.poster_path),
            character: credit.character?.trim() || null,
            crewJob,
        });
    }

    return credits
        .sort((a, b) => (b.year ?? -1) - (a.year ?? -1))
        .slice(0, limit);
}

const CYRILLIC_TITLE = /[\u0400-\u04ff]/;
const LATIN_TITLE = /[a-z]/i;
const CYRILLIC_LANGUAGES = new Set(['ru-RU', 'be-BY', 'uk-UA']);
/** Share of sampled catalog titles a script needs to count as present */
const CATALOG_SCRIPT_SHARE = 0.2;
const CATALOG_SAMPLE_SIZE = 500;

/**
 * Extra TMDB languages to fetch a filmography in so its titles can meet a
 * catalog named in another language than the app's. English whenever the
 * app is not English (international catalogs name foreign films in
 * English); Russian when the catalog is largely Cyrillic and the app
 * language is not — the same choice the TMDB search makes for Cyrillic
 * titles. With no catalog sample only English is added.
 */
export function filmographyTitleLanguages(
    appTmdbLanguage: string,
    catalogTitles: readonly string[] = []
): string[] {
    const sample = catalogTitles.slice(0, CATALOG_SAMPLE_SIZE);
    const share = (pattern: RegExp) =>
        sample.length === 0
            ? 0
            : sample.filter((title) => pattern.test(title)).length /
              sample.length;

    const languages: string[] = [];
    const latinShare = share(LATIN_TITLE);
    if (
        appTmdbLanguage !== 'en-US' &&
        (sample.length === 0 || latinShare >= CATALOG_SCRIPT_SHARE)
    ) {
        languages.push('en-US');
    }
    if (
        !CYRILLIC_LANGUAGES.has(appTmdbLanguage) &&
        share(CYRILLIC_TITLE) >= CATALOG_SCRIPT_SHARE
    ) {
        languages.push('ru-RU');
    }
    return languages;
}

/**
 * Adds each credit's title from the same person fetched in other
 * languages as `translatedTitles`; titles equal to one already known
 * (after normalization) are left out.
 */
export function withTranslatedTitles(
    credits: readonly ActorFilmographyCredit[],
    translations: readonly (TmdbPersonDetails | null)[]
): ActorFilmographyCredit[] {
    const byCredit = new Map<string, string[]>();
    for (const person of translations) {
        const all = [
            ...(person?.combined_credits?.cast ?? []),
            ...(person?.combined_credits?.crew ?? []),
        ];
        for (const credit of all) {
            const title = (credit.title ?? credit.name ?? '').trim();
            if (!title) continue;
            const key = `${credit.media_type}:${credit.id}`;
            byCredit.set(key, [...(byCredit.get(key) ?? []), title]);
        }
    }

    return credits.map((credit) => {
        const known = new Set(
            filmographyCreditNames(credit).map(
                (name) => normalizeTitleKeys(name).exact
            )
        );
        const translated: string[] = [];
        for (const title of byCredit.get(
            `${credit.mediaType}:${credit.tmdbId}`
        ) ?? []) {
            const key = normalizeTitleKeys(title).exact;
            if (key && !known.has(key)) {
                known.add(key);
                translated.push(title);
            }
        }
        return translated.length > 0
            ? { ...credit, translatedTitles: translated }
            : credit;
    });
}

/**
 * Every name a credit may carry in a catalog, best first: the app-language
 * title, the original title, then the translated titles. Names that
 * normalize to the same key appear once.
 */
export function filmographyCreditNames(
    credit: ActorFilmographyCredit
): string[] {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const name of [
        credit.title,
        credit.originalTitle,
        ...(credit.translatedTitles ?? []),
    ]) {
        const key = name ? normalizeTitleKeys(name).exact : '';
        if (name && key && !seen.has(key)) {
            seen.add(key);
            names.push(name);
        }
    }
    return names;
}
