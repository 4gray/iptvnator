import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { DownloadItem } from '@iptvnator/services/downloads';
import { TranslatePipe } from '@ngx-translate/core';
import type {
    DownloadItemAction,
    DownloadItemActionType,
} from './download-actions';
import type { DownloadSeriesCardViewModel } from './download-library.viewmodel';
import {
    DialogHeaderEndDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';

const EMPTY_PENDING_IDS: ReadonlySet<number> = new Set();

@Component({
    selector: 'app-downloaded-series-dialog',
    standalone: true,
    imports: [
        DialogHeaderEndDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        MatIconModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './downloaded-series-dialog.component.html',
    styleUrl: './downloaded-series-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadedSeriesDialogComponent {
    readonly group = inject<DownloadSeriesCardViewModel>(MAT_DIALOG_DATA);
    readonly members = input<() => readonly DownloadItem[]>(
        () => this.group.members
    );
    readonly pendingIds = input<() => ReadonlySet<number>>(
        () => EMPTY_PENDING_IDS
    );
    readonly itemAction = output<DownloadItemAction>();
    protected readonly currentMembers = computed(() => this.members()());
    private readonly seasonUnknown = computed(
        () =>
            this.group.seasonUnknown ||
            this.currentMembers().some(
                (item) => item.metadataSnapshot?.episode?.seasonUnknown
            )
    );

    protected emitAction(
        type: DownloadItemActionType,
        item: DownloadItem
    ): void {
        if (!this.isPending(item)) {
            this.itemAction.emit({ type, item });
        }
    }

    protected isPending(item: DownloadItem): boolean {
        return this.pendingIds()().has(item.id);
    }

    protected episodeCountKey(count: number): string {
        return count === 1
            ? 'DOWNLOADS.EPISODE_COUNT_ONE'
            : 'DOWNLOADS.EPISODE_COUNT_OTHER';
    }

    protected episodeLabel(item: DownloadItem): string {
        if (
            !Number.isSafeInteger(item.seasonNumber) ||
            (item.seasonNumber ?? -1) < 0 ||
            !Number.isSafeInteger(item.episodeNumber) ||
            (item.episodeNumber ?? -1) < 0
        ) {
            return '';
        }
        return `${this.seasonUnknown() ? '' : `S${String(item.seasonNumber).padStart(2, '0')}`}E${String(
            item.episodeNumber
        ).padStart(2, '0')}`;
    }

    protected episodeIdentity(item: DownloadItem): string {
        const label = this.episodeLabel(item);
        return label ? `${label} — ${item.title}` : item.title;
    }

    protected formatBytes(bytes: number | undefined): string {
        if (!Number.isFinite(bytes) || (bytes ?? 0) <= 0) {
            return '0 B';
        }
        const value = bytes as number;
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const exponent = Math.min(
            Math.floor(Math.log(value) / Math.log(1024)),
            units.length - 1
        );
        const normalized = value / 1024 ** exponent;
        return `${normalized >= 10 ? normalized.toFixed(0) : normalized.toFixed(1)} ${units[exponent]}`;
    }
}
