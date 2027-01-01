import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import { AUDIO_RELAY } from '@iptvnator/services/audio-relay';
import { NotificationService } from '@iptvnator/services/notifications';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    audioRelaySource,
    WebPlayerAudioRelay,
} from './web-player-audio-relay';

const LIVE_TS = 'https://provider.example/live/1.ts';
const RELAYED = 'https://server.example/stream/audio/play/ticket-1';

function live(streamUrl: string, extra: Partial<ResolvedPortalPlayback> = {}) {
    return { streamUrl, title: 'Channel', isLive: true, ...extra };
}

describe('audioRelaySource', () => {
    it('takes a live MPEG-TS address as it is', () => {
        expect(audioRelaySource(live(LIVE_TS))).toBe(LIVE_TS);
        expect(
            audioRelaySource(live('https://provider.example/live/user/1'))
        ).toBe('https://provider.example/live/user/1');
    });

    it('takes the MPEG-TS twin of a live playlist, and no playlist alone', () => {
        const playlist = 'https://provider.example/live/1.m3u8';
        expect(
            audioRelaySource(live(playlist, { liveAutoTsUrl: LIVE_TS }))
        ).toBe(LIVE_TS);
        expect(audioRelaySource(live(playlist))).toBeNull();
        expect(
            audioRelaySource(live('https://provider.example/live/1.mpd'))
        ).toBeNull();
    });

    it('leaves films, protected streams and no playback alone', () => {
        expect(audioRelaySource(null)).toBeNull();
        expect(
            audioRelaySource({
                streamUrl: 'https://provider.example/movie/1.ts',
                title: 'Film',
                isLive: false,
            })
        ).toBeNull();
        expect(
            audioRelaySource(
                live(LIVE_TS, {
                    drm: {} as NonNullable<ResolvedPortalPlayback['drm']>,
                })
            )
        ).toBeNull();
    });
});

describe('WebPlayerAudioRelay', () => {
    const upstream = signal<ResolvedPortalPlayback | null>(live(LIVE_TS));
    const sessionKey = signal('channel-1');
    const serverAudioLab = signal(true);
    const isAvailable = vi.fn();
    const open = vi.fn();
    const error = vi.fn();

    function create(relay: unknown = { isAvailable, open }) {
        TestBed.configureTestingModule({
            providers: [
                { provide: AUDIO_RELAY, useValue: relay },
                { provide: SettingsStore, useValue: { serverAudioLab } },
                { provide: NotificationService, useValue: { error } },
            ],
        });
        return TestBed.runInInjectionContext(
            () => new WebPlayerAudioRelay(upstream, sessionKey)
        );
    }

    beforeEach(() => {
        upstream.set(live(LIVE_TS));
        sessionKey.set('channel-1');
        serverAudioLab.set(true);
        isAvailable.mockReset().mockResolvedValue(true);
        open.mockReset().mockResolvedValue(RELAYED);
        error.mockReset();
    });

    it('is offered only with the lab on, a relay, a server and a live stream', async () => {
        const relay = create();
        expect(await relay.canOffer()).toBe(true);

        serverAudioLab.set(false);
        expect(await relay.canOffer()).toBe(false);
        serverAudioLab.set(true);

        upstream.set(live('https://provider.example/live/1.m3u8'));
        expect(await relay.canOffer()).toBe(false);
        upstream.set(live(LIVE_TS));

        isAvailable.mockResolvedValue(false);
        expect(await relay.canOffer()).toBe(false);
    });

    it('is never offered where no server can relay', async () => {
        const relay = create(null);

        expect(await relay.canOffer()).toBe(false);
        expect(await relay.turnOn()).toBe(false);
        expect(relay.playback()).toBe(upstream());
    });

    it('plays the relay address as MPEG-TS once turned on', async () => {
        upstream.set(
            live('https://provider.example/live/1.m3u8', {
                liveAutoTsUrl: LIVE_TS,
            })
        );
        const relay = create();

        expect(await relay.turnOn()).toBe(true);

        expect(open).toHaveBeenCalledWith(LIVE_TS);
        expect(relay.playback()).toEqual({
            streamUrl: RELAYED,
            title: 'Channel',
            isLive: true,
            sourceKind: 'mpegts',
            liveAutoTsUrl: undefined,
        });
        // Still silent after the conversion: nothing more to offer.
        expect(await relay.canOffer()).toBe(false);
    });

    it('returns to the provider stream for the next video', async () => {
        const relay = create();
        await relay.turnOn();

        sessionKey.set('channel-2');
        upstream.set(live('https://provider.example/live/2.ts'));

        expect(relay.playback()?.streamUrl).toBe(
            'https://provider.example/live/2.ts'
        );
        expect(await relay.canOffer()).toBe(true);
    });

    it('keeps the provider stream when the server refuses', async () => {
        open.mockRejectedValue(new Error('busy'));
        const relay = create();

        expect(await relay.turnOn()).toBe(false);

        expect(relay.playback()?.streamUrl).toBe(LIVE_TS);
        expect(await relay.canOffer()).toBe(true);
    });

    it('drops an answer that arrives after the video changed', async () => {
        let answer: (url: string) => void = () => undefined;
        open.mockReturnValue(
            new Promise<string>((resolve) => (answer = resolve))
        );
        const relay = create();
        const turningOn = relay.turnOn();

        sessionKey.set('channel-2');
        upstream.set(live('https://provider.example/live/2.ts'));
        void relay.playback();
        answer(RELAYED);
        await turningOn;

        expect(relay.playback()?.streamUrl).toBe(
            'https://provider.example/live/2.ts'
        );
    });

    it('returns to the provider stream when the relay never starts playing', async () => {
        const relay = create();
        expect(relay.failed()).toBe(false);
        await relay.turnOn();

        expect(relay.failed()).toBe(true);

        expect(relay.playback()?.streamUrl).toBe(LIVE_TS);
        expect(error).toHaveBeenCalledWith(
            'PLAYBACK_DIAGNOSTICS.AUDIO_NOT_DECODED.SERVER_AUDIO_FAILED'
        );
        expect(await relay.canOffer()).toBe(true);
    });

    it('keeps the relay once it has played: a later failure is ordinary', async () => {
        const relay = create();
        await relay.turnOn();
        relay.started();

        expect(relay.failed()).toBe(false);

        expect(relay.playback()?.streamUrl).toBe(RELAYED);
        expect(error).not.toHaveBeenCalled();
    });
});
