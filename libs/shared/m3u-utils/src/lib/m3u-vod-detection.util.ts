import { Channel } from '@iptvnator/shared/interfaces';
import { isDashStreamUrl } from './dash.utils';
import { getPlaybackMediaExtensionFromUrl } from './playback-media-extension.util';

/**
 * Heuristic that decides whether an M3U entry is a movie FILE rather than a
 * live stream, so the player can present the VOD detail experience (TMDB
 * metadata instead of the EPG zone).
 *
 * The decision must be synchronous — the layout is chosen the moment a
 * channel is activated, before any TMDB request — so it reads only what the
 * playlist itself states: the URL shape and the entry name. It is
 * deliberately conservative: a false negative keeps today's behavior, while
 * a false positive would swap the EPG zone away from a live channel.
 */

/**
 * File containers used as evidence of finished assets. Streaming
 * packagings are deliberately absent: `.ts`/`.m3u8`/`.m4s` are how LIVE
 * channels are delivered, and `.mpd` (DASH) has its own routing path.
 * Audio extensions are absent too — an audio file is not a movie.
 */
const VOD_CONTAINER_EXTENSIONS = new Set([
    'avi',
    'asf',
    'divx',
    'flv',
    'm2ts',
    'm4v',
    'mkv',
    'mov',
    'mp4',
    'mpeg',
    'mpg',
    'rm',
    'rmvb',
    'vob',
    'webm',
    'wmv',
]);

/**
 * Xtream-derived M3U exports address VOD as `/movie/<user>/<pass>/<id>`,
 * often without a file extension. The segment is a strong VOD signal on its
 * own, whatever the container (some panels serve HLS VOD under it).
 * `/series/` identifies episode playback but remains excluded from movie
 * metadata recognition.
 */
const MOVIE_PATH_SEGMENTS = new Set(['movie', 'movies', 'vod']);
const SERIES_PATH_SEGMENT = 'series';

/**
 * Xtream and Xtream-style proxies (e.g. Dispatcharr) address LIVE channels as
 * `/live/<user>/<pass>/<id>[.ext]`. A leading `live` route segment is a
 * decisive live signal that must win over a VOD container extension: a provider that serves
 * a live channel as `…/live/<user>/<pass>/<id>.mp4` — or declares a container
 * through a query such as `?format=mp4` — is still a live channel and must
 * keep the EPG zone rather than being recognized as a movie (#2429).
 */
const LIVE_PATH_SEGMENT = 'live';

/**
 * Episode markers in the entry name: "S01E01", "s1.e2", "1x02",
 * "Episode 5", "2 серия", "Season 3" (word list shared with the season
 * stripper in title-normalization). A marked entry is a series episode, not
 * a movie — v1 skips those rather than mis-enriching them as films.
 * Known cost: "Star Wars: Episode 1" is skipped too; that only keeps the
 * current layout. Playback mode is determined separately from metadata.
 *
 * `(?:^|[^\p{L}])` guards instead of `\b`: JS word boundaries are
 * ASCII-only and never fire next to Cyrillic letters.
 */

const SEASON_EPISODE_CODE =
    /(?:^|[^a-z0-9])s\d{1,2}[\s._-]*e\d{1,3}(?![a-z0-9])/i;
// Requires a 2–3 digit episode part, so short film titles like "4x4" survive
const CROSS_EPISODE_CODE = /(?:^|[^0-9])\d{1,2}x\d{2,3}(?![0-9])/;
// Keep these literals aligned with the shared vocabulary so the TV build can lower Unicode escapes.
const WORD_FIRST_MARKER =
    /(?:^|[^\p{L}])(?:season|сезон|staffel|temporada|saison|episode|episodio|folge|серия|эпизод|bölüm|odcinek|aflevering)[\s._-]*\d{1,3}(?!\d)/iu;
const NUMBER_FIRST_MARKER =
    /(?:^|[^\p{L}\d])\d{1,2}[\s._-]*(?:st|nd|rd|th|й|и|я|ой|ои)?[\s._-]*(?:season|сезон|staffel|temporada|saison|episode|episodio|folge|серия|эпизод|bölüm|odcinek|aflevering)(?:$|[^\p{L}])/iu;

export function hasEpisodeMarker(name: string | null | undefined): boolean {
    if (!name) {
        return false;
    }

    return (
        SEASON_EPISODE_CODE.test(name) ||
        CROSS_EPISODE_CODE.test(name) ||
        WORD_FIRST_MARKER.test(name) ||
        NUMBER_FIRST_MARKER.test(name)
    );
}

function pathSegmentsOf(url: string): string[] {
    try {
        return new URL(url, 'http://iptvnator.local').pathname
            .split('/')
            .filter((segment) => segment !== '')
            .map((segment) => segment.toLowerCase());
    } catch {
        return [];
    }
}

/** Playback evidence only: independent of titles and TMDB preferences. */
export function isLikelyM3uVod(
    channel: Pick<Channel, 'url' | 'radio'> | null | undefined
): boolean {
    const url = channel?.url;
    if (!url || channel.radio === 'true' || isDashStreamUrl(url)) {
        return false;
    }

    const segments = pathSegmentsOf(url);
    // A live route wins over any VOD container extension, so an Xtream-style
    // live channel served as `…/live/<user>/<pass>/<id>.mp4` keeps the EPG
    // zone instead of being enriched as a movie (#2429). The route is the
    // first path segment, so `live` only counts when it precedes any
    // `movie`/`movies`/`vod`/`series` segment; otherwise a real movie whose
    // credentials happen to read `live` (`/movie/live/pass/1234.mp4`) would be
    // misread as a live channel.
    const liveIndex = segments.indexOf(LIVE_PATH_SEGMENT);
    if (liveIndex !== -1) {
        const routeIndex = segments.findIndex(
            (segment) =>
                MOVIE_PATH_SEGMENTS.has(segment) ||
                segment === SERIES_PATH_SEGMENT
        );
        if (routeIndex === -1 || liveIndex < routeIndex) {
            return false;
        }
    }

    return (
        VOD_CONTAINER_EXTENSIONS.has(getPlaybackMediaExtensionFromUrl(url)) ||
        segments.some(
            (segment) =>
                MOVIE_PATH_SEGMENTS.has(segment) ||
                segment === SERIES_PATH_SEGMENT
        )
    );
}

/**
 * Whether an entry may be presented as a movie once it is known to be VOD:
 * not radio, DASH, a `/series/` path or a name with an episode marker.
 */
export function canBeM3uMovie(
    channel: Pick<Channel, 'url' | 'name' | 'radio'> | null | undefined
): boolean {
    return (
        !!channel?.url &&
        channel.radio !== 'true' &&
        !isDashStreamUrl(channel.url) &&
        !hasEpisodeMarker(channel.name) &&
        !pathSegmentsOf(channel.url).includes(SERIES_PATH_SEGMENT)
    );
}

/** Movie-only metadata gate; episodes still receive VOD playback controls. */
export function isLikelyM3uMovie(
    channel: Pick<Channel, 'url' | 'name' | 'radio'> | null | undefined
): boolean {
    return isLikelyM3uVod(channel) && canBeM3uMovie(channel);
}
