import { Signal, computed, effect, signal } from '@angular/core';
import type { EmbeddedMpvMenuState } from './embedded-mpv-ui-state';

/** Dock actions that fold into the "More" panel when the row runs short. */
export type EmbeddedMpvOverflowAction =
    'audio' | 'subtitle' | 'speed' | 'fit' | 'picture' | 'aspect' | 'record';

/** What the dock row has to hold, whatever its width. */
export interface EmbeddedMpvDockContent {
    readonly live: boolean;
    /** Transport buttons that never fold: play, jump to live, episodes. */
    readonly fixedTransportButtons: number;
    /** Actions the session offers, in their inline order. */
    readonly actions: readonly EmbeddedMpvOverflowAction[];
}

export interface EmbeddedMpvDockPlan {
    /** The seek bar runs along the strip's top edge instead of in the row. */
    readonly compact: boolean;
    readonly seekButtons: boolean;
    readonly folded: readonly EmbeddedMpvOverflowAction[];
}

/** Rarely used actions leave the row first. */
const FOLD_ORDER: readonly EmbeddedMpvOverflowAction[] = [
    'aspect',
    'picture',
    'fit',
    'speed',
    'audio',
    'record',
    'subtitle',
];

// Row metrics from the component stylesheet: 40px buttons plus their gap, and
// the strip's padding with the two column gaps.
const WIDE_BUTTON = 48;
const WIDE_CHROME = 64;
const WIDE_SEEK_BAR = 160;
const COMPACT_BUTTON = 44;
const COMPACT_CHROME = 40;
/** Room for "1:12:04 / 1:45:10", or for the LIVE badge and elapsed time. */
const TIME_LABEL = 130;
const SEEK_BUTTONS = 2;
/** Volume and fullscreen never fold. */
const FIXED_ACTIONS = 2;

/** Decides which dock controls stay inline at a player width. */
export function planDock(
    width: number,
    { live, fixedTransportButtons, actions }: EmbeddedMpvDockContent
): EmbeddedMpvDockPlan {
    const seekable = !live;
    const buttons =
        fixedTransportButtons +
        (seekable ? SEEK_BUTTONS : 0) +
        actions.length +
        FIXED_ACTIONS;
    const wideWidth =
        WIDE_CHROME +
        buttons * WIDE_BUTTON +
        (seekable ? WIDE_SEEK_BAR : TIME_LABEL);

    // Zero means "not measured yet": keep the full row on first paint.
    if (width <= 0 || width >= wideWidth) {
        return { compact: false, seekButtons: seekable, folded: [] };
    }

    let slots = Math.floor(
        (width - COMPACT_CHROME - TIME_LABEL) / COMPACT_BUTTON
    );
    slots -= buttons;
    const folded = new Set<EmbeddedMpvOverflowAction>();
    for (const action of FOLD_ORDER) {
        if (slots >= 0) {
            break;
        }
        if (actions.includes(action)) {
            // The first folded action trades its slot for the More button.
            slots += folded.size === 0 ? 0 : 1;
            folded.add(action);
        }
    }
    return {
        compact: true,
        // The arrow keys and the seek bar still seek without the buttons.
        seekButtons: seekable && slots >= 0,
        folded: actions.filter((action) => folded.has(action)),
    };
}

/**
 * Measures the player itself, never the window: a player beside the sidebars
 * of a wide window is as cramped as one in a small window. The strip keeps its
 * height in every layout, so folding never moves the native MPV view.
 *
 * Create it in an injection context; its effects end with the component.
 */
export class EmbeddedMpvDockLayout {
    readonly width = signal(0);
    readonly plan: Signal<EmbeddedMpvDockPlan>;

    constructor(
        content: () => EmbeddedMpvDockContent,
        player: Signal<HTMLElement | null>,
        menus: EmbeddedMpvMenuState
    ) {
        this.plan = computed(() => planDock(this.width(), content()));

        effect((onCleanup) => {
            const element = player();
            if (!element || typeof ResizeObserver === 'undefined') {
                return;
            }
            const observer = new ResizeObserver(([entry]) =>
                this.width.set(Math.round(entry.contentRect.width))
            );
            observer.observe(element);
            onCleanup(() => observer.disconnect());
        });

        effect(() => {
            // A widened player has nothing left to list under More.
            if (menus.moreOpen() && this.plan().folded.length === 0) {
                menus.close('more');
            }
        });
    }

    isFolded(action: EmbeddedMpvOverflowAction): boolean {
        return this.plan().folded.includes(action);
    }
}
