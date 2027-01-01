import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    DialogHeaderEndDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';
import type {
    AccountInfoLoadState,
    AccountInfoMessage,
    AccountInfoPanel,
    AccountInfoPill,
    AccountInfoStat,
    AccountInfoText,
} from './account-info-dialog.types';

/**
 * The account-info dialog body shared by the Xtream and Stalker portals:
 * status pills, the hero band with stat cards, the error and loading states
 * and the detail panels. The portal containers fetch the data and map it to
 * this view model; the provider accent comes from `--account-dialog-accent`
 * on the container's host.
 */
@Component({
    selector: 'app-account-info-dialog',
    imports: [
        DialogHeaderEndDirective,
        DialogShellComponent,
        MatButtonModule,
        MatIconModule,
        TranslatePipe,
    ],
    templateUrl: './account-info-dialog.component.html',
    styleUrl: './account-info-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountInfoDialogComponent {
    readonly headingKey = input.required<string>();
    readonly subtitle = input('');
    readonly loadState = input.required<AccountInfoLoadState>();
    readonly requestsPaused = input(false);
    readonly pills = input<readonly AccountInfoPill[]>([]);
    /** Eyebrow segments, separated by dividers. */
    readonly eyebrow = input<readonly AccountInfoText[]>([]);
    readonly message = input<AccountInfoMessage | null>(null);
    readonly stats = input<readonly AccountInfoStat[]>([]);
    /** Number of stat columns on wide screens. */
    readonly statColumns = input<3 | 4>(4);
    /** Full-width skeleton rows per loading panel (a short one follows). */
    readonly skeletonRows = input(3);
    readonly panels = input<readonly AccountInfoPanel[]>([]);

    readonly retry = output<void>();

    readonly skeletonStats = computed(() => range(this.statColumns()));
    readonly skeletonRowItems = computed(() => range(this.skeletonRows()));
    readonly skeletonPanels = [1, 2];
}

function range(count: number): number[] {
    return Array.from({ length: count }, (_, index) => index + 1);
}
