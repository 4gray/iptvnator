import { Injectable, inject, linkedSignal, signal } from '@angular/core';
import {
    TmdbEnrichmentService,
    TmdbRuntimeService,
    tmdbBackdropUrl,
    tmdbPosterUrl,
    type TmdbMatchChoice,
    type TmdbMatchIdentity,
    type TmdbMatchService,
} from '@iptvnator/shared/tmdb-runtime';
import { extractYear } from '@iptvnator/shared/interfaces';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    DashboardTmdbMatchItem,
    buildDashboardTmdbAttempts,
    dashboardTmdbLookupKey,
    dashboardTmdbMatchIdentity,
    dashboardTmdbChoiceToken,
    resolveDashboardTmdbDetails,
    type DashboardTmdbPosterOptions,
} from '@iptvnator/workspace/dashboard/data-access';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('DashboardData');

/** TMDB metadata for featured titles and Continue Watching posters. */
export interface DashboardHeroTmdbExtras {
    readonly backdropUrl: string | null;
    readonly posterUrl: string | null;
    readonly rating: string | null;
    readonly genres: readonly string[];
    /** TMDB plot, in the enrichment language; null when TMDB has none */
    readonly overview: string | null;
    /** Release (movie) or first-air (series) year */
    readonly year: number | null;
}

/** Everything the hero lookup reads off an activity row */
export type DashboardHeroTmdbItem = DashboardTmdbMatchItem;

const MAX_HERO_GENRES = 2;

/**
 * Best-effort TMDB extras for the hero slides (backdrop, rating, genres,
 * overview, year), and fallback posters for Continue Watching.
 * Goes through the enrichment facade, so items already opened in a detail
 * view resolve from the SQLite cache without network. Found extras are
 * memoized per lookup identity for the session — dashboard revisits skip
 * the IPC round-trip; a lookup that found nothing is asked again.
 *
 * The lookup attempts and their identity key are shared with the
 * recommendations rail (`dashboard-tmdb-lookup.util.ts`), so the two can
 * never disagree about how an activity row resolves to TMDB.
 */
@Injectable({ providedIn: 'root' })
export class DashboardHeroTmdbService {
    private readonly enrichment = inject(TmdbEnrichmentService);
    private readonly runtime = inject(TmdbRuntimeService);
    // Discard work started with different credentials or a different locale.
    private readonly lookupRevision = linkedSignal({
        source: () =>
            [this.runtime.apiKey(), this.enrichment.language()] as const,
        computation: ([key, language], previous): number =>
            previous?.source[0] === key && previous.source[1] === language
                ? previous.value
                : (previous?.value ?? 0) + 1,
    });
    private readonly memo = new Map<
        string,
        Promise<DashboardHeroTmdbExtras | null>
    >();
    /**
     * The viewer's TMDB match choices, once their store has loaded. A signal:
     * keys computed before it loaded lack the choice, and must be computed
     * again (the presenter's effect reads `keyFor`). Loaded on first use
     * with TMDB on, so the store stays off startup.
     */
    private readonly matches = signal<TmdbMatchService | null>(null);
    private matchLoad: Promise<TmdbMatchService | null> | null = null;

    private loadMatches(): Promise<TmdbMatchService | null> {
        const loaded = this.matches();
        if (loaded || !this.enrichment.isEnabled()) {
            return Promise.resolve(loaded);
        }
        return (this.matchLoad ??= (
            this.enrichment.getMatches?.() ?? Promise.resolve(null)
        ).then((matches) => {
            this.matchLoad = null;
            this.matches.set(matches);
            return matches;
        }));
    }

    private readonly recoveredExtras = signal(
        new Map<string, DashboardHeroTmdbExtras>()
    );

    recoveredExtrasFor(key: string): DashboardHeroTmdbExtras | undefined {
        return this.recoveredExtras().get(JSON.stringify([key]));
    }

    favoriteRecoveryFor(
        item: DashboardHeroTmdbItem,
        position: PlaybackPositionData | null,
        url: string | undefined
    ): DashboardHeroTmdbExtras | undefined {
        if (!url) return undefined;
        const key = this.keyFor(item, position, url);
        return this.recoveredExtras().get(JSON.stringify([key, url]));
    }

    private publishRecovery(
        key: string,
        extras: DashboardHeroTmdbExtras,
        failedFavoritePosterUrl?: string
    ): void {
        const recoveryKey = JSON.stringify(
            failedFavoritePosterUrl ? [key, failedFavoritePosterUrl] : [key]
        );
        this.recoveredExtras.update((current) =>
            new Map(current).set(recoveryKey, extras)
        );
    }

    /** Reactive when read inside a computed (settings signal underneath) */
    isEnabled(): boolean {
        return this.enrichment.isEnabled();
    }

    choiceFor(item: DashboardHeroTmdbItem): TmdbMatchChoice | null | undefined {
        const identity = dashboardTmdbMatchIdentity(item);
        if (!identity) return null;
        void this.loadMatches();
        return this.matches()?.read(identity);
    }

    /**
     * Identity of the lookup for an item — the memo key, and the staleness
     * guard callers compare against while a request is in flight. The TMDB
     * language is part of it because the overview and genres are localized.
     * The credential revision lets open dashboards retry after a key change.
     */
    keyFor(
        item: DashboardHeroTmdbItem,
        position?: PlaybackPositionData | null,
        failedFavoritePosterUrl?: string
    ): string {
        // The viewer's match choice too: a title re-matched in its detail
        // view must not keep the previous match's extras.
        void this.loadMatches();
        const matches = this.matches();
        const identity = dashboardTmdbMatchIdentity(item, position);
        return this.lookupKey(
            item,
            identity,
            identity && matches?.read(identity),
            failedFavoritePosterUrl
        );
    }

    private lookupKey(
        item: DashboardHeroTmdbItem,
        identity: TmdbMatchIdentity | null,
        choice: TmdbMatchChoice | null | undefined,
        failedFavoritePosterUrl?: string
    ): string {
        // The presenter also caches by this key. A cold request can load a
        // manual choice, so it must not share the final automatic key.
        const matchKey = !identity
            ? ''
            : choice === undefined
              ? `pending:${JSON.stringify(identity)}`
              : dashboardTmdbChoiceToken(choice, identity.mediaType);
        return `${this.lookupRevision()}//${dashboardTmdbLookupKey(item, failedFavoritePosterUrl)}//${matchKey}`;
    }

    getExtras(
        item: DashboardHeroTmdbItem,
        position?: PlaybackPositionData | null,
        expectedKey?: string,
        poster?: DashboardTmdbPosterOptions
    ): Promise<DashboardHeroTmdbExtras | null> {
        const identity = dashboardTmdbMatchIdentity(item, position);
        if (
            !this.enrichment.isEnabled() ||
            (!identity &&
                buildDashboardTmdbAttempts(
                    item,
                    poster?.failedFavoritePosterUrl
                ).length === 0)
        ) {
            return Promise.resolve(null);
        }

        const matches = this.matches();
        if (identity && !matches) {
            const loading = this.loadMatches();
            // Signal consumers re-evaluate under the resolved key. Until
            // then a pending match must not look like a completed miss.
            if (expectedKey !== undefined) return loading.then(() => null);
            return loading.then((matches) =>
                matches
                    ? this.getExtras(item, position, undefined, poster)
                    : null
            );
        }
        const choice = identity && matches?.read(identity);
        const key = this.lookupKey(
            item,
            identity,
            choice,
            poster?.failedFavoritePosterUrl
        );
        if (expectedKey !== undefined && expectedKey !== key) {
            return Promise.resolve(null);
        }
        const cached = this.memo.get(key);
        const failedPosterUrls = poster?.failedPosterUrls;
        if (cached && !failedPosterUrls?.length) {
            if (!poster?.retryMissingPoster) return cached;
            return cached.then((extras) => {
                if (extras?.posterUrl) return extras;
                const current = this.memo.get(key);
                if (current && current !== cached) return current;
                this.memo.delete(key);
                return this.getExtras(item, position, key, poster);
            });
        }

        const revision = this.lookupRevision();
        const pending = this.loadExtras(
            item,
            identity,
            choice ?? null,
            poster
        ).then((extras) =>
            this.lookupRevision() === revision ? extras : null
        );
        if (failedPosterUrls?.length) {
            return pending.then(async (updated) => {
                if (
                    !updated?.posterUrl ||
                    failedPosterUrls.includes(updated.posterUrl)
                )
                    return updated;

                const current = this.memo.get(key);
                const previous = await current;
                const latest = this.memo.get(key);
                if (latest && latest !== current) return updated;

                const needsReplacement =
                    !previous?.posterUrl ||
                    failedPosterUrls.includes(previous.posterUrl);
                if (current !== cached && !needsReplacement) return updated;
                if (needsReplacement)
                    this.memo.set(key, Promise.resolve(updated));
                this.publishRecovery(key, updated);
                const favoriteUrl = poster?.failedFavoritePosterUrl;
                if (favoriteUrl)
                    this.publishRecovery(key, updated, favoriteUrl);
                return updated;
            });
        }
        this.memo.set(key, pending);
        // Only answers are kept for the session. A null may be a failed or
        // offline lookup, so the next visit asks again; a lasting miss is
        // remembered by the enrichment layer's own cache, not here.
        void pending.then((extras) => {
            if (this.memo.get(key) !== pending) return;
            if (extras === null) this.memo.delete(key);
            else if (poster && extras.posterUrl)
                this.publishRecovery(key, extras);
        });
        return pending;
    }

    /** Through the shared resolver, so the viewer's match choice holds. */
    private async loadExtras(
        item: DashboardHeroTmdbItem,
        identity: TmdbMatchIdentity | null,
        choice: TmdbMatchChoice | null,
        poster?: DashboardTmdbPosterOptions
    ): Promise<DashboardHeroTmdbExtras | null> {
        try {
            const resolved = await resolveDashboardTmdbDetails(
                this.enrichment,
                item,
                this.matches(),
                identity,
                choice,
                poster
            );
            return resolved?.details ? toHeroExtras(resolved.details) : null;
        } catch (error) {
            logger.warn('Dashboard hero TMDB extras failed:', error);
            return null;
        }
    }
}

function toHeroExtras(details: {
    backdrop_path?: string | null;
    poster_path?: string | null;
    vote_average?: number;
    vote_count?: number;
    genres?: { name?: string }[];
    overview?: string;
    release_date?: string;
    first_air_date?: string;
}): DashboardHeroTmdbExtras {
    const rating =
        (details.vote_count ?? 0) > 0 && details.vote_average
            ? details.vote_average.toFixed(1)
            : null;

    return {
        backdropUrl: tmdbBackdropUrl(details.backdrop_path),
        posterUrl: tmdbPosterUrl(details.poster_path),
        rating,
        genres: (details.genres ?? [])
            .map((genre) => genre.name)
            .filter((name): name is string => Boolean(name))
            .slice(0, MAX_HERO_GENRES),
        overview: details.overview?.trim() || null,
        year: extractYear(details.release_date ?? details.first_air_date),
    };
}
