import { inject, Injectable, signal, untracked } from '@angular/core';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    SettingsStore,
} from '@iptvnator/services';
import { take } from 'rxjs/operators';
import { EpgRuntimeBridgeService } from './epg-runtime-bridge.service';
import { EpgService } from './epg.service';

/** Ids per IPC call; the main process chunks again below this. */
const LOGO_REQUEST_CHUNK = 500;
/** Cache bound; a full reset is cheaper than LRU bookkeeping at this size. */
const LOGO_CACHE_LIMIT = 20_000;

/**
 * Pick the logo to show for a channel. The playlist (or provider) logo wins
 * unless the user prefers guide logos; either side fills an empty other.
 */
export function pickChannelLogo(
    playlistLogo: string | null | undefined,
    epgLogo: string | null | undefined,
    preferEpg: boolean
): string {
    const own = playlistLogo?.trim() || '';
    const guide = epgLogo?.trim() || '';
    return preferEpg ? guide || own : own || guide;
}

/**
 * Channel logos from the imported XMLTV guide (`<channel><icon>`), for
 * lists that render rows lazily (Xtream live, guide dialogs).
 *
 * Cost model: callers hand in the ids of the rows on screen. Ids already
 * answered (with or without an icon) or in flight are skipped, the rest
 * are coalesced within one microtask into a single batched metadata read
 * over the Settings-managed EPG sources. Answers are cached until the EPG
 * sources change or an import completes, so scrolling back and forth costs
 * no IPC. `version` ticks once per answered batch, so a template reading
 * `iconFor()` re-renders once per batch rather than once per id.
 */
@Injectable({ providedIn: 'root' })
export class EpgChannelLogoService {
    private readonly epgService = inject(EpgService);
    private readonly bridge = inject(EpgRuntimeBridgeService);
    private readonly preferences = inject(EpgPreferencesService);
    private readonly sources = inject(EpgSourceSettingsService);

    /** id → icon URL, '' when the guide has the channel without an icon or not at all. */
    private readonly cache = new Map<string, string>();
    private readonly pending = new Set<string>();
    private readonly inFlight = new Set<string>();
    private flushQueued = false;
    private generation = 0;
    private readonly versionSignal = signal(0);
    readonly version = this.versionSignal.asReadonly();

    constructor() {
        this.sources.changed$.subscribe(() => this.invalidate());
        this.bridge.onProgress((progress) => {
            if (progress.status === 'complete') this.invalidate();
        });
    }

    /** Whether guide logos can be looked up in this runtime at all. */
    get available(): boolean {
        return (
            this.preferences.enabled() && this.bridge.supportsChannelMetadata
        );
    }

    /**
     * Icon URL for `id`, or '' when unknown. Reads `version`, so a caller in
     * a template or computed re-runs when a batch lands.
     */
    iconFor(id: string | null | undefined): string {
        this.versionSignal();
        const key = id?.trim();
        return key ? (this.cache.get(key) ?? '') : '';
    }

    /** The logo to show for a row: see `pickChannelLogo`. */
    logoFor(
        ownLogo: string | null | undefined,
        epgId: string | null | undefined,
        preferEpg: boolean
    ): string {
        return pickChannelLogo(ownLogo, this.iconFor(epgId), preferEpg);
    }

    /**
     * Queue lookups only for rows that can show a guide logo: all of them
     * when guide logos are preferred, otherwise those without their own.
     */
    requestFor(
        rows: Iterable<{
            logo: string | null | undefined;
            epgId: string | null | undefined;
        }>,
        preferEpg: boolean
    ): void {
        const ids: string[] = [];
        for (const row of rows) {
            if (row.epgId && (preferEpg || !row.logo?.trim())) {
                ids.push(row.epgId);
            }
        }
        this.request(ids);
    }

    /** Queue lookups for ids not answered yet. Cheap to call on every scroll. */
    request(ids: Iterable<string | null | undefined>): void {
        if (!this.available) return;
        for (const id of ids) {
            const key = id?.trim();
            if (key && !this.cache.has(key) && !this.inFlight.has(key)) {
                this.pending.add(key);
            }
        }
        if (this.pending.size === 0 || this.flushQueued) return;
        this.flushQueued = true;
        queueMicrotask(() => this.flush());
    }

    private flush(): void {
        this.flushQueued = false;
        const ids = [...this.pending];
        this.pending.clear();
        for (let i = 0; i < ids.length; i += LOGO_REQUEST_CHUNK) {
            this.fetch(ids.slice(i, i + LOGO_REQUEST_CHUNK));
        }
    }

    private fetch(ids: string[]): void {
        const generation = this.generation;
        ids.forEach((id) => this.inFlight.add(id));
        this.epgService
            .getChannelMetadataForChannels(ids)
            .pipe(take(1))
            .subscribe({
                next: (metadata) => {
                    if (generation !== this.generation) return;
                    ids.forEach((id) => this.inFlight.delete(id));
                    // A failed or disabled read answers an empty map: leave
                    // those ids uncached so the next request retries them.
                    if (metadata.size === 0) return;
                    if (this.cache.size + ids.length > LOGO_CACHE_LIMIT) {
                        this.cache.clear();
                    }
                    for (const id of ids) {
                        this.cache.set(
                            id,
                            metadata.get(id)?.iconUrl?.trim() || ''
                        );
                    }
                    this.versionSignal.update((v) => v + 1);
                },
                error: () => {
                    if (generation !== this.generation) return;
                    ids.forEach((id) => this.inFlight.delete(id));
                },
            });
    }

    private invalidate(): void {
        this.generation++;
        this.cache.clear();
        this.inFlight.clear();
        this.pending.clear();
        this.versionSignal.update((v) => v + 1);
    }
}

/**
 * Guide-row helper over `EpgChannelLogoService` and the
 * `preferEpgChannelLogos` setting: `logo` for `EpgGuideSource.channelLogo`,
 * `request` for the rows of a loaded window.
 */
export function injectGuideChannelLogos<T extends { logoUrl: string | null }>(
    epgIdOf: (row: T) => string | null | undefined
) {
    const logos = inject(EpgChannelLogoService);
    const settings = inject(SettingsStore);
    const preferEpg = () => settings.preferEpgChannelLogos?.() ?? false;
    return {
        logo: (row: T): string | null =>
            logos.logoFor(row.logoUrl, epgIdOf(row), preferEpg()) || null,
        request: (rows: readonly T[]): void =>
            logos.requestFor(
                rows.map((row) => ({ logo: row.logoUrl, epgId: epgIdOf(row) })),
                untracked(preferEpg)
            ),
    };
}
