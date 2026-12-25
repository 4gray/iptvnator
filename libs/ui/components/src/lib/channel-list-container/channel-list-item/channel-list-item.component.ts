import {
    CdkDragMove,
    CdkDragRelease,
    DragDropModule,
} from '@angular/cdk/drag-drop';
import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgProgrammeDialogService, getProgramTimeMs } from '@iptvnator/ui/epg';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { SettingsStore } from '@iptvnator/services';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { favoriteIcon } from '../../app-icons/app-icons';
import { isM3uChannelListFastPathEnabled } from '../epg-enrichment.util';
import { VisibleEpgKeys } from '../visible-epg-keys';

@Component({
    selector: 'app-channel-list-item',
    styleUrls: ['./channel-list-item.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './channel-list-item.component.html',
    imports: [
        DatePipe,
        DragDropModule,
        MatIcon,
        MatCheckbox,
        MatIconButton,
        MatTooltip,
        TranslatePipe,
    ],
})
export class ChannelListItemComponent {
    private readonly programmeDialog = inject(EpgProgrammeDialogService);
    // Bound in the template, not set on the element: a recycled virtual row
    // must show the next channel's logo again.
    protected readonly logoFailed = signal(false);
    private readonly settingsStore = inject(SettingsStore);
    readonly epgOffsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes;

    readonly isDraggable = input(false);
    readonly selectionChecked = input<boolean | null>(null);
    readonly selectionChanged = output<void>();
    readonly dragStarted = output<void>();
    readonly dragMoved = output<CdkDragMove>();
    readonly dragReleased = output<CdkDragRelease>();
    readonly dragEnded = output<void>();
    readonly logo = input<string | null | undefined>('');
    readonly name = input('');
    readonly disabled = input(false);
    /** Its source hides this channel; collections still list it. */
    readonly hidden = input(false);
    readonly statusLabel = input('');
    readonly statusIcon = input('');
    /** Where the channel comes from; set in lists that mix sources. */
    readonly sourceLabel = input('');
    readonly displayName = computed(() =>
        applyChannelNameStrip(
            this.name(),
            this.settingsStore.stripCountryPrefix?.()
        )
    );
    readonly showFavoriteButton = input(false);
    readonly canFavorite = input(true);
    readonly showAuxActionButton = input(false);
    readonly showProgramInfoButton = input(true);
    readonly showDetailsContextMenu = input(false);
    readonly showContextMenuButton = input(false);
    readonly isFavorite = input(false);
    readonly favoriteToggleIcon = computed(() =>
        favoriteIcon(this.isFavorite())
    );
    readonly selected = input(false);
    readonly showEpg = input(true);
    readonly isRadio = input(false);
    /** Shows the provider catch-up (archive) badge next to the channel name */
    readonly catchupAvailable = input(false);
    /** Archive window in days for the badge tooltip; 0 hides the day count */
    readonly catchupDays = input(0);
    readonly catchupLabelKey = computed(() =>
        this.catchupDays() > 0
            ? 'CHANNELS.CATCHUP_AVAILABLE_DAYS'
            : 'CHANNELS.CATCHUP_AVAILABLE'
    );
    readonly epgProgram = input<EpgProgram | null | undefined>();
    /**
     * The key this row's programme is looked up by. While the row exists the
     * key counts as on screen, so the list fetches its programme. Absent
     * outside the M3U channel list.
     */
    readonly epgLookupKey = input('');
    private readonly visibleEpgKeys = inject(VisibleEpgKeys, {
        optional: true,
    });
    private readonly epgKeyRegistration = effect((onCleanup) => {
        const key = this.epgLookupKey();
        const registry = this.visibleEpgKeys;
        if (!key || !registry) return;
        registry.add(key);
        onCleanup(() => registry.remove(key));
    });
    /** Progress percentage pre-computed by parent for performance */
    readonly progressPercentage = input(0);

    /**
     * The fill scales on the compositor instead of animating `width` (a
     * layout per frame on every row). The M3U fast-path kill switch restores
     * the old width animation; it goes with that switch.
     */
    readonly legacyProgressWidth = !isM3uChannelListFastPathEnabled();
    readonly progressTransform = computed(
        () =>
            `scaleX(${Math.min(Math.max(this.progressPercentage(), 0), 100) / 100})`
    );
    readonly auxActionIcon = input('delete');
    readonly auxActionTooltip = input('');

    readonly clicked = output<void>();
    /** Pointer double click; consumers retain their existing preference gate. */
    readonly activated = output<void>();
    /** Explicit keyboard playback, independent of the pointer double-click preference. */
    readonly keyboardActivated = output<void>();
    readonly favoriteToggled = output<MouseEvent>();
    readonly auxActionClicked = output<MouseEvent>();
    readonly contextMenuRequested = output<MouseEvent>();

    constructor() {
        effect(() => {
            this.logo();
            this.logoFailed.set(false);
        });
    }

    /**
     * Opens the dialog with details about the current EPG program
     * @param program EPG program to show details for
     * @param event Mouse event to stop propagation
     */
    showProgramDescription(program: EpgProgram, event: MouseEvent): void {
        event.stopPropagation();
        this.programmeDialog.open(program);
    }

    /** Guarded click for the reserved (possibly still empty) info slot. */
    onProgramInfoClick(event: MouseEvent): void {
        const program = this.epgProgram();
        if (!program) {
            event.stopPropagation();
            return;
        }

        this.showProgramDescription(program, event);
    }

    /** Programme boundary in display time (raw time + the EPG display offset). */
    programDisplayMs(value: string, timestamp?: number | null): number {
        return getProgramTimeMs(value, timestamp, this.epgOffsetMinutes());
    }

    onFavoriteClick(event: MouseEvent): void {
        event.stopPropagation();
        this.favoriteToggled.emit(event);
    }

    onAuxActionClick(event: MouseEvent): void {
        event.stopPropagation();
        this.auxActionClicked.emit(event);
    }

    onClick(event?: MouseEvent): void {
        if (this.disabled()) return;
        if ((event?.detail ?? 1) > 1) {
            return;
        }

        if (event?.detail === 0) {
            this.keyboardActivated.emit();
        } else {
            this.clicked.emit();
        }
    }

    onDoubleClick(): void {
        if (this.disabled()) return;
        this.activated.emit();
    }

    onContextMenu(event: MouseEvent): void {
        if (!this.showDetailsContextMenu() && !this.showContextMenuButton()) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.contextMenuRequested.emit(event);
    }

    showLogoFallback(): boolean {
        return !this.logo() || this.logoFailed();
    }

    onLogoError(): void {
        this.logoFailed.set(true);
    }
}
