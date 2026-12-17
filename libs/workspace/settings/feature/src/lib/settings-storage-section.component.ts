import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import type { StoragePartKind } from '@iptvnator/shared/interfaces';
import { StateViewComponent } from '@iptvnator/ui/state';
import { SettingsStorageFacade } from './settings-storage.facade';
import {
    buildStorageReclaim,
    formatStorageBytes,
    STORAGE_CLEARABLE_MIN_BYTES,
    type StorageReclaimEntry,
    type StorageRow,
} from './settings-storage.utils';

/**
 * Settings → Storage: what the app occupies on disk, by part, with the
 * clean-up that fits each part. Acts at once; there is nothing to save.
 */
@Component({
    selector: 'app-settings-storage-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SettingsStorageFacade],
    imports: [
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        StateViewComponent,
        TranslatePipe,
    ],
    templateUrl: './settings-storage-section.component.html',
    styleUrl: './settings-storage-section.component.scss',
})
export class SettingsStorageSectionComponent {
    readonly facade = inject(SettingsStorageFacade);
    readonly formatBytes = formatStorageBytes;
    readonly formatCount = (count: number): string => count.toLocaleString();
    readonly clearableMinBytes = STORAGE_CLEARABLE_MIN_BYTES;

    private readonly expanded = signal<ReadonlySet<StoragePartKind>>(new Set());
    /** One-click clean-ups of rebuildable data, above the list. */
    readonly reclaim = computed(() => {
        const view = this.facade.view();
        return view ? buildStorageReclaim(view, this.facade.watched()) : null;
    });
    /** Part under the pointer or focus: the bar dims the others. */
    readonly highlighted = signal<StoragePartKind | null>(null);

    constructor() {
        void this.facade.load();
    }

    isExpanded(kind: StoragePartKind): boolean {
        return this.expanded().has(kind);
    }

    toggle(kind: StoragePartKind): void {
        this.expanded.update((current) => {
            const next = new Set(current);
            if (!next.delete(kind)) next.add(kind);
            return next;
        });
    }

    /** A part with nothing to free, or a clean-up already running. */
    isActionDisabled(row: StorageRow): boolean {
        if (this.facade.busy() !== null) return true;
        return (
            row.action !== 'manage-downloads' &&
            row.bytes < STORAGE_CLEARABLE_MIN_BYTES
        );
    }

    isReclaimBusy(entry: StorageReclaimEntry): boolean {
        return entry.row
            ? this.isRowBusy(entry.row)
            : this.facade.busy() === 'watched-downloads';
    }

    isRowBusy(row: StorageRow): boolean {
        const busy = this.facade.busy();
        return (
            busy === row.kind || (busy === 'compact' && row.kind === 'db-free')
        );
    }
}
