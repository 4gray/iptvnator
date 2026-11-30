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

@Component({
    imports: [AudioDecodeNoticeDirective],
    template: `<div appAudioDecodeNotice><video></video></div>`,
})
class HostComponent {}

const media = {
    currentSrc: 'https://media.example/episode.mkv',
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
        media.currentTime = 0;
        media.audioBytes = 0;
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
            {},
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
    });

    it('suggests external players when Embedded MPV is unavailable', async () => {
        getEmbeddedMpvSupport.mockResolvedValue({
            supported: false,
            inconclusive: false,
        });
        mount();
        await playSeconds(6);

        expect(notifications.info).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL'
        );
        expect(lastToastOptions()).toBeUndefined();
    });

    it('does not ask the bridge in a runtime without Embedded MPV', async () => {
        runtime.supportsEmbeddedMpv = false;
        mount();
        await playSeconds(6);

        expect(getEmbeddedMpvSupport).not.toHaveBeenCalled();
        expect(notifications.info).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL'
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
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL'
        );
    });

    it('drops the notice when the engine goes away during the support query', async () => {
        let answer: (support: { supported: boolean }) => void = () => {};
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
