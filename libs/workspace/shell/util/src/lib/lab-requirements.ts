import {
    computed,
    DestroyRef,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { UnifiedRecentDataService } from '@iptvnator/portal/shared/data-access';
import { CatalogTitleMatchService, SettingsStore } from '@iptvnator/services';
import {
    ExploreAiringsService,
    ExploreGraphService,
} from '@iptvnator/shared/tmdb-runtime';
import type {
    LabDefinition,
    LabRequirementDefinition,
} from '@iptvnator/shared/interfaces';

/**
 * `ok` works in full, `partial` works in a reduced form, `missing` is
 * something the user can set up, `unavailable` cannot work on this runtime
 * (the desktop app has it).
 */
export type LabRequirementStatus = 'ok' | 'partial' | 'missing' | 'unavailable';

export interface LabRequirementState {
    readonly definition: LabRequirementDefinition;
    readonly status: LabRequirementStatus;
}

/** Runs in an injection context; the reader it returns is reactive. */
type LabRequirementCheck = () => () => LabRequirementStatus;

/**
 * Live status checks, by the `check` id of a lab requirement. A new lab
 * reuses these or adds its own here.
 */
export const LAB_REQUIREMENT_CHECKS: Readonly<
    Record<string, LabRequirementCheck>
> = {
    /** TMDB metadata is on and has a key to call with. */
    tmdb: () => {
        const graph = inject(ExploreGraphService);
        return () => (graph.tmdbEnabled ? 'ok' : 'missing');
    },
    network: () => {
        const online = signal(
            typeof navigator === 'undefined' || navigator.onLine !== false
        );
        if (typeof window !== 'undefined') {
            const update = () => online.set(navigator.onLine !== false);
            window.addEventListener('online', update);
            window.addEventListener('offline', update);
            inject(DestroyRef).onDestroy(() => {
                window.removeEventListener('online', update);
                window.removeEventListener('offline', update);
            });
        }
        return () => (online() ? 'ok' : 'missing');
    },
    /**
     * Xtream catalogs are matched in full by the desktop catalog matcher;
     * Stalker titles (and Xtream ones in the PWA) only through history and
     * favorites. M3U playlists have no movie pages to match.
     */
    library: () => {
        const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
        const matcher = inject(CatalogTitleMatchService);
        return () => {
            const all = playlists() ?? [];
            const xtream = all.some((playlist) => !!playlist.serverUrl);
            if (xtream && matcher.isAvailable) return 'ok';
            return xtream || all.some((playlist) => !!playlist.macAddress)
                ? 'partial'
                : 'missing';
        };
    },
    /** An XMLTV source is configured, on a runtime with a programme store. */
    epg: () => {
        const airings = inject(ExploreAiringsService);
        const settings = inject(SettingsStore);
        return () => {
            if (!airings.isAvailable) return 'unavailable';
            return (settings.epgUrl?.() ?? []).some((url) => !!url?.trim())
                ? 'ok'
                : 'missing';
        };
    },
    /** At least one movie or series was watched. */
    history: () => {
        const watched = signal(false);
        inject(UnifiedRecentDataService)
            .getRecentItems('all')
            .then((items) =>
                watched.set(items.some((item) => item.contentType !== 'live'))
            )
            .catch(() => undefined);
        return () => (watched() ? 'ok' : 'missing');
    },
};

/** A lab's requirements with their live status. Call in an injection context. */
export function injectLabRequirements(
    lab: LabDefinition
): Signal<LabRequirementState[]> {
    const readers = lab.requirements.map((definition) => ({
        definition,
        // An unregistered check reads as missing rather than as ready.
        read:
            LAB_REQUIREMENT_CHECKS[definition.check]?.() ??
            ((): LabRequirementStatus => 'missing'),
    }));
    return computed(() =>
        readers.map(({ definition, read }) => ({ definition, status: read() }))
    );
}

/** Requirements that could still be set up on this runtime. */
export function countMissingLabRequirements(
    states: readonly LabRequirementState[]
): number {
    return states.filter(
        ({ status }) => status === 'missing' || status === 'partial'
    ).length;
}
