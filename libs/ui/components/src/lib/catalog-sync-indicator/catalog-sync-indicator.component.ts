import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    type ConnectedPosition,
} from '@angular/cdk/overlay';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';

type CatalogSyncRowState = 'queued' | 'running' | 'done';

/** One content type (channels, movies, series) of a catalog sync. */
export interface CatalogSyncRow {
    id: string;
    label: string;
    state: CatalogSyncRowState;
    /** 0..100, or `null` while the amount of work is unknown. */
    percent: number | null;
    /** Already localized: a count, "Queued" or "Done". */
    detail: string;
    /** What the last check added to this row, e.g. "+14". */
    delta?: string;
}

/** How the last check of a resting source ended, in one sentence. */
export interface CatalogSyncResult {
    tone: 'new' | 'none' | 'trouble';
    text: string;
    detail?: string;
    /** A button under the text, e.g. to what is new. */
    actionLabel?: string;
    /** Name of a close button that removes the report from the panel. */
    dismissLabel?: string;
}

/** How often the source is checked by itself; the choice is saved at once. */
export interface CatalogSyncSchedule {
    label: string;
    hint: string;
    value: string;
    options: readonly { value: string; label: string }[];
}

/**
 * Provider-neutral state of a background catalog sync. Every string is
 * already localized by whoever builds the view, so the indicator itself
 * knows nothing about Xtream or Stalker.
 */
export interface CatalogSyncView {
    /**
     * `syncing` (the default) draws the progress ring, `idle` a sync icon
     * and `done` a check mark shown briefly after a sync has finished.
     */
    state?: 'idle' | 'syncing' | 'done';
    title: string;
    status: string;
    ariaLabel: string;
    /** Overall 0..100, or `null` while the amount of work is unknown. */
    percent: number | null;
    rows: readonly CatalogSyncRow[];
    actionLabel?: string;
    actionDisabled?: boolean;
    /** A quieter second action, e.g. removing what the first one made. */
    secondaryActionLabel?: string;
    /** Syncs of sources other than the one this view is about. */
    jobs?: readonly CatalogSyncJob[];
    /** Heading above the jobs; left out when the panel holds nothing else. */
    jobsTitle?: string;
    stopAllLabel?: string;
    /**
     * What the button itself shows when the jobs differ from `state`: a
     * resting source keeps its panel while another source is being read.
     */
    activity?: CatalogSyncActivity;
    result?: CatalogSyncResult;
    schedule?: CatalogSyncSchedule;
    /** A dot on the button: a check failed and nobody has looked yet. */
    attention?: boolean;
}

/** One background sync of another source, a single line in the panel. */
export interface CatalogSyncJob {
    id: string;
    title: string;
    /** The kind of source, e.g. "Stalker". */
    tag: string;
    /** `done` and `trouble` ended while their source was not on screen. */
    state: 'running' | 'queued' | 'done' | 'trouble';
    percent: number | null;
    /** Already localized. */
    detail: string;
    /** Names the Stop button; without it the job cannot be stopped here. */
    stopLabel?: string;
}

export interface CatalogSyncActivity {
    state: 'idle' | 'syncing' | 'done';
    percent: number | null;
    /** Running and waiting syncs; shown as a badge from two up. */
    count: number;
}

export type CatalogSyncAction =
    | 'primary'
    | 'secondary'
    | 'stop-all'
    /** The panel closed: what it reported as ended has been seen. */
    | 'seen'
    | 'show-new'
    /** The user closed the report of the last result. */
    | 'dismiss-result'
    | { schedule: string }
    | { job: string; do: 'stop' | 'open' };

const RING_RADIUS = 9;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
/** Arc shown while the total is unknown, so the ring never looks empty. */
const UNKNOWN_PROGRESS_PERCENT = 12;

/**
 * Header progress ring with a panel listing sync progress per content type.
 * The host renders it only while a sync is running.
 */
@Component({
    selector: 'app-catalog-sync-indicator',
    imports: [
        CdkConnectedOverlay,
        CdkOverlayOrigin,
        CdkTrapFocus,
        MatIcon,
        MatButton,
        MatIconButton,
        MatMenu,
        MatMenuItem,
        MatMenuTrigger,
        MatTooltip,
    ],
    templateUrl: './catalog-sync-indicator.component.html',
    styleUrl: './catalog-sync-indicator.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CatalogSyncIndicatorComponent {
    readonly view = input.required<CatalogSyncView>();
    readonly actionRequested = output<CatalogSyncAction>();

    // `read`: the button also carries MatIconButton, the default match.
    private readonly triggerButton = viewChild.required('triggerButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

    protected readonly isOpen = signal(false);
    protected readonly state = computed(() => this.view().state ?? 'syncing');
    protected readonly glyph = computed(
        () => this.view().activity?.state ?? this.state()
    );
    protected readonly scheduleLabel = computed(() => {
        const schedule = this.view().schedule;
        return (
            schedule?.options.find((option) => option.value === schedule.value)
                ?.label ?? ''
        );
    });
    protected readonly badge = computed(() => {
        const count = this.view().activity?.count ?? 0;
        return count > 1 ? count : null;
    });
    protected readonly ringRadius = RING_RADIUS;
    protected readonly ringCircumference = RING_CIRCUMFERENCE;
    protected readonly ringOffset = computed(() => {
        const view = this.view();
        const percent =
            (view.activity ? view.activity.percent : view.percent) ??
            UNKNOWN_PROGRESS_PERCENT;
        const clamped = Math.min(100, Math.max(0, percent));
        return RING_CIRCUMFERENCE * (1 - clamped / 100);
    });
    /**
     * `catalog-sync-backdrop` takes the backdrop out of the window's drag
     * region: over the header a click would otherwise move the window and
     * never reach the backdrop, leaving the panel open.
     */
    protected readonly backdropClasses = [
        'cdk-overlay-transparent-backdrop',
        'catalog-sync-backdrop',
    ];
    protected readonly overlayPositions: ConnectedPosition[] = [
        {
            originX: 'end',
            originY: 'bottom',
            overlayX: 'end',
            overlayY: 'top',
            offsetY: 8,
        },
        {
            originX: 'start',
            originY: 'bottom',
            overlayX: 'start',
            overlayY: 'top',
            offsetY: 8,
        },
    ];

    protected toggle(): void {
        if (this.isOpen()) {
            this.close();
        } else {
            this.isOpen.set(true);
        }
    }

    /** Moves keyboard focus into the dialog once the overlay attaches. */
    protected focusPanel(): void {
        queueMicrotask(() => this.panel()?.nativeElement.focus());
    }

    protected close(): void {
        if (!this.isOpen()) {
            return;
        }
        // Read before the overlay detaches and takes the focused node away.
        const hadFocus = this.panel()?.nativeElement.contains(
            document.activeElement
        );
        this.isOpen.set(false);
        this.actionRequested.emit('seen');
        if (hadFocus) {
            this.triggerButton().nativeElement.focus();
        }
    }

    /** The focused close button goes with the report: the panel keeps focus. */
    protected dismissResult(): void {
        this.panel()?.nativeElement.focus();
        this.actionRequested.emit('dismiss-result');
    }

    protected showNew(): void {
        this.close();
        this.actionRequested.emit('show-new');
    }

    protected openJob(job: string): void {
        this.close();
        this.actionRequested.emit({ job, do: 'open' });
    }

    protected onOverlayKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            event.stopPropagation();
            this.close();
        }
    }
}
