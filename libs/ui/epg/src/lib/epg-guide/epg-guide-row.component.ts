import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    buildGuideRowBlocks,
    EPG_GUIDE_ZOOM_DEFAULT,
    EpgGuideDayAxis,
    EpgGuideDensity,
    guideTrackWidthPx,
} from './epg-guide-layout.util';
import { EpgGuideRowStatus } from './epg-guide-programs.service';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideCatchUp,
    EpgGuideChannel,
} from './epg-guide-source';

/**
 * One channel row: the sticky channel cell and the lane with positioned
 * programme cards. Layout is recomputed only when its own inputs change, so a
 * 2000-row guide re-lays-out one row per programme batch, not the grid.
 */
@Component({
    selector: 'app-epg-guide-row',
    imports: [DatePipe, MatIconModule, MatTooltipModule, TranslatePipe],
    templateUrl: './epg-guide-row.component.html',
    styleUrl: './epg-guide-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'epg-guide-row',
        role: 'row',
        '[class.is-active]': 'active()',
        '[class.is-focused]': 'rowFocused()',
        '[class.is-compact]': 'density() === "compact"',
    },
})
export class EpgGuideRowComponent {
    readonly channel = input.required<EpgGuideChannel>();
    readonly programs = input<readonly EpgProgram[]>([]);
    readonly status = input<EpgGuideRowStatus>('idle');
    readonly axis = input.required<EpgGuideDayAxis>();
    readonly hourWidthPx = input(EPG_GUIDE_ZOOM_DEFAULT);
    readonly nowMs = input(0);
    readonly offsetMinutes = input(0);
    readonly catchUp = input<EpgGuideCatchUp>();
    readonly active = input(false);
    readonly density = input<EpgGuideDensity>('comfortable');
    readonly rowFocused = input(false);
    readonly focusedBlock = input<number | null>(null);
    /**
     * True when this row owns the grid's single `tabindex="0"` — the shell
     * hands it to the focused row, else the playing one, else the first, so
     * Tab always reaches the grid.
     */
    readonly tabbable = input(false);
    /** Pull cards that began before the axis to the lane edge (see `buildGuideRowBlocks`). */
    readonly clampToStart = input(false);

    private readonly source = inject(EPG_GUIDE_SOURCE, { optional: true });
    /** The host's late logo (guide icons) when it has one, else the row's own. */
    readonly logoUrl = computed(() => {
        const channel = this.channel();
        return this.source?.channelLogo
            ? this.source.channelLogo(channel)
            : channel.logoUrl;
    });
    /** URL that did not load; another URL on the same row gets its own try. */
    protected readonly failedLogo = signal<string | null>(null);
    protected readonly visibleLogo = computed(() => {
        const logo = this.logoUrl();
        return logo === this.failedLogo() ? null : logo;
    });

    /** Single click on the channel cell or the on-now card. */
    readonly channelActivated = output<void>();
    /** Double click: activate and close the guide. */
    readonly channelCommitted = output<boolean>();
    private gestureStartedOnActive = false;
    readonly detailsRequested = output<TimelineRenderBlock>();
    readonly watchRequested = output<TimelineRenderBlock>();
    /**
     * A pointer landed on a grid cell: the block's index, or `null` for the
     * channel cell. The shell moves its keyboard focus there so the roving
     * tabindex follows the mouse.
     */
    readonly focusRequested = output<number | null>();

    readonly blocks = computed(() => {
        const catchUp = this.catchUp();
        return buildGuideRowBlocks(this.programs(), {
            axis: this.axis(),
            hourWidthPx: this.hourWidthPx(),
            nowMs: this.nowMs(),
            offsetMinutes: this.offsetMinutes(),
            canWatch:
                catchUp &&
                ((program) => catchUp.canWatch(this.channel(), program)),
            clampToStart: this.clampToStart(),
        });
    });
    readonly nowBlock = computed(
        () => this.blocks().find((item) => item.block.when === 'now') ?? null
    );
    readonly trackWidthPx = computed(() =>
        guideTrackWidthPx(this.axis(), this.hourWidthPx())
    );
    readonly showEmpty = computed(
        () =>
            this.status() === 'none' ||
            (this.status() === 'loaded' && this.blocks().length === 0)
    );
    readonly isLoading = computed(() => this.status() === 'loading');

    /** This row holds the roving `tabindex="0"` while it is focused or picked. */
    private readonly roving = computed(
        () => this.tabbable() || this.rowFocused()
    );
    readonly channelTabIndex = computed(() =>
        this.roving() && this.focusedBlock() === null ? 0 : -1
    );

    blockTabIndex(index: number): number {
        return this.roving() && this.focusedBlock() === index ? 0 : -1;
    }

    onChannelClick(event: MouseEvent): void {
        this.focusRequested.emit(null);
        this.activateGesture(event);
    }

    onBlockClick(
        item: TimelineRenderBlock,
        index: number,
        event: MouseEvent
    ): void {
        this.focusRequested.emit(index);
        if (item.block.when === 'now') {
            this.activateGesture(event);
        } else {
            this.detailsRequested.emit(item);
        }
    }

    onBlockDoubleClick(item: TimelineRenderBlock): void {
        if (item.block.when === 'now') {
            this.commitGesture();
        }
    }

    commitGesture(): void {
        this.channelCommitted.emit(this.gestureStartedOnActive);
        this.gestureStartedOnActive = false;
    }

    /**
     * Space does what Enter does on the grid. Each host runs Enter through its
     * own keyboard controller, so Space is handed over as that key, with the
     * same modifiers: left to the button it would click (Shift+Space too),
     * and the two keys would act differently.
     */
    onCardKeydown(event: KeyboardEvent): void {
        if (event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        (event.currentTarget as HTMLElement).dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Enter',
                shiftKey: event.shiftKey,
                ctrlKey: event.ctrlKey,
                altKey: event.altKey,
                metaKey: event.metaKey,
                repeat: event.repeat,
                bubbles: true,
                cancelable: true,
            })
        );
    }

    /** Firefox clicks a button on Space's keyup unless it is prevented too. */
    onCardKeyup(event: KeyboardEvent): void {
        if (event.key === ' ') event.preventDefault();
    }

    private activateGesture(event: MouseEvent): void {
        if (event.detail > 1) return;
        this.gestureStartedOnActive = this.active();
        this.channelActivated.emit();
    }

    onWatchClick(event: Event, item: TimelineRenderBlock): void {
        event.stopPropagation();
        this.watchRequested.emit(item);
    }
}
