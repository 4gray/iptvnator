import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { version as appVersion } from '@package';
import { parseAppVersion } from '@iptvnator/shared/interfaces';
import { WHATS_NEW_RELEASES } from './whats-new.content';
import { findWhatsNewRelease, pickWhatsNewCards } from './whats-new.util';

const en: unknown = JSON.parse(
    readFileSync(
        resolve(process.cwd(), 'apps/web/src/assets/i18n/en.json'),
        'utf8'
    )
);

const text = (key: string): string =>
    key
        .split('.')
        .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)?.[part],
            en
        ) as string;

/** The first release with cards. */
const FIRST = [0, 27];

describe("What's new content", () => {
    it('has an entry for the version being released', () => {
        const core = parseAppVersion(appVersion)?.core ?? [0, 0, 0];
        const due =
            core[0] > FIRST[0] || (core[0] === FIRST[0] && core[1] >= FIRST[1]);

        // Fails on the version bump of a release nobody wrote cards for. Add
        // the entry, or one with empty lists when there is nothing to show.
        expect(!due || findWhatsNewRelease(appVersion) !== null).toBe(true);
    });

    describe.each(WHATS_NEW_RELEASES.map((r) => [r.version, r] as const))(
        '%s',
        (_, release) => {
            it('has at most five cards with unique ids', () => {
                expect(release.cards.length).toBeLessThanOrEqual(5);
                expect(new Set(release.cards.map((c) => c.id)).size).toBe(
                    release.cards.length
                );
            });

            it('keeps titles and texts short', () => {
                for (const card of release.cards) {
                    expect(text(card.titleKey).length).toBeLessThanOrEqual(45);
                    expect(text(card.textKey).length).toBeLessThanOrEqual(120);
                }
                for (const key of release.alsoKeys) {
                    expect(text(key)).toBeTruthy();
                }
            });

            it('has something for every kind of viewer', () => {
                if (!release.cards.length) return;
                for (const desktop of [true, false]) {
                    for (const hasXtream of [true, false]) {
                        expect(
                            pickWhatsNewCards(release, { desktop, hasXtream })
                        ).not.toHaveLength(0);
                    }
                }
            });
        }
    );
});
