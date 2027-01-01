import type { Mock } from 'vitest';
import { LegacyPlayerShortcuts } from './legacy-player-shortcuts';

describe('LegacyPlayerShortcuts', () => {
    let shortcuts: LegacyPlayerShortcuts;
    let handlers: {
        isAvailable: Mock<() => boolean>;
        hostElement: Mock<() => HTMLElement | null>;
        canSeek: Mock<() => boolean>;
        canToggleFullscreen: Mock<() => boolean>;
        togglePaused: Mock;
        toggleFullscreen: Mock;
        seekBy: Mock;
        adjustVolume: Mock;
        toggleMute: Mock;
    };

    beforeEach(() => {
        shortcuts = new LegacyPlayerShortcuts();
        handlers = {
            isAvailable: vi.fn(() => true),
            hostElement: vi.fn(() => null),
            canSeek: vi.fn(() => true),
            canToggleFullscreen: vi.fn(() => true),
            togglePaused: vi.fn(),
            toggleFullscreen: vi.fn(),
            seekBy: vi.fn(),
            adjustVolume: vi.fn(),
            toggleMute: vi.fn(),
        };
        shortcuts.attach(handlers);
    });

    afterEach(() => {
        shortcuts.detach();
    });

    it('forwards playback, seek, volume, and fullscreen shortcuts', () => {
        expect(dispatchKey(' ')).toBe(true);
        expect(dispatchKey('ArrowLeft')).toBe(true);
        expect(dispatchKey('ArrowRight')).toBe(true);
        expect(dispatchKey('ArrowUp')).toBe(true);
        expect(dispatchKey('ArrowDown')).toBe(true);
        expect(dispatchKey('f')).toBe(true);
        expect(dispatchKey('m')).toBe(true);

        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        expect(handlers.seekBy).toHaveBeenCalledWith(-5);
        expect(handlers.seekBy).toHaveBeenCalledWith(5);
        expect(handlers.adjustVolume).toHaveBeenCalledWith(0.05);
        expect(handlers.adjustVolume).toHaveBeenCalledWith(-0.05);
        expect(handlers.toggleFullscreen).toHaveBeenCalledTimes(1);
        expect(handlers.toggleMute).toHaveBeenCalledTimes(1);
    });

    it('treats Escape as a no-op by default without consuming the key', () => {
        expect(dispatchKey('Escape')).toBe(false);
        expect(handlers.togglePaused).not.toHaveBeenCalled();
    });

    it('forwards Escape to a provided handler', () => {
        shortcuts.detach();
        const onEscape = vi.fn();
        shortcuts.attach({ ...handlers, onEscape });

        dispatchKey('Escape');

        expect(onEscape).toHaveBeenCalledTimes(1);
    });

    it('respects the seek and fullscreen gates', () => {
        handlers.canSeek.mockReturnValue(false);
        handlers.canToggleFullscreen.mockReturnValue(false);

        expect(dispatchKey('ArrowRight')).toBe(false);
        expect(dispatchKey('f')).toBe(false);

        expect(handlers.seekBy).not.toHaveBeenCalled();
        expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
    });

    it('does nothing while unavailable', () => {
        handlers.isAvailable.mockReturnValue(false);

        expect(dispatchKey(' ')).toBe(false);
        expect(dispatchKey('m')).toBe(false);

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        expect(handlers.toggleMute).not.toHaveBeenCalled();
    });

    it('opts out while the host element sits inside an inert region', () => {
        const inertRegion = document.createElement('div');
        inertRegion.setAttribute('inert', '');
        const host = document.createElement('div');
        inertRegion.appendChild(host);
        document.body.appendChild(inertRegion);
        handlers.hostElement.mockReturnValue(host);

        try {
            expect(dispatchKey(' ')).toBe(false);
            expect(handlers.togglePaused).not.toHaveBeenCalled();
        } finally {
            inertRegion.remove();
        }
    });

    it('stops handling keys after detach', () => {
        shortcuts.detach();

        dispatchKey(' ');

        expect(handlers.togglePaused).not.toHaveBeenCalled();
    });
});

function dispatchKey(key: string, init: KeyboardEventInit = {}): boolean {
    const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
    });
    document.dispatchEvent(event);
    return event.defaultPrevented;
}
