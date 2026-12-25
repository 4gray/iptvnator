import { STALKER_CATALOG_FIRST_SEEN_FIELD } from '@iptvnator/shared/interfaces';
import { stalkerNewTitleCaptions } from './stalker-new-title-captions';

describe('stalkerNewTitleCaptions', () => {
    const now = new Date(2026, 11, 25, 10, 0);
    const categories = [
        { category_id: '7', category_name: 'Comedy' },
        { category_id: 8, category_name: 'Drama' },
    ];
    const row = (category_id: string, seen?: unknown) => ({
        id: category_id,
        category_id,
        [STALKER_CATALOG_FIRST_SEEN_FIELD]: seen,
    });

    it('names the category and the day the copy first met the title', () => {
        const captions = stalkerNewTitleCaptions(
            [
                row('7', new Date(2026, 11, 25, 8, 0).toISOString()),
                row('8', new Date(2026, 11, 24, 23, 0).toISOString()),
                row('7', new Date(2026, 11, 22, 9, 0).toISOString()),
            ],
            categories,
            'en',
            now
        ).map((item) => (item as { caption?: string }).caption);

        expect(captions).toEqual([
            'Comedy · today',
            'Drama · yesterday',
            'Comedy · 3 days ago',
        ]);
    });

    it('leaves out what it does not know', () => {
        const [unknownCategory, noDate, nothing] = stalkerNewTitleCaptions(
            [
                row('99', new Date(2026, 11, 25).toISOString()),
                row('7', 'not a date'),
                row('99'),
            ],
            categories,
            'en',
            now
        ) as Array<{ caption?: string }>;

        expect(unknownCategory.caption).toBe('today');
        expect(noDate.caption).toBe('Comedy');
        expect(nothing.caption).toBe('');
    });

    it('takes a category without a name or a row without one as unknown', () => {
        const [unnamed, uncategorised] = stalkerNewTitleCaptions(
            [row('5'), { id: 'x' }],
            [{ category_id: '5' }],
            'en',
            now
        ) as Array<{ caption?: string }>;

        expect(unnamed.caption).toBe('');
        expect(uncategorised.caption).toBe('');
    });
});
