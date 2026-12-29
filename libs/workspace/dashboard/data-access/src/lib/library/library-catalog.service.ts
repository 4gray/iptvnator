import { Injectable, signal } from '@angular/core';
import type {
    LibraryCopy,
    LibraryFacets,
    LibraryFilter,
    LibraryPage,
    LibraryRequest,
    LibrarySort,
    LibrarySyncStatus,
} from '@iptvnator/shared/interfaces';

/** Cards asked for at a time: a few screens of posters. */
export const LIBRARY_PAGE_SIZE = 60;

/**
 * The Library lab's link to the desktop database: it keeps the derived index
 * in step with the saved Xtream catalogs, a short step at a time, and reads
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
                if (status.done) break;
                cursor = status.cursor;
            }
            // One step means nothing had changed since the last visit.
            if (steps > 1) this.generation.update((value) => value + 1);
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
