import { computed, inject, Injectable } from '@angular/core';
import {
    epgOffsetMs,
    isLabEnabled,
    type SportsGuideResponse,
    type SportsSelection,
} from '@iptvnator/shared/interfaces';
import { EpgPreferencesService } from '../epg-preferences.service';
import { ParentalLockService } from '../parental-lock';
import { SettingsStore } from '../settings-store.service';
import { toDisplaySportsGuide } from './sports-guide-time';

export interface SportsGuideQuery {
    /** The day as the user sees it: local midnight to local midnight. */
    fromMs: number;
    toMs: number;
    playlistId?: string;
    selection?: SportsSelection;
    remainingOnly?: boolean;
    /** M3U playlists whose locked groups must be withheld. */
    m3uPlaylistIds?: readonly string[];
    refresh?: boolean;
}

/**
 * `off`: the lab or the EPG is switched off, nothing was read.
 * `unavailable`: this runtime has no programme database.
 * `stale`: the lock changed while the worker was reading; ask again.
 */
export type SportsGuideResult =
    | { status: 'ok'; guide: SportsGuideResponse }
    | { status: 'off' | 'unavailable' | 'stale' | 'failed' };

/**
 * Sports (Settings → Labs → Sports): matches in the imported XMLTV guide.
 * Desktop only; the PWA has no programme database. Times in an answer are
 * already corrected by the EPG offset.
 */
@Injectable({ providedIn: 'root' })
export class SportsGuideService {
    private readonly settings = inject(SettingsStore);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly epgPreferences = inject(EpgPreferencesService);

    /** The saved EPG time correction; the screen reloads when it changes. */
    readonly offsetMinutes = this.settings.resolvedEpgOffsetMinutes;
    readonly labEnabled = computed(() =>
        isLabEnabled(this.settings.labs?.(), 'sports')
    );
    readonly epgEnabled = this.epgPreferences.enabled;
    /** Bumps when the lock state changes; the screen reloads. */
    readonly lockVersion = this.parentalLock.version;

    get isAvailable(): boolean {
        return (
            typeof window !== 'undefined' &&
            typeof window.electron?.findSportsGuide === 'function'
        );
    }

    async load(
        query: SportsGuideQuery,
        nowMs = Date.now()
    ): Promise<SportsGuideResult> {
        const bridge = this.isAvailable ? window.electron : null;
        if (!bridge?.findSportsGuide) return { status: 'unavailable' };
        // No scan while the experiment or the guide is switched off.
        if (!this.labEnabled() || !(await this.epgPreferences.ready()))
            return { status: 'off' };
        const lockVersion = this.parentalLock.version();
        const offsetMs = epgOffsetMs(this.offsetMinutes());
        try {
            // Query in the provider's clock, show in the corrected one.
            const guide = await bridge.findSportsGuide({
                fromMs: query.fromMs - offsetMs,
                toMs: query.toMs - offsetMs,
                nowMs: nowMs - offsetMs,
                playlistId: query.playlistId || undefined,
                selection: query.selection,
                remainingOnly: query.remainingOnly,
                refresh: query.refresh,
                ...this.lockScope(query.m3uPlaylistIds ?? []),
            });
            // A reply from before a lock change may name channels now withheld.
            if (this.parentalLock.version() !== lockVersion)
                return { status: 'stale' };
            if (!guide) return { status: 'failed' };
            return {
                status: 'ok',
                guide: toDisplaySportsGuide(guide, offsetMs),
            };
        } catch {
            return { status: 'failed' };
        }
    }

    /** What the worker must withhold; Xtream locks are added by main. */
    private lockScope(playlistIds: readonly string[]): {
        withholdCatalog?: boolean;
        lockedM3uGroups?: Record<string, string[]>;
    } {
        if (!this.parentalLock.active()) return {};
        // The stored lock flags are not trusted while the lock withholds all.
        if (this.parentalLock.withholdsEverything())
            return { withholdCatalog: true };
        const lockedM3uGroups: Record<string, string[]> = {};
        for (const id of playlistIds) {
            const titles = this.parentalLock.lockedGroupTitles(id);
            if (titles.length) lockedM3uGroups[id] = titles;
        }
        return { lockedM3uGroups };
    }
}
