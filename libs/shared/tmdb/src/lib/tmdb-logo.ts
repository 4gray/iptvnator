import { TMDB_IMAGE_BASE_URL } from './tmdb-config';
import { TmdbDetails, TmdbLogoImage } from './tmdb.types';

const TMDB_LOGO_SIZE = 'w500';

/**
 * The title logo to show for a details payload. The request asks for logos
 * in its own language, English and without lettering, so a logo in any
 * other language than English is the request language's: that one first,
 * then English, then a wordless mark. Within a language the best rated wins.
 */
export function pickTmdbLogo(details: TmdbDetails): TmdbLogoImage | null {
    const rank = (logo: TmdbLogoImage): number =>
        !logo.iso_639_1 ? 2 : logo.iso_639_1 === 'en' ? 1 : 0;
    const logos = (details.images?.logos ?? []).filter(
        (logo) => !!logo.file_path
    );
    return (
        [...logos].sort(
            (a, b) =>
                rank(a) - rank(b) ||
                (b.vote_average ?? 0) - (a.vote_average ?? 0)
        )[0] ?? null
    );
}

/**
 * URL of a details payload's logo. TMDB stores some logos as SVG and only
 * serves sized copies of those as PNG, under the same name.
 */
export function tmdbLogoUrl(details: TmdbDetails): string | null {
    const path = pickTmdbLogo(details)?.file_path;
    return path
        ? `${TMDB_IMAGE_BASE_URL}/${TMDB_LOGO_SIZE}${path.replace(/\.svg$/i, '.png')}`
        : null;
}
