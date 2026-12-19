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
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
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
}

export type CatalogSyncAction = 'primary' | 'secondary';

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
        MatIconButton,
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
    protected readonly ringRadius = RING_RADIUS;
    protected readonly ringCircumference = RING_CIRCUMFERENCE;
    protected readonly ringOffset = computed(() => {
        const percent = this.view().percent ?? UNKNOWN_PROGRESS_PERCENT;
        const clamped = Math.min(100, Math.max(0, percent));
        return RING_CIRCUMFERENCE * (1 - clamped / 100);
    });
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
        this.isOpen.update((open) => !open);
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
        if (hadFocus) {
            this.triggerButton().nativeElement.focus();
        }
    }

    protected onOverlayKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            event.stopPropagation();
            this.close();
        }
    }
}
