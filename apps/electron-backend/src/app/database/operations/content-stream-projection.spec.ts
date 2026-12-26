import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import { projectXtreamContentStream } from '@iptvnator/shared/interfaces';
import { saveContent } from './content.operations';

/**
 * The renderer sends catalog items reduced to XTREAM_CONTENT_STREAM_FIELDS.
 * A field the import starts to read without adding it to that list would be
 * silently lost: these imports must store the same rows either way.
 */
describe('Xtream content import with projected items', () => {
    const extras = {
        num: 1,
        plot: 'A long synthetic plot',
        cast: 'Synthetic Cast',
        container_extension: 'mkv',
        category_ids: [201],
        custom_sid: '',
    };
    const items = {
        live: [
            {
                ...extras,
                stream_id: 11,
                name: 'Synthetic News',
                category_id: '201',
                stream_icon: 'https://images.example.com/11.png',
                epg_channel_id: ' synthetic.news ',
                tv_archive: 1,
                tv_archive_duration: '3',
                direct_source: 'https://streams.example.com/11.ts',
                added: '1760000000',
                genre: 'News',
            },
            { ...extras, stream_id: 12, category_id: 201 },
        ],
        movie: [
            {
                ...extras,
                stream_id: 21,
                name: 'Synthetic Movie',
                title: 'Other title',
                category_id: '201',
                rating: 6.5,
                added: '1760000100',
                last_modified: '1760000200',
                stream_icon: 'https://images.example.com/21.jpg',
                genre: ' Drama, Crime ',
            },
            {
                ...extras,
                stream_id: 22,
                title: 'Title only',
                category_id: '201',
                rating_imdb: '7.1',
                poster: 'https://images.example.com/22.jpg',
            },
        ],
        series: [
            {
                ...extras,
                series_id: 31,
                name: 'Synthetic Series',
                title: 'Series title',
                category_id: '201',
                cover: 'https://images.example.com/31.jpg',
                genre: 'Sci-Fi & Fantasy',
                last_modified: '1760000300',
                added: '1760000000',
            },
            { ...extras, series_id: 32, category_id: '201' },
        ],
    } as const;

    async function importRows(
        type: 'live' | 'movie' | 'series',
        streams: Array<Record<string, unknown>>
    ) {
        const sqlite = new Database(':memory:');
        try {
            __databaseConnectionTestHooks.createTables(sqlite);
            const dbType =
                type === 'movie'
                    ? 'movies'
                    : type === 'live'
                      ? 'live'
                      : 'series';
            sqlite
                .prepare(
                    `INSERT INTO playlists (id, name, type) VALUES ('synthetic', 'Synthetic Source', 'xtream')`
                )
                .run();
            sqlite
                .prepare(
                    `INSERT INTO categories (playlist_id, xtream_id, name, type) VALUES ('synthetic', 201, 'Synthetic', ?)`
                )
                .run(dbType);
            await saveContent(
                drizzle(sqlite, { schema }),
                'synthetic',
                streams,
                type
            );
            return sqlite
                .prepare(
                    `SELECT title, rating, added, poster_url, epg_channel_id, tv_archive,
                            tv_archive_duration, direct_source, genre,
                            provider_tmdb_id, xtream_id, type
                     FROM content ORDER BY xtream_id`
                )
                .all();
        } finally {
            sqlite.close();
        }
    }

    it.each(['live', 'movie', 'series'] as const)(
        'stores the same %s rows from whole and projected items',
        async (type) => {
            const whole = items[type].map((item) => ({ ...item }));
            const projected = whole.map((item) =>
                projectXtreamContentStream(item)
            );

            const expected = await importRows(type, whole);
            expect(expected).toHaveLength(2);
            expect(await importRows(type, projected)).toEqual(expected);
            expect(Object.keys(projected[0])).not.toContain('plot');
        }
    );

    it('stores provider genre text for movies and series only', async () => {
        const genres = async (type: 'live' | 'movie' | 'series') =>
            (
                (await importRows(
                    type,
                    items[type].map((item) => ({ ...item }))
                )) as { genre: string | null }[]
            ).map((row) => row.genre);

        expect(await genres('live')).toEqual([null, null]);
        expect(await genres('movie')).toEqual(['Drama, Crime', null]);
        expect(await genres('series')).toEqual(['Sci-Fi & Fantasy', null]);
    });

    it('stores the TMDB id a panel lists for a movie, 0 when it lists none', async () => {
        const ids = async (
            type: 'live' | 'movie' | 'series',
            fields: Record<string, unknown>[]
        ) =>
            (
                (await importRows(
                    type,
                    fields.map((field, index) =>
                        projectXtreamContentStream({
                            ...items[type][index % items[type].length],
                            ...field,
                        })
                    )
                )) as { provider_tmdb_id: number | null }[]
            ).map((row) => row.provider_tmdb_id);

        expect(await ids('movie', [{ tmdb: '603' }, { tmdb_id: 604 }])).toEqual(
            [603, 604]
        );
        expect(await ids('movie', [{ tmdb: '' }, { tmdb: 'x' }])).toEqual([
            0, 0,
        ]);
        expect(await ids('series', [{ tmdb: '603' }, {}])).toEqual([
            null,
            null,
        ]);
    });
});
