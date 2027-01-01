import { InjectionToken, computed, inject, type Signal } from '@angular/core';
import type {
    VodMultiSourceHostService,
    VodMultiSourceUiService,
} from '@iptvnator/portal/shared/data-access';
import type {
    ExternalPlayerName,
    PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import { revealVodSourceList } from '@iptvnator/ui/components';

/** How a pinned copy is started when not by plain Play. */
export interface DetailVodPinnedStart {
    /** From the beginning, also when that copy plays already. */
    readonly restart?: boolean;
    /** In MPV or VLC, whatever player is configured. */
    readonly player?: ExternalPlayerName;
}

/** Copies of the movie in the user's other sources, played by the host. */
export interface DetailVodSources {
    readonly multiSource: VodMultiSourceHostService;
    readonly ui: VodMultiSourceUiService;
    /** The copy in another source that the host has launched or is launching. */
    readonly startedCopy: Signal<PlayerContentInfo | null>;
    /** False when no copy in another source is pinned, or it cannot be played. */
    playPinned(options?: DetailVodPinnedStart): Promise<boolean>;
    /** Clears the stored position of the pinned copy. */
    resetPinned(): Promise<void>;
}

/** Present on the movie pages whose host can play copies from other sources. */
export const DETAIL_VOD_SOURCES = new InjectionToken<DetailVodSources>(
    'DETAIL_VOD_SOURCES'
);

interface VodDetailsOwnCopy {
    readonly playbackPosition: Signal<number | null>;
    readonly playbackDurationSeconds: Signal<number | null>;
    readonly isWatched: Signal<boolean>;
}

/**
 * What the movie page shows and starts once a copy in another source may be
 * pinned: the primary button, its position and the "…" menu then act on that
 * copy, whose position has a row of its own. Without such a pin everything
 * stays with the page's own copy. Call in an injection context.
 */
export function injectVodDetailsSources(own: VodDetailsOwnCopy) {
    const host = inject(DETAIL_VOD_SOURCES, { optional: true });
    const pinned = computed(() => host?.ui.pinnedCopy() ?? null);
    const pinnedPosition = computed(() => host?.ui.primaryPosition() ?? null);
    /** A watched movie shows Play, not "Resume 1:32:00" from its final seconds. */
    const ownHasPosition = computed(
        () => (own.playbackPosition() ?? 0) > 0 && !own.isWatched()
    );

    return {
        host,
        ownHasPosition,
        hasPosition: computed(() =>
            pinned()
                ? host?.ui.hasPlaybackPosition() === true
                : ownHasPosition()
        ),
        positionSeconds: computed(() =>
            pinned()
                ? (pinnedPosition()?.positionSeconds ?? null)
                : own.playbackPosition()
        ),
        durationSeconds: computed(() =>
            pinned()
                ? (pinnedPosition()?.durationSeconds ?? null)
                : own.playbackDurationSeconds()
        ),
        /** The watched mark belongs to the page's own copy. */
        isWatched: computed(() => !pinned() && own.isWatched()),
        startedCopy: computed(() => host?.startedCopy() ?? null),
        revealList: revealVodSourceList,

        /**
         * Starts the pinned copy, or the page's own one through `startOwn`.
         * Without a host that knows other copies, `startOwn` runs at once.
         */
        start(startOwn: () => void, options?: DetailVodPinnedStart): void {
            if (!host?.multiSource.isAvailable) {
                startOwn();
                return;
            }
            void host.playPinned(options).then((handled) => {
                if (!handled) {
                    startOwn();
                }
            });
        },

        reset(resetOwn: () => void): void {
            if (host && pinned()) {
                void host.resetPinned();
            } else {
                resetOwn();
            }
        },
    };
}
