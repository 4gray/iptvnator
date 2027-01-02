import type { WhatsNewRelease } from './whats-new.content';
import {
    findWhatsNewRelease,
    listWhatsNewReleases,
    pickWhatsNewCards,
} from './whats-new.util';

const card = (id: string, condition?: object) => ({
    id,
    art: 'themes' as const,
    titleKey: `${id}-title`,
    textKey: `${id}-text`,
    ...(condition ? { for: condition } : {}),
});
const releases: WhatsNewRelease[] = [
    {
        version: '0.28',
        cards: [
            card('all'),
            card('desktop', { app: 'desktop' }),
            card('xtream', { source: 'xtream' }),
            card('web', { app: 'web' }),
            card('reserve'),
        ],
        alsoKeys: [],
    },
    { version: '0.27', cards: [card('old')], alsoKeys: [] },
    { version: '0.26', cards: [], alsoKeys: [] },
];

describe('whats-new.util', () => {
    it.each([
        ['0.28.0', '0.28'],
        ['0.28.3', '0.28'],
        ['0.29.0', undefined],
        ['junk', undefined],
    ])('finds the entry of %s', (version, expected) => {
        expect(findWhatsNewRelease(version, releases)?.version).toBe(expected);
    });

    it('lists releases with content up to the installed version', () => {
        const list = (version: string) =>
            listWhatsNewReleases(version, releases).map((r) => r.version);

        expect(list('0.28.1')).toEqual(['0.28', '0.27']);
        expect(list('0.27.1-nightly.20270101.1')).toEqual(['0.27']);
        expect(list('0.26.0')).toEqual([]);
    });

    it('picks the first three cards that suit the viewer', () => {
        const pick = (desktop: boolean, hasXtream: boolean) =>
            pickWhatsNewCards(releases[0], { desktop, hasXtream }).map(
                (c) => c.id
            );

        expect(pick(true, true)).toEqual(['all', 'desktop', 'xtream']);
        expect(pick(true, false)).toEqual(['all', 'desktop', 'reserve']);
        expect(pick(false, false)).toEqual(['all', 'web', 'reserve']);
    });
});
