import {
    getEpgNameNumberSignature,
    isPlausibleEpgNameCandidate,
    scoreEpgNameSimilarity,
    scoreEpgNameTokenSimilarity,
} from './epg-name-normalization';

describe('XMLTV name recovery safety', () => {
    it('retains the complete channel number sequence while ignoring quality suffixes', () => {
        expect(getEpgNameNumberSignature('Synthetic 2 4 UHD')).toBe('2-4');
        expect(getEpgNameNumberSignature('Synthetic 2 4K')).toBe('2');
        expect(
            isPlausibleEpgNameCandidate(
                'Synthetic League 2 HD',
                'Synthetic League 3 HD'
            )
        ).toBe(false);
        expect(
            isPlausibleEpgNameCandidate('Synthetic 2 4', 'Synthetic 24')
        ).toBe(false);
    });

    it.each([
        ['', 'Synthetic', false],
        ['Synthetic', '', false],
        ['HD', 'UHD', false],
        ['AB', 'CD', false],
        ['Synthetic', 'SyntheticLeague', true],
        ['SyntheticLeague', 'Synthetic', true],
        ['SyntheticLeague', 'InternationalSyntheticLeague', true],
        ['InternationalSyntheticLeague', 'SyntheticLeague', true],
        ['Synthetix', 'Synthetic', true],
    ] as const)(
        'checks meaningful name overlap for %s / %s',
        (left, right, expected) => {
            expect(isPlausibleEpgNameCandidate(left, right)).toBe(expected);
        }
    );

    it.each([
        ['', 'Synthetic'],
        ['Synthetic', ''],
    ])('does not treat an empty name as similar to %s / %s', (left, right) =>
        expect(scoreEpgNameSimilarity(left, right)).toBe(0)
    );

    it.each([
        ['HD', 'Synthetic'],
        ['Synthetic', 'HD'],
    ])(
        'does not recover a channel from quality markers alone: %s / %s',
        (left, right) =>
            expect(scoreEpgNameTokenSimilarity(left, right)).toBe(0)
    );
});
