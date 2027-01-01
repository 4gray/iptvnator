import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import {
    EMBEDDED_MPV_PARK_MS,
    EmbeddedMpvSessionHandover,
} from './embedded-mpv-session-handover';

const url = 'https://example.com/movie.mp4';
const session = (id: string) =>
    ({ id, status: 'playing' }) as EmbeddedMpvSession;

describe('EmbeddedMpvSessionHandover', () => {
    let dispose: Mock;
    let handover: EmbeddedMpvSessionHandover;

    beforeEach(() => {
        vi.useFakeTimers();
        dispose = vi.fn().mockResolvedValue(null);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { disposeEmbeddedMpvSession: dispose },
        });
        handover = TestBed.inject(EmbeddedMpvSessionHandover);
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
        vi.useRealTimers();
    });

    it('gives a parked session to the player that starts the same stream', () => {
        handover.park(url, session('mpv-1'));

        expect(handover.claim(url)?.id).toBe('mpv-1');
        vi.advanceTimersByTime(EMBEDDED_MPV_PARK_MS);
        expect(dispose).not.toHaveBeenCalled();
        // Taken once.
        expect(handover.claim(url)).toBeNull();
    });

    it('ends a parked session nobody came for', () => {
        handover.park(url, session('mpv-1'));

        vi.advanceTimersByTime(EMBEDDED_MPV_PARK_MS);

        expect(dispose).toHaveBeenCalledWith('mpv-1');
        expect(handover.claim(url)).toBeNull();
    });

    it('ends the other parked sessions when one stream moves or another starts', () => {
        handover.park(url, session('mpv-1'));
        handover.park('https://example.com/second.mp4', session('mpv-2'));

        expect(handover.claim(url)?.id).toBe('mpv-1');
        expect(dispose.mock.calls).toEqual([['mpv-2']]);

        handover.park(url, session('mpv-3'));
        expect(handover.claim('https://example.com/other.mp4')).toBeNull();
        expect(dispose).toHaveBeenLastCalledWith('mpv-3');
    });

    it('lets a page take the session the mini player still shows', () => {
        const letGo = vi.fn();
        const release = handover.hold('mpv-1', {
            streamUrl: url,
            snapshot: () => session('mpv-1'),
            letGo,
        });

        expect(handover.claim('https://example.com/other.mp4')).toBeNull();
        expect(letGo).not.toHaveBeenCalled();
        expect(handover.claim(url)?.id).toBe('mpv-1');
        expect(letGo).toHaveBeenCalledTimes(1);
        expect(dispose).not.toHaveBeenCalled();
        expect(release()).toEqual({ keep: false });
    });

    it('asks the mini player to park only for the page that opens its stream', () => {
        const release = handover.hold('mpv-1', {
            streamUrl: url,
            snapshot: () => session('mpv-1'),
            letGo: vi.fn(),
        });

        handover.keepHeldFor('https://example.com/other.mp4');
        handover.keepHeldFor(url);

        expect(release()).toEqual({ keep: true });
        // Unregistered: nothing left to take.
        expect(handover.claim(url)).toBeNull();
    });

    it('ends every parked session on request', () => {
        handover.park(url, session('mpv-1'));
        handover.expectTakeover(true);
        expect(handover.takeoverExpected).toBe(true);

        handover.endParked();

        expect(dispose).toHaveBeenCalledWith('mpv-1');
    });
});
