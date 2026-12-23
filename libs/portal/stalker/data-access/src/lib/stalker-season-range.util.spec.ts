import { SEASON_WORD_ALTERNATIVES } from '@iptvnator/shared/interfaces';
import { hasSeasonRangeInTitle } from './stalker-season-range.util';

describe('hasSeasonRangeInTitle', () => {
    it.each(SEASON_WORD_ALTERNATIVES.split('|'))(
        'keeps the static range marker aligned with %s',
        (word) => {
            expect(hasSeasonRangeInTitle('Synthetic ' + word + ' 1-3')).toBe(
                true
            );
            expect(hasSeasonRangeInTitle('Synthetic 1-3 ' + word)).toBe(true);
        }
    );
    it.each([
        'Synthetic Series Alpha (1-9 season)',
        'Synthetic Series Alpha (1–9 season)',
        'Тестовый сериал Альфа (1-9 сезон)',
        'Synthetic Series Alpha Seasons 1-9',
        'Synthetic Series Alpha S01-S09',
    ])('recognizes the multi-season range %s', (title) => {
        expect(hasSeasonRangeInTitle(title)).toBe(true);
    });
    it.each([
        'Synthetic Series Beta S02',
        'Synthetic Series Beta (2 season)',
        '2001-2009',
        'Seasons 2-2',
        null,
    ])('does not mark a single season or ordinary range %s', (title) => {
        expect(hasSeasonRangeInTitle(title)).toBe(false);
    });
});
