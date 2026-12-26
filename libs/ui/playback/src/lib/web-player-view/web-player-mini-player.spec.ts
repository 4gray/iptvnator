import { signal } from '@angular/core';
import {
    VideoPlayer,
    type EmbeddedMpvSession,
    type EmbeddedMpvSupport,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { canMinimizePlayer } from './web-player-playback-guards';

describe('Page player eligibility for the mini player', () => {
    const view = (player: VideoPlayer) => ({
        selectedPlayer: signal(player),
        visiblePlaybackDiagnostic: signal(null),
        recoveryPending: signal(false),
        resolvedPlayback: signal<ResolvedPortalPlayback>({
            streamUrl: 'https://media.example.test/1',
            title: 'Synthetic video',
        }),
        fullscreenSurface: document.createElement('div'),
        resolvedIsLive: signal(false),
    });

    it('uses the running engine and waits for recovery', () => {
        const current = view(VideoPlayer.Html5Player);
        expect(canMinimizePlayer(current)).toBe(true);
        current.recoveryPending.set(true);
        expect(canMinimizePlayer(current)).toBe(false);
        current.recoveryPending.set(false);
        current.selectedPlayer.set(VideoPlayer.MPV);
        expect(canMinimizePlayer(current)).toBe(false);
        current.selectedPlayer.set(VideoPlayer.VLC);
        expect(canMinimizePlayer(current)).toBe(false);
    });

    it('checks current web buffering even if a playing update is still recent', () => {
        const current = view(VideoPlayer.Html5Player);
        const video = document.createElement('video');
        current.fullscreenSurface.append(video);
        Object.defineProperty(video, 'paused', { value: false });
        const ready = signal(2);
        Object.defineProperty(video, 'readyState', { get: ready });
        expect(canMinimizePlayer(current)).toBe(false);
        ready.set(3);
        expect(canMinimizePlayer(current)).toBe(true);
    });

    it('declines a single-use live URL that would need its page to resolve it again', () => {
        const current = view(VideoPlayer.VideoJs);
        current.resolvedPlayback.update((playback) => ({
            ...playback,
            requiresFreshStreamUrl: true,
        }));
        current.resolvedIsLive.set(true);
        expect(canMinimizePlayer(current)).toBe(false);
    });

    it('requires confirmed, playing frame-copy without recording, stalls or multiview', () => {
        const current = view(VideoPlayer.EmbeddedMpv);
        const mpv = {
            support: signal<EmbeddedMpvSupport | null>(null),
            session: signal<EmbeddedMpvSession | null>({
                status: 'playing',
            } as EmbeddedMpvSession),
            stalled: signal(false),
        };
        const companion = { multiviewOpen: signal(false) };
        const canMove = () => canMinimizePlayer(current, mpv, companion);
        expect(canMove()).toBe(false);
        mpv.support.set({
            supported: true,
            engine: 'native',
            platform: 'test',
        });
        expect(canMove()).toBe(false);
        mpv.support.set({
            supported: true,
            engine: 'frame-copy',
            platform: 'test',
        });
        expect(canMove()).toBe(true);
        companion.multiviewOpen.set(true);
        expect(canMove()).toBe(false);
        companion.multiviewOpen.set(false);
        mpv.stalled.set(true);
        expect(canMove()).toBe(false);
        mpv.stalled.set(false);
        mpv.session.set({
            status: 'playing',
            recording: { active: true },
        } as EmbeddedMpvSession);
        expect(canMove()).toBe(false);
        mpv.session.set({ status: 'paused' } as EmbeddedMpvSession);
        expect(canMove()).toBe(false);
    });
});
