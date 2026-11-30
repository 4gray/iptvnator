import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { AudioDecodeWatch } from './audio-decode-watch';

/**
 * Placed on a web engine (Video.js, HTML5, ArtPlayer) inside the web player
 * view. When its video decodes but no audio does — typically AC-3, E-AC-3 or
 * DTS audio, which Chromium cannot decode — it tells the user once per
 * source instead of letting playback stay silent. With Embedded MPV
 * available the toast offers to switch to it; the switch saves the player
 * setting, which the mounted view applies in place.
 */
@Directive({ selector: '[appAudioDecodeNotice]' })
export class AudioDecodeNoticeDirective {
    private readonly notifications = inject(NotificationService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private destroyed = false;

    constructor() {
        const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        const watch = new AudioDecodeWatch(host, () => void this.notify());
        inject(DestroyRef).onDestroy(() => {
            this.destroyed = true;
            watch.stop();
        });
    }

    private async notify(): Promise<void> {
        const canSwitch = await this.isEmbeddedMpvAvailable();
        if (this.destroyed) {
            return;
        }
        if (!canSwitch) {
            this.notifications.info(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL'
            );
            return;
        }
        this.notifications.info(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EMBEDDED_MPV',
            {},
            {
                action: {
                    labelKey:
                        'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.SWITCH_TO_EMBEDDED_MPV',
                    run: () =>
                        void this.settingsStore.updateSettings({
                            player: VideoPlayer.EmbeddedMpv,
                        }),
                },
                duration: 'sticky',
            }
        );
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
