import { resolveGridYear } from './grid-card-year';

describe('resolveGridYear', () => {
    it.each([
        [{ year: 2024 }, 'Copper Rain', '2024'],
        [{ year: '2024-05-01' }, 'Copper Rain', '2024'],
        [{ releaseDate: '1999-12-31' }, 'Copper Rain', '1999'],
        [{ year: 'N/A', releasedate: '12.03.2011' }, 'Copper Rain', '2011'],
        [{ year: 2024 }, 'Copper Rain (2024)', undefined],
        [{ year: '0' }, 'Copper Rain', undefined],
        [{ year: '120245' }, 'Copper Rain', undefined],
        [{}, 'Copper Rain', undefined],
    ])('reads %j next to "%s" as %s', (item, title, expected) => {
        expect(resolveGridYear(item, title)).toBe(expected);
    });
});
