import { foldChannelRuleText, foldSearchText } from './search-text-fold.util';

describe('foldSearchText', () => {
    it.each([
        ['Am\u00e9lie', 'Amelie'],
        ['Ame\u0301lie', 'Amelie'],
        ['\u00c9cole', 'Ecole'],
        ['Qu\u00e9bec', 'Quebec'],
        ['No\u00ebl', 'Noel'],
        ['Gar\u00e7on', 'Garcon'],
        ['D\u00e9j\u00e0 vu', 'Deja vu'],
        ['\u00dcnl\u00fc \u015eef', 'Unlu Sef'],
        ['\u0130n\u015faat', 'Insaat'],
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

    it('keeps non-diacritic letters, punctuation and whitespace distinct', () => {
        expect(foldSearchText('I\u015f\u0131k')).toBe('is\u0131k');
        expect(foldSearchText('\u0131\u015f\u0131k')).toBe('\u0131s\u0131k');
        expect(foldSearchText('Stra\u00dfe')).toBe('stra\u00dfe');
        expect(foldSearchText('A&E  HD')).toBe('a&e  hd');
        expect(foldSearchText('\u041f\u0435\u0440\u0432\u044b\u0439')).toBe(
            '\u043f\u0435\u0440\u0432\u044b\u0438'
        );
    });

    it('does not expand saved case-only visibility rules', () => {
        expect(foldChannelRuleText('Am\u00e9lie')).not.toBe(
            foldChannelRuleText('Amelie')
        );
        expect(foldChannelRuleText('Ame\u0301lie')).toBe(
            foldChannelRuleText('Am\u00e9lie')
        );
        expect(foldChannelRuleText('\u0130n\u015faat')).toBe(
            foldChannelRuleText('in\u015faat')
        );
    });
});

describe('foldChannelRuleText', () => {
    it('folds the Turkish dotted capital I onto a plain lower-case i (issue #609)', () => {
        expect(foldChannelRuleText('İnşaat Kanalı')).toBe('inşaat kanalı');
        expect(
            foldChannelRuleText('İnşaat Kanalı').includes(
                foldChannelRuleText('inş')
            )
        ).toBe(true);
        expect(foldChannelRuleText('İnş')).toBe(foldChannelRuleText('inş'));
    });

    it.each([
        ['Ünlü Şef', 'ünlü şef'],
        ['ÇANAKKALE', 'çanakkale'],
        ['Первый канал HD', 'первый канал hd'],
        ['Ёжик', 'ёжик'],
        ['Йога для всех', 'йога для всех'],
        ['Ελλάδα Σήμερα', 'ελλάδα σήμερα'],
        ['Amélie', 'amélie'],
        ['Straße', 'straße'],
    ])(
        'keeps precomposed letters of other scripts intact: %s',
        (input, expected) => {
            expect(foldChannelRuleText(input)).toBe(expected);
        }
    );

    it.each([
        ['Amélie', 'Amélie'],
        ['İnşaat', 'İnşaat'],
        ['Ёжик', 'Ёжик'],
        ['Йога', 'Йога'],
        ['Ünlü', 'Ünlü'],
        ['Ά', 'Ά'],
    ])(
        'folds canonically equivalent spellings of %s to one string',
        (precomposed, decomposed) => {
            expect(foldChannelRuleText(decomposed)).toBe(
                foldChannelRuleText(precomposed)
            );
        }
    );

    it('stays accent-sensitive, unlike the diacritic-folding SQL index', () => {
        // The renderer filters were accent-sensitive before this helper and
        // stay so: only marks that cannot compose are dropped. Accent-blind
        // matching is the FTS index's own behaviour, not this fold's.
        expect(foldChannelRuleText('Amélie')).not.toBe(
            foldChannelRuleText('Amelie')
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
