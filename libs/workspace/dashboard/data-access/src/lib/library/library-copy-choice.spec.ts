import type { LibraryCopy } from '@iptvnator/shared/interfaces';
import { orderLibraryCopies } from './library-copy-choice';
import { normalizeLibraryPreferences } from './library-preferences';

function copy(
    playlistId: string,
    language: string | null,
    quality: LibraryCopy['quality'] = null
): LibraryCopy {
    return {
        playlistId,
        playlistName: `Source ${playlistId}`,
        xtreamId: 1,
        categoryId: 1,
        rawTitle: 'Synthetic title',
        language,
        subtitles: null,
        quality,
    };
}

const reachable = () => ({ group: 1, order: 0 });

describe('orderLibraryCopies', () => {
    it('puts the languages of the viewer first, in their order', () => {
        const ordered = orderLibraryCopies(
            [copy('a', 'en'), copy('b', 'ru'), copy('c', 'de')],
            reachable,
            ['de', 'ru']
        );
        expect(ordered.map((entry) => entry.playlistId)).toEqual([
            'c',
            'b',
            'a',
        ]);
    });

    it('prefers a source that answers over the language', () => {
        const ordered = orderLibraryCopies(
            [copy('down', 'de'), copy('up', 'en')],
            ({ playlistId }) =>
                playlistId === 'down'
                    ? { group: 2, order: 0 }
                    : { group: 1, order: 0 },
            ['de']
        );
        expect(ordered[0].playlistId).toBe('up');
    });

    it('leaves out an expired source while another holds the title', () => {
        const rank = ({ playlistId }: { playlistId: string }) =>
            playlistId === 'expired' ? null : { group: 1, order: 0 };
        expect(
            orderLibraryCopies(
                [copy('expired', 'de'), copy('ok', 'de')],
                rank,
                []
            ).map((entry) => entry.playlistId)
        ).toEqual(['ok']);
        expect(
            orderLibraryCopies([copy('expired', 'de')], rank, [])
        ).toHaveLength(1);
    });

    it('breaks a tie by picture quality', () => {
        const ordered = orderLibraryCopies(
            [copy('a', 'de', 'SD'), copy('b', 'de'), copy('c', 'de', '4K')],
            reachable,
            []
        );
        expect(ordered.map((entry) => entry.playlistId)).toEqual([
            'c',
            'b',
            'a',
        ]);
    });
});

describe('normalizeLibraryPreferences', () => {
    it('keeps what is valid and drops the rest', () => {
        expect(
            normalizeLibraryPreferences({
                kind: 'series',
                sort: 'nope',
                languages: ['de', 7, 'DROP TABLE'],
                quality: '4K',
                sources: { a: false, b: 'yes' },
            })
        ).toEqual({
            kind: 'series',
            sort: 'new',
            languages: ['de'],
            quality: '4K',
            sources: { a: false },
        });
    });

    it('falls back to the defaults for anything else', () => {
        expect(normalizeLibraryPreferences('x').kind).toBe('movie');
    });
});
