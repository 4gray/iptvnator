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
    private xtreamLoad: Promise<WorkspaceXtreamStore> | null = null;
    private stalkerLoad: Promise<WorkspaceStalkerStore> | null = null;

    readonly xtream = this.xtreamStore.asReadonly();
    readonly stalker = this.stalkerStore.asReadonly();

    loadXtream(): Promise<WorkspaceXtreamStore> {
        this.xtreamLoad ??= import('./xtream-store-loader').then(
            ({ XtreamStore }) => {
                const store = this.injector.get(XtreamStore);
                this.xtreamStore.set(store);
                return store;
            },
            (error: unknown) => {
                // A failed chunk fetch may succeed on the next attempt.
                this.xtreamLoad = null;
                throw error;
            }
        );
        return this.xtreamLoad;
    }

    loadStalker(): Promise<WorkspaceStalkerStore> {
        this.stalkerLoad ??= import('./stalker-store-loader').then(
            ({ StalkerStore }) => {
                const store = this.injector.get(StalkerStore);
                this.stalkerStore.set(store);
                return store;
            },
            (error: unknown) => {
                this.stalkerLoad = null;
                throw error;
            }
        );
        return this.stalkerLoad;
    }

    /** Loads the store of a portal route's provider; other routes need none. */
    loadFor(provider: string | null | undefined): void {
        if (provider === 'xtreams') {
            this.loadXtream().catch(() => undefined);
        } else if (provider === 'stalker') {
            this.loadStalker().catch(() => undefined);
        }
    }
}
