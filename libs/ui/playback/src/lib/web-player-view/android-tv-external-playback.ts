import {
    DOCUMENT,
    computed,
    effect,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import {
    createRandomId,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { ParentalLockService } from '@iptvnator/services';
import { sourceProfileName } from '@iptvnator/services/source-sync/connection';
import { activePersonalScope } from '@iptvnator/services/profiles/active-scope';
import type { WebPlayerPlaybackEvents } from './web-player-playback-events';
import {
    androidPositionUpdate,
    hasValidAndroidPosition,
} from './android-native-playback-result';

// Match the Android bridge and intent limits.
const MAX_BRIDGE_MESSAGE_LENGTH = 64 * 1024;
const MAX_EXTERNAL_TITLE_LENGTH = 256;
/** The shell sends it with the result of an external player, repeatedly until saved. */
const CHECKPOINT_EVENT = 'iptvnator:android-playback-checkpoint';

/** Resume metadata the shell reads before handing a VOD/episode to a position-reporting player. */
type AndroidExternalResume = {
    id: string;
    /** Seconds; read when the player opens, so it is where playback is by then. */
    readonly position: number;
    checkpoint: Record<string, unknown>;
};

/** The web player an external player takes over from and hands back to. */
export interface AndroidExternalPlaybackHost {
    /** Where playback stands now, in seconds. */
    readonly effectiveStartTime: Signal<number>;
    readonly playbackEvents: Pick<WebPlayerPlaybackEvents, 'androidPosition'>;
    readonly fullscreenSurface: HTMLElement;
}

export class AndroidTvExternalPlayback {
    private readonly window = inject(DOCUMENT).defaultView as
        | (Window & {
              TvShell?: { postMessage(message: string): void };
              iptvnatorAndroidExternalPlayback?: AndroidExternalResume;
          })
        | null;
    private readonly bridge = this.window?.TvShell;
    private readonly parentalLock = this.bridge
        ? inject(ParentalLockService)
        : null;
    private readonly checkedUrl = signal<string | null>(null);
    private readonly checked = signal(false);
    private readonly url = computed(() => {
        if (this.parentalLock?.enabled()) return null;
        const playback = this.playback();
        if (playback.drm || playback.requiresFreshStreamUrl) return null;
        try {
            const url = new URL(playback.streamUrl);
            return (url.protocol === 'http:' || url.protocol === 'https:') &&
                !url.username &&
                !url.password
                ? url.href
                : null;
        } catch {
            return null;
        }
    });
    readonly available = computed(() => {
        const url = this.url();
        return url !== null && url === this.checkedUrl();
    });
    readonly allowed = computed(() => this.url() !== null);
    readonly checking = computed(() => this.allowed() && !this.checked());

    constructor(
        private readonly playback: Signal<ResolvedPortalPlayback>,
        private readonly host: AndroidExternalPlaybackHost
    ) {
        const window = this.window;
        const bridge = this.bridge;
        if (typeof bridge?.postMessage !== 'function' || !window) return;
        effect((onCleanup) => {
            const url = this.url();
            this.checkedUrl.set(null);
            this.checked.set(false);
            if (!url) return;
            let id: string;
            const check = () => {
                this.checked.set(false);
                id = createRandomId();
                this.send(JSON.stringify(['checkExternalPlayback', id, url]));
            };
            const receive = (event: Event) => {
                if (event instanceof CustomEvent && event.detail?.id === id) {
                    this.checked.set(true);
                    this.checkedUrl.set(
                        event.detail.available === true ? url : null
                    );
                }
            };
            window.addEventListener(
                'iptvnator:android-external-playback',
                receive
            );
            window.addEventListener(
                'iptvnator:android-playback-availability',
                check
            );
            onCleanup(() => {
                window.removeEventListener(
                    'iptvnator:android-external-playback',
                    receive
                );
                window.removeEventListener(
                    'iptvnator:android-playback-availability',
                    check
                );
            });
            check();
        });
        // Publish resume metadata for a resumable VOD/episode so the shell's "open external"
        // entry can resume a position-reporting player and persist the position it returns.
        effect((onCleanup) => {
            const playback = this.playback();
            const info = playback.contentInfo;
            if (
                this.url() === null ||
                !info ||
                (info.contentType !== 'vod' && info.contentType !== 'episode')
            ) {
                delete window.iptvnatorAndroidExternalPlayback;
                return;
            }
            const scope = activePersonalScope();
            const id = createRandomId();
            const position = () => this.host.effectiveStartTime();
            const returned = this.returnedListener(id);
            window.addEventListener(CHECKPOINT_EVENT, returned);
            window.iptvnatorAndroidExternalPlayback = {
                id,
                get position() {
                    return position();
                },
                checkpoint: {
                    profile: sourceProfileName(),
                    ...(scope === 'shared' ? {} : { personalScope: scope }),
                    playlistId: info.playlistId,
                    contentXtreamId: info.contentXtreamId,
                    contentType: info.contentType,
                    seriesXtreamId: info.seriesXtreamId,
                    seasonNumber: info.seasonNumber,
                    seasonGroup: info.nativeCheckpointSeasonGroup,
                    episodeNumber: info.episodeNumber,
                    activitySessionId: info.activitySessionId,
                    activityIdentity: info.activityIdentity,
                },
            };
            onCleanup(() => {
                window.removeEventListener(CHECKPOINT_EVENT, returned);
                delete window.iptvnatorAndroidExternalPlayback;
            });
        });
    }

    /**
     * The paused web player still stands where the external player took over.
     * Without moving it, Play would continue there and overwrite the newer
     * progress.
     */
    private returnedListener(id: string): (event: Event) => void {
        let handledAt = 0;
        let replay: AbortController | undefined;
        return (event) => {
            if (!(event instanceof CustomEvent) || event.detail?.id !== id)
                return;
            const { positionMs, durationMs, savedAt } = event.detail;
            const result = { positionMs, durationMs, savedAt, playedMs: 0 };
            if (
                !(savedAt > handledAt) ||
                !hasValidAndroidPosition(result) ||
                (positionMs === 0 && durationMs === 0)
            )
                return;
            handledAt = savedAt;
            const update = androidPositionUpdate(result);
            // A finished item replays from the start, but only once Play is
            // pressed: moving the picture now would report that as progress
            // and take the watched mark away.
            const ended = durationMs > 0 && positionMs >= durationMs;
            this.host.playbackEvents.androidPosition(
                update,
                ended ? 0 : update.currentTime
            );
            const media = this.host.fullscreenSurface.querySelector('video');
            replay?.abort();
            if (!media) return;
            if (!ended) {
                media.currentTime = update.currentTime;
                return;
            }
            replay = new AbortController();
            media.addEventListener('play', () => (media.currentTime = 0), {
                once: true,
                signal: replay.signal,
            });
        };
    }

    private send(message: string): void {
        if (message.length > MAX_BRIDGE_MESSAGE_LENGTH) {
            this.checkedUrl.set(null);
            this.checked.set(true);
            return;
        }
        try {
            this.bridge?.postMessage(message);
        } catch {
            this.checkedUrl.set(null);
            this.checked.set(true);
        }
    }

    choose(): void {
        if (!this.available()) return;
        const command = 'chooseExternalPlayback';
        const url = this.url();
        const title =
            this.playback().title?.slice(0, MAX_EXTERNAL_TITLE_LENGTH) ?? '';
        // Carry the resume metadata so the shell can resume a tracked configured
        // player (VLC, MX Player, Just Player) and record the position it returns;
        // without it this action launches plain and loses resume and watched state.
        const resume = this.window?.iptvnatorAndroidExternalPlayback;
        if (
            resume &&
            typeof resume.id === 'string' &&
            resume.checkpoint &&
            typeof resume.checkpoint === 'object'
        ) {
            const resumeMs =
                typeof resume.position === 'number' && resume.position > 0
                    ? Math.floor(resume.position * 1000)
                    : 0;
            const resumeMessage = JSON.stringify([
                command,
                url,
                title,
                resume.id,
                { checkpoint: resume.checkpoint },
                resumeMs,
            ]);
            if (resumeMessage.length <= MAX_BRIDGE_MESSAGE_LENGTH) {
                this.send(resumeMessage);
                return;
            }
        }
        const message = JSON.stringify([command, url, title]);
        this.send(
            message.length <= MAX_BRIDGE_MESSAGE_LENGTH
                ? message
                : JSON.stringify([command, url, ''])
        );
    }
}
