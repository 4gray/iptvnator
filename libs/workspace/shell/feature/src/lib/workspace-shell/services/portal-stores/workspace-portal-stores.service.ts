import { EnvironmentInjector, Injectable, inject, signal } from '@angular/core';
import type { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import type { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';

export type WorkspaceXtreamStore = InstanceType<typeof XtreamStore>;
export type WorkspaceStalkerStore = InstanceType<typeof StalkerStore>;

/**
 * The Xtream and Stalker stores as the shell sees them. Both stores and
 * their data layers are large and the dashboard needs neither, so the shell
 * loads a store when a route of its provider opens (or an action needs it)
 * instead of injecting it at startup. Until then the signal is `null`, which
 * means no catalog is in memory: nothing imports, no category is selected,
 * and no search term needs pushing. A store, once loaded, stays: it is
 * provided in root, so the route that opened it shares the same instance.
 */
@Injectable({ providedIn: 'root' })
export class WorkspacePortalStoresService {
    private readonly injector = inject(EnvironmentInjector);
    private readonly xtreamStore = signal<WorkspaceXtreamStore | null>(null);
    private readonly stalkerStore = signal<WorkspaceStalkerStore | null>(null);
    private xtreamClass: Promise<typeof XtreamStore> | null = null;
    private stalkerClass: Promise<typeof StalkerStore> | null = null;
    private xtreamReady: typeof XtreamStore | null = null;
    private stalkerReady: typeof StalkerStore | null = null;

    readonly xtream = this.xtreamStore.asReadonly();
    readonly stalker = this.stalkerStore.asReadonly();

    /**
     * Fetches the Xtream store chunk without creating the store. Portal
     * routes await this while their own chunk loads, so the store is created
     * (and its signal set) synchronously inside the first render of the
     * route instead of in an extra change detection pass after it.
     */
    preloadXtream(): Promise<void> {
        this.xtreamClass ??= import('./xtream-store-loader').then(
            ({ XtreamStore }) => (this.xtreamReady = XtreamStore),
            (error: unknown) => {
                // A failed chunk fetch may succeed on the next attempt.
                this.xtreamClass = null;
                throw error;
            }
        );
        return this.xtreamClass.then(() => undefined);
    }

    preloadStalker(): Promise<void> {
        this.stalkerClass ??= import('./stalker-store-loader').then(
            ({ StalkerStore }) => (this.stalkerReady = StalkerStore),
            (error: unknown) => {
                this.stalkerClass = null;
                throw error;
            }
        );
        return this.stalkerClass.then(() => undefined);
    }

    loadXtream(): Promise<WorkspaceXtreamStore> {
        const ready = this.xtreamReady;
        if (ready) {
            return Promise.resolve(this.createXtream(ready));
        }
        return this.preloadXtream().then(() =>
            this.createXtream(this.xtreamReady as typeof XtreamStore)
        );
    }

    loadStalker(): Promise<WorkspaceStalkerStore> {
        const ready = this.stalkerReady;
        if (ready) {
            return Promise.resolve(this.createStalker(ready));
        }
        return this.preloadStalker().then(() =>
            this.createStalker(this.stalkerReady as typeof StalkerStore)
        );
    }

    /** Loads the store of a portal route's provider; other routes need none. */
    loadFor(provider: string | null | undefined): void {
        if (provider === 'xtreams') {
            this.loadXtream().catch(() => undefined);
        } else if (provider === 'stalker') {
            this.loadStalker().catch(() => undefined);
        }
    }

    private createXtream(type: typeof XtreamStore): WorkspaceXtreamStore {
        const store = this.xtreamStore() ?? this.injector.get(type);
        this.xtreamStore.set(store);
        return store;
    }

    private createStalker(type: typeof StalkerStore): WorkspaceStalkerStore {
        const store = this.stalkerStore() ?? this.injector.get(type);
        this.stalkerStore.set(store);
        return store;
    }
}
