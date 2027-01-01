import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { ANDROID_PLAYBACK_ACTIONS } from '../player-controls/android-playback-actions';
import { AudioDecodeWatch } from './audio-decode-watch';
import {
    WEB_PLAYER_AUDIO_RELAY,
    type WebPlayerAudioRelay,
} from './web-player-audio-relay';
import { WEB_PLAYER_EMBEDDED_MPV_MOVE } from './web-player-embedded-mpv-move';

/**
 * Placed on a web engine (Video.js, HTML5, ArtPlayer) inside the web player
 * view. When its video decodes but no audio does — typically AC-3, E-AC-3 or
 * DTS audio, which Chromium cannot decode — it tells the user once per
 * source instead of letting playback stay silent. When Embedded MPV is
 * available and the view can move this playback to it, the toast offers the
 * switch for this video only (the saved player stays) and a VOD continues
 * from the engine's position. In the Android shell the toast offers the
 * built-in player instead, which decodes those formats on the device. In the
 * web version with the "Sound converted on the server" lab, it offers to
 * turn the sound on through the server for a live stream.
 *
 * The notice belongs to the source it describes: a source change on the
 * element or the engine's teardown dismisses it and disarms its action.
 */
@Directive({ selector: '[appAudioDecodeNotice]' })
export class AudioDecodeNoticeDirective {
    private readonly notifications = inject(NotificationService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly embeddedMpvMove = inject(WEB_PLAYER_EMBEDDED_MPV_MOVE, {
        optional: true,
    });
    private readonly android = inject(ANDROID_PLAYBACK_ACTIONS, {
        optional: true,
    });
    private readonly audioRelay = inject(WEB_PLAYER_AUDIO_RELAY, {
        optional: true,
    });
    private readonly host =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private notice: AbortController | null = null;

    constructor() {
        const watch = new AudioDecodeWatch(
            this.host,
            () => void this.notify(this.beginNotice()),
            () => this.endNotice()
        );
        inject(DestroyRef).onDestroy(() => {
            watch.stop();
            this.endNotice();
        });
    }

    private beginNotice(): AbortSignal {
        this.endNotice();
        this.notice = new AbortController();
        return this.notice.signal;
    }

    private endNotice(): void {
        this.notice?.abort();
        this.notice = null;
    }

    private async notify(signal: AbortSignal): Promise<void> {
        const android = this.android;
        if (android?.visible() && android.builtInStatus() === 'ready') {
            this.notifications.info(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_BUILT_IN_PLAYER',
                undefined,
                {
                    action: {
                        labelKey:
                            'PLAYBACK_DIAGNOSTICS.ACTION_OPEN_BUILT_IN_PLAYER',
                        run: () => {
                            if (!android.pending()) android.openBuiltIn();
                        },
                    },
                    duration: 'sticky',
                    signal,
                }
            );
            return;
        }
        const canSwitch =
            this.embeddedMpvMove?.canMove() === true &&
            (await this.isEmbeddedMpvAvailable());
        const relay = this.audioRelay;
        const canRelay = !canSwitch && (await relay?.canOffer()) === true;
        if (signal.aborted) {
            return;
        }
        if (relay && canRelay) {
            this.notifications.info(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_SERVER_AUDIO',
                undefined,
                {
                    action: {
                        labelKey:
                            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TURN_ON_SOUND',
                        run: () => void this.turnOnServerAudio(relay),
                    },
                    duration: 'sticky',
                    signal,
                }
            );
            return;
        }
        if (!canSwitch) {
            this.notifications.info(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL',
                undefined,
                { signal }
            );
            return;
        }
        this.notifications.info(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EMBEDDED_MPV',
            undefined,
            {
                action: {
                    labelKey:
                        'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.SWITCH_TO_EMBEDDED_MPV',
                    run: () => this.switchToEmbeddedMpv(),
                },
                duration: 'sticky',
                signal,
            }
        );
    }

    private async turnOnServerAudio(relay: WebPlayerAudioRelay): Promise<void> {
        if (!(await relay.turnOn())) {
            this.notifications.error(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.SERVER_AUDIO_FAILED'
            );
        }
    }

    private switchToEmbeddedMpv(): void {
        const position = this.host.querySelector('video')?.currentTime ?? 0;
        this.embeddedMpvMove?.move(position);
    }

    private async isEmbeddedMpvAvailable(): Promise<boolean> {
        const bridge = window.electron;
        if (
            !this.runtime.supportsEmbeddedMpv ||
            !bridge?.getEmbeddedMpvSupport
        ) {
            return false;
        }
        try {
            return (await bridge.getEmbeddedMpvSupport())?.supported === true;
        } catch {
            return false;
        }
    }
}
