import {
    compareAppVersions,
    parseAppVersion,
} from '@iptvnator/shared/interfaces';
import {
    WHATS_NEW_RELEASES,
    type WhatsNewCard,
    type WhatsNewRelease,
} from './whats-new.content';

/** How many cards one viewer sees. */
export const WHATS_NEW_CARD_LIMIT = 3;

/** What a card's conditions are checked against. */
export interface WhatsNewAudience {
    readonly desktop: boolean;
    readonly hasXtream: boolean;
}

/** The entry of the installed version's minor release. */
export function findWhatsNewRelease(
    version: string | null | undefined,
    releases: readonly WhatsNewRelease[] = WHATS_NEW_RELEASES
): WhatsNewRelease | null {
    const core = parseAppVersion(version)?.core;
    if (!core) return null;
    const minor = `${core[0]}.${core[1]}`;
    return releases.find((release) => release.version === minor) ?? null;
}

/**
 * The releases Settings > About can show: everything with content up to the
 * installed version, so texts prepared for the next release stay hidden.
 */
export function listWhatsNewReleases(
    version: string | null | undefined,
    releases: readonly WhatsNewRelease[] = WHATS_NEW_RELEASES
): WhatsNewRelease[] {
    if (!version || !parseAppVersion(version)) return [];
    return releases.filter(
        (release) =>
            release.cards.length > 0 &&
            compareAppVersions(`${release.version}.0`, version) <= 0
    );
}

function fitsApp(card: WhatsNewCard, desktop: boolean): boolean {
    const app = card.for?.app;
    return !app || (app === 'desktop') === desktop;
}

/** The first cards of a release that suit this viewer. */
export function pickWhatsNewCards(
    release: WhatsNewRelease,
    { desktop, hasXtream }: WhatsNewAudience
): WhatsNewCard[] {
    return release.cards
        .filter(
            (card) =>
                fitsApp(card, desktop) &&
                (card.for?.source !== 'xtream' || hasXtream)
        )
        .slice(0, WHATS_NEW_CARD_LIMIT);
}

/**
 * The lines under "Also in this version": the titles of the cards that got no
 * place, except features this app does not have, then the release's own lines.
 */
export function listWhatsNewAlsoKeys(
    release: WhatsNewRelease,
    audience: WhatsNewAudience
): string[] {
    const shown = pickWhatsNewCards(release, audience);
    return [
        ...release.cards
            .filter(
                (card) =>
                    !shown.includes(card) && fitsApp(card, audience.desktop)
            )
            .map((card) => card.titleKey),
        ...release.alsoKeys,
    ];
}
