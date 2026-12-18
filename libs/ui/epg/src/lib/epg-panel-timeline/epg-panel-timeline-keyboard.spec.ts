import type { EpgGuideChannel } from '../epg-guide/epg-guide-source';
import type { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import { createPanelTimelineKeyboard } from './epg-panel-timeline-keyboard';

const rows: EpgGuideChannel[] = ['a', 'b'].map((id, index) => ({
    id,
    number: index + 1,
    name: `Channel ${id}`,
    logoUrl: null,
    epgKey: id,
}));
const blocks = [{ key: 'p1' }, { key: 'p2' }] as TimelineRenderBlock[];

function setup() {
    const root = document.createElement('div');
    root.innerHTML = rows
        .map(
            (_, index) =>
                `<div data-panel-row="${index}">` +
                '<div class="epg-guide-row__channel" tabindex="-1"></div>' +
                '<button class="epg-guide-row__card" tabindex="-1"></button>' +
                '<button class="epg-guide-row__card" tabindex="-1"></button></div>'
        )
        .join('');
    document.body.appendChild(root);
    const host = {
        rows: () => rows,
        blocksFor: () => blocks,
        activeRow: () => 1,
        isBlocked: () => false,
        play: jest.fn(),
        details: jest.fn(),
        reveal: jest.fn(),
        element: () => root,
    };
    const keyboard = createPanelTimelineKeyboard(host);
    return { root, host, keyboard };
}

function keydownOn(target: HTMLElement, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true });
    Object.defineProperty(event, 'target', { value: target });
    return event;
}

describe('createPanelTimelineKeyboard', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.useRealTimers();
        document.body.innerHTML = '';
    });

    it('walks the playing row’s programme cards and opens their details', () => {
        const { root, host, keyboard } = setup();
        const cell = root.querySelector<HTMLElement>(
            '.epg-guide-row__channel'
        ) as HTMLElement;

        expect(keyboard.handle(keydownOn(cell, 'ArrowRight'))).toBe(true);
        expect(keyboard.handle(keydownOn(cell, 'ArrowRight'))).toBe(true);
        expect(keyboard.focus()).toEqual({ row: 1, block: 1 });
        jest.runAllTimers();
        expect(document.activeElement).toBe(
            root.querySelectorAll(
                '[data-panel-row="1"] .epg-guide-row__card'
            )[1]
        );

        keyboard.handle(keydownOn(cell, 'i'));
        expect(host.details).toHaveBeenCalledWith(rows[1], blocks[1]);
    });

    it('moves between rows and plays the focused one with Enter', () => {
        const { root, host, keyboard } = setup();
        const cell = root.querySelector<HTMLElement>(
            '.epg-guide-row__channel'
        ) as HTMLElement;

        keyboard.handle(keydownOn(cell, 'ArrowUp'));
        expect(keyboard.focus()).toEqual({ row: 0, block: null });
        expect(host.reveal).toHaveBeenCalledWith(0);

        keyboard.handle(keydownOn(cell, 'Enter'));
        expect(host.play).toHaveBeenCalledWith(rows[0]);
    });

    it('ignores keys from outside the timeline', () => {
        const { keyboard } = setup();
        const outside = document.createElement('div');
        expect(keyboard.handle(keydownOn(outside, 'ArrowDown'))).toBe(false);
    });
});
