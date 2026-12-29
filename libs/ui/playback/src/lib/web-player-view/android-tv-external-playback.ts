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

// Match the Android bridge and intent limits.
const MAX_BRIDGE_MESSAGE_LENGTH = 64 * 1024;
const MAX_EXTERNAL_TITLE_LENGTH = 256;

/** Resume metadata the shell reads before handing a VOD/episode to a position-reporting player. */
type AndroidExternalResume = {
    id: string;
    position: number;
    checkpoint: Record<string, unknown>;
};

export class AndroidTvExternalPlayback {
    private readonly window = inject(DOCUMENT).defaultView as
        (Window & {
            TvShell?: { postMessage(message: string): void };
            iptvnatorAndroidExternalPlayback?: AndroidExternalResume;
        }) | null;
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

    constructor(private readonly playback: Signal<ResolvedPortalPlayback>) {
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
            window.iptvnatorAndroidExternalPlayback = {
                id: createRandomId(),
                position:
                    typeof playback.startTime === 'number' &&
                    playback.startTime > 0
                        ? playback.startTime
                        : 0,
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
                delete window.iptvnatorAndroidExternalPlayback;
            });
        });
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
