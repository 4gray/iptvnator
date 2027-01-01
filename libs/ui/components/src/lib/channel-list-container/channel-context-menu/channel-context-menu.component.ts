import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import { favoriteIcon } from '../../app-icons/app-icons';
import {
    type ChannelRowMenuActions,
    rowMenuActionsOf,
} from './channel-row-menu-actions';

/** The pointer position a context menu opens at. */
export type ChannelContextMenuPoint = Pick<MouseEvent, 'clientX' | 'clientY'> &
    Partial<Pick<MouseEvent, 'currentTarget' | 'type'>>;

export type FavoriteFolderMenuAction = 'add' | 'move';

/**
 * The right-click menu of a channel row, shared by every channel list (M3U
 * views, Xtream and Stalker live lists, unified favorites and recents).
 *
 * The host keeps the channel the menu was opened for and its own handlers;
 * this component owns the anchor, menu, and order of its action rows.
 */
@Component({
    selector: 'app-channel-context-menu',
    imports: [MatDividerModule, MatIconModule, MatMenuModule, TranslatePipe],
    templateUrl: './channel-context-menu.component.html',
    styleUrl: './channel-context-menu.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelContextMenuComponent {
    readonly showMapEpg = input(false);
    readonly showDetails = input(false);
    readonly showCopyStreamUrl = input(false);
    /**
     * The playlist to offer "View in …" for; no row while null. An empty
     * name (a playlist saved without one) still shows the row.
     */
    readonly openInPlaylistName = input<string | null>(null);
    readonly favoriteFolderAction = input<FavoriteFolderMenuAction | null>(
        null
    );
    /** Lists that show what a source offers; collections keep their rows. */
    readonly showHide = input(false);
    /** Collections offer the way back for a channel its source hides. */
    readonly showUnhide = input(false);
    readonly showRemoveFromHistory = input(false);

    readonly mapEpg = output<void>();
    readonly details = output<void>();
    readonly copyStreamUrl = output<void>();
    readonly openInPlaylist = output<void>();
    readonly favoriteFolderRequested = output<FavoriteFolderMenuAction>();
    readonly hide = output<void>();
    readonly unhide = output<void>();
    readonly removeFromHistory = output<void>();

    private readonly programmeDialog = inject(EpgProgrammeDialogService);
    /** What the row under the pointer adds; the host's rows follow. */
    protected readonly rowActions = signal<ChannelRowMenuActions | null>(null);
    protected readonly favoriteIcon = favoriteIcon;
    protected readonly position = signal({ x: '0px', y: '0px' });
    protected readonly hasLeadingRows = computed(
        () =>
            !!this.rowActions()?.programme ||
            !!this.rowActions()?.favorite ||
            this.showMapEpg() ||
            this.showDetails() ||
            this.showCopyStreamUrl() ||
            this.openInPlaylistName() !== null ||
            this.favoriteFolderAction() !== null ||
            this.showHide() ||
            this.showUnhide()
    );

    private readonly trigger = viewChild.required(MatMenuTrigger);
    private focusOrigin: HTMLButtonElement | null = null;

    /** Opens the menu at the pointer, replacing a menu that is still open. */
    open(point: ChannelContextMenuPoint): void {
        const trigger = this.trigger();
        if (trigger.menuOpen) {
            trigger.closeMenu();
        }
        this.rowActions.set(rowMenuActionsOf(point));
        this.focusOrigin =
            point.type === 'click' &&
            point.currentTarget instanceof HTMLButtonElement
                ? point.currentTarget
                : null;
        const anchor = this.focusOrigin?.getBoundingClientRect();
        this.position.set({
            x: `${anchor?.left ?? point.clientX}px`,
            y: `${anchor?.bottom ?? point.clientY}px`,
        });
        // The anchor moves with the position signal; open after it renders.
        queueMicrotask(() => this.trigger().openMenu());
    }

    close(): void {
        this.trigger().closeMenu();
    }

    protected openProgramme(): void {
        const programme = this.rowActions()?.programme;
        if (programme) this.programmeDialog.open(programme);
    }

    protected toggleFavorite(
        favorite: NonNullable<ChannelRowMenuActions['favorite']>,
        event: MouseEvent
    ): void {
        // The row stops the event, which would keep the menu open.
        this.close();
        favorite.toggle(event);
    }

    protected requestFavoriteFolder(action: FavoriteFolderMenuAction): void {
        this.close();
        this.favoriteFolderRequested.emit(action);
    }

    protected restoreMenuFocus(): void {
        this.focusOrigin?.focus();
        this.focusOrigin = null;
    }
}
