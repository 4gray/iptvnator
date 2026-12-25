import {
    catalogVersionKey,
    groupCatalogVersions,
} from './catalog-version-groups.util';
import { categoryVersionTag } from './catalog-version-tags.util';

interface Row {
    title: string;
    poster?: string;
    category?: string;
}

const HARBOR = 'https://images.example/w600/red-harbor-poster.jpg';
const OTHER = 'https://images.example/w600/another-poster.jpg';

const films = (rows: Row[]): string[][] =>
    groupCatalogVersions(rows, ({ title, poster, category }) =>
        catalogVersionKey(title, poster, categoryVersionTag(category))
    ).map((film) => film.map((row) => row.title));

describe('catalog version groups', () => {
    it.each([
        ['quality words', 'Red Harbor (2021) HD', 'Red Harbor (2021) 4K'],
        [
            'a picture tag in brackets',
            'Red Harbor (2021)',
            'Red Harbor (2021) [4K HDR]',
        ],
        [
            'a bitrate in brackets',
            'Red Harbor (2021)',
            'Red Harbor (2021) [63 Mbps]',
        ],
        [
            'a picture part in the tag',
            'DE - Red Harbor (2021)',
            '4K-DE - Red Harbor (2021)',
        ],
        [
            'two spellings of a language',
            '|ENG| Red Harbor (2021)',
            'EN - Red Harbor (2021)',
        ],
        [
            'two spellings in brackets',
            'Red Harbor (2021) [EX-YU]',
            'Red Harbor (2021) [EXYU]',
        ],
    ])('joins versions that differ in %s', (_, a, b) => {
        expect(films([{ title: a }, { title: b }])).toEqual([[a, b]]);
    });

    it.each([
        ['languages', 'GR - Red Harbor (2021)', 'AL - Red Harbor (2021)'],
        [
            'languages of India',
            'IN-TU - Red Harbor (2021)',
            'IN-MM - Red Harbor (2021)',
        ],
        ['a tag on one side', 'Red Harbor (2021)', 'DE - Red Harbor (2021)'],
        ['a trailing language', 'Red Harbor (2021) DE', 'Red Harbor (2021) FR'],
        ['subtitles', 'Red Harbor (2021)', 'Red Harbor (2021) [L]'],
        ['the audio mark', 'Red Harbor VF (2021)', 'Red Harbor VOSTFR (2021)'],
        ['parts', 'Red Harbor (Part 1) (2021)', 'Red Harbor (Part 2) (2021)'],
        ['years', 'Red Harbor (1984)', 'Red Harbor (2021)'],
        ['years in braces', 'Red Harbor {1984}', 'Red Harbor {2021}'],
        [
            'a word the movie page does not see through',
            'Red Harbor (2021)',
            'Red Harbor HDR10 (2021)',
        ],
    ])('keeps films apart that differ in %s', (_, a, b) => {
        expect(
            films([
                { title: a, poster: HARBOR },
                { title: b, poster: HARBOR },
            ])
        ).toEqual([[a], [b]]);
    });

    it('reads the language of an untagged title from its category', () => {
        const rows = [
            { title: 'Red Harbor (2021)', category: '|ENG| Drama' },
            { title: 'Red Harbor (2021) 4K', category: 'EN | 4K' },
            { title: 'Red Harbor (2021) HD', category: 'SC - Drama' },
        ];
        expect(films(rows)).toEqual([
            ['Red Harbor (2021)', 'Red Harbor (2021) 4K'],
            ['Red Harbor (2021) HD'],
        ]);
    });

    it.each([
        ['DE', 'DE'],
        ['DE ✨ Filme', 'DE'],
        ['FR I Action', 'FR'],
        ['SC - Drama', 'SC'],
        ['4K-DE | Neu', 'DE'],
        ['Turkish Movies', 'TR'],
        ['IN | Tamil', 'IN-TA'],
        ['Indian Movies', 'IN'],
        ['English 4K', ''],
    ])('reads the language of the category "%s"', (name, language) => {
        expect(categoryVersionTag(name).language).toBe(language);
    });

    it('keeps the subtitled copy of a category apart from the dubbed one', () => {
        const rows = [
            { title: 'Red Harbor (2021)', category: 'Drama' },
            { title: 'Red Harbor (2021) HD', category: 'Subtitled' },
            { title: 'Red Harbor (2021) [L]', category: 'Drama' },
        ];
        expect(films(rows)).toEqual([
            ['Red Harbor (2021)'],
            ['Red Harbor (2021) HD', 'Red Harbor (2021) [L]'],
        ]);
    });

    it('does not take picture or shop words of a category for a language', () => {
        expect(
            ['4K | Movies', 'VOD | Drama', 'NEW | 2024', 'Drama', null].map(
                (name) => categoryVersionTag(name).language
            )
        ).toEqual(['', '', '', '', '']);
    });

    it('needs a common year or poster when the names are equal', () => {
        expect(
            films([
                { title: 'Harbor', poster: HARBOR },
                { title: 'Harbor 4K', poster: HARBOR },
                { title: 'Harbor HD', poster: OTHER },
            ])
        ).toEqual([['Harbor', 'Harbor 4K'], ['Harbor HD']]);
        // A size folder or a short file name proves nothing.
        for (const poster of [
            'https://images.example/w600_and_h900_bestv2',
            'https://images.example/1.jpg',
        ]) {
            expect(
                films([
                    { title: 'Harbor', poster },
                    { title: 'Harbor 4K', poster },
                ])
            ).toHaveLength(2);
        }
    });

    it('does not join two years through an undated version', () => {
        expect(
            films([
                { title: 'Harbor', poster: HARBOR },
                { title: 'Harbor (1984)', poster: HARBOR },
                { title: 'Harbor (2021)', poster: HARBOR },
            ])
        ).toEqual([['Harbor', 'Harbor (1984)'], ['Harbor (2021)']]);
    });

    it('leaves rows alone when a name repeats too often or is empty', () => {
        const many = Array.from({ length: 13 }, () => ({
            title: 'Movie (2021)',
        }));
        expect(films(many)).toHaveLength(13);
        expect(films([{ title: '4K' }, { title: '4K' }])).toHaveLength(2);
    });

    it('keeps the order of the first version, so a first page stays one', () => {
        const rows = ['B (2020)', 'A (2020)', 'C (2020)', 'A (2020) 4K'].map(
            (title) => ({ title })
        );
        expect(films(rows)).toEqual([
            ['B (2020)'],
            ['A (2020)', 'A (2020) 4K'],
            ['C (2020)'],
        ]);
        expect(films(rows.slice(0, 3)).map(([first]) => first)).toEqual([
            'B (2020)',
            'A (2020)',
            'C (2020)',
        ]);
    });
});
