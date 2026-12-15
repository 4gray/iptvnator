import { computed, inject, Injectable, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { isProviderOnlyDetailState } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    createXtreamDetailsInitGate,
    isXtreamDetailsIdle,
} from '../xtream-details-init-gate';
import { SerialDetailsPlaybackService } from './serial-details-playback.service';

/**
 * Route side of the series page: its params, the provider-only flag of the
 * navigation that opened it, and the (re)load of the series the route
 * addresses.
 */
@Injectable()
export class SerialDetailsRouteService {
    private readonly route = inject(ActivatedRoute);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly playback = inject(SerialDetailsPlaybackService);
    /** Gates (re)init on `playlistId:categoryId:serialId`. */
    private readonly shouldInit = createXtreamDetailsInitGate();
    /** The retry also ended without details: show an error, not the skeleton. */
    readonly detailsStalled = signal(false);

    /**
     * Reactive route params: the component is reused when navigating
     * between two series details (e.g. via the Similar rail).
     */
    readonly params = toSignal(this.route.params, {
        initialValue: this.route.snapshot.params,
    });
    readonly providerOnly = computed(() => {
        this.params();
        return isProviderOnlyDetailState(window.history.state);
    });

    /**
     * Initializes on first render and RE-initializes when the route params
     * change while the component is reused (Similar rail). Reads signals, so
     * the owning component runs it from an effect.
     */
    loadAddressedSeries(): void {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const { categoryId, serialId } = this.params();
        if (!playlistId || !serialId) {
            return;
        }

        const initKey = `${playlistId}:${categoryId}:${serialId}`;
        const decision = this.shouldInit(
            initKey,
            isXtreamDetailsIdle(this.xtreamStore)
        );
        this.detailsStalled.set(decision === 'stalled');
        if (decision !== 'init') {
            return;
        }

        this.playback.resetForNewSeries();
        this.initializeSerialDetails(playlistId, categoryId, serialId);
    }

    /** Requests the addressed series again from the error state. */
    retry(): void {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const { categoryId, serialId } = this.params();
        if (!playlistId || !serialId) {
            return;
        }
        this.detailsStalled.set(false);
        this.initializeSerialDetails(playlistId, categoryId, serialId);
    }

    private initializeSerialDetails(
        playlistId: string,
        categoryId: string | number,
        serialId: string
    ): void {
        this.xtreamStore.fetchSerialDetailsWithMetadata({
            serialId,
            categoryId: Number(categoryId),
        });
        const serialXtreamId = Number(serialId);
        this.xtreamStore.checkFavoriteStatus(
            serialXtreamId,
            playlistId,
            'series'
        );
        void this.playback.loadSeriesPlaybackPositions(
            playlistId,
            serialXtreamId
        );
    }
}
