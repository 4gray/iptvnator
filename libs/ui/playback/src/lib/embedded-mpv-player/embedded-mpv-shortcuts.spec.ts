import { EmbeddedMpvShortcuts } from './embedded-mpv-shortcuts';

describe('EmbeddedMpvShortcuts', () => {
    let shortcuts: EmbeddedMpvShortcuts;
    let handlers: {
        isAvailable: jest.Mock<boolean, []>;
        onEscape: jest.Mock;
        togglePaused: jest.Mock;
        toggleFullscreen: jest.Mock;
        seekBy: jest.Mock;
        adjustVolume: jest.Mock;
        toggleMute: jest.Mock;
    };

    beforeEach(() => {
        shortcuts = new EmbeddedMpvShortcuts();
        handlers = {
            isAvailable: jest.fn(() => true),
            onEscape: jest.fn(),
            togglePaused: jest.fn(),
            toggleFullscreen: jest.fn(),
            seekBy: jest.fn(),
            adjustVolume: jest.fn(),
            toggleMute: jest.fn(),
        };
        shortcuts.attach(handlers);
    });

    afterEach(() => {
        shortcuts.detach();
    });

    it.each(['inert', 'data-player-shortcuts-suspended'])(
        'yields document shortcuts while an ancestor has %s',
        (attribute) => {
            const inertRegion = document.createElement('div');
            inertRegion.setAttribute(attribute, '');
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
        }
    );

    it('takes a requested jump of any length', () => {
        expect(requestSeek(-600)).toBe(true);
        expect(handlers.seekBy.mock.calls).toEqual([[-600]]);
    });

    it('gives a requested jump to one player only', () => {
        const other = new EmbeddedMpvShortcuts();
        const otherSeek = jest.fn();
        other.attach({ ...handlers, seekBy: otherSeek });

        requestSeek(60);

        expect(handlers.seekBy.mock.calls).toEqual([[60]]);
        expect(otherSeek).not.toHaveBeenCalled();
        other.detach();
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

    it('suspends arrow shortcuts while a dock chip panel owns the keyboard', () => {
        shortcuts.detach();
        shortcuts.attach({ ...handlers, arrowKeysBlocked: () => true });

        expect(dispatchKey('ArrowLeft')).toBe(false);
        expect(dispatchKey('ArrowRight')).toBe(false);
        expect(dispatchKey('ArrowUp')).toBe(false);
        expect(dispatchKey('ArrowDown')).toBe(false);
        expect(dispatchKey(' ')).toBe(true);
        expect(dispatchKey('m')).toBe(true);

        expect(handlers.seekBy).not.toHaveBeenCalled();
        expect(handlers.adjustVolume).not.toHaveBeenCalled();
        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        expect(handlers.toggleMute).toHaveBeenCalledTimes(1);
    });

    it('always allows escape to close popovers even when playback is unavailable', () => {
        handlers.isAvailable.mockReturnValue(false);

        expect(dispatchKey('Escape')).toBe(false);
        expect(dispatchKey('k')).toBe(false);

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

    it('detaches its document listener', () => {
        shortcuts.detach();

        dispatchKey('k');

        expect(handlers.togglePaused).not.toHaveBeenCalled();
    });
});

function dispatchKey(key: string): boolean {
    const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(event);
    return event.defaultPrevented;
}
