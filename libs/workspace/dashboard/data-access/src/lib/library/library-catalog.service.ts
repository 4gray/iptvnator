import { Injectable, signal } from '@angular/core';
import type {
    LibraryCard,
    LibraryCopy,
    LibraryFacets,
    LibraryFilter,
    LibraryPage,
    LibraryRequest,
    LibrarySort,
    LibrarySyncStatus,
    StalkerCatalogType,
} from '@iptvnator/shared/interfaces';

/** Cards asked for at a time: a few screens of posters. */
const LIBRARY_PAGE_SIZE = 60;

/** A span of release years offered by the Year menu. */
export interface LibraryYearSpan {
    readonly from: number | null;
    readonly to: number | null;
}

/** The page as it was left for a title, so Back finds it unchanged. */
export interface LibraryVisit {
    readonly genre: string | null;
    readonly years: LibraryYearSpan | null;
    /** What the cards were read for; another list starts from the top. */
    readonly list: string;
    readonly cards: readonly LibraryCard[];
    readonly cursor: string | null;
    readonly total: number | null;
    readonly otherKindTotal: number | null;
    readonly scrollTop: number;
}

/**
 * The Library lab's link to the desktop database: it keeps the derived index
 * in step with the saved catalogs, a short step at a time, and reads
 * pages, counts and copies from it.
 */
@Injectable({ providedIn: 'root' })
export class LibraryCatalogService {
    /** The desktop app: the index lives in its SQLite database. */
    readonly isAvailable =
        typeof window !== 'undefined' &&
        typeof window.electron?.dbLibrary === 'function';

    /** Progress of the running check; the last result afterwards. */
    readonly status = signal<LibrarySyncStatus | null>(null);
    readonly syncing = signal(false);
    readonly failed = signal(false);
    /** Grows whenever what a read returns may have changed. */
    readonly generation = signal(0);

    private running: Promise<void> | null = null;
    private visit: LibraryVisit | null = null;
    /** The hidden categories as of the last finished check. */
    private visibility: string | null = null;

    constructor() {
        // Another profile must not be shown this one's list.
        if (typeof window !== 'undefined') {
            window.addEventListener(
                'iptvnator-profile-switched',
                () => (this.visit = null)
            );
        }
    }

    keepVisit(visit: LibraryVisit): void {
        this.visit = visit;
    }

    /** The visit a title was opened from, once. */
    takeVisit(): LibraryVisit | null {
        const visit = this.visit;
        this.visit = null;
        return visit;
    }

    /** Brings the index up to date; a second call joins the running one. */
    sync(): Promise<void> {
        this.running ??= this.runSync().finally(() => (this.running = null));
        return this.running;
    }

    page(
        filter: LibraryFilter,
        sort: LibrarySort,
        cursor: string | null
    ): Promise<LibraryPage> {
        return this.ask<LibraryPage>({
            action: 'page',
            filter,
            sort,
            limit: LIBRARY_PAGE_SIZE,
            cursor,
        });
    }

    count(filter: LibraryFilter): Promise<number> {
        return this.ask<number>({ action: 'count', filter });
    }

    facets(filter: LibraryFilter): Promise<LibraryFacets> {
        return this.ask<LibraryFacets>({ action: 'facets', filter });
    }

    copies(key: string, filter: LibraryFilter): Promise<LibraryCopy[]> {
        return this.ask<LibraryCopy[]>({ action: 'copies', key, filter });
    }

    /** The saved portal row of a Stalker copy, as its detail page needs it. */
    async stalkerItem(
        playlistId: string,
        section: StalkerCatalogType,
        providerId: string
    ): Promise<Record<string, unknown> | null> {
        const item = await window.electron.dbGetStalkerCatalogItem(
            playlistId,
            section,
            providerId
        );
        return item as Record<string, unknown> | null;
    }

    /** Removes the index; the next visit builds it again. */
    async drop(): Promise<void> {
        await this.ask({ action: 'drop' });
        this.status.set(null);
        this.generation.update((value) => value + 1);
    }

    private async runSync(): Promise<void> {
        if (!this.isAvailable) return;
        this.syncing.set(true);
        this.failed.set(false);
        try {
            let cursor = 0;
            let steps = 0;
            let visibility: string;
            let wasReady = this.status()?.ready ?? false;
            for (;;) {
                const status = await this.ask<LibrarySyncStatus>({
                    action: 'sync',
                    cursor,
                });
                this.status.set(status);
                steps += 1;
                // The first build ends: there is something to show now.
                if (status.ready && !wasReady && !status.done) {
                    this.generation.update((value) => value + 1);
                }
                wasReady = status.ready;
                if (status.done) {
                    visibility = status.visibility;
                    break;
                }
                cursor = status.cursor;
            }
            const hiddenChanged =
                this.visibility !== null && this.visibility !== visibility;
            this.visibility = visibility;
            // One step means no catalog had changed since the last visit.
            if (steps > 1 || hiddenChanged)
                this.generation.update((value) => value + 1);
        } catch {
            this.failed.set(true);
        } finally {
            this.syncing.set(false);
        }
    }

    private ask<T>(request: LibraryRequest): Promise<T> {
        return window.electron.dbLibrary(request) as Promise<T>;
    }
}
