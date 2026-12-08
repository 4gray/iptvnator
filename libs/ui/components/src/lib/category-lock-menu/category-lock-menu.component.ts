import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';

/** What the menu offers for one row. */
export interface CategoryMenuState {
    /** The row's lock state; `null` = no lock item (parental lock off). */
    readonly locked: boolean | null;
    /** Whether the row's provider can hide it from the context menu. */
    readonly canHide: boolean;
}

/**
 * Right-click accelerators for one category or group row: a positioned
 * context menu with "Hide …" and/or "Lock … / Unlock …". Hosts (the portal
 * category rail, the M3U groups rail) call `open()` from a `contextmenu`
 * event and act on the emitted request themselves — the menu knows nothing
 * about playlists, visibility or lock stores. The "Manage categories" dialog
 * stays the primary control for both, with bulk actions and the full list;
 * this only shortens the single-category case.
 */
@Component({
    selector: 'app-category-lock-menu',
    imports: [MatIconModule, MatMenuModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <div
            aria-hidden="true"
            class="category-lock-menu__anchor"
            [style.left]="position().x"
            [style.top]="position().y"
            [matMenuTriggerFor]="menu"
            #trigger="matMenuTrigger"
        ></div>
        <mat-menu #menu="matMenu">
            @if (state().canHide) {
                <button
                    mat-menu-item
                    type="button"
                    data-test-id="category-menu-hide"
                    (click)="hideRequested.emit()"
                >
                    <mat-icon>visibility_off</mat-icon>
                    <span>{{ hideLabelKey() | translate }}</span>
                </button>
            }
            @if (state().locked !== null) {
                <button
                    mat-menu-item
                    type="button"
                    data-test-id="category-lock-menu-toggle"
                    (click)="toggleRequested.emit(!state().locked)"
                >
                    <mat-icon>{{
                        state().locked ? 'lock_open' : 'lock'
                    }}</mat-icon>
                    <span>{{
                        (state().locked ? unlockLabelKey() : lockLabelKey())
                            | translate
                    }}</span>
                </button>
            }
        </mat-menu>
    `,
    styles: `
        :host {
            display: contents;
        }
        .category-lock-menu__anchor {
            position: fixed;
            width: 0;
            height: 0;
            pointer-events: none;
        }
    `,
})
export class CategoryLockMenuComponent {
    readonly hideLabelKey = input('CATEGORY_ACTIONS.HIDE_CATEGORY');
    readonly lockLabelKey = input('PARENTAL_LOCK.LOCK_CATEGORY');
    readonly unlockLabelKey = input('PARENTAL_LOCK.UNLOCK_CATEGORY');
    /** The user asked to hide the row the menu was opened for. */
    readonly hideRequested = output<void>();
    /** The desired state: `true` = lock the row, `false` = unlock it. */
    readonly toggleRequested = output<boolean>();

    readonly state = signal<CategoryMenuState>({
        locked: null,
        canHide: false,
    });
    readonly position = signal({ x: '0px', y: '0px' });
    private readonly trigger = viewChild.required<MatMenuTrigger>('trigger');

    /**
     * Opens the menu at the pointer for a row described by `state`. When no
     * item would show, the event is left alone (the row keeps its ordinary
     * behaviour) and the menu stays closed. Returns whether it opened.
     */
    open(event: MouseEvent, state: CategoryMenuState): boolean {
        if (!state.canHide && state.locked === null) {
            return false;
        }
        event.preventDefault();
        event.stopPropagation();
        this.state.set(state);
        this.position.set({
            x: `${event.clientX}px`,
            y: `${event.clientY}px`,
        });
        const trigger = this.trigger();
        if (trigger.menuOpen) {
            trigger.closeMenu();
        }
        queueMicrotask(() => this.trigger().openMenu());
        return true;
    }
}
