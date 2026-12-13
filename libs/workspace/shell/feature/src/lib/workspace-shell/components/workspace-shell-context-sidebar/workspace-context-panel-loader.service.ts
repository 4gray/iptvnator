import { Injectable, signal, Type } from '@angular/core';

/** What the sidebar needs of the route context panel. */
export interface WorkspaceContextPanelLike {
    focusTarget(): HTMLElement | null;
}

/**
 * Loads the route context panel (category lists, search and sort of the
 * portal routes) on demand, so its code stays out of the dashboard's first
 * screen.
 *
 * Not a `@defer` block: a deferred block renders one async turn after it is
 * created, which costs an extra change-detection tick on every first source
 * open. The sidebar starts this load when the first navigation after startup
 * begins, so by the time the portal route renders, the component is usually
 * here and renders in the same pass as the rest of the page.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceContextPanelLoader {
    private readonly loaded = signal<Type<WorkspaceContextPanelLike> | null>(
        null
    );
    private pending: Promise<void> | null = null;

    readonly component = this.loaded.asReadonly();

    /** Starts the load once; a failed load can be retried. Never rejects. */
    load(): Promise<void> {
        this.pending ??=
            import('../../../workspace-context-panel/workspace-context-panel.component').then(
                ({ WorkspaceContextPanelComponent }) => {
                    this.loaded.set(WorkspaceContextPanelComponent);
                },
                () => {
                    this.pending = null;
                }
            );
        return this.pending;
    }
}
