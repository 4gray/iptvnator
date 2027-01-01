import { computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { SettingsStore } from '@iptvnator/services';
import type { VodMoreMenuSection } from './vod-more-menu.model';

/** Menu id of "Explore connections" on every details page's "…" menu. */
export const EXPLORE_MENU_ACTION = 'explore';

/** The title a details page hands to Explore. */
export interface ExploreTarget {
    readonly tmdbId: number | null;
    readonly mediaType: 'movie' | 'tv';
    readonly title: string;
    readonly year?: string | null;
}

/**
 * Settings → Labs → Explore adds "Explore connections" as the menu's last
 * section while the lab is on.
 */
export function appendExploreMenuSection(
    sections: VodMoreMenuSection[],
    exploreEnabled: boolean
): VodMoreMenuSection[] {
    if (!exploreEnabled) return sections;
    return [
        ...sections,
        {
            items: [
                {
                    id: EXPLORE_MENU_ACTION,
                    labelKey: 'EXPLORE.MENU_ACTION',
                    icon: 'hub',
                    testId: 'vod-menu-explore',
                },
            ],
        },
    ];
}

/**
 * Query of `/workspace/explore` for a details page: its TMDB id when known,
 * otherwise its title and year for Explore to resolve.
 */
export function buildExploreQueryParams(
    input: ExploreTarget
): Record<string, string> {
    if (input.tmdbId && input.tmdbId > 0) {
        const node = `${input.mediaType}:${input.tmdbId}`;
        return { node, path: node };
    }
    return {
        kind: input.mediaType,
        title: input.title,
        ...(input.year ? { year: input.year } : {}),
    };
}

/**
 * The Explore entry of a details page's "…" menu: `withMenu` appends it while
 * the lab is on, `handle` opens Explore for the page's title and reports
 * whether the action was its own. Call in an injection context.
 */
export function injectExploreMenuEntry(target: () => ExploreTarget | null) {
    const router = inject(Router);
    const settingsStore = inject(SettingsStore);
    // Optional call: hosts and tests may provide a partial store.
    const enabled = computed(() => settingsStore.labs?.()?.explore === true);
    const open = (): void => {
        const current = target();
        if (!current?.title && !current?.tmdbId) return;
        void router.navigate(['/workspace/explore'], {
            queryParams: buildExploreQueryParams(current),
        });
    };
    return {
        enabled,
        open,
        withMenu: (sections: VodMoreMenuSection[]): VodMoreMenuSection[] =>
            appendExploreMenuSection(sections, enabled()),
        handle: (actionId: string): boolean => {
            if (actionId !== EXPLORE_MENU_ACTION) return false;
            open();
            return true;
        },
    };
}

/** A details page's TMDB match context as an Explore target. */
export function exploreTargetFromMatch(
    match: {
        readonly title: string;
        readonly tmdbId?: number | null;
        readonly identity: { readonly mediaType: 'movie' | 'tv' };
    } | null
): ExploreTarget | null {
    if (!match) return null;
    return {
        tmdbId: match.tmdbId ?? null,
        mediaType: match.identity.mediaType,
        title: match.title,
    };
}
