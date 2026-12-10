import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';
import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgGuideDialogController } from '../epg-guide/epg-guide-dialog.controller';
import { buildGuideRowBlocks } from '../epg-guide/epg-guide-layout.util';
import { EpgGuideRowComponent } from '../epg-guide/epg-guide-row.component';
import {
    EpgGuideCatchUp,
    EpgGuideChannel,
} from '../epg-guide/epg-guide-source';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    EpgPanelTimelineLoader,
    type PanelTimelineLoad,
} from './epg-panel-timeline-loader';
import { createPanelTimelineKeyboard } from './epg-panel-timeline-keyboard';
import {
    PANEL_TIMELINE_CHANNEL_COLUMN_PX,
    PANEL_TIMELINE_ROW_HEIGHT_PX,
    buildPanelTimelineAxis,
    buildPanelTimelineTicks,
    filterPanelTimelineChannels,
    panelTimelineHourWidth,
    panelTimelineOffsetPx,
    panelTimelineRequestRange,
} from './epg-panel-timeline.util';

const CLOCK_TICK_MS = 30_000;

/**
 * The fullscreen channel panel's timeline body: the host's channels, each
 * with a three-hour programme lane (half an hour back, 2.5 hours ahead).
 * Programmes are requested through the host's `loadPrograms` for the rows
 * the virtual viewport renders, never for the whole list (see
 * {@link EpgPanelTimelineLoader}). Rows and cards are the guide's own, so a
 * click means the same here as in the G guide: the channel or the on-now card
 * switches channel, a past card with an archive plays catch-up, any other
 * card opens the programme dialog.
 */
@Component({
    selector: 'app-epg-panel-timeline',
    imports: [
        DatePipe,
        EpgGuideRowComponent,
        MatIconModule,
        ScrollingModule,
        TranslatePipe,
    ],
    templateUrl: './epg-panel-timeline.component.html',
    styleUrl: './epg-panel-timeline.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'epg-panel-timeline',
        '[style.--epg-guide-channel-col.px]': 'channelColumnPx',
    },
})
export class EpgPanelTimelineComponent {
    readonly channels = input<readonly EpgGuideChannel[]>([]);
    /** Raw text of the panel's search field. */
    readonly searchTerm = input('');
    readonly activeChannelId = input<string | null>(null);
    readonly offsetMinutes = input(0);
    readonly loadPrograms = input.required<PanelTimelineLoad>();
    readonly catchUp = input<EpgGuideCatchUp>();
    /** True while the panel is slid in; opening scrolls to the playing row. */
    readonly open = input(true);

    /** Switch playback to the channel; the panel stays open. */
    readonly channelActivated = output<EpgGuideChannel>();
    /** Double click: switch and close the panel. */
    readonly channelCommitted = output<EpgGuideChannel>();

    readonly channelColumnPx = PANEL_TIMELINE_CHANNEL_COLUMN_PX;
    readonly rowHeightPx = PANEL_TIMELINE_ROW_HEIGHT_PX;

    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    private readonly viewport = viewChild(CdkVirtualScrollViewport);
    private readonly matDialog = inject(MatDialog);
    readonly loader = new EpgPanelTimelineLoader();
    private readonly dialogs = new EpgGuideDialogController(
        inject(EpgProgrammeDialogService),
        {
            rows: () => this.rows(),
            offsetMinutes: () => this.offsetMinutes(),
            focusRow: (index) => this.reveal(index),
            activate: (channel) => this.channelActivated.emit(channel),
            catchUp: () => this.catchUp(),
        }
    );

    readonly nowMs = signal(Date.now());
    private readonly laneWidthPx = signal(0);
    private readonly renderedRange = signal({ start: 0, end: 0 });

    readonly rows = computed(() =>
        filterPanelTimelineChannels(this.channels(), this.searchTerm())
    );
    readonly axis = computed(() => buildPanelTimelineAxis(this.nowMs()));
    readonly hourWidthPx = computed(() =>
        panelTimelineHourWidth(this.laneWidthPx())
    );
    readonly ticks = computed(() =>
        buildPanelTimelineTicks(this.axis(), this.hourWidthPx())
    );
    readonly nowLeftPx = computed(
        () =>
            this.channelColumnPx +
            panelTimelineOffsetPx(this.axis(), this.nowMs(), this.hourWidthPx())
    );
    readonly activeRowIndex = computed(() => {
        const id = this.activeChannelId();
        return id === null ? -1 : this.rows().findIndex((row) => row.id === id);
    });
    private readonly keyboard = createPanelTimelineKeyboard({
        rows: () => this.rows(),
        blocksFor: (row) => this.blocksFor(row),
        activeRow: () => this.activeRowIndex(),
        isBlocked: () => this.matDialog.openDialogs.length > 0,
        play: (channel) => this.commit(channel),
        details: (channel, item) => this.openDetails(channel, item),
        reveal: (row) => this.reveal(row),
        element: () => this.host,
    });
    readonly focus = this.keyboard.focus;
    /** A focus a search filtered away falls back to the playing or first row. */
    readonly tabbableRow = computed(() => {
        const row = this.focus()?.row;
        return row !== undefined && row < this.rows().length
            ? row
            : Math.max(0, this.activeRowIndex());
    });

    constructor() {
        const destroyRef = inject(DestroyRef);
        const clock = setInterval(
            () => this.nowMs.set(Date.now()),
            CLOCK_TICK_MS
        );
        const resize = new ResizeObserver(([entry]) =>
            this.laneWidthPx.set(
                Math.max(0, entry.contentRect.width - this.channelColumnPx)
            )
        );
        resize.observe(this.host);
        destroyRef.onDestroy(() => {
            clearInterval(clock);
            resize.disconnect();
            this.loader.dispose();
            this.dialogs.close();
        });

        // Nothing is requested while the panel is slid out; reopening asks
        // for the rows on screen again.
        effect(() => {
            if (!this.open()) return;
            const { start, end } = this.renderedRange();
            const visible = this.rows().slice(start, end);
            const axis = this.axis();
            const offset = this.offsetMinutes();
            const load = this.loadPrograms();
            untracked(() =>
                this.loader.ensure(
                    visible,
                    panelTimelineRequestRange(axis, offset),
                    load,
                    `${axis.startMs}|${offset}|${this.loaderIdentity(load)}`
                )
            );
        });
        effect((onCleanup) => {
            const viewport = this.viewport();
            if (!viewport) return;
            const subscription = viewport.renderedRangeStream.subscribe(
                (range) => this.onRenderedRange(range)
            );
            onCleanup(() => subscription.unsubscribe());
        });
        // Opening the panel (or the playing row changing while it is open)
        // brings the playing row into view.
        effect(() => {
            if (!this.open()) return;
            const index = this.activeRowIndex();
            if (index < 0) return;
            untracked(() => this.reveal(index));
        });
    }

    private onRenderedRange(range: { start: number; end: number }): void {
        const current = this.renderedRange();
        if (current.start !== range.start || current.end !== range.end) {
            this.renderedRange.set({ start: range.start, end: range.end });
        }
    }

    trackRow = (_: number, row: EpgGuideChannel) => row.id;

    activate(channel: EpgGuideChannel): void {
        this.channelActivated.emit(channel);
    }

    commit(channel: EpgGuideChannel): void {
        this.channelCommitted.emit(channel);
    }

    openDetails(channel: EpgGuideChannel, item: TimelineRenderBlock): void {
        this.dialogs.openDetails(channel, item);
    }

    watch(channel: EpgGuideChannel, item: TimelineRenderBlock): void {
        this.dialogs.watch(channel, item);
    }

    focusedBlockFor(index: number): number | null {
        const focus = this.focus();
        return focus?.row === index ? focus.block : null;
    }

    /**
     * Escape belongs to the panel. Space on a channel cell switches channel
     * and keeps the panel open; Enter switches and closes it, as in the guide.
     */
    onKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') return;
        if (event.key === ' ' && this.isChannelTarget(event.target)) {
            const row = this.rows()[this.tabbableRow()];
            if (row) {
                event.preventDefault();
                this.activate(row);
            }
            return;
        }
        if (this.keyboard.handle(event)) event.preventDefault();
    }

    private blocksFor(row: number) {
        const channel = this.rows()[row];
        if (!channel) return [];
        const catchUp = this.catchUp();
        return buildGuideRowBlocks(this.loader.programsFor(channel.id), {
            axis: this.axis(),
            hourWidthPx: this.hourWidthPx(),
            nowMs: this.nowMs(),
            offsetMinutes: this.offsetMinutes(),
            canWatch:
                catchUp && ((program) => catchUp.canWatch(channel, program)),
        });
    }

    private isChannelTarget(target: EventTarget | null): boolean {
        return (
            target instanceof HTMLElement &&
            target.classList.contains('epg-guide-row__channel')
        );
    }

    private reveal(index: number): void {
        const viewport = this.viewport();
        if (!viewport) return;
        const size = viewport.getViewportSize() || this.rowHeightPx * 8;
        const top = viewport.measureScrollOffset('top');
        const rowTop = index * this.rowHeightPx;
        if (rowTop < top || rowTop + this.rowHeightPx > top + size) {
            viewport.scrollToOffset(
                Math.max(0, rowTop - size / 2 + this.rowHeightPx / 2)
            );
        }
    }

    private readonly loaders = new WeakMap<PanelTimelineLoad, number>();
    private loaderCount = 0;
    /** A different load function means a different source: new cache. */
    private loaderIdentity(load: PanelTimelineLoad): number {
        let id = this.loaders.get(load);
        if (id === undefined) {
            id = ++this.loaderCount;
            this.loaders.set(load, id);
        }
        return id;
    }
}
