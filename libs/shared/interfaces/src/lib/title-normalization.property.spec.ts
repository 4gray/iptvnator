import * as fc from 'fast-check';
import { normalizeTitleKeys } from './title-normalization.util';

// Generated titles: a fixed seed keeps CI repeatable, and a failure prints
// the shrunk counterexample to copy into an ordinary example test.
const RUN = { seed: 20270102, numRuns: 1000 };

const WORDS = [
    'The',
    'Matrix',
    'Dune',
    'Runner',
    'Amélie',
    'Лейка',
    'Ёлки',
    'Mission',
    'Boot',
    'Mile',
    '8',
    'II',
];
/** A plain name: words only, no tags, brackets or years. */
const plainTitle = fc
    .array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 4 })
    .map((words) => words.join(' '));

/** What providers put in front of a name. */
const leadingTag = fc.constantFrom(
    '',
    'EN | ',
    'EN|',
    'DE - ',
    'FR: ',
    '4K-DE - ',
    '|MULTI| ',
    'EXYU| ',
    'EN ¦ '
);
const trailingNoise = fc.constantFrom(
    '',
    ' (2021)',
    ' [4K]',
    ' {HEVC}',
    ' (2021) [MULTI]'
);
const providerTitle = fc
    .tuple(leadingTag, plainTitle, trailingNoise)
    .map(([tag, title, noise]) => tag + title + noise);

/** Anything that can stand before the tag without being part of the name. */
const before = fc.constantFrom(
    ' ',
    '  ',
    '\t',
    '\u00a0',
    '\ufeff',
    '[4K] ',
    '(2021) ',
    '{HEVC}',
    ' [4K] (2021) '
);

describe('normalizeTitleKeys, generated titles', () => {
    it('reads a tagged title the same after a space or a bracket group', async () => {
        await fc.assert(
            fc.property(before, providerTitle, (lead, title) => {
                expect(normalizeTitleKeys(lead + title)).toEqual(
                    normalizeTitleKeys(title)
                );
            }),
            RUN
        );
    });

    it('gives a tagged copy the key of the plain name', async () => {
        await fc.assert(
            fc.property(
                leadingTag,
                plainTitle,
                trailingNoise,
                (tag, title, noise) => {
                    expect(normalizeTitleKeys(tag + title + noise).exact).toBe(
                        normalizeTitleKeys(title).exact
                    );
                }
            ),
            RUN
        );
    });

    it('ignores letter case, accent form and repeated spaces in a name', async () => {
        await fc.assert(
            fc.property(plainTitle, (title) => {
                const key = normalizeTitleKeys(title).exact;
                expect(key).not.toBe('');
                for (const spelling of [
                    title.toUpperCase(),
                    title.toLowerCase(),
                    title.normalize('NFD'),
                    title.replace(/ /g, '   '),
                    `${title}\t`,
                ]) {
                    expect(normalizeTitleKeys(spelling).exact).toBe(key);
                }
            }),
            RUN
        );
    });
});
