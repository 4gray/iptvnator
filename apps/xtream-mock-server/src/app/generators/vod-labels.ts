import type { RawVodStream } from './vod.generator.js';

/**
 * How providers write the language and the quality of a film into its title:
 * several copies of one film under tags, one film without any, one that only
 * has French subtitles. The films take turns.
 */
const COPIES: readonly (readonly ((film: string) => string)[])[] = [
    [
        (film) => `DE | ${film} 4K`,
        (film) => `EN | ${film}`,
        (film) => `FR | ${film}`,
    ],
    [(film) => `EN | ${film}`, (film) => `TR | ${film} FHD`],
    [
        (film) => `IT | ${film}`,
        (film) => `DE | ${film}`,
        (film) => `EN | ${film} 4K`,
        (film) => `PL | ${film}`,
    ],
    [(film) => `DE | ${film} HD`],
    [(film) => film],
    [(film) => `FR | ${film} VOSTFR`],
];

/** Listed with the movies, so the genre bar shows beside the labels. */
const GENRES = ['Drama', 'Action, Thriller', 'Comedy', 'Mystery', 'Family'];

/** Added to the original stream id, so no generated id is taken. */
const COPY_ID_STEP = 600_000;
const FIRST_YEAR = 2019;

/** Lists every movie the way a labelled catalog does. */
export function withVodLabels(streams: RawVodStream[]): RawVodStream[] {
    return streams.flatMap((stream, index) => {
        const film = `${stream.name} (${FIRST_YEAR + (index % 7)})`;
        return COPIES[index % COPIES.length].map((title, copy) => ({
            ...stream,
            name: title(film),
            genre: GENRES[index % GENRES.length],
            stream_id: stream.stream_id + copy * COPY_ID_STEP,
        }));
    });
}
