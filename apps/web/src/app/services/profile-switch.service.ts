import { commitPersonalScope } from '@iptvnator/services/profiles/active-scope';
import { EnvironmentInjector, Injectable, effect, inject } from '@angular/core';
import { Router } from '@angular/router';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { Store } from '@ngrx/store';
import { FavoriteChannelFoldersService } from '@iptvnator/portal/shared/data-access';
import { PlaylistsService } from '@iptvnator/services';
import { announceActivityChange } from '@iptvnator/services/activity-changes';
import { activePersonalScope } from '@iptvnator/services/profiles';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import { ActivitySyncRuntime } from './activity-sync-runtime';
import { FavoritesSyncRuntime } from './favorites-sync-runtime';
import { refreshFavoriteViews } from './favorites-view-refresh';
import { HistorySyncRuntime } from './history-sync-runtime';
import { ProfilesRuntime } from './profiles-runtime';

const noop = (): void => undefined;
const refreshDomains = (...domains: { refresh(): Promise<void> }[]) =>
    Promise.all(domains.map((domain) => domain.refresh().catch(noop)));
const announce = (
    name: 'profile-switched' | 'favorites-changed' | 'history-changed'
) => window.dispatchEvent(new Event(`iptvnator-${name}`));

/**
 * Moves this device's personal state from one household profile to another:
 * drains what the old profile still owes the server, rescopes, and makes
 * every reader that outlives the switch (clients, lists, caches) start over.
 */
@Injectable({ providedIn: 'root' })
export class ProfileSwitchService {
    private readonly injector = inject(EnvironmentInjector);
    private readonly profiles = inject(ProfilesRuntime);
    private queue: Promise<void> = Promise.resolve();
    /** The newest scope asked for; an older switch still draining gives way to it. */
    private target: PersonalScope = activePersonalScope();
    /** The scope the clients and lists were last rebuilt for. */
    private settled: PersonalScope = activePersonalScope();
    /** A switch has moved the scope and is still re-listing for it. */
    private rescoping = false;

    constructor() {
        // Later changes of the active profile (picker, switcher, a deleted profile).
        let observed = this.profiles.scope();
        if (observed !== activePersonalScope()) void this.apply(observed);
        effect(() => {
            const scope = this.profiles.scope();
            if (scope === observed) return;
            observed = scope;
            void this.apply(scope);
        });
        // A fallback from a profile that still exists publishes with the scope.
        this.profiles.useMover((scope, moved) => this.apply(scope, moved));
    }

    /**
     * Runs switches one at a time; resolves once this device is on `scope`.
     * `moved` runs the moment the scope changes, before the re-listing: a
     * caller that publishes the shown profile does it there, so the profile
     * shown and the scope that writes reach never differ. It does not run when
     * the device is already on `scope` or a newer switch took over.
     */
    apply(scope: PersonalScope, moved?: () => boolean | void): Promise<void> {
        this.target = scope;
        // An already-published Default fallback has left a removed/disabled
        // profile, even when no switch is running. Its scope and caches move now.
        // A switch still re-listing over the network must not keep this
        // device on a profile the runtime has already left (start-up gave
        // up and fell back to Default): move the scope now, and let the
        // queued switch rebuild what depends on it.
        // A switch that waits to be published must not: the shown profile
        // still belongs to the scope in place.
        if (!moved && (this.rescoping || scope === 'shared')) this.move(scope);
        this.queue = this.queue
            .catch(noop)
            .then(() => this.switchTo(scope, moved));
        return this.queue;
    }

    private async switchTo(
        scope: PersonalScope,
        moved?: () => boolean | void
    ): Promise<void> {
        if (this.settled === scope && activePersonalScope() === scope) return;
        const activity = this.injector.get(ActivitySyncRuntime);
        const favorites = this.injector.get(FavoritesSyncRuntime);
        const history = this.injector.get(HistorySyncRuntime);
        await this.drain(activity, favorites, history);
        // The choice moved on while this device drained (start-up gave up and
        // fell back to Default): the newer apply owns the switch.
        if (this.target !== scope) return;
        this.rescoping = true;
        let accepted = false;
        try {
            accepted = this.move(scope, moved);
            if (!accepted) return;
            // A scope change rebuilds each client on its next use; list afresh.
            await refreshDomains(activity, favorites, history);
            if (this.target !== scope || activePersonalScope() !== scope)
                return;
            await refreshFavoriteViews(
                this.injector.get(PlaylistsService),
                this.injector.get(Router),
                this.injector.get(Store)
            ).catch(noop);
            announce('history-changed');
            announceActivityChange();
        } finally {
            this.rescoping = false;
            if (accepted && activePersonalScope() === scope)
                this.settled = scope;
        }
    }

    /** False when the runtime refused the destination at commit: the scope stays where it was. */
    private move(scope: PersonalScope, moved?: () => boolean | void): boolean {
        if (scope === activePersonalScope()) return true;
        // The destination may have disappeared while draining. A refusal
        // must not invalidate owners in the profile that remains active.
        if (!commitPersonalScope(scope, moved)) return false;
        // Retire outgoing writers before a synchronous store subscriber can
        // destroy a player and flush its pending checkpoint into the new scope.
        announce('profile-switched');
        const store = this.injector.get(Store);
        store.dispatch(PlaylistActions.personalScopeChanged());
        // Cached incoming projections are usable without waiting for the old network work.
        store.dispatch(PlaylistActions.loadSharedPlaylists());
        announce('favorites-changed');
        announce('history-changed');
        announceActivityChange();
        return true;
    }

    /** What the old profile owes is sent, or stays queued under its own scope, before the scope moves. */
    private async drain(
        activity: ActivitySyncRuntime,
        favorites: FavoritesSyncRuntime,
        history: HistorySyncRuntime
    ): Promise<void> {
        // Wait out a refresh already running on the old scope.
        await refreshDomains(activity, favorites, history);
        await activity.client?.flush().catch(noop);
        await activity.client?.stopDelivery().catch(noop);
        await favorites.client?.flush().catch(noop);
        for (const sourceId of history.client?.contexts.keys() ?? [])
            await history.client?.flush(sourceId).catch(noop);
        // Last, with nothing awaited after it before the scope moves: a folder
        // move adds its favorite through the active profile's favorites.
        await this.injector.get(FavoriteChannelFoldersService).settle();
    }
}
