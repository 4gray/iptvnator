import { Injectable, signal } from '@angular/core';

export interface WorkspaceFavoriteFolderEntry {
    id: string;
    name?: string;
    labelKey?: string;
    count: number;
}

/**
 * `folders` are favorite channel folders (one folder per channel); `lists`
 * are lists of favorite movies and series (a title can be in several).
 */
export type WorkspaceFavoriteCollectionKind = 'folders' | 'lists';

export interface WorkspaceFavoriteFoldersPanelState {
    /** Defaults to `folders`. */
    kind?: WorkspaceFavoriteCollectionKind;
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

    /** With a kind, clears only that kind's state, never the other tab's. */
    clear(kind?: WorkspaceFavoriteCollectionKind): void {
        const current = this.panelState();
        if (!kind || (current?.kind ?? 'folders') === kind)
            this.panelState.set(null);
    }
}
