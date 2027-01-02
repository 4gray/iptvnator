import type { Mock } from 'vitest';
import { FILL_WINDOW_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { ControlsShortcuts } from './controls-shortcuts';

describe('ControlsShortcuts', () => {
    let shortcuts: ControlsShortcuts;
    let handlers: {
        isAvailable: Mock<() => boolean>;
        canTogglePaused: Mock<() => boolean>;
        canSeek: Mock<() => boolean>;
        canAdjustVolume: Mock<() => boolean>;
        canToggleFullscreen: Mock<() => boolean>;
        onEscape: Mock;
        togglePaused: Mock;
        toggleFullscreen: Mock;
        seekBy: Mock;
        adjustVolume: Mock;
        toggleMute: Mock;
    };

    beforeEach(() => {
        shortcuts = new ControlsShortcuts();
        handlers = {
            isAvailable: vi.fn(() => true),
            canTogglePaused: vi.fn(() => true),
            canSeek: vi.fn(() => true),
            canAdjustVolume: vi.fn(() => true),
            canToggleFullscreen: vi.fn(() => true),
            onEscape: vi.fn(),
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

    it('takes a requested jump of any length', () => {
        expect(requestSeek(-600)).toBe(true);
        expect(handlers.seekBy.mock.calls).toEqual([[-600]]);
    });

    it('leaves a requested jump alone when the content cannot seek', () => {
        handlers.canSeek.mockReturnValue(false);

        expect(requestSeek(60)).toBe(false);
        expect(handlers.seekBy).not.toHaveBeenCalled();
    });

    it('gives a requested jump to the owner of the arrows only', () => {
        const companion = new ControlsShortcuts();
        const companionSeek = vi.fn();
        companion.attach({ ...handlers, seekBy: companionSeek });
        shortcuts.activate();

        requestSeek(60);

        expect(handlers.seekBy.mock.calls).toEqual([[60]]);
        expect(companionSeek).not.toHaveBeenCalled();
        companion.detach();
    });

    it('ignores a requested jump while suspended, unavailable or detached', () => {
        const region = document.createElement('div');
        region.setAttribute('data-player-shortcuts-suspended', '');
        const host = document.createElement('div');
        region.appendChild(host);
        document.body.appendChild(region);
        const surface = handlers as unknown as {
            hostElement?: () => HTMLElement;
        };
        surface.hostElement = () => host;
        expect(requestSeek(60)).toBe(false);
        region.remove();
        delete surface.hostElement;

        handlers.isAvailable.mockReturnValue(false);
        expect(requestSeek(60)).toBe(false);

        handlers.isAvailable.mockReturnValue(true);
        shortcuts.detach();
        expect(requestSeek(60)).toBe(false);
        expect(handlers.seekBy).not.toHaveBeenCalled();
    });

    /** True when a player took the request. */
    function requestSeek(seconds: number): boolean {
        return !document.dispatchEvent(
            new CustomEvent('iptvnator:seek-request', {
                cancelable: true,
                detail: { seconds },
            })
        );
    }

    it('forwards playback, seek, volume, and fullscreen shortcuts', () => {
        expect(dispatchKey(' ')).toBe(true);
        expect(dispatchKey('ArrowLeft')).toBe(true);
        expect(dispatchKey('ArrowRight')).toBe(true);
        expect(dispatchKey('ArrowUp')).toBe(true);
        expect(dispatchKey('ArrowDown')).toBe(true);
        expect(dispatchKey('f')).toBe(true);
        expect(dispatchKey('M')).toBe(true);

        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        expect(handlers.seekBy).toHaveBeenCalledWith(-5);
        expect(handlers.seekBy).toHaveBeenCalledWith(5);
        expect(handlers.adjustVolume).toHaveBeenCalledWith(0.05);
        expect(handlers.adjustVolume).toHaveBeenCalledWith(-0.05);
        expect(handlers.toggleFullscreen).toHaveBeenCalledTimes(1);
        expect(handlers.toggleMute).toHaveBeenCalledTimes(1);
    });

    it('toggles fill window with T and closes it after everything else', () => {
        const fillWindow = {
            active: () => false,
            toggle: vi.fn(() => true),
            exit: vi.fn(() => true),
        };
        shortcuts.attach({ ...handlers, fillWindow });

        expect(dispatchKey('t')).toBe(true);
        expect(dispatchKey('T')).toBe(true);
        expect(fillWindow.toggle).toHaveBeenCalledTimes(2);

        handlers.onEscape.mockReturnValueOnce(true);
        expect(dispatchKey('Escape')).toBe(true);
        expect(fillWindow.exit).not.toHaveBeenCalled();
        expect(dispatchKey('Escape')).toBe(true);
        expect(fillWindow.exit).toHaveBeenCalledTimes(1);
    });

    it('toggles fill window on request from the View menu until detached', () => {
        const fillWindow = {
            active: () => false,
            toggle: vi.fn(() => true),
            exit: vi.fn(() => true),
        };
        const request = () =>
            document.dispatchEvent(new CustomEvent(FILL_WINDOW_REQUEST_EVENT));
        shortcuts.attach({ ...handlers, fillWindow });
        request();
        expect(fillWindow.toggle).toHaveBeenCalledTimes(1);

        shortcuts.detach();
        request();
        expect(fillWindow.toggle).toHaveBeenCalledTimes(1);
    });

    it('leaves T and Escape alone when the window cannot be filled', () => {
        const fillWindow = {
            active: () => false,
            toggle: vi.fn(() => false),
            exit: vi.fn(() => false),
        };
        shortcuts.attach({ ...handlers, fillWindow });

        expect(dispatchKey('t')).toBe(false);
        expect(dispatchKey('Escape')).toBe(false);
    });

    it('claims S and Escape only when the skip offer took them', () => {
        const offer = {
            activate: vi.fn(() => true),
            dismiss: vi.fn(() => true),
        };
        shortcuts.attach({ ...handlers, skipOffer: () => offer });

        expect(dispatchKey('s')).toBe(true);
        expect(dispatchKey('Escape')).toBe(true);
        expect(offer.activate).toHaveBeenCalledTimes(1);
        expect(offer.dismiss).toHaveBeenCalledTimes(1);

        offer.activate.mockReturnValue(false);
        offer.dismiss.mockReturnValue(false);
        expect(dispatchKey('S')).toBe(false);
        expect(dispatchKey('Escape')).toBe(false);
    });

    it('leaves the skip offer alone when Escape closed something else', () => {
        const offer = {
            activate: vi.fn(() => true),
            dismiss: vi.fn(() => true),
        };
        handlers.onEscape.mockReturnValue(true);
        shortcuts.attach({ ...handlers, skipOffer: () => offer });

        expect(dispatchKey('Escape')).toBe(true);
        expect(offer.dismiss).not.toHaveBeenCalled();
    });

    it('claims Escape only when the handler closed something', () => {
        expect(dispatchKey('Escape')).toBe(false);
        expect(handlers.onEscape).toHaveBeenCalledTimes(1);

        handlers.onEscape.mockReturnValue(true);
        expect(dispatchKey('Escape')).toBe(true);
    });

    it('ignores every shortcut while the host sits inside an inert region', () => {
        const inertRegion = document.createElement('div');
        inertRegion.setAttribute('inert', '');
        const host = document.createElement('div');
        inertRegion.appendChild(host);
        document.body.appendChild(inertRegion);
        (
            handlers as unknown as { hostElement: () => HTMLElement }
        ).hostElement = () => host;

        try {
            expect(dispatchKey(' ')).toBe(false);
            expect(dispatchKey('ArrowUp')).toBe(false);
            expect(dispatchKey('m')).toBe(false);
            dispatchKey('Escape');

            expect(handlers.togglePaused).not.toHaveBeenCalled();
            expect(handlers.adjustVolume).not.toHaveBeenCalled();
            expect(handlers.toggleMute).not.toHaveBeenCalled();
            expect(handlers.onEscape).not.toHaveBeenCalled();
        } finally {
            inertRegion.remove();
        }
    });

    it('ignores every shortcut while the host surface suspends player shortcuts', () => {
        const suspendedRegion = document.createElement('div');
        suspendedRegion.setAttribute('data-player-shortcuts-suspended', '');
        const host = document.createElement('div');
        suspendedRegion.appendChild(host);
        document.body.appendChild(suspendedRegion);
        (
            handlers as unknown as { hostElement: () => HTMLElement }
        ).hostElement = () => host;

        try {
            expect(dispatchKey(' ')).toBe(false);
            expect(dispatchKey('ArrowUp')).toBe(false);
            expect(dispatchKey('ArrowDown')).toBe(false);
            expect(dispatchKey('f')).toBe(false);
            expect(dispatchKey('m')).toBe(false);
            dispatchKey('Escape');

            expect(handlers.togglePaused).not.toHaveBeenCalled();
            expect(handlers.adjustVolume).not.toHaveBeenCalled();
            expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
            expect(handlers.toggleMute).not.toHaveBeenCalled();
            expect(handlers.onEscape).not.toHaveBeenCalled();
        } finally {
            suspendedRegion.remove();
        }
    });

    it('closes popovers once when a surface suspends the player', async () => {
        const surface = document.createElement('div');
        const host = document.createElement('div');
        surface.appendChild(host);
        document.body.appendChild(surface);
        // The watch starts on attach, where the host is known.
        shortcuts.detach();
        shortcuts.attach({ ...handlers, hostElement: () => host });

        try {
            surface.setAttribute('data-player-shortcuts-suspended', '');
            await Promise.resolve();
            expect(handlers.onEscape).toHaveBeenCalledTimes(1);

            shortcuts.detach();
            surface.removeAttribute('data-player-shortcuts-suspended');
            surface.setAttribute('data-player-shortcuts-suspended', '');
            await Promise.resolve();
            expect(handlers.onEscape).toHaveBeenCalledTimes(1);
        } finally {
            surface.remove();
        }
    });

    it('handles shortcuts when the host is not inside an inert region', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        (
            handlers as unknown as { hostElement: () => HTMLElement }
        ).hostElement = () => host;

        try {
            expect(dispatchKey(' ')).toBe(true);
            expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        } finally {
            host.remove();
        }
    });

    it('does not consume keys for unsupported actions', () => {
        handlers.canTogglePaused.mockReturnValue(false);
        handlers.canSeek.mockReturnValue(false);
        handlers.canAdjustVolume.mockReturnValue(false);
        handlers.canToggleFullscreen.mockReturnValue(false);

        expect(dispatchKey('k')).toBe(false);
        expect(dispatchKey('ArrowRight')).toBe(false);
        expect(dispatchKey('ArrowDown')).toBe(false);
        expect(dispatchKey('m')).toBe(false);
        expect(dispatchKey('f')).toBe(false);

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        expect(handlers.seekBy).not.toHaveBeenCalled();
        expect(handlers.adjustVolume).not.toHaveBeenCalled();
        expect(handlers.toggleMute).not.toHaveBeenCalled();
        expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
    });

    it('always allows escape to close popovers even when playback is unavailable', () => {
        handlers.isAvailable.mockReturnValue(false);

        expect(dispatchKey('k')).toBe(false);
        expect(dispatchKey('Escape')).toBe(false);

        expect(handlers.onEscape).toHaveBeenCalledTimes(1);
        expect(handlers.togglePaused).not.toHaveBeenCalled();
    });

    it('ignores shortcuts inside form controls', () => {
        const input = document.createElement('input');
        const select = document.createElement('select');
        document.body.append(input, select);

        input.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowUp',
                bubbles: true,
                cancelable: true,
            })
        );
        select.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'm',
                bubbles: true,
                cancelable: true,
            })
        );

        expect(handlers.adjustVolume).not.toHaveBeenCalled();
        expect(handlers.toggleMute).not.toHaveBeenCalled();
        input.remove();
        select.remove();
    });

    it('ignores shortcuts from buttons and ARIA menu controls', () => {
        const button = document.createElement('button');
        const menuItem = document.createElement('div');
        menuItem.setAttribute('role', 'menuitemradio');
        document.body.append(button, menuItem);

        button.focus();
        button.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
            })
        );
        const menuEvent = new KeyboardEvent('keydown', {
            key: 'k',
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(menuEvent, 'composedPath', {
            value: () => [menuItem, document.body, document],
        });
        document.dispatchEvent(menuEvent);

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        button.remove();
        menuItem.remove();
    });

    it('yields to a focused button only while it holds focus', () => {
        const button = document.createElement('button');
        document.body.append(button);
        button.focus();

        // The key reaches the focused button first: its activation owns
        // Space, whatever the playback state.
        button.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(handlers.togglePaused).not.toHaveBeenCalled();

        // Releasing the focus a pointer click left behind hands Space back
        // to playback (the controls bar does this on a completed click).
        button.blur();
        const event = new KeyboardEvent('keydown', {
            key: ' ',
            bubbles: true,
            cancelable: true,
        });
        document.body.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        button.remove();
    });

    it('ignores modified playback shortcuts without preventing their defaults', () => {
        expect(dispatchKey('k', { metaKey: true })).toBe(false);
        expect(dispatchKey('f', { ctrlKey: true })).toBe(false);
        expect(dispatchKey('f', { metaKey: true })).toBe(false);
        expect(dispatchKey('ArrowRight', { altKey: true })).toBe(false);

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
        expect(handlers.seekBy).not.toHaveBeenCalled();
    });

    it('still forwards Escape when modifier keys are held', () => {
        expect(
            dispatchKey('Escape', {
                altKey: true,
                ctrlKey: true,
                metaKey: true,
            })
        ).toBe(false);

        expect(handlers.onEscape).toHaveBeenCalledTimes(1);
    });

    it('ignores shortcuts when a text control is anywhere in the composed path', () => {
        // Simulate a shadow-DOM retargeted event: target is a host element,
        // but the real input is exposed via composedPath().
        const host = document.createElement('div');
        const input = document.createElement('input');
        document.body.append(host);

        const event = new KeyboardEvent('keydown', {
            key: 'ArrowUp',
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(event, 'composedPath', {
            value: () => [input, host, document.body, document],
        });
        Object.defineProperty(event, 'target', { value: host });
        document.dispatchEvent(event);

        expect(handlers.adjustVolume).not.toHaveBeenCalled();
        host.remove();
    });

    it('routes shortcuts to the active instance and falls back after detach', () => {
        const other = new ControlsShortcuts();
        const otherHandlers = {
            isAvailable: vi.fn(() => true),
            canTogglePaused: vi.fn(() => true),
            canSeek: vi.fn(() => true),
            canAdjustVolume: vi.fn(() => true),
            canToggleFullscreen: vi.fn(() => true),
            onEscape: vi.fn(),
            togglePaused: vi.fn(),
            toggleFullscreen: vi.fn(),
            seekBy: vi.fn(),
            adjustVolume: vi.fn(),
            toggleMute: vi.fn(),
        };
        other.attach(otherHandlers);

        dispatchKey('k');
        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        expect(otherHandlers.togglePaused).not.toHaveBeenCalled();

        other.activate();
        dispatchKey('k');
        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        expect(otherHandlers.togglePaused).toHaveBeenCalledTimes(1);

        dispatchKey('Escape');
        expect(handlers.onEscape).toHaveBeenCalledTimes(1);
        expect(otherHandlers.onEscape).toHaveBeenCalledTimes(1);

        other.detach();
        dispatchKey('k');
        expect(handlers.togglePaused).toHaveBeenCalledTimes(2);
    });

    it('falls back to an available instance when the active one is unavailable', () => {
        const other = new ControlsShortcuts();
        const otherHandlers = {
            isAvailable: vi.fn(() => true),
            canTogglePaused: vi.fn(() => true),
            canSeek: vi.fn(() => true),
            canAdjustVolume: vi.fn(() => true),
            canToggleFullscreen: vi.fn(() => true),
            onEscape: vi.fn(),
            togglePaused: vi.fn(),
            toggleFullscreen: vi.fn(),
            seekBy: vi.fn(),
            adjustVolume: vi.fn(),
            toggleMute: vi.fn(),
        };
        other.attach(otherHandlers);
        handlers.isAvailable.mockReturnValue(false);

        dispatchKey('k');

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        expect(otherHandlers.togglePaused).toHaveBeenCalledTimes(1);
        other.detach();
    });

    it('detaches its document listener', () => {
        shortcuts.detach();

        dispatchKey('k');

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
