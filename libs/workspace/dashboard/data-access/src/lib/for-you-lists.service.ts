import { Injectable, computed, inject, signal } from '@angular/core';
import { activePersonalScope } from '@iptvnator/services/profiles';
import { createLogger } from '@iptvnator/shared/logging';
import {
    TmdbApiService,
    TmdbRuntimeService,
    tmdbPosterUrl,
} from '@iptvnator/shared/tmdb-runtime';
import type { TmdbMultiSearchResult } from '@iptvnator/shared/tmdb';
import { extractYear } from '@iptvnator/shared/interfaces';

const logger = createLogger('ForYou');
const STORAGE_PREFIX = 'iptvnator.for-you-lists.v1';
const FOR_YOU_MAX_LISTS = 12;
/** One TMDB request per title, so a list stays small. */
export const FOR_YOU_MAX_LIST_TITLES = 10;
const SEARCH_LIMIT = 6;
const SEARCH_MIN_LENGTH = 2;

/** A TMDB title the viewer put into a list by hand. */
export interface ForYouPick {
    readonly tmdbId: number;
    readonly mediaType: 'movie' | 'tv';
    readonly title: string;
    readonly year: number | null;
    readonly posterUrl: string | null;
    /** Kept in the list but not counted, like a switched-off watched title. */
    readonly off?: boolean;
}

/** A named set of titles the page can build its suggestions from. */
export interface ForYouList {
    readonly id: string;
    readonly name: string;
    readonly titles: readonly ForYouPick[];
}

interface StoredLists {
    /** `null`: the page follows the viewer's own history and favorites. */
    readonly activeId: string | null;
    readonly lists: readonly ForYouList[];
}

const EMPTY: StoredLists = { activeId: null, lists: [] };

export function forYouPickKey(pick: {
    mediaType: 'movie' | 'tv';
    tmdbId: number;
}): string {
    return `tmdb:${pick.mediaType}:${pick.tmdbId}`;
}

function parsePick(value: unknown): ForYouPick | null {
    const pick = value as Partial<ForYouPick> | null;
    if (
        !pick ||
        !Number.isSafeInteger(pick.tmdbId) ||
        (pick.tmdbId as number) <= 0 ||
        (pick.mediaType !== 'movie' && pick.mediaType !== 'tv') ||
        typeof pick.title !== 'string' ||
        pick.title === ''
    ) {
        return null;
    }
    return {
        tmdbId: pick.tmdbId as number,
        mediaType: pick.mediaType,
        title: pick.title,
        year: typeof pick.year === 'number' ? pick.year : null,
        posterUrl: typeof pick.posterUrl === 'string' ? pick.posterUrl : null,
        ...(pick.off === true && { off: true }),
    };
}

function parseLists(value: unknown): ForYouList[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const lists: ForYouList[] = [];
    for (const entry of value as Partial<ForYouList>[]) {
        if (typeof entry?.id !== 'string' || entry.id === '') {
            continue;
        }
        lists.push({
            id: entry.id,
            name: typeof entry.name === 'string' ? entry.name : '',
            titles: (Array.isArray(entry.titles) ? entry.titles : [])
                .map(parsePick)
                .filter((pick): pick is ForYouPick => pick !== null)
                .slice(0, FOR_YOU_MAX_LIST_TITLES),
        });
    }
    return lists.slice(0, FOR_YOU_MAX_LISTS);
}

/** `/search/multi` rows the viewer can add: movies and series only. */
export function toForYouPicks(
    results: readonly TmdbMultiSearchResult[],
    limit = SEARCH_LIMIT
): ForYouPick[] {
    const picks: ForYouPick[] = [];
    for (const result of results) {
        const title = result.title ?? result.name ?? '';
        if (
            (result.media_type !== 'movie' && result.media_type !== 'tv') ||
            title === '' ||
            !(result.id > 0)
        ) {
            continue;
        }
        picks.push({
            tmdbId: result.id,
            mediaType: result.media_type,
            title,
            year: extractYear(result.release_date ?? result.first_air_date),
            posterUrl: tmdbPosterUrl(result.poster_path),
        });
        if (picks.length === limit) {
            break;
        }
    }
    return picks;
}

/**
 * The viewer's own lists for the For you page: a few titles picked from
 * TMDB by hand ("an evening mood", "an experiment") that the page builds
 * its suggestions from instead of the watch history. Kept in this device's
 * local storage, one document per profile. The dashboard rail never reads
 * them: it always follows the history.
 */
@Injectable({ providedIn: 'root' })
export class ForYouListsService {
    private readonly api = inject(TmdbApiService);
    private readonly runtime = inject(TmdbRuntimeService);
    private scope = activePersonalScope();
    private readonly stored = signal<StoredLists>(this.read());

    readonly lists = computed(() => this.stored().lists);
    readonly activeList = computed(
        () =>
            this.lists().find((list) => list.id === this.stored().activeId) ??
            null
    );
    readonly canCreate = computed(
        () => this.lists().length < FOR_YOU_MAX_LISTS
    );

    constructor() {
        if (typeof window !== 'undefined') {
            window.addEventListener('iptvnator-profile-switched', () => {
                this.scope = activePersonalScope();
                this.stored.set(this.read());
            });
        }
    }

    /** TMDB matches a title in any language; names come in the app's. */
    async search(query: string): Promise<ForYouPick[]> {
        const text = query.trim();
        if (text.length < SEARCH_MIN_LENGTH) {
            return [];
        }
        return toForYouPicks(
            await this.api.searchMulti(
                text,
                this.runtime.language(),
                this.runtime.apiKey()
            )
        );
    }

    select(id: string | null): void {
        this.write({ ...this.stored(), activeId: id });
    }

    /** Adds a list and makes it the active one. */
    create(name: string): void {
        if (!this.canCreate()) {
            return;
        }
        const id = `${Date.now().toString(36)}${Math.random()
            .toString(36)
            .slice(2, 8)}`;
        this.write({
            activeId: id,
            lists: [...this.lists(), { id, name, titles: [] }],
        });
    }

    rename(id: string, name: string): void {
        this.update(id, (list) => ({ ...list, name }));
    }

    remove(id: string): void {
        const { activeId } = this.stored();
        this.write({
            activeId: activeId === id ? null : activeId,
            lists: this.lists().filter((list) => list.id !== id),
        });
    }

    addTitle(id: string, pick: ForYouPick): void {
        this.update(id, (list) => {
            const key = forYouPickKey(pick);
            return list.titles.length >= FOR_YOU_MAX_LIST_TITLES ||
                list.titles.some((entry) => forYouPickKey(entry) === key)
                ? list
                : { ...list, titles: [...list.titles, pick] };
        });
    }

    removeTitle(id: string, key: string): void {
        this.update(id, (list) => ({
            ...list,
            titles: list.titles.filter((entry) => forYouPickKey(entry) !== key),
        }));
    }

    /** Switches one title off or on; without a key, every title. */
    setTitlesOff(id: string, off: boolean, key?: string): void {
        this.update(id, (list) => ({
            ...list,
            titles: list.titles.map((entry) => {
                if (key !== undefined && forYouPickKey(entry) !== key) {
                    return entry;
                }
                const { off: _was, ...rest } = entry;
                return off ? { ...rest, off: true } : rest;
            }),
        }));
    }

    private update(id: string, change: (list: ForYouList) => ForYouList) {
        this.write({
            ...this.stored(),
            lists: this.lists().map((list) =>
                list.id === id ? change(list) : list
            ),
        });
    }

    private storageKey(): string {
        return `${STORAGE_PREFIX}.${this.scope}`;
    }

    private read(): StoredLists {
        try {
            const raw = localStorage.getItem(this.storageKey());
            if (!raw) {
                return EMPTY;
            }
            const parsed = JSON.parse(raw) as Partial<StoredLists> | null;
            return {
                activeId:
                    typeof parsed?.activeId === 'string'
                        ? parsed.activeId
                        : null,
                lists: parseLists(parsed?.lists),
            };
        } catch (error) {
            logger.warn('Stored For you lists could not be read', error);
            return EMPTY;
        }
    }

    private write(next: StoredLists): void {
        // The profile can change without this service being told first.
        if (this.scope !== activePersonalScope()) {
            this.scope = activePersonalScope();
            this.stored.set(this.read());
            return;
        }
        this.stored.set(next);
        try {
            localStorage.setItem(this.storageKey(), JSON.stringify(next));
        } catch (error) {
            logger.warn('For you lists could not be saved', error);
        }
    }
}
