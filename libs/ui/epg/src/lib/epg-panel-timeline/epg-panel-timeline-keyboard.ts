import { EpgGuideKeyboardController } from '../epg-guide/epg-guide-keyboard.controller';
import { EpgGuideChannel } from '../epg-guide/epg-guide-source';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';

export interface PanelTimelineKeyboardHost {
    rows(): readonly EpgGuideChannel[];
    blocksFor(row: number): readonly TimelineRenderBlock[];
    activeRow(): number;
    /** True while a programme dialog owns the keyboard. */
    isBlocked(): boolean;
    play(channel: EpgGuideChannel): void;
    details(channel: EpgGuideChannel, item: TimelineRenderBlock): void;
    /** Scroll a row into view. */
    reveal(row: number): void;
    /** The timeline's element; DOM focus follows the roving focus inside it. */
    element(): HTMLElement;
}

/**
 * The G guide's keyboard model inside the panel: ↑/↓ move between rows,
 * ←/→ between a row's programme cards, Enter switches to the row (the host
 * then closes the panel), I opens the focused card's details, N returns to
 * the playing row. Escape is left to the panel, which closes itself, and
 * there are no days to page through.
 */
export function createPanelTimelineKeyboard(
    host: PanelTimelineKeyboardHost
): EpgGuideKeyboardController {
    const keyboard: EpgGuideKeyboardController = new EpgGuideKeyboardController(
        {
            rowCount: () => host.rows().length,
            blockCount: (row) => host.blocksFor(row).length,
            activeRow: () => host.activeRow(),
            isBlocked: () => host.isBlocked(),
            isOwnedTarget: (target) =>
                target instanceof Node && host.element().contains(target),
            play: (row) => {
                const channel = host.rows()[row];
                if (channel) host.play(channel);
            },
            details: (row, block) => {
                const channel = host.rows()[row];
                const item = host.blocksFor(row)[block];
                if (channel && item) host.details(channel, item);
            },
            revealFocus: () => {
                const focus = keyboard.focus();
                if (!focus) return;
                host.reveal(focus.row);
                // The row may only render after the scroll.
                setTimeout(() => focusCell(host.element(), focus), 0);
            },
            jumpNow: () => {
                const row = host.activeRow();
                if (row < 0) return;
                host.reveal(row);
                setTimeout(
                    () => focusCell(host.element(), { row, block: null }),
                    0
                );
            },
            stepDay: () => undefined,
            close: () => undefined,
        }
    );
    return keyboard;
}

function focusCell(
    root: HTMLElement,
    focus: { row: number; block: number | null }
): void {
    const row = root.querySelector(`[data-panel-row="${focus.row}"]`);
    const target =
        focus.block === null
            ? row?.querySelector<HTMLElement>('.epg-guide-row__channel')
            : row?.querySelectorAll<HTMLElement>('.epg-guide-row__block')[
                  focus.block
              ];
    target?.focus({ preventScroll: true });
}
