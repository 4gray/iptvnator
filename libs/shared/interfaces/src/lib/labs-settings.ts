/**
 * Settings → Labs: experimental features, all off by default. A lab is
 * switched on and off immediately (it is not part of the staged settings
 * form), and a lab with options gets its own settings page while it is on.
 */

/** How many links the Explore map draws around its centre. */
export type ExploreMaxLinks = 8 | 12 | 16;

export const EXPLORE_MAX_LINKS_OPTIONS: readonly ExploreMaxLinks[] = [
    8, 12, 16,
];

export interface ExploreLabOptions {
    maxLinks: ExploreMaxLinks;
    /** Hide titles none of the user's sources has (people always stay). */
    availableOnly: boolean;
}

export interface LabsSettings {
    /** Explore: a map of how titles, people and sources connect. */
    explore: boolean;
    exploreOptions: ExploreLabOptions;
}

export const DEFAULT_EXPLORE_LAB_OPTIONS: ExploreLabOptions = {
    maxLinks: 12,
    availableOnly: false,
};

export const DEFAULT_LABS_SETTINGS: LabsSettings = {
    explore: false,
    exploreOptions: DEFAULT_EXPLORE_LAB_OPTIONS,
};

/** Anything not explicitly on stays off; unknown option values fall back. */
export function normalizeLabsSettings(value: unknown): LabsSettings {
    const input = isRecord(value) ? value : {};
    const options = isRecord(input['exploreOptions'])
        ? input['exploreOptions']
        : {};
    const maxLinks = options['maxLinks'];
    return {
        explore: input['explore'] === true,
        exploreOptions: {
            maxLinks: EXPLORE_MAX_LINKS_OPTIONS.includes(
                maxLinks as ExploreMaxLinks
            )
                ? (maxLinks as ExploreMaxLinks)
                : DEFAULT_EXPLORE_LAB_OPTIONS.maxLinks,
            availableOnly: options['availableOnly'] === true,
        },
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
