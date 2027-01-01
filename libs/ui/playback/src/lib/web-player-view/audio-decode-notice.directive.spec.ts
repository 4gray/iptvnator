import type { Mock } from 'vitest';
import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    NotificationService,
    type NotificationOptions,
} from '@iptvnator/services/notifications';
import { signal } from '@angular/core';
import {
    ANDROID_PLAYBACK_ACTIONS,
    type AndroidPlaybackActions,
} from '../player-controls/android-playback-actions';
import { AudioDecodeNoticeDirective } from './audio-decode-notice.directive';
import { AUDIO_DECODE_SAMPLE_MS } from './audio-decode-watch';
import { WEB_PLAYER_AUDIO_RELAY } from './web-player-audio-relay';
import { WEB_PLAYER_EMBEDDED_MPV_MOVE } from './web-player-embedded-mpv-move';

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
    let notifications: { info: Mock; error: Mock };
    let runtime: { supportsEmbeddedMpv: boolean };
    let getEmbeddedMpvSupport: Mock;
    let embeddedMpvMove: { canMove: Mock; move: Mock };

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
            vi.advanceTimersByTime(AUDIO_DECODE_SAMPLE_MS);
        }
        await flushPromises();
    }

    function lastToastOptions(): NotificationOptions | undefined {
        return notifications.info.mock.calls.at(-1)?.[2];
    }

    beforeEach(() => {
        vi.useFakeTimers();
        media.currentSrc = EPISODE_URL;
        media.currentTime = 0;
        media.audioBytes = 0;
        embeddedMpvMove = {
            canMove: vi.fn().mockReturnValue(true),
            move: vi.fn(),
        };
        notifications = { info: vi.fn(), error: vi.fn() };
        runtime = { supportsEmbeddedMpv: true };
        getEmbeddedMpvSupport = vi
            .fn()
            .mockResolvedValue({ supported: true, inconclusive: false });
        (window as unknown as { electron?: unknown }).electron = {
            getEmbeddedMpvSupport,
        };
        TestBed.configureTestingModule({
            imports: [HostComponent],
            providers: [
                { provide: NotificationService, useValue: notifications },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: WEB_PLAYER_EMBEDDED_MPV_MOVE,
                    useValue: embeddedMpvMove,
                },
            ],
        });
    });

    afterEach(() => {
        fixture?.destroy();
        delete (window as unknown as { electron?: unknown }).electron;
        vi.useRealTimers();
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

        await playSeconds(20);
        action?.run();

        // The view moves the playback and continues it where it is now.
        expect(embeddedMpvMove.move).toHaveBeenCalledWith(media.currentTime);
        expect(media.currentTime).toBe(26);
    });

    it('moves from the start when the engine has unloaded its video', async () => {
        mount();
        await playSeconds(6);
        const action = lastToastOptions()?.action;
        fixture.nativeElement.querySelector('video').remove();

        action?.run();

        expect(embeddedMpvMove.move).toHaveBeenCalledWith(0);
    });

    it('offers no switch where the view cannot move this playback', async () => {
        embeddedMpvMove.canMove.mockReturnValue(false);
        mount();
        await playSeconds(6);

        expect(getEmbeddedMpvSupport).not.toHaveBeenCalled();
        expect(notifications.info).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL',
            undefined,
            { signal: expect.any(AbortSignal) }
        );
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

    describe('in the web version with server audio', () => {
        const canOffer = vi.fn();
        const turnOn = vi.fn();

        beforeEach(() => {
            canOffer.mockReset().mockResolvedValue(true);
            turnOn.mockReset().mockResolvedValue(true);
            runtime.supportsEmbeddedMpv = false;
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: WEB_PLAYER_AUDIO_RELAY,
                        useValue: { canOffer, turnOn },
                    },
                ],
            });
        });

        it('offers to turn the sound on through the server', async () => {
            mount();
            await playSeconds(6);

            expect(notifications.info).toHaveBeenCalledWith(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_SERVER_AUDIO',
                undefined,
                expect.objectContaining({ duration: 'sticky' })
            );
            const action = lastToastOptions()?.action;
            expect(action?.labelKey).toBe(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TURN_ON_SOUND'
            );

            action?.run();
            await flushPromises();

            expect(turnOn).toHaveBeenCalledTimes(1);
            expect(notifications.error).not.toHaveBeenCalled();
        });

        it('says so when the server could not convert the sound', async () => {
            turnOn.mockResolvedValue(false);
            mount();
            await playSeconds(6);

            lastToastOptions()?.action?.run();
            await flushPromises();

            expect(notifications.error).toHaveBeenCalledWith(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.SERVER_AUDIO_FAILED'
            );
        });

        it('keeps the plain hint when the relay is not on offer', async () => {
            canOffer.mockResolvedValue(false);
            mount();
            await playSeconds(6);

            expect(notifications.info).toHaveBeenCalledWith(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL',
                undefined,
                expect.anything()
            );
        });
    });

    describe('in the Android shell', () => {
        const builtInStatus =
            signal<ReturnType<AndroidPlaybackActions['builtInStatus']>>(
                'ready'
            );
        const pending = signal(false);
        const openBuiltIn = vi.fn();

        beforeEach(() => {
            builtInStatus.set('ready');
            pending.set(false);
            openBuiltIn.mockClear();
            runtime.supportsEmbeddedMpv = false;
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: ANDROID_PLAYBACK_ACTIONS,
                        useValue: {
                            visible: signal(true),
                            builtInStatus,
                            pending,
                            openBuiltIn,
                        },
                    },
                ],
            });
        });

        it('offers the built-in player for silent playback', async () => {
            mount();
            await playSeconds(6);

            expect(notifications.info).toHaveBeenCalledWith(
                'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_BUILT_IN_PLAYER',
                undefined,
                expect.objectContaining({ duration: 'sticky' })
            );
            const action = lastToastOptions()?.action;
            expect(action?.labelKey).toBe(
                'PLAYBACK_DIAGNOSTICS.ACTION_OPEN_BUILT_IN_PLAYER'
            );

            action?.run();

            expect(openBuiltIn).toHaveBeenCalledTimes(1);
        });

        it('does not open the built-in player twice', async () => {
            mount();
            await playSeconds(6);
            pending.set(true);

            lastToastOptions()?.action?.run();

            expect(openBuiltIn).not.toHaveBeenCalled();
        });

        it.each(['disabled', 'unsupported'] as const)(
            'keeps the plain notice while the built-in player is %s',
            async (status) => {
                builtInStatus.set(status);
                mount();
                await playSeconds(6);

                expect(notifications.info).toHaveBeenCalledWith(
                    'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.TRY_EXTERNAL',
                    undefined,
                    { signal: expect.any(AbortSignal) }
                );
            }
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
