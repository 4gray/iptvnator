import { OutputEmitterRef, Signal } from '@angular/core';
import { CategoryLockMenuComponent } from '../../category-lock-menu/category-lock-menu.component';

export interface GroupActionsMenuDeps {
    readonly menu: Signal<CategoryLockMenuComponent | undefined>;
    /** `null` while the parental lock is off: no lock item then. */
    readonly lockedGroupTitles: Signal<string[] | null>;
    /** Whether the host handles Hide; no hide item otherwise. */
    readonly canHide: Signal<boolean>;
    readonly lockToggled: OutputEmitterRef<{
        groupKey: string;
        locked: boolean;
    }>;
    readonly hideRequested: OutputEmitterRef<string>;
}

/**
 * Right-click accelerators (Hide, Lock/Unlock) for one M3U group. Remembers
 * the group the menu was opened for and emits the chosen item for it; the
 * host persists the change exactly as it does for the Manage groups dialog.
 */
export class GroupActionsMenu {
    private groupKey: string | null = null;

    constructor(private readonly deps: GroupActionsMenuDeps) {}

    /** No menu while neither item applies (lock off and the host cannot hide). */
    open(groupKey: string, event: MouseEvent): void {
        const locked = this.deps.lockedGroupTitles();
        this.groupKey = groupKey;
        this.deps.menu()?.open(event, {
            locked: locked === null ? null : locked.includes(groupKey),
            canHide: this.deps.canHide(),
        });
    }

    /**
     * Emitted at once: the host asks for the PIN itself, after capturing the
     * playlist the toggle belongs to — the view does not know it, and the
     * user may navigate while the (lazily loaded) prompt is pending.
     */
    toggleLock(locked: boolean): void {
        const groupKey = this.take();
        if (groupKey === null || this.deps.lockedGroupTitles() === null) {
            return;
        }
        this.deps.lockToggled.emit({ groupKey, locked });
    }

    hide(): void {
        const groupKey = this.take();
        if (groupKey === null || !this.deps.canHide()) {
            return;
        }
        this.deps.hideRequested.emit(groupKey);
    }

    private take(): string | null {
        const groupKey = this.groupKey;
        this.groupKey = null;
        return groupKey;
    }
}
