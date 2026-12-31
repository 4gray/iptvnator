import {
    DestroyRef,
    effect,
    EnvironmentInjector,
    inject,
    Injectable,
} from '@angular/core';
import { Router } from '@angular/router';
import { ParentalLockService, PlaylistsService } from '@iptvnator/services';
import {
    capturePersonalScopeGuard,
    observePersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import {
    onSourceVerificationInvalidated,
    sourceVerificationEpoch,
} from '@iptvnator/services/source-sync/connection';
import {
    type ExternalPlayerNavigationState,
    type ExternalPlayerSession,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { loadSeriesNextEpisode } from '@iptvnator/ui/playback/mini-player';
import { SettingsStore } from '@iptvnator/workspace/runtime/data-access';
import { firstValueFrom } from 'rxjs';
import { ExternalPlaybackService } from './external-playback.service';

import {
    exactSeriesOrigin,
    sameEpisode,
    sameLaunchEpisode,
    sameSeries,
    type NavigationRequest,
    type Owner,
} from './external-episode-navigation-context';

export { exactSeriesOrigin } from './external-episode-navigation-context';

/** Native notifications never contain URLs or choose a profile/source. */
@Injectable({ providedIn: 'root' })
export class ExternalEpisodeNavigationService {
    private readonly router = inject(Router);
    private readonly lock = inject(ParentalLockService);
    private readonly playlists = inject(PlaylistsService);
    private readonly external = inject(ExternalPlaybackService);
    private readonly settings = inject(SettingsStore);
    private readonly injector = inject(EnvironmentInjector);
    private owner?: Owner;

    loadNextEpisode = () => loadSeriesNextEpisode(this.injector);

    constructor() {
        effect(() => {
            observePersonalScope();
            const version = this.lock.version();
            const active = this.external.activeSession();
            const autoplay = this.settings.seriesAutoplay?.() !== false;
            const owner = this.owner;
            if (!owner) return;
            try {
                owner.requireScope();
                if (owner.lockVersion !== version) this.retire();
                else this.syncAvailability(owner, active, autoplay);
            } catch {
                this.retire();
            }
        });
        const unsubscribe = window.electron?.onExternalPlayerNavigation?.(
            (event) => {
                if (
                    Number.isSafeInteger(event.playlistEntryId) &&
                    event.playlistEntryId >= 0
                )
                    void this.navigate(event);
            }
        );
        const stop = this.external.stopRequested.subscribe((id) => {
            if (
                this.owner?.sessionId === id ||
                this.external.activeSession()?.launchId === this.owner?.launchId
            )
                this.retire();
        });
        const profileSwitched = () => this.retire();
        window.addEventListener('iptvnator-profile-switched', profileSwitched);
        const stopSource = onSourceVerificationInvalidated(() => this.retire());
        const destroy = inject(DestroyRef);
        destroy.onDestroy(() => {
            unsubscribe?.();
            stop.unsubscribe();
            stopSource();
            window.removeEventListener(
                'iptvnator-profile-switched',
                profileSwitched
            );
            this.retire();
        });
    }

    retire(): void {
        const owner = this.owner;
        if (owner?.sessionId && owner.availabilityRequested)
            this.sendState(owner, {
                canPrevious: false,
                canNext: false,
                autoplay: false,
            });
        owner?.abort.abort();
        this.owner = undefined;
        this.external.setEpisodeNavigationOwner(null);
    }

    begin(
        playback: ResolvedPortalPlayback,
        open: Owner['open'],
        origin = {
            returnUrl: this.router.url,
            returnState: window.history.state,
        }
    ): string | undefined {
        this.retire();
        if (!exactSeriesOrigin(origin, playback.contentInfo))
            return playback.launchId;
        const launchId = playback.launchId ?? crypto.randomUUID();
        this.owner = {
            launchId,
            context: {
                ...origin,
                playback: {
                    ...playback,
                    contentInfo: { ...playback.contentInfo! },
                },
            },
            requireScope: capturePersonalScopeGuard(),
            lockVersion: this.lock.version(),
            sourceEpoch: sourceVerificationEpoch(),
            sourceStamp: this.sourceStamp(playback.contentInfo!.playlistId),
            open,
            abort: new AbortController(),
            advancing: false,
            ended: false,
            autoplayCancelled: false,
            availabilityRequested: false,
        };
        this.external.setEpisodeNavigationOwner(launchId);
        return launchId;
    }

    finish(
        launchId: string | undefined,
        result: ExternalPlayerSession | void
    ): void {
        const owner = this.owner;
        if (!owner || owner.launchId !== launchId) return;
        if (
            !result ||
            result.launchId !== launchId ||
            !sameLaunchEpisode(
                owner.context.playback.contentInfo,
                result.contentInfo
            ) ||
            (result.status === 'closed' &&
                (!owner.ended || result.closedByRequest)) ||
            result.status === 'error'
        ) {
            this.retire();
            return;
        }
        owner.sessionId = result.id;
        this.syncAvailability(
            owner,
            this.external.activeSession(),
            this.settings.seriesAutoplay?.() !== false
        );
    }

    private syncAvailability(
        owner: Owner,
        active: ExternalPlayerSession | null,
        autoplay: boolean
    ): void {
        if (
            !active?.mediaLoaded ||
            !this.current(owner, {
                sessionId: active.id,
                launchId: owner.launchId,
                type: 'next-requested',
            }) ||
            active.status === 'closed'
        )
            return;
        owner.sessionId = active.id;
        if (!owner.availabilityRequested) {
            owner.availabilityRequested = true;
            void this.readAvailability(owner, active.id);
        } else if (owner.availability) {
            this.publishAvailability(owner, autoplay);
        }
    }

    private async readAvailability(
        owner: Owner,
        sessionId: string
    ): Promise<void> {
        const event: NavigationRequest = {
            sessionId,
            launchId: owner.launchId,
            type: 'next-requested',
        };
        try {
            const stamp = await owner.sourceStamp;
            const id = owner.context.playback.contentInfo!.playlistId;
            if (
                !stamp ||
                !this.current(owner, event) ||
                stamp !== (await this.sourceStamp(id))
            )
                return;
            const lookup = await this.loadNextEpisode();
            if (!this.current(owner, event) || !lookup.availability) return;
            const availability = await lookup.availability(
                owner.context,
                owner.abort.signal
            );
            if (
                !this.current(owner, event) ||
                stamp !== (await this.sourceStamp(id)) ||
                !this.current(owner, event)
            )
                return;
            owner.availability = availability;
            this.publishAvailability(
                owner,
                this.settings.seriesAutoplay?.() !== false
            );
        } catch {
            // Unavailable metadata leaves native navigation disabled, not guessed.
        }
    }

    private publishAvailability(owner: Owner, autoplay: boolean): void {
        if (!owner.availability || owner !== this.owner) return;
        this.sendState(owner, {
            ...owner.availability,
            autoplay:
                autoplay &&
                !owner.autoplayCancelled &&
                owner.availability.canNext,
        });
    }

    private sendState(
        owner: Owner,
        state: ExternalPlayerNavigationState
    ): void {
        if (!owner.sessionId) return;
        const key = JSON.stringify(state);
        if (owner.stateKey === key) return;
        owner.stateKey = key;
        this.external.setEpisodeNavigationAvailability(
            owner.launchId,
            owner.sessionId,
            state
        );
        void window.electron
            ?.setExternalPlayerNavigationState?.(
                owner.sessionId,
                owner.launchId,
                state
            )
            .catch(() => undefined);
    }

    private autoBlocked(owner: Owner, event: NavigationRequest): boolean {
        return (
            (event.type === 'ended' || event.type === 'autoplay-requested') &&
            (owner.autoplayCancelled ||
                this.settings.seriesAutoplay?.() === false)
        );
    }

    private current(
        owner: Owner,
        event: NavigationRequest,
        ownClose = false
    ): boolean {
        if (
            owner !== this.owner ||
            owner.abort.signal.aborted ||
            this.lock.version() !== owner.lockVersion ||
            sourceVerificationEpoch() !== owner.sourceEpoch
        )
            return false;
        try {
            owner.requireScope();
        } catch {
            return false;
        }
        const active = this.external.activeSession();
        return (
            !!active &&
            active.id === event.sessionId &&
            active.launchId === owner.launchId &&
            active.player === 'mpv' &&
            (!owner.sessionId || owner.sessionId === active.id) &&
            (!active.closedByRequest ||
                (ownClose && active.status === 'closed')) &&
            (active.status !== 'closed' || owner.ended || ownClose) &&
            active.status !== 'error' &&
            sameLaunchEpisode(
                owner.context.playback.contentInfo,
                active.contentInfo
            )
        );
    }

    private async sourceStamp(id: string): Promise<string | null> {
        try {
            const source = await firstValueFrom(
                this.playlists.getPlaylistById(id)
            );
            // The retained stamp contains only revision metadata, never credentials.
            return source?._id === id
                ? JSON.stringify([
                      source._id,
                      source.importDate,
                      source.sourceSyncRevision,
                  ])
                : null;
        } catch {
            return null;
        }
    }

    private async navigate(event: NavigationRequest): Promise<void> {
        const owner = this.owner;
        if (
            !owner ||
            event.launchId !== owner.launchId ||
            !this.current(owner, event)
        )
            return;
        owner.sessionId = event.sessionId;
        if (event.type === 'cancel-autoplay') {
            owner.autoplayCancelled = true;
            this.publishAvailability(owner, false);
            return;
        }
        if (
            (event.type !== 'ended' &&
                event.type !== 'next-requested' &&
                event.type !== 'previous-requested' &&
                event.type !== 'autoplay-requested') ||
            owner.advancing ||
            this.autoBlocked(owner, event) ||
            (event.type === 'ended' && owner.ended)
        )
            return;
        if (event.type === 'ended') owner.ended = true;
        owner.advancing = true;
        this.external.setEpisodeNavigationBusy(owner.launchId, true);
        try {
            const next = await this.resolveNext(owner, event);
            if (next) await this.openResolvedNext(owner, event, next);
        } catch {
            // A failed/cancelled resolution leaves the original player alone.
        } finally {
            owner.advancing = false;
            this.external.setEpisodeNavigationBusy(owner.launchId, false);
        }
    }
    private async resolveNext(
        owner: Owner,
        event: NavigationRequest
    ): Promise<ResolvedPortalPlayback | null> {
        const current = owner.context.playback.contentInfo!;
        const stamp = await owner.sourceStamp;
        if (
            !stamp ||
            !this.current(owner, event) ||
            stamp !== (await this.sourceStamp(current.playlistId))
        )
            return null;
        const lookup = await this.loadNextEpisode();
        if (!this.current(owner, event)) return null;
        const next =
            event.type === 'previous-requested'
                ? await lookup.next(owner.context, owner.abort.signal, -1)
                : await lookup.next(owner.context, owner.abort.signal);
        if (
            !next ||
            !sameSeries(current, next.contentInfo) ||
            sameEpisode(current, next.contentInfo) ||
            !this.current(owner, event)
        )
            return null;
        // Recheck the stored source after resolving. Never launch an orphaned URL.
        const source = await this.sourceStamp(next.contentInfo!.playlistId);
        return source === stamp && this.current(owner, event) ? next : null;
    }

    private async openResolvedNext(
        owner: Owner,
        event: NavigationRequest,
        next: ResolvedPortalPlayback
    ): Promise<void> {
        if (!this.current(owner, event) || this.autoBlocked(owner, event))
            return;
        const active = this.external.activeSession();
        // Respect user-selected process reuse and wait for that exact predecessor
        // to stop before launching another instance when reuse is disabled.
        if (active && !active.reuseAvailable && active.status !== 'closed') {
            if (!active.canClose) return;
            await this.external.closeSession(active);
            if (
                this.external.activeSession()?.status !== 'closed' ||
                !this.current(owner, event, true) ||
                this.autoBlocked(owner, event)
            )
                return;
        }
        await owner.open(next, owner.context);
    }
}
