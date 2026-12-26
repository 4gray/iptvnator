import { computed, inject, Injectable, signal } from '@angular/core';
import { tmdbMovieGenreText } from '@iptvnator/portal/shared/util';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { SettingsStore } from '@iptvnator/services';
import type { TmdbMovieGenres } from '@iptvnator/shared/interfaces';
import {
    TmdbApiError,
    TmdbApiService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';

/**
 * Pace of the lookup, far below what TMDB allows (about 40 requests a
 * second), so that a key never gets near a limit.
 */
const REQUEST_INTERVAL_MS = 200;
const MAX_PARALLEL_REQUESTS = 2;
const REQUEST_TIMEOUT_MS = 20_000;
/** Answers are saved and shown in groups: a list is recounted per group. */
const ANSWERS_PER_SAVE = 25;
/** "Too many requests": wait, longer each time, then give up. */
const PAUSES_MS = [30_000, 60_000, 120_000];
/** Other failures in a row (offline, server errors) that end a lookup. */
const MAX_FAILURES_IN_A_ROW = 5;

interface Lookup {
    readonly queue: number[];
    readonly queued: Set<number>;
    answers: TmdbMovieGenres[];
    nextRequestAt: number;
    pauses: number;
    failuresInARow: number;
}

/** State of the lookup as the genre bar shows it. */
interface XtreamMovieGenreProgress {
    readonly state: 'idle' | 'running' | 'failed';
    readonly done: number;
    readonly total: number;
}

const IDLE: XtreamMovieGenreProgress = { state: 'idle', done: 0, total: 0 };

/**
 * TMDB genres for the movies of the open Xtream source whose list names none
 * (lab `movieGenres`). Reads the TMDB ids and known genres of the source from
 * SQLite and asks TMDB for the rest, slowly and only for what a caller asks.
 */
@Injectable({ providedIn: 'root' })
export class XtreamMovieGenresService {
    private readonly settings = inject(SettingsStore);
    private readonly tmdb = inject(TmdbRuntimeService);
    private readonly api = inject(TmdbApiService);
    private readonly logger = createLogger('XtreamMovieGenres');

    /** TMDB id by the provider's movie id */
    private readonly tmdbIds = signal<ReadonlyMap<number, number>>(new Map());
    /** Genre text by TMDB id; '' when TMDB names no genre */
    private readonly texts = signal<ReadonlyMap<number, string>>(new Map());
    private playlistId: string | null = null;
    private lookup: Lookup | null = null;

    private readonly loadedSource = signal<{ playlistId: string } | null>(null);
    private readonly unread = signal(false);
    private readonly currentProgress = signal(IDLE);

    readonly progress = this.currentProgress.asReadonly();
    /** The source whose saved ids and genres are in memory; new per read. */
    readonly loaded = this.loadedSource.asReadonly();
    /** The source was saved before the ids of its list were stored. */
    readonly needsRefresh = this.unread.asReadonly();
    readonly isEnabled = computed(
        () =>
            this.settings.movieGenresLab?.() === true &&
            this.tmdb.isEnabled() &&
            typeof window.electron?.dbGetXtreamMovieGenres === 'function' &&
            typeof window.electron?.dbSaveTmdbMovieGenres === 'function'
    );

    /** Genre text of a movie by the provider's id; null reads nothing. */
    readonly genreTextOf = computed(() => {
        const ids = this.tmdbIds();
        const texts = this.texts();
        if (!this.isEnabled() || texts.size === 0) return null;
        return (xtreamId: number): string | null => {
            const tmdbId = ids.get(xtreamId);
            return (tmdbId !== undefined && texts.get(tmdbId)) || null;
        };
    });

    /** TMDB ids of these movies that still have no answer, each once. */
    missingIds(xtreamIds: readonly number[]): number[] {
        const ids = this.tmdbIds();
        const texts = this.texts();
        const missing = new Set<number>();
        for (const xtreamId of xtreamIds) {
            const tmdbId = ids.get(xtreamId);
            if (tmdbId !== undefined && !texts.has(tmdbId)) missing.add(tmdbId);
        }
        return [...missing];
    }

    /** Reads what is saved for a source; another source ends a lookup. */
    async load(playlistId: string): Promise<void> {
        if (this.playlistId !== playlistId) this.reset();
        this.playlistId = playlistId;
        try {
            const saved =
                await window.electron?.dbGetXtreamMovieGenres?.(playlistId);
            if (!saved || this.playlistId !== playlistId) return;
            this.tmdbIds.set(new Map(saved.movies));
            this.texts.update((texts) => {
                const next = new Map(texts);
                for (const [tmdbId, genreIds] of saved.genres)
                    next.set(tmdbId, tmdbMovieGenreText(genreIds));
                return next;
            });
            this.unread.set(saved.needsRefresh);
            this.loadedSource.set({ playlistId });
        } catch (error) {
            this.logger.warn('Saved movie genres could not be read', error);
        }
    }

    /**
     * Asks TMDB for these movies. A lookup that is under way takes them
     * first and goes on with its own afterwards.
     */
    start(tmdbIds: readonly number[]): void {
        const running = this.lookup;
        const lookup: Lookup = running ?? {
            queue: [],
            queued: new Set(),
            answers: [],
            nextRequestAt: 0,
            pauses: 0,
            failuresInARow: 0,
        };
        const first = new Set(tmdbIds);
        const rest = lookup.queue.filter((id) => !first.has(id));
        const waiting = new Set(lookup.queue);
        // Ids that were taken off the queue are answered or on their way.
        const fresh = tmdbIds.filter(
            (id) => waiting.has(id) || !lookup.queued.has(id)
        );
        lookup.queue.splice(0, lookup.queue.length, ...fresh, ...rest);
        for (const id of fresh) lookup.queued.add(id);
        if (lookup.queued.size === 0) return;
        this.currentProgress.update(({ done }) => ({
            state: 'running',
            done: running ? done : 0,
            total: lookup.queued.size,
        }));
        if (running) return;

        this.lookup = lookup;
        void this.run(lookup);
    }

    stop(): void {
        if (this.lookup) this.finish(this.lookup, IDLE);
        else this.currentProgress.set(IDLE);
    }

    private reset(): void {
        this.stop();
        this.tmdbIds.set(new Map());
        this.texts.set(new Map());
        this.unread.set(false);
        this.loadedSource.set(null);
    }

    private async run(lookup: Lookup): Promise<void> {
        // Movies added while the last answers came in start another round.
        while (this.lookup === lookup && lookup.queue.length > 0) {
            await Promise.all(
                Array.from({ length: MAX_PARALLEL_REQUESTS }, () =>
                    this.work(lookup)
                )
            );
        }
        this.finish(lookup, IDLE);
    }

    private async work(lookup: Lookup): Promise<void> {
        while (this.lookup === lookup && lookup.queue.length > 0) {
            await this.nextTurn(lookup);
            if (this.lookup !== lookup) return;
            if (!this.isEnabled()) {
                this.finish(lookup, IDLE);
                return;
            }
            const tmdbId = lookup.queue.shift();
            if (tmdbId === undefined) return;
            try {
                const genreIds = await withTimeout(
                    this.api.getMovieGenreIds(tmdbId, this.tmdb.apiKey())
                );
                if (this.lookup !== lookup) return;
                this.answer(lookup, tmdbId, genreIds);
            } catch (error) {
                if (this.lookup !== lookup) return;
                this.handleFailure(lookup, tmdbId, error);
            }
        }
    }

    /** Spaces the requests of all workers; a pause moves the next one on. */
    private async nextTurn(lookup: Lookup): Promise<void> {
        for (;;) {
            const now = Date.now();
            if (lookup.nextRequestAt <= now) {
                lookup.nextRequestAt = now + REQUEST_INTERVAL_MS;
                return;
            }
            await delay(lookup.nextRequestAt - now);
            if (this.lookup !== lookup) return;
        }
    }

    private answer(lookup: Lookup, tmdbId: number, genreIds: number[]): void {
        lookup.failuresInARow = 0;
        lookup.pauses = 0;
        lookup.answers.push([tmdbId, genreIds]);
        if (
            lookup.answers.length >= ANSWERS_PER_SAVE ||
            lookup.queue.length === 0
        )
            this.save(lookup);
    }

    private handleFailure(
        lookup: Lookup,
        tmdbId: number,
        error: unknown
    ): void {
        const status = error instanceof TmdbApiError ? error.status : 0;
        if (status === 404) {
            // TMDB dropped this movie; an empty answer stops asking for it.
            this.answer(lookup, tmdbId, []);
            return;
        }
        if (status === 429 && lookup.pauses < PAUSES_MS.length) {
            lookup.nextRequestAt = Date.now() + PAUSES_MS[lookup.pauses];
            lookup.pauses += 1;
            lookup.queue.unshift(tmdbId);
            return;
        }
        lookup.failuresInARow += 1;
        if (
            status === 401 ||
            status === 429 ||
            lookup.failuresInARow >= MAX_FAILURES_IN_A_ROW
        ) {
            this.logger.warn('TMDB genre lookup stopped', { status });
            this.finish(lookup, { ...this.progress(), state: 'failed' });
        }
    }

    /** Shows the collected answers and keeps them in the database. */
    private save(lookup: Lookup): void {
        const answers = lookup.answers;
        if (answers.length === 0) return;
        lookup.answers = [];
        this.texts.update((texts) => {
            const next = new Map(texts);
            for (const [tmdbId, genreIds] of answers)
                next.set(tmdbId, tmdbMovieGenreText(genreIds));
            return next;
        });
        this.currentProgress.update((progress) => ({
            ...progress,
            done: progress.done + answers.length,
        }));
        void window.electron
            ?.dbSaveTmdbMovieGenres?.(answers)
            .catch((error: unknown) =>
                this.logger.warn('Movie genres could not be saved', error)
            );
    }

    private finish(lookup: Lookup, progress: XtreamMovieGenreProgress): void {
        if (this.lookup !== lookup) return;
        this.save(lookup);
        this.lookup = null;
        this.currentProgress.set(
            progress === IDLE
                ? IDLE
                : { ...progress, done: this.currentProgress().done }
        );
    }
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A request without an answer would hold its worker for good. */
async function withTimeout<T>(request: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            request,
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error('TMDB request timed out')),
                    REQUEST_TIMEOUT_MS
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}
