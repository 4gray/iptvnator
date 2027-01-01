import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    HostBinding,
    input,
    linkedSignal,
    output,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';
import { areProgramsSame } from '../epg-program.utils';
import {
    TimelineBlock,
    TimelineDayDivider,
    TimelineRenderBlock,
    TimelineRenderGroup,
    TimelineRenderItem,
    TimelineTick,
} from './epg-timeline.utils';

const VERTICAL_TITLE_SCRIPT =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;

interface PopoverState {
    /** The render item it describes. */
    readonly key: string;
    readonly title: string;
    readonly desc: string | null;
    readonly startMs: number;
    readonly stopMs: number;
    readonly durationMin: number;
    readonly left: number;
    readonly top: number;
}

/**
 * The scrolling ribbon canvas: ticks, day dividers, programme blocks (with
 * width-adaptive content tiers), short-run group chips, the live playhead, and
 * the hover/focus popover that reveals truncated programme names.
 */
@Component({
    selector: 'app-epg-timeline-track',
    templateUrl: './epg-timeline-track.component.html',
    styleUrl: './epg-timeline-track.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, MatIcon, TranslatePipe],
    host: {
        // Space presses the focused button. The embedded MPV shortcuts listen
        // on the document and would turn it, with any modifier, into
        // play/pause; `keydown.space` would match only a bare Space. Never
        // `false`: Angular takes a false result as `preventDefault()`.
        '(keydown)': "$event.key !== ' ' || $event.stopPropagation()",
    },
})
export class EpgTimelineTrackComponent {
    readonly items = input<TimelineRenderItem[]>([]);
    readonly ticks = input<TimelineTick[]>([]);
    readonly dividers = input<TimelineDayDivider[]>([]);
    readonly scale = input(1);
    readonly trackWidthPx = input(0);
    readonly playheadLeftPx = input(0);
    readonly nowLabel = input('');
    readonly selectedKey = input<string | null>(null);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly currentLocale = input('en');

    readonly blockClick = output<TimelineBlock>();
    readonly watchClick = output<TimelineBlock>();
    readonly infoClick = output<TimelineBlock>();
    readonly groupExpand = output<TimelineRenderGroup>();

    /**
     * Cleared when its block leaves the rendered items: the ribbon window can
     * remove a focused block on scroll, and a removed node fires no
     * `focusout`, so the tooltip would stay on a programme no longer shown.
     */
    readonly popover = linkedSignal<TimelineRenderItem[], PopoverState | null>({
        source: this.items,
        computation: (items, previous) => {
            const shown = previous?.value;
            return shown && items.some((item) => item.key === shown.key)
                ? shown
                : null;
        },
    });

    @HostBinding('style.width.px') get hostWidth(): number {
        return this.trackWidthPx();
    }

    readonly activeKey = computed(() => {
        const active = this.activeProgram();
        if (!active) {
            return null;
        }
        const match = this.items().find(
            (item): item is TimelineRenderBlock =>
                item.kind === 'block' &&
                areProgramsSame(item.block.program, active)
        );
        return match?.key ?? null;
    });

    /**
     * Width of the on-now fill, whose right edge is the now line inside the
     * block. Measured from the playhead, not as a share of the block: a
     * block is narrower than its time span by the gap, and a short one is
     * widened or moved, so a percentage put the line beside the playhead
     * stem instead of under it. The fill's 2px edge is centred on the
     * playhead (the block's 1px border and half the edge cancel out).
     */
    nowFillPx(item: TimelineRenderBlock): number {
        return Math.min(
            Math.max(0, this.playheadLeftPx() - item.leftPx),
            Math.max(0, item.widthPx - 1)
        );
    }

    isSelected(item: TimelineRenderBlock): boolean {
        return this.selectedKey() === item.block.key;
    }

    isPlaying(item: TimelineRenderBlock): boolean {
        return this.activeKey() === item.key;
    }

    hasVerticalTitleScript(title: string): boolean {
        return VERTICAL_TITLE_SCRIPT.test(title);
    }

    onWatchClick(item: TimelineRenderBlock, event: Event): void {
        event.stopPropagation();
        // Catch-up removes a finished programme's Watch button. Hand its focus
        // to the main button first, or it would fall back to the page.
        if (item.block.when !== 'now') {
            (event.currentTarget as HTMLElement)
                .closest('.epg-timeline__block')
                ?.querySelector<HTMLElement>('.epg-timeline__block-main')
                ?.focus({ preventScroll: true });
        }
        this.watchClick.emit(item.block);
    }

    onBlockEnter(item: TimelineRenderBlock, event: Event): void {
        if (item.tier === 'wide') {
            this.popover.set(null);
            return;
        }
        const target = event.currentTarget as HTMLElement | null;
        if (!target) {
            return;
        }
        const rect = target.getBoundingClientRect();
        const width = 248;
        const estHeight = 132;
        // The EPG panel sits at the bottom of the screen, so flip the popover
        // above the block when there isn't room for it below.
        const below = rect.bottom + 8;
        const flipAbove = below + estHeight > window.innerHeight;
        this.popover.set({
            key: item.key,
            title: item.block.program.title,
            desc: item.block.program.desc,
            startMs: item.block.startMs,
            stopMs: item.block.stopMs,
            durationMin: Math.round(item.block.durationMin),
            left: Math.max(
                12,
                Math.min(
                    window.innerWidth - width - 12,
                    rect.left + rect.width / 2 - width / 2
                )
            ),
            top: flipAbove ? Math.max(12, rect.top - estHeight - 8) : below,
        });
    }

    onBlockLeave(): void {
        this.popover.set(null);
    }
}
