import type { PersonalScope } from '../profiles/profile-scope';

/** Optional server-backed display/search preferences, not an access policy. */
export const CATEGORY_SELECTION_CAPABILITY = 'category-selection-v1';
export const CATEGORY_SELECTION_MAX_CHOICES = 10_000;
export const CATEGORY_SELECTION_MAX_ID_LENGTH = 512;

export type CategorySelectionProvider = 'xtream' | 'stalker' | 'm3u';
export type CategorySelectionSection = 'live' | 'radio' | 'movie' | 'series';

/** Only exact server-issued source identity and provider section determine scope. */
export interface CategorySelectionAddress {
    readonly instanceId: string;
    readonly sourceId: string;
    readonly sourceIncarnation: string;
    readonly provider: CategorySelectionProvider;
    readonly section: CategorySelectionSection;
    readonly scope: PersonalScope;
}

export interface CategorySelectionChoice {
    readonly categoryId: string;
    readonly enabled: boolean;
}

export interface CategorySelectionBaseline {
    /** Zero is never explicitly initialized; the first explicit edit establishes revision 1. */
    readonly revision: number;
    /** Fresh household selections are visible by default, including new categories. */
    readonly defaultEnabled: boolean;
    readonly choices: readonly CategorySelectionChoice[];
}

export interface CategorySelectionOverrides {
    /** Zero is never explicitly initialized; the first explicit edit establishes revision 1. */
    readonly revision: number;
    /** Explicit choices are retained even when equal to the current baseline. */
    readonly choices: readonly CategorySelectionChoice[];
}

export interface CategorySelectionSnapshot {
    readonly version: 1;
    readonly address: CategorySelectionAddress;
    readonly baseline: CategorySelectionBaseline;
    /** Shared household view has null; named profiles always have their own row. */
    readonly overrides: CategorySelectionOverrides | null;
    /** Strong opaque revision ETag covering both effective input rows. */
    readonly etag: string;
}

export interface CategorySelectionChange {
    readonly categoryId: string;
    /** null removes only this explicit choice and resumes inheritance. */
    readonly enabled: boolean | null;
}

export interface CategorySelectionPatch {
    readonly sourceIncarnation: string;
    readonly changes: readonly CategorySelectionChange[];
    /** Household-only: absent leaves the current default unchanged. */
    readonly defaultEnabled?: boolean;
}
