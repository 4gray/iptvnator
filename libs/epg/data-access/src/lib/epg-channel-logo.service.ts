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

/** Most recently requested keys re-asked after an invalidation. */
const RECENT_LIMIT = 1_000;
const SCOPE_SEPARATOR = '\u0000';

/**
 * Channel logos from the imported XMLTV guide (`<channel><icon>`), for
 * lists that render rows lazily (Xtream live, guide dialogs).
 *
 * Cost model: callers hand in the ids of the rows on screen. Ids already
 * answered (with or without an icon) or in flight are skipped, the rest
 * are coalesced within one microtask into one batched metadata read per
 * source scope. `sourceUrls` scopes a lookup like the programme lookups do
 * (playlist-local guides first, Settings-managed sources as fallback);
 * without it only the Settings-managed sources are read. Answers are
 * cached per scope until the EPG sources change or an import completes,
 * so scrolling back and forth costs no IPC; on invalidation the rows asked
 * for most recently (those on screen) are fetched again, so a background
 * import does not blank them. `version` ticks once per answered batch.
 */
@Injectable({ providedIn: 'root' })
export class EpgChannelLogoService {
    private readonly epgService = inject(EpgService);
    private readonly bridge = inject(EpgRuntimeBridgeService);
    private readonly preferences = inject(EpgPreferencesService);
    private readonly sources = inject(EpgSourceSettingsService);

    /** scoped key → icon URL; '' when the guide has no icon for it. */
    private readonly cache = new Map<string, string>();
    /** scope → source URLs and the ids waiting for the next flush. */
    private readonly pending = new Map<
        string,
        { sourceUrls: string[]; ids: Set<string> }
    >();
    private readonly inFlight = new Set<string>();
    /** Recently requested keys, oldest first, with their scope's URLs. */
    private readonly recent = new Map<string, string[]>();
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
    iconFor(
        id: string | null | undefined,
        sourceUrls: readonly string[] = []
    ): string {
        this.versionSignal();
        const trimmed = id?.trim();
        return trimmed
            ? (this.cache.get(scopedKey(sourceUrls, trimmed)) ?? '')
            : '';
    }

    /** The logo to show for a row: see `pickChannelLogo`. */
    logoFor(
        ownLogo: string | null | undefined,
        epgId: string | null | undefined,
        preferEpg: boolean,
        sourceUrls: readonly string[] = []
    ): string {
        return pickChannelLogo(
            ownLogo,
            this.iconFor(epgId, sourceUrls),
            preferEpg
        );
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
        preferEpg: boolean,
        sourceUrls: readonly string[] = []
    ): void {
        const ids: string[] = [];
        for (const row of rows) {
            if (row.epgId && (preferEpg || !row.logo?.trim())) {
                ids.push(row.epgId);
            }
        }
        this.request(ids, sourceUrls);
    }

    /** Queue lookups for ids not answered yet. Cheap to call on every scroll. */
    request(
        ids: Iterable<string | null | undefined>,
        sourceUrls: readonly string[] = []
    ): void {
        if (!this.available) return;
        const urls = [...sourceUrls];
        const scope = scopeOf(urls);
        for (const id of ids) {
            const trimmed = id?.trim();
            if (!trimmed) continue;
            const key = scope + SCOPE_SEPARATOR + trimmed;
            this.remember(key, urls);
            if (this.cache.has(key) || this.inFlight.has(key)) continue;
            const group = this.pending.get(scope) ?? {
                sourceUrls: urls,
                ids: new Set<string>(),
            };
            group.ids.add(trimmed);
            this.pending.set(scope, group);
        }
        if (this.pending.size === 0 || this.flushQueued) return;
        this.flushQueued = true;
        queueMicrotask(() => this.flush());
    }

    private remember(key: string, sourceUrls: string[]): void {
        this.recent.delete(key);
        this.recent.set(key, sourceUrls);
        if (this.recent.size > RECENT_LIMIT) {
            this.recent.delete(this.recent.keys().next().value as string);
        }
    }

    private flush(): void {
        this.flushQueued = false;
        const groups = [...this.pending.values()];
        this.pending.clear();
        for (const { sourceUrls, ids } of groups) {
            const list = [...ids];
            for (let i = 0; i < list.length; i += LOGO_REQUEST_CHUNK) {
                this.fetch(list.slice(i, i + LOGO_REQUEST_CHUNK), sourceUrls);
            }
        }
    }

    private fetch(ids: string[], sourceUrls: string[]): void {
        const generation = this.generation;
        const scope = scopeOf(sourceUrls);
        const keys = ids.map((id) => scope + SCOPE_SEPARATOR + id);
        keys.forEach((key) => this.inFlight.add(key));
        const done = () => keys.forEach((key) => this.inFlight.delete(key));
        this.epgService
            .getChannelMetadataForChannels(
                ids,
                sourceUrls.length > 0 ? { sourceUrls } : undefined
            )
            .pipe(take(1))
            .subscribe({
                next: (metadata) => {
                    if (generation !== this.generation) return;
                    done();
                    // A failed or disabled read answers an empty map: leave
                    // those ids uncached so the next request retries them.
                    if (metadata.size === 0) return;
                    if (this.cache.size + ids.length > LOGO_CACHE_LIMIT) {
                        this.cache.clear();
                    }
                    ids.forEach((id, index) =>
                        this.cache.set(
                            keys[index],
                            metadata.get(id)?.iconUrl?.trim() || ''
                        )
                    );
                    this.versionSignal.update((v) => v + 1);
                },
                error: () => {
                    if (generation === this.generation) done();
                },
            });
    }

    private invalidate(): void {
        this.generation++;
        this.cache.clear();
        this.inFlight.clear();
        this.pending.clear();
        this.versionSignal.update((v) => v + 1);
        // Rows on screen keep their logo: ask again for what was asked last.
        const byScope = new Map<string, { urls: string[]; ids: string[] }>();
        for (const [key, urls] of this.recent) {
            const [scope, id] = key.split(SCOPE_SEPARATOR);
            const group = byScope.get(scope) ?? { urls, ids: [] };
            group.ids.push(id);
            byScope.set(scope, group);
        }
        for (const { urls, ids } of byScope.values()) this.request(ids, urls);
    }
}

function scopeOf(sourceUrls: readonly string[]): string {
    return sourceUrls.length > 0 ? [...sourceUrls].sort().join('\n') : '';
}

function scopedKey(sourceUrls: readonly string[], id: string): string {
    return scopeOf(sourceUrls) + SCOPE_SEPARATOR + id;
}

/**
 * Guide-row helper over `EpgChannelLogoService` and the
 * `preferEpgChannelLogos` setting: `logo` for `EpgGuideSource.channelLogo`,
 * `request` for the rows of a loaded window.
 */
export function injectGuideChannelLogos<T extends { logoUrl: string | null }>(
    epgIdOf: (row: T) => string | null | undefined,
    sourceUrls: () => readonly string[] = () => []
) {
    const logos = inject(EpgChannelLogoService);
    const settings = inject(SettingsStore);
    const preferEpg = () => settings.preferEpgChannelLogos?.() ?? false;
    const request = (rows: readonly T[]): void =>
        logos.requestFor(
            rows.map((row) => ({ logo: row.logoUrl, epgId: epgIdOf(row) })),
            untracked(preferEpg),
            untracked(sourceUrls)
        );
    return {
        request,
        logo: (row: T): string | null =>
            logos.logoFor(
                row.logoUrl,
                epgIdOf(row),
                preferEpg(),
                sourceUrls()
            ) || null,
    };
}
