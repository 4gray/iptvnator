import { signal } from '@angular/core';
import { ControlsChromeInteractions } from './controls-chrome-interactions';
import type { ControlsSurface } from './controls-surface';
import type { ControlsVisibility } from './controls-visibility';

function make(noHover: boolean, visible = true) {
    const reveal = vi.fn();
    const visibleSignal = signal(visible);
    const chrome = new ControlsChromeInteractions({
        surface: {
            wasPointerInteraction: () => false,
        } as unknown as ControlsSurface,
        visibility: { visible: visibleSignal } as unknown as ControlsVisibility,
        reveal,
        noHover,
    });
    return { chrome, reveal, visibleSignal };
}

describe('ControlsChromeInteractions on a no-hover remote', () => {
    it('reveals and re-arms the idle hide on a key, without pinning', () => {
        const { chrome, reveal } = make(true);
        chrome.onKeyDown();
        expect(reveal).toHaveBeenCalledWith();
        expect(chrome.engaged).toBe(false);
    });

    it('keyboard focus reveals without pinning or counting as engaged', () => {
        const { chrome, reveal } = make(true);
        chrome.onFocusIn({} as FocusEvent);
        expect(reveal).toHaveBeenCalledWith();
        expect(chrome.engaged).toBe(false);
    });

    it('a key on hidden controls only reveals and never triggers the control', () => {
        const { chrome, reveal } = make(true, false);
        const event = {
            preventDefault: vi.fn(),
            stopImmediatePropagation: vi.fn(),
        } as unknown as KeyboardEvent;
        chrome.onKeyDown(event);
        expect(reveal).toHaveBeenCalledWith();
        expect(event.preventDefault).toHaveBeenCalled();
        expect(event.stopImmediatePropagation).toHaveBeenCalled();
    });

    it('keeps the keyboard pin on a hover device', () => {
        const { chrome, reveal } = make(false);
        chrome.onKeyDown();
        expect(reveal).toHaveBeenCalledWith({ scheduleHide: false });
        expect(chrome.engaged).toBe(true);
    });
});
