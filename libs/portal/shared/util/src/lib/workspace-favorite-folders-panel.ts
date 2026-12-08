import { Injectable, signal } from '@angular/core';

export interface WorkspaceFavoriteFolderEntry {
    id: string;
    name?: string;
    labelKey?: string;
    count: number;
}

export interface WorkspaceFavoriteFoldersPanelState {
    /**
     * `lists` for lists of favorite movies and series (a title can be in
     * several); unset for channel folders (one folder per channel).
     */
    kind?: 'lists';
    /**
     * Translation keys for the phone drawer toggle; channel folders when unset.
     * The state carries them so the startup shell holds no list-specific keys.
     */
    drawerLabels?: { aria: string; tooltip: string };
    entries: readonly WorkspaceFavoriteFolderEntry[];
    selectedId: string;
    onSelect(id: string): void;
    onCreate(): void;
    onCollapse(): void;
    onRename(id: string): void;
    onRemove(id: string): void;
    dragOriginId?: string | null;
    dragTargetId?: string | null;
    flashedId?: string | null;
}

/**
 * The active Favorites page supplies the state for the shell's panel: channel
 * folders on the Live tab, movie and series lists on the other tabs.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceFavoriteFoldersPanel {
    private readonly panelState =
        signal<WorkspaceFavoriteFoldersPanelState | null>(null);
    readonly state = this.panelState.asReadonly();

    set(state: WorkspaceFavoriteFoldersPanelState): void {
        this.panelState.set(state);
    }

    /** Clears only the given kind's state (channel folders when unset). */
    clear(kind?: 'lists'): void {
        if (this.panelState()?.kind === kind) this.panelState.set(null);
    }
}
