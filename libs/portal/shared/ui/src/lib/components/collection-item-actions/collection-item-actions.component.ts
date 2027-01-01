import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { favoriteIcon } from '@iptvnator/ui/components/app-icons';
import type { FavoriteVodListsView } from '../favorite-vod-lists/favorite-vod-lists-view';

/**
 * The ⋮ on a Favorites, Recently viewed or Watched poster: add to a list,
 * favorite (outside Favorites), and remove from the page. One pattern with
 * the dashboard rails' card menu.
 */
@Component({
    selector: 'app-collection-item-actions',
    templateUrl: './collection-item-actions.component.html',
    styleUrl: './collection-item-actions.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatDivider,
        MatIcon,
        MatIconButton,
        MatMenuModule,
        MatTooltip,
        TranslatePipe,
    ],
})
export class CollectionItemActionsComponent {
    readonly item = input.required<UnifiedCollectionItem>();
    /** What Remove means here: leave favorites, or leave the history. */
    readonly mode = input<'favorites' | 'recent'>('favorites');
    /** Null hides "Add to list". */
    readonly lists = input<FavoriteVodListsView | null>(null);
    readonly favorite = input(false);
    /**
     * Makes the title a favorite before it joins a list (a list is a label
     * over favorites). Resolves false when it is still not one.
     */
    readonly ensureFavorite = input<
        ((item: UnifiedCollectionItem) => Promise<boolean>) | null
    >(null);

    readonly remove = output<void>();
    readonly favoriteToggled = output<void>();

    protected readonly favoriteIcon = favoriteIcon;
    protected readonly listed = computed(
        () => this.lists()?.inAnyList(this.item()) ?? false
    );

    async toggleList(id: string): Promise<void> {
        const lists = this.lists();
        if (!lists) return;
        // Leaving a list never needs the favorite; joining one does.
        if (!lists.isMember(this.item(), id) && !(await this.favoriteFirst()))
            return;
        await lists.toggle(this.item(), id);
    }

    async createList(): Promise<void> {
        // Favorite on confirm, not on open: cancelling must change nothing.
        await this.lists()?.create([this.item()], () => this.favoriteFirst());
    }

    private async favoriteFirst(): Promise<boolean> {
        if (this.favorite()) return true;
        return (await this.ensureFavorite()?.(this.item())) ?? false;
    }
}
