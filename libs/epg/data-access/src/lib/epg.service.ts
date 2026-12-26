import { inject, Injectable, Injector } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { BehaviorSubject, from, Observable, of, Subject } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import {
    EpgChannelMetadata,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    SettingsStore,
} from '@iptvnator/services';
import {
    EpgLookupOptions,
    EpgRuntimeBridgeService,
} from './epg-runtime-bridge.service';
import type { EpgScheduleFeed } from './epg-schedule-feed';
import { EpgProgramCache } from './epg-program-cache';
import { EpgLookupLoader } from './epg-lookup-loader';
import type { EpgLookupContext } from './epg-lookup-context';
import {
    normalizeLookupChannelIds,
    normalizeLookupSourceUrls,
} from './epg-lookup-normalization.util';
import { normalizeEpgUrls } from '@iptvnator/shared/m3u-utils';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('EPG');

@Injectable({
    providedIn: 'root',
})
export class EpgService {
    private readonly injector = inject(Injector);
    private readonly notifications = inject(NotificationService);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly sourceSettings = inject(EpgSourceSettingsService);
    private readonly epgPreferences = inject(EpgPreferencesService);

    constructor() {
        let wasEnabled = this.epgPreferences.enabled();
        this.sourceSettings.changed$.subscribe(() => {
            this.clearCache();
            this.currentEpgPrograms.next([]);
            const enabled = this.epgPreferences.enabled();
            this.epgAvailable.next(enabled);
            if (enabled && !wasEnabled) {
                void this.fetchEpg(
                    this.sourceSettings.getFetchableSourceUrls()
                );
            }
            wasEnabled = enabled;
            if (!enabled) return;
            // Lists and guides hold answers of the previous source set.
            this.epgDataRefreshed.next();
            // The remaining sources may still carry the channel's schedule.
            this.withScheduleFeed((feed) => feed.refill());
        });
        // An import finished anywhere — a refresh or retry from Settings,
        // a startup or background import — replaces the stored programmes,
        // also before any channel was opened (the airing cache).
        this.epgBridge.onProgress?.((progress) => {
            if (progress.status === 'complete') this.refreshEpgData();
        });
    }

    /** Loaded with the first channel opened (`epg-schedule-feed.ts`). */
    private scheduleFeed: Promise<EpgScheduleFeed> | null = null;

    /** The dynamic import; a field so specs can substitute it. */
    loadScheduleFeed = () => import('./epg-schedule-feed');

    private epgAvailable = new BehaviorSubject<boolean>(false);
    private epgDataRefreshed = new Subject<void>();
    private currentEpgPrograms = new BehaviorSubject<EpgProgram[]>([]);

    /** 60 s "currently airing" memory, keyed by scope + display offset. */
    private readonly programCache = new EpgProgramCache(
        () => this.epgOffsetMinutes(),
        () => this.sourceSettings.guard()
    );

    /** The whole "what is on air" scope ladder, single channel or batch. */
    private readonly lookupContext: EpgLookupContext = {
        bridge: this.epgBridge,
        cache: this.programCache,
        guard: () => (source) =>
            source.pipe(
                this.sourceSettings.guard(),
                this.epgPreferences.guard()
            ),
        offsetMinutes: () => this.epgOffsetMinutes(),
        clockMs: () => this.epgClockMs(),
        globalSourceUrls: (excluding) => this.getGlobalEpgSourceUrls(excluding),
    };
    private readonly lookups = new EpgLookupLoader(
        this.lookupContext,
        () => this.epgPreferences.enabled(),
        () => this.sourceSettings.revision()
    );

    /** Display offset every "currently airing" decision in here is made with. */
    private epgOffsetMinutes(): number {
        return this.settingsStore.resolvedEpgOffsetMinutes();
    }

    /**
     * Wall-clock now expressed in the provider's uncorrected EPG clock. Raw
     * programme rows are compared against this instant, so the row picked
     * as "now" is the one the UI also renders as "now" once it shifts the
     * times for display (`epg-display-offset.util.ts`, clock form).
     */
    private epgClockMs(): number {
        return epgProviderClockMs(Date.now(), this.epgOffsetMinutes());
    }

    readonly epgAvailable$ = this.epgAvailable.asObservable();
    /** Emits whenever stored EPG data, its sources or mappings change. */
    readonly epgDataRefreshed$ = this.epgDataRefreshed.asObservable();
    readonly currentEpgPrograms$ = this.currentEpgPrograms.asObservable();

    /**
     * Fetches EPG from the given URLs
     */
    async fetchEpg(urls: string[]): Promise<void> {
        if (!this.epgBridge.supportsImport) return;

        // Filter out empty and duplicate URLs and send all URLs at once.
        const revision = this.sourceSettings.revision();
        await this.settingsStore.loadSettings();
        if (!this.epgPreferences.enabled()) return;
        await this.sourceSettings.waitForReconciliation();
        const validUrls = this.sourceSettings.retainCurrentSources(
            normalizeEpgUrls(urls),
            revision
        );
        if (validUrls.length === 0) return;

        from(
            this.epgBridge.fetchEpg(
                validUrls,
                this.settingsStore.getTrustOptions()
            )
        )
            .pipe(
                this.sourceSettings.guard(),
                this.epgPreferences.guard(),
                tap((result) => {
                    if (result === null || result.cancelled) return;

                    if (result.success) {
                        this.refreshEpgData();
                        this.epgAvailable.next(true);
                    } else {
                        this.epgAvailable.next(false);
                        // With progress reporting, every failed source is a
                        // row of the import panel, with its error and a
                        // Retry; a toast would repeat the backend's text
                        // beside that row. A runtime that imports without
                        // reporting progress has no row, so it keeps the
                        // generic toast.
                        if (!this.epgBridge.supportsProgress) {
                            this.showErrorSnackbar();
                        }
                    }
                }),
                catchError((err) => {
                    logger.error('EPG fetch error:', err);
                    this.epgAvailable.next(false);
                    this.showErrorSnackbar();
                    return of(null);
                })
            )
            .subscribe();
    }

    /** Reads a channel's schedule into `currentEpgPrograms$`. */
    getChannelPrograms(channelId: string, archiveDays = 0): void {
        if (!this.epgBridge.supportsProgramLookup) return;
        this.scheduleFeed ??= this.loadScheduleFeed().then(
            ({ EpgScheduleFeed }) =>
                new EpgScheduleFeed(
                    this.lookupContext,
                    this.epgPreferences,
                    this.injector,
                    this.currentEpgPrograms,
                    this.epgAvailable,
                    () => this.showErrorSnackbar()
                )
        );
        this.withScheduleFeed((feed) => feed.read(channelId, archiveDays));
    }

    /**
     * A channel without an EPG key was opened: its panel is empty, and a
     * later refill must not bring back the previous channel's schedule.
     */
    clearSchedule(): void {
        this.withScheduleFeed((feed) => feed.clear());
    }

    /**
     * The stored EPG changed (an import, a mapping): drop the "currently
     * airing" cache and read the open channel's schedule again, so its
     * programme panel does not stay empty or stale until the next zap.
     */
    refreshEpgData(): void {
        this.clearCache();
        this.epgDataRefreshed.next();
        this.withScheduleFeed((feed) => feed.refill());
    }

    /** In call order, once the feed is loaded; nothing before a first zap. */
    private withScheduleFeed(run: (feed: EpgScheduleFeed) => void): void {
        const pending = this.scheduleFeed;
        void pending?.then(run, () => {
            if (this.scheduleFeed === pending) this.scheduleFeed = null;
        });
    }

    /**
     * The generic EPG failure toast, for failures no import panel row
     * reports (the bridge call itself, a programme lookup).
     */
    private showErrorSnackbar(): void {
        this.notifications.error('EPG.ERROR');
    }

    /**
     * Gets the current EPG program for a specific channel (with caching)
     * @param channelId Channel ID (tvg-id or channel name)
     * @returns Observable of current program or null
     */
    getCurrentProgramForChannel(
        channelId: string,
        options?: EpgLookupOptions
    ): Observable<EpgProgram | null> {
        if (
            !this.epgPreferences.enabled() ||
            !this.epgBridge.supportsProgramLookup ||
            !channelId
        ) {
            return of(null);
        }
        return this.lookups.run(
            ({ single }) => single.forChannel(channelId, options),
            null
        );
    }

    /**
     * Gets current programs for multiple channels (batch operation)
     * @param channelIds Array of channel IDs
     * @returns Observable of Map with channelId -> current program
     */
    getCurrentProgramsForChannels(
        channelIds: string[],
        options?: EpgLookupOptions
    ): Observable<Map<string, EpgProgram | null>> {
        if (
            !this.epgPreferences.enabled() ||
            !this.epgBridge.supportsProgramLookup
        ) {
            return of(new Map());
        }
        if (!channelIds || channelIds.length === 0) {
            return of(new Map());
        }
        return this.lookups.run(
            ({ current }) => current.forChannels(channelIds, options),
            new Map<string, EpgProgram | null>()
        );
    }

    getChannelMetadataForChannels(
        channelIds: string[],
        options?: EpgLookupOptions
    ): Observable<Map<string, EpgChannelMetadata | null>> {
        if (
            !this.epgPreferences.enabled() ||
            !this.epgBridge.supportsChannelMetadata
        ) {
            return of(new Map());
        }

        const normalizedChannelIds = normalizeLookupChannelIds(channelIds);
        if (normalizedChannelIds.length === 0) {
            return of(new Map());
        }

        return this.lookups.run(
            ({ metadata }) =>
                metadata.forChannels(
                    normalizedChannelIds,
                    normalizeLookupSourceUrls(options)
                ),
            new Map<string, EpgChannelMetadata | null>()
        );
    }

    private getGlobalEpgSourceUrls(excluding: string[] = []): string[] {
        const excludedUrls = new Set(excluding);
        return normalizeEpgUrls(
            this.settingsStore.getSettings().epgUrl ?? []
        ).filter((url) => !excludedUrls.has(url));
    }

    /**
     * Clears the program cache (useful when EPG is refreshed)
     */
    clearCache(): void {
        this.programCache.clear();
    }
}
