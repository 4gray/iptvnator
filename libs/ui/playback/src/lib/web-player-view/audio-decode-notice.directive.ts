import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { AudioDecodeWatch } from './audio-decode-watch';
import { PlaybackRecoverySession } from './playback-recovery-session';

/**
 * Placed on a web engine (Video.js, HTML5, ArtPlayer) inside the web player
 * view. When its video decodes but no audio does — typically AC-3, E-AC-3 or
 * DTS audio, which Chromium cannot decode — it tells the user once per
 * source instead of letting playback stay silent. With Embedded MPV
 * available the toast offers to switch to it; the switch saves the player
 * setting, which the mounted view applies in place.
 *
 * The notice belongs to the source it describes: a source change on the
 * element or the engine's teardown dismisses it and disarms its action.
 */
@Directive({ selector: '[appAudioDecodeNotice]' })
export class AudioDecodeNoticeDirective {
    private readonly notifications = inject(NotificationService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly recovery = inject(PlaybackRecoverySession, {
        optional: true,
    });
    private notice: AbortController | null = null;

    constructor() {
        const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        const watch = new AudioDecodeWatch(
            host,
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
        const canSwitch = await this.isEmbeddedMpvAvailable();
        if (signal.aborted) {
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

    private switchToEmbeddedMpv(): void {
        // The store applies the patch synchronously; clearing a recovery
        // switch's temporary player in the same turn lets the view move
        // straight to Embedded MPV instead of first back to the saved
        // web player.
        void this.settingsStore.updateSettings({
            player: VideoPlayer.EmbeddedMpv,
        });
        this.recovery?.clearTemporaryPlayerOverride();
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
