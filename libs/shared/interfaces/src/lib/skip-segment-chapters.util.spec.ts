import { chapterSkipSegments } from './skip-segment-chapters.util';

const EPISODE_SECONDS = 24 * 60;

describe('chapterSkipSegments', () => {
    it('finds a recap and an intro, each ending where the next chapter starts', () => {
        expect(
            chapterSkipSegments(
                [
                    { startSeconds: 0, title: 'Previously on' },
                    { startSeconds: 40, title: 'Cold open' },
                    { startSeconds: 150, title: 'Opening' },
                    { startSeconds: 240, title: 'Part A' },
                    { startSeconds: 1350, title: 'Ending' },
                ],
                EPISODE_SECONDS
            )
        ).toEqual([
            { kind: 'recap', startSeconds: 0, endSeconds: 40 },
            { kind: 'intro', startSeconds: 150, endSeconds: 240 },
        ]);
    });

    it('reads anime OP markers and localized titles', () => {
        expect(
            chapterSkipSegments(
                [
                    { startSeconds: 0, title: 'Ранее в сериале' },
                    { startSeconds: 30, title: 'OP1' },
                    { startSeconds: 120, title: 'Episode' },
                ],
                EPISODE_SECONDS
            ).map((segment) => segment.kind)
        ).toEqual(['recap', 'intro']);
        expect(
            chapterSkipSegments(
                [
                    { startSeconds: 0, title: 'Заставка' },
                    { startSeconds: 45, title: 'Episode' },
                ],
                EPISODE_SECONDS
            )
        ).toEqual([{ kind: 'intro', startSeconds: 0, endSeconds: 45 }]);
    });

    it('reads titles that end in an accented letter', () => {
        // `\\b` is ASCII-only: it finds no boundary after a trailing "é".
        for (const title of ['Résumé', 'Résumé des épisodes précédents']) {
            expect(
                chapterSkipSegments(
                    [
                        { startSeconds: 0, title },
                        { startSeconds: 40, title: 'Episode' },
                    ],
                    EPISODE_SECONDS
                )
            ).toEqual([{ kind: 'recap', startSeconds: 0, endSeconds: 40 }]);
        }
    });

    it('ignores an intro-named chapter outside the first third', () => {
        expect(
            chapterSkipSegments(
                [
                    { startSeconds: 0, title: 'Part A' },
                    { startSeconds: 900, title: 'Intro' },
                    { startSeconds: 960, title: 'Part B' },
                ],
                EPISODE_SECONDS
            )
        ).toEqual([]);
    });

    it('ignores a chapter too long or too short to be the titles', () => {
        expect(
            chapterSkipSegments(
                [
                    { startSeconds: 0, title: 'Opening' },
                    { startSeconds: 400, title: 'Intro' },
                    { startSeconds: 403, title: 'Part B' },
                ],
                EPISODE_SECONDS
            )
        ).toEqual([]);
    });

    it('does not mistake unrelated words for markers', () => {
        expect(
            chapterSkipSegments(
                [
                    { startSeconds: 0, title: 'Introspection' },
                    { startSeconds: 60, title: 'Opera' },
                    { startSeconds: 120, title: null },
                    { startSeconds: 180, title: 'Part B' },
                ],
                EPISODE_SECONDS
            )
        ).toEqual([]);
    });

    it('returns nothing without chapters or a usable duration', () => {
        expect(chapterSkipSegments(null, EPISODE_SECONDS)).toEqual([]);
        expect(
            chapterSkipSegments([{ startSeconds: 0, title: 'Intro' }], null)
        ).toEqual([]);
        expect(
            chapterSkipSegments([{ startSeconds: 0, title: 'Intro' }], 0)
        ).toEqual([]);
    });

    it('ends the last chapter at the end of the file', () => {
        expect(
            chapterSkipSegments([{ startSeconds: 0, title: 'Intro' }], 90)
        ).toEqual([{ kind: 'intro', startSeconds: 0, endSeconds: 90 }]);
    });
});
