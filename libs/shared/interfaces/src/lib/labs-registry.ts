import type { LabsSettings } from './labs-settings';

/**
 * The Labs registry: every experiment Settings → Labs offers, in page order.
 * Adding an experiment is described in `docs/architecture/labs.md`; the
 * Labs page and its requirement checklist render from this list.
 */

/** A lab's id: its boolean flag in `LabsSettings` carries the same name. */
export type LabId = 'explore';

/** What a lab can depend on; the Labs page knows how to check each. */
export type LabRequirementId =
    'tmdb' | 'tmdb-key' | 'desktop' | 'xtream' | 'epg';

/**
 * `required`: the lab shows nothing useful without it. `recommended`: a
 * part of the lab stays empty without it.
 */
export type LabRequirementLevel = 'required' | 'recommended';

export interface LabRequirement {
    readonly id: LabRequirementId;
    readonly level: LabRequirementLevel;
    readonly labelKey: string;
    /** What the lab gains from it, in one sentence. */
    readonly hintKey: string;
    /** Router link to where the user turns it on, when there is one. */
    readonly link?: readonly string[];
}

export interface LabDefinition {
    readonly id: LabId;
    /** Material Symbols ligature of the lab's glyph. */
    readonly icon: string;
    readonly titleKey: string;
    readonly descriptionKey: string;
    /** Where the lab lives once it is on. */
    readonly openLink?: readonly string[];
    readonly openLabelKey?: string;
    /** The lab's own settings page (a section id in the Labs nav group). */
    readonly optionsSection?: string;
    readonly requirements: readonly LabRequirement[];
}

export const LABS_REGISTRY: readonly LabDefinition[] = [
    {
        id: 'explore',
        icon: 'hub',
        titleKey: 'SETTINGS.LABS.EXPLORE',
        descriptionKey: 'SETTINGS.LABS.EXPLORE_DESCRIPTION',
        openLink: ['/workspace/explore'],
        openLabelKey: 'SETTINGS.LABS.OPEN_EXPLORE',
        optionsSection: 'explore',
        requirements: [
            {
                id: 'tmdb',
                level: 'required',
                labelKey: 'SETTINGS.LABS.REQ.TMDB',
                hintKey: 'SETTINGS.LABS.REQ.TMDB_HINT',
                link: ['/workspace/settings', 'tmdb'],
            },
            {
                id: 'tmdb-key',
                level: 'recommended',
                labelKey: 'SETTINGS.LABS.REQ.TMDB_KEY',
                hintKey: 'SETTINGS.LABS.REQ.TMDB_KEY_HINT',
                link: ['/workspace/settings', 'tmdb'],
            },
            {
                id: 'desktop',
                level: 'recommended',
                labelKey: 'SETTINGS.LABS.REQ.DESKTOP',
                hintKey: 'SETTINGS.LABS.REQ.DESKTOP_HINT',
            },
            {
                id: 'xtream',
                level: 'recommended',
                labelKey: 'SETTINGS.LABS.REQ.XTREAM',
                hintKey: 'SETTINGS.LABS.REQ.XTREAM_HINT',
                link: ['/workspace/sources'],
            },
            {
                id: 'epg',
                level: 'recommended',
                labelKey: 'SETTINGS.LABS.REQ.EPG',
                hintKey: 'SETTINGS.LABS.REQ.EPG_HINT',
                link: ['/workspace/settings', 'epg'],
            },
        ],
    },
];

export function isLabEnabled(
    labs: LabsSettings | null | undefined,
    id: LabId
): boolean {
    return labs?.[id] === true;
}

/** A copy of the settings with one lab switched. */
export function withLabEnabled(
    labs: LabsSettings,
    id: LabId,
    enabled: boolean
): LabsSettings {
    return { ...labs, [id]: enabled };
}

/** Requirement ids of a lab that are still unmet, required ones first. */
export function unmetLabRequirements(
    lab: LabDefinition,
    met: (id: LabRequirementId) => boolean
): LabRequirement[] {
    return lab.requirements
        .filter((requirement) => !met(requirement.id))
        .sort(
            (a, b) =>
                Number(b.level === 'required') - Number(a.level === 'required')
        );
}
