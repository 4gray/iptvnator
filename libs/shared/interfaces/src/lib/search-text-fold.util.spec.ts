import { foldChannelRuleText, foldSearchText } from './search-text-fold.util';

describe('foldSearchText', () => {
    it.each([
        ['Xélo-01', 'Xelo-01'],
        ['Xe\u0301lo-01', 'Xelo-01'],
        ['Épx-02', 'Epx-02'],
        ['Qéx-03', 'Qex-03'],
        ['Nöx-04', 'Nox-04'],
        ['Gçx-05', 'Gcx-05'],
        ['Délà X6', 'Dela X6'],
        ['Üxü Ş7', 'Uxu S7'],
        ['İnş-08', 'Ins-08'],
    ])(
        'matches accented and plain forms in either direction: %s / %s',
        (accented, plain) => {
            expect(foldSearchText(accented)).toBe(foldSearchText(plain));
            expect(
                foldSearchText(`${accented} HD`).includes(foldSearchText(plain))
            ).toBe(true);
            expect(
                foldSearchText(`${plain} HD`).includes(foldSearchText(accented))
            ).toBe(true);
        }
    );

    it.each([
        ['가', '각'],
        ['시', '신'],
        ['か', 'が'],
    ])('does not match %s inside a different syllable %s', (query, other) => {
        expect(foldSearchText(`Test ${other}`)).not.toContain(
            foldSearchText(query)
        );
    });

    it('matches canonically equivalent Korean and Japanese syllables', () => {
        expect(foldSearchText('\u1100\u1161')).toBe(foldSearchText('가'));
        expect(foldSearchText('か\u3099')).toBe(foldSearchText('が'));
    });

    it('keeps non-diacritic letters, punctuation and whitespace distinct', () => {
        expect(foldSearchText('Işık')).toBe('isık');
        expect(foldSearchText('ışık')).toBe('ısık');
        expect(foldSearchText('Straße')).toBe('straße');
        expect(foldSearchText('X&Z  HD')).toBe('x&z  hd');
        expect(foldSearchText('Тестовый')).toBe('тестовыи');
    });

    it('does not expand saved case-only visibility rules', () => {
        expect(foldChannelRuleText('Qéx-03')).not.toBe(
            foldChannelRuleText('Qex-03')
        );
        expect(foldChannelRuleText('Qe\u0301x-03')).toBe(
            foldChannelRuleText('Qéx-03')
        );
        expect(foldChannelRuleText('İnş-08')).toBe(
            foldChannelRuleText('inş-08')
        );
    });
});

describe('foldChannelRuleText', () => {
    it('folds the Turkish dotted capital I onto a plain lower-case i (issue #609)', () => {
        expect(foldChannelRuleText('İnş-08 Test')).toBe('inş-08 test');
        expect(
            foldChannelRuleText('İnş-08 Test').includes(
                foldChannelRuleText('inş')
            )
        ).toBe(true);
        expect(foldChannelRuleText('İnş')).toBe(foldChannelRuleText('inş'));
    });

    it.each([
        ['Üxü Ş7', 'üxü ş7'],
        ['ÇÖX-02', 'çöx-02'],
        ['Тестовый ряд HD', 'тестовый ряд hd'],
        ['Ёкс-04', 'ёкс-04'],
        ['Йкс Тест', 'йкс тест'],
        ['Έλεγχος Δείγμα', 'έλεγχος δείγμα'],
        ['Xélo-01', 'xélo-01'],
        ['Straße', 'straße'],
    ])(
        'keeps precomposed letters of other scripts intact: %s',
        (input, expected) => {
            expect(foldChannelRuleText(input)).toBe(expected);
        }
    );

    it.each([
        ['Xélo-01', 'Xe\u0301lo-01'],
        ['İnş-08', 'I\u0307nş-08'],
        ['Ёкс-04', 'Е\u0308кс-04'],
        ['Йкс-05', 'И\u0306кс-05'],
        ['Üxü', 'U\u0308xu\u0308'],
        ['Ά', 'Α\u0301'],
    ])(
        'folds canonically equivalent spellings of %s to one string',
        (precomposed, decomposed) => {
            expect(foldChannelRuleText(decomposed)).toBe(
                foldChannelRuleText(precomposed)
            );
        }
    );

    it('keeps saved channel rules accent-sensitive when search ignores accents', () => {
        expect(foldChannelRuleText('Xélo-01')).not.toBe(
            foldChannelRuleText('Xelo-01')
        );
    });

    it('does not fold the dotless ı onto i', () => {
        // The Turkish I/ı pair is a separate letter, not a case form of i;
        // it is deliberately left alone (see the FTS index, which does not
        // fold it either).
        expect(foldChannelRuleText('Işık')).toBe('işık');
        expect(foldChannelRuleText('ışık')).toBe('ışık');
    });
});
