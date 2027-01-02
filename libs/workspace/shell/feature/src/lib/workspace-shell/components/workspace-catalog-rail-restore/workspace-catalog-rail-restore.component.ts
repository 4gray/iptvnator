import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    viewChild,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    CatalogCategoriesFoldService,
    focusIfFocusLost,
} from '@iptvnator/portal/shared/util';
import { WorkspaceShellHeaderService } from '../../services/workspace-shell-header.service';

/**
 * The way back to a folded categories rail of Movies or Series from a view
 * that has no title dropdown: a title's details. Same handle as the live
 * layouts' `.sidebar-restore`, at the content pane's top-left corner.
 * Because it exists, the rail may be hidden on those views too.
 */
@Component({
    selector: 'app-workspace-catalog-rail-restore',
    imports: [MatIcon, MatIconButton, MatTooltip, TranslatePipe],
    template: `
        @if (header.showCatalogRailRestore()) {
            <button
                #handle
                mat-icon-button
                type="button"
                class="catalog-rail-restore"
                data-test-id="catalog-rail-restore"
                [attr.aria-label]="'LAYOUT.SHOW_CATEGORIES' | translate"
                [matTooltip]="'LAYOUT.SHOW_CATEGORIES' | translate"
                (click)="header.showCatalogRail()"
            >
                <mat-icon>chevron_right</mat-icon>
            </button>
        }
    `,
    styleUrl: './workspace-catalog-rail-restore.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceCatalogRailRestoreComponent {
    protected readonly header = inject(WorkspaceShellHeaderService);
    // `read`: the reference would otherwise resolve to the button directive.
    private readonly handle = viewChild('handle', {
        read: ElementRef<HTMLButtonElement>,
    });

    constructor() {
        inject(DestroyRef).onDestroy(
            inject(CatalogCategoriesFoldService).registerRestoreHandle()
        );
        // Hiding the rail removes its chevron from under the focus.
        effect(() => {
            const handle = this.handle()?.nativeElement;
            if (handle) {
                queueMicrotask(() => focusIfFocusLost(handle));
            }
        });
    }
}
