import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    NotificationService,
    type NotificationOptions,
} from '@iptvnator/services/notifications';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { AudioDecodeNoticeDirective } from './audio-decode-notice.directive';
import { AUDIO_DECODE_SAMPLE_MS } from './audio-decode-watch';
import { PlaybackRecoverySession } from './playback-recovery-session';

@Component({
    imports: [AudioDecodeNoticeDirective],
    template: `<div appAudioDecodeNotice><video></video></div>`,
})
class HostComponent {}

const EPISODE_URL = 'https://media.example/episode.mkv';
const media = {
    currentSrc: EPISODE_URL,
    currentTime: 0,
    audioBytes: 0,
};

async function flushPromises(): Promise<void> {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
}

describe('AudioDecodeNoticeDirective', () => {
    let fixture: ComponentFixture<HostComponent>;
    let notifications: { info: jest.Mock };
    let settingsStore: { updateSettings: jest.Mock };
    let runtime: { supportsEmbeddedMpv: boolean };
    let getEmbeddedMpvSupport: jest.Mock;
    let recovery: { clearTemporaryPlayerOverride: jest.Mock };

    function mount(): void {
        fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        const video = fixture.nativeElement.querySelector('video');
        Object.defineProperties(video, {
            currentSrc: { get: () => media.currentSrc },
            currentTime: { get: () => media.currentTime },
            paused: { get: () => false },
            seeking: { get: () => false },
            webkitAudioDecodedByteCount: { get: () => media.audioBytes },
            webkitVideoDecodedByteCount: { get: () => 64_000 },
        });
    }

    async function playSeconds(seconds: number): Promise<void> {
        for (let i = 0; i < seconds; i++) {
            media.currentTime += AUDIO_DECODE_SAMPLE_MS / 1000;
            jest.advanceTimersByTime(AUDIO_DECODE_SAMPLE_MS);
        }
        await flushPromises();
    }

    function lastToastOptions(): NotificationOptions | undefined {
        return notifications.info.mock.calls.at(-1)?.[2];
    }

    beforeEach(() => {
        jest.useFakeTimers();
        media.currentSrc = EPISODE_URL;
        media.currentTime = 0;
        media.audioBytes = 0;
        recovery = { clearTemporaryPlayerOverride: jest.fn() };
        notifications = { info: jest.fn() };
        settingsStore = {
            updateSettings: jest.fn().mockResolvedValue(undefined),
        };
        runtime = { supportsEmbeddedMpv: true };
        getEmbeddedMpvSupport = jest
            .fn()
            .mockResolvedValue({ supported: true, inconclusive: false });
        (window as unknown as { electron?: unknown }).electron = {
            getEmbeddedMpvSupport,
        };
        TestBed.configureTestingModule({
            imports: [HostComponent],
            providers: [
                { provide: NotificationService, useValue: notifications },
                { provide: SettingsStore, useValue: settingsStore },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: PlaybackRecoverySession, useValue: recovery },
            ],
        });
    });

    afterEach(() => {
        fixture?.destroy();
        delete (window as unknown as { electron?: unknown }).electron;
        jest.useRealTimers();
    });

    it('offers Embedded MPV when silent playback can switch to it', async () => {
        mount();
        await playSeconds(6);

        expect(notifications.info).toHaveBeenCalledTimes(1);
        expect(notifications.info).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EMBEDDED_MPV',
            undefined,
            expect.objectContaining({ duration: 'sticky' })
        );
        const action = lastToastOptions()?.action;
        expect(action?.labelKey).toBe(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.SWITCH_TO_EMBEDDED_MPV'
        );

        action?.run();

        expect(settingsStore.updateSettings).toHaveBeenCalledWith({
            player: VideoPlayer.EmbeddedMpv,
        });
        // A recovery switch's temporary player must not keep the view on
        // the silent web engine after the user picked Embedded MPV.
        expect(recovery.clearTemporaryPlayerOverride).toHaveBeenCalledTimes(1);
    });

    it('dismisses the notice when the element moves to another source', async () => {
        mount();
        await playSeconds(6);
        const signal = lastToastOptions()?.signal;
        expect(signal?.aborted).toBe(false);

        media.currentSrc = 'https://media.example/next-channel.mkv';
        await playSeconds(1);

        expect(signal?.aborted).toBe(true);
    });

    it('dismisses the notice when the engine is torn down', async () => {
        mount();
        await playSeconds(6);
        const signal = lastToastOptions()?.signal;

        fixture.destroy();

        expect(signal?.aborted).toBe(true);
    });

    it('suggests external players when Embedded MPV is unavailable', async () => {
        getEmbeddedMpvSupport.mockResolvedValue({
            supported: false,
            inconclusive: false,
        });
        mount();
        await playSeconds(6);

        expect(notifications.info).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL',
            undefined,
            { signal: expect.any(AbortSignal) }
        );
        expect(lastToastOptions()?.action).toBeUndefined();
    });

    it('does not ask the bridge in a runtime without Embedded MPV', async () => {
        runtime.supportsEmbeddedMpv = false;
        mount();
        await playSeconds(6);

        expect(getEmbeddedMpvSupport).not.toHaveBeenCalled();
        expect(notifications.info).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL',
            undefined,
            { signal: expect.any(AbortSignal) }
        );
    });

    it('stays quiet while audio decodes', async () => {
        media.audioBytes = 2048;
        mount();
        await playSeconds(10);

        expect(notifications.info).not.toHaveBeenCalled();
    });

    it('stops sampling when the engine is destroyed', async () => {
        mount();
        await playSeconds(2);
        fixture.destroy();
        await playSeconds(10);

        expect(notifications.info).not.toHaveBeenCalled();
    });

    it('falls back to the external hint when the support query fails', async () => {
        getEmbeddedMpvSupport.mockRejectedValue(new Error('bridge gone'));
        mount();
        await playSeconds(6);

        expect(notifications.info).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL',
            undefined,
            { signal: expect.any(AbortSignal) }
        );
    });

    it('drops the notice when the engine goes away during the support query', async () => {
        let answer!: (support: { supported: boolean }) => void;
        getEmbeddedMpvSupport.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        mount();
        await playSeconds(6);
        expect(getEmbeddedMpvSupport).toHaveBeenCalledTimes(1);

        fixture.destroy();
        answer({ supported: true });
        await flushPromises();

        expect(notifications.info).not.toHaveBeenCalled();
    });
});
