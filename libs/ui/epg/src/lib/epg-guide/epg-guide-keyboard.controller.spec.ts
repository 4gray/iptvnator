import type { Mocked } from 'vitest';
import {
    EpgGuideKeyboardController,
    EpgGuideKeyboardHost,
} from './epg-guide-keyboard.controller';

function key(
    keyName: string,
    init: Partial<KeyboardEventInit> & { target?: EventTarget } = {}
): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: keyName, ...init });
    if (init.target) {
        Object.defineProperty(event, 'target', { value: init.target });
    }
    return event;
}

describe('EpgGuideKeyboardController', () => {
    let host: Mocked<EpgGuideKeyboardHost>;
    let controller: EpgGuideKeyboardController;

    beforeEach(() => {
        host = {
            rowCount: vi.fn(() => 5),
            blockCount: vi.fn<EpgGuideKeyboardHost['blockCount']>(() => 3),
            activeRow: vi.fn(() => 2),
            isBlocked: vi.fn(() => false),
            isOwnedTarget: vi.fn<EpgGuideKeyboardHost['isOwnedTarget']>(
                () => true
            ),
            play: vi.fn(),
            details: vi.fn(),
            revealFocus: vi.fn(),
            jumpNow: vi.fn(),
            stepDay: vi.fn(),
            close: vi.fn(),
        };
        controller = new EpgGuideKeyboardController(host);
    });

    it('starts row focus from the active channel and clamps at the ends', () => {
        expect(controller.handle(key('ArrowDown'))).toBe(true);
        expect(controller.focus()).toEqual({ row: 3, block: null });
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowDown'));
        expect(controller.focus()).toEqual({ row: 4, block: null });
        host.activeRow.mockReturnValue(-1);
        controller.focus.set(null);
        controller.handle(key('ArrowUp'));
        expect(controller.focus()).toEqual({ row: 4, block: null });
    });

    it('moves block focus inside the focused row', () => {
        controller.handle(key('ArrowRight'));
        expect(controller.focus()).toEqual({ row: 2, block: 0 });
        controller.handle(key('ArrowRight'));
        controller.handle(key('ArrowRight'));
        controller.handle(key('ArrowRight'));
        expect(controller.focus()).toEqual({ row: 2, block: 2 });
        controller.handle(key('ArrowLeft'));
        expect(controller.focus()).toEqual({ row: 2, block: 1 });
        controller.handle(key('ArrowDown'));
        expect(controller.focus()).toEqual({ row: 3, block: null });
    });

    it('plays the focused (or active) row on Enter and opens details with I', () => {
        controller.handle(key('Enter'));
        expect(host.play).toHaveBeenCalledWith(2);
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowRight'));
        controller.handle(key('i'));
        expect(host.details).toHaveBeenCalledWith(3, 0);
        controller.handle(key('Enter'));
        expect(host.play).toHaveBeenLastCalledWith(3);
    });

    it('reveals the focus only for the keys that move it', () => {
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowRight'));
        expect(host.revealFocus).toHaveBeenCalledTimes(2);

        host.revealFocus.mockClear();
        controller.handle(key('n'));
        controller.handle(key('PageDown'));
        controller.handle(key('Enter'));
        expect(host.revealFocus).not.toHaveBeenCalled();
    });

    it('moves the focus to the playing row on N, where the jump scrolls', () => {
        controller.focus.set({ row: 4, block: 1 });
        controller.handle(key('n'));
        expect(controller.focus()).toEqual({ row: 2, block: null });
        expect(host.jumpNow).toHaveBeenCalledTimes(1);

        // Nothing playing: the jump stays on the focused row, and so does
        // the focus.
        host.activeRow.mockReturnValue(-1);
        controller.focus.set({ row: 4, block: 1 });
        controller.handle(key('n'));
        expect(controller.focus()).toEqual({ row: 4, block: 1 });
    });

    it('maps N, PageUp/PageDown and Escape', () => {
        controller.handle(key('n'));
        expect(host.jumpNow).toHaveBeenCalled();
        controller.handle(key('PageUp'));
        expect(host.stepDay).toHaveBeenCalledWith('prev');
        controller.handle(key('PageDown'));
        expect(host.stepDay).toHaveBeenCalledWith('next');
        expect(controller.handle(key('Escape'))).toBe(true);
        expect(host.close).toHaveBeenCalled();
    });

    it('ignores typing, modifier chords, blocked state and unknown keys', () => {
        const input = document.createElement('input');
        expect(controller.handle(key('ArrowDown', { target: input }))).toBe(
            false
        );
        expect(controller.handle(key('ArrowDown', { ctrlKey: true }))).toBe(
            false
        );
        host.isBlocked.mockReturnValue(true);
        expect(controller.handle(key('Escape'))).toBe(false);
        host.isBlocked.mockReturnValue(false);
        expect(controller.handle(key('x'))).toBe(false);
        expect(host.close).not.toHaveBeenCalled();
    });

    it('ignores keys aimed at a control the guide does not own', () => {
        const button = document.createElement('button');
        expect(controller.handle(key('Enter', { target: button }))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();

        const icon = document.createElement('mat-icon');
        button.appendChild(icon);
        expect(controller.handle(key('Enter', { target: icon }))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();
    });

    it('still handles keys on its own grid surfaces', () => {
        const card = document.createElement('button');
        card.setAttribute('data-epg-guide-grid', '');
        expect(controller.handle(key('Enter', { target: card }))).toBe(true);
        expect(host.play).toHaveBeenCalledWith(2);

        const label = document.createElement('span');
        card.appendChild(label);
        expect(controller.handle(key('ArrowDown', { target: label }))).toBe(
            true
        );
        expect(controller.focus()).toEqual({ row: 3, block: null });
    });

    it('only closes when the target is outside the guide', () => {
        host.isOwnedTarget.mockReturnValue(false);

        expect(controller.handle(key('ArrowDown'))).toBe(false);
        expect(controller.focus()).toBeNull();
        expect(controller.handle(key('Enter'))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();
        expect(controller.handle(key('n'))).toBe(false);
        expect(host.jumpNow).not.toHaveBeenCalled();

        // Escape is the documented close key from anywhere on the page.
        expect(controller.handle(key('Escape'))).toBe(true);
        expect(host.close).toHaveBeenCalled();
    });

    it('leaves the catch-up button beside a card to the button', () => {
        const block = document.createElement('div');
        const card = document.createElement('button');
        card.setAttribute('data-epg-guide-grid', '');
        const watch = document.createElement('button');
        block.append(card, watch);
        expect(controller.handle(key('Enter', { target: watch }))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();
    });
});
