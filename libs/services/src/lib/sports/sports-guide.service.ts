import { computed, inject, Injectable, signal } from '@angular/core';
import {
    epgOffsetMs,
    isLabEnabled,
    type SportsFollows,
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
    /** App language, for team and league names. */
    locale?: string;
    /** Optional filters applied in the worker before the match cap. */
    sport?: string;
    league?: string;
    query?: string;
    liveOnly?: boolean;
    mineOnly?: boolean;
    follows?: SportsFollows;
}

const FOLLOWS_KEY = 'sports-follows';
const MAX_FOLLOWS = 200;
/** A pin ends with `@YYYY-MM-DD`; older ones are dropped on load. */
const PIN_DAYS = 3;

const keys = (value: unknown): string[] =>
    Array.isArray(value)
        ? value
              .filter(
                  (item): item is string =>
                      typeof item === 'string' &&
                      item.length > 0 &&
                      item.length <= 200
              )
              .slice(-MAX_FOLLOWS)
        : [];

/** Stored follows, tolerant of anything else under the same key. */
export function readSportsFollows(
    raw: string | null,
    nowMs = Date.now()
): SportsFollows {
    let value: Partial<Record<keyof SportsFollows, unknown>> = {};
    try {
        value = (raw && JSON.parse(raw)) || {};
    } catch {
        // Unreadable: start empty.
    }
    const oldest = new Date(nowMs - PIN_DAYS * 86_400_000)
        .toISOString()
        .slice(0, 10);
    return {
        teams: keys(value.teams),
        leagues: keys(value.leagues),
        pins: keys(value.pins).filter((pin) => {
            const day = pin.split('@')[1];
            return !day || day >= oldest;
        }),
    };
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

    private readonly followed = signal<SportsFollows>(
        readSportsFollows(this.stored())
    );
    /** Followed teams and leagues and pinned matches, kept on this device. */
    readonly follows = this.followed.asReadonly();

    setFollows(follows: SportsFollows): void {
        const next = readSportsFollows(JSON.stringify(follows));
        this.followed.set(next);
        try {
            localStorage.setItem(FOLLOWS_KEY, JSON.stringify(next));
        } catch {
            // Storage is full or blocked: the choice lasts for this session.
        }
    }

    private stored(): string | null {
        try {
            return localStorage.getItem(FOLLOWS_KEY);
        } catch {
            return null;
        }
    }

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
                locale: query.locale,
                ...(query.sport ? { sport: query.sport } : {}),
                ...(query.league ? { league: query.league } : {}),
                ...(query.query?.trim() ? { query: query.query.trim() } : {}),
                ...(query.liveOnly ? { liveOnly: true } : {}),
                ...(query.mineOnly
                    ? {
                          mineOnly: true,
                          follows: query.follows,
                          ...(offsetMs ? { displayOffsetMs: offsetMs } : {}),
                      }
                    : {}),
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
