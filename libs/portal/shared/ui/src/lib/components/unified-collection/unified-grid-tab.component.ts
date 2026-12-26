import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    OnInit,
    output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    CollectionContentType,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { CollectionItemActionsComponent } from '../collection-item-actions/collection-item-actions.component';
import { ContentCardComponent } from '../content-card/content-card.component';
import {
    foldSearchText,
    isCatalogUnavailable,
} from '@iptvnator/shared/interfaces';
import { StateViewComponent } from '@iptvnator/ui/state';
import { createFavoriteVodListsView } from '../favorite-vod-lists/favorite-vod-lists-view';
import { createSourceLabel } from './collection-source-label';
import { createCollectionWatchProgress } from './unified-collection-watch-progress';

@Component({
    selector: 'app-unified-grid-tab',
    templateUrl: './unified-grid-tab.component.html',
    styleUrl: './unified-grid-tab.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '(window:iptvnator-profile-switched)': 'listsView.resetForProfile()',
    },
    imports: [
        StateViewComponent,
        CollectionItemActionsComponent,
        ContentCardComponent,
        TranslatePipe,
    ],
})
export class UnifiedGridTabComponent implements OnInit {
    readonly items = input.required<UnifiedCollectionItem[]>();
    protected readonly sourceLabel = createSourceLabel(this.items);
    readonly mode = input<'favorites' | 'recent'>('favorites');
    readonly contentType = input<CollectionContentType>('movie');
    readonly searchTerm = input('');
    /**
     * Lists of favorite movies and series: the rail on global Favorites,
     * "Add to list" in the poster menu there and on Recently viewed.
     */
    readonly enableLists = input(false);
    /** Favorites shows the lists rail; elsewhere lists are a menu only. */
    readonly showListsRail = input(false);
    /** Favorite state for the poster menu outside Favorites. */
    readonly favoriteUids = input<ReadonlySet<string>>(new Set());
    /**
     * Makes a title a favorite before it joins a list (a list is a label
     * over favorites). Resolves false when the title is still not one.
     */
    readonly ensureFavorite = input<
        ((item: UnifiedCollectionItem) => Promise<boolean>) | null
    >(null);

    readonly removeItem = output<UnifiedCollectionItem>();
    readonly itemSelected = output<UnifiedCollectionItem>();
    readonly favoriteToggled = output<UnifiedCollectionItem>();

    protected readonly listsView = createFavoriteVodListsView({
        enabled: this.enableLists,
        rail: this.showListsRail,
        contentType: this.contentType,
        items: this.items,
    });
    /** The catalog's progress bar and watched marks on each poster. */
    protected readonly watchProgress = createCollectionWatchProgress(
        this.items,
        this.mode
    );
    /** Null hides every list control. */
    readonly lists = computed(() =>
        this.enableLists() ? this.listsView : null
    );

    private readonly normalizedSearchTerm = computed(() =>
        foldSearchText(this.searchTerm().trim())
    );
    /**
     * Search results are identified by the name the user typed, so a
     * filtered grid keeps its titles even under the posters-only wall.
     */
    readonly hasActiveSearch = computed(
        () => this.normalizedSearchTerm().length > 0
    );

    readonly filteredItems = computed(() => {
        const term = this.normalizedSearchTerm();
        const all = this.lists()?.visibleItems() ?? this.items();
        return term
            ? all.filter((i) => foldSearchText(i.name).includes(term))
            : all;
    });

    readonly isUnavailable = isCatalogUnavailable;

    ngOnInit(): void {
        void this.listsView.load();
    }

    onCardClick(item: UnifiedCollectionItem): void {
        if (isCatalogUnavailable(item)) return;
        this.itemSelected.emit(item);
    }

    onRemove(item: UnifiedCollectionItem): void {
        this.removeItem.emit(item);
    }

    isFavorite(item: UnifiedCollectionItem): boolean {
        return this.mode() === 'favorites' || this.favoriteUids().has(item.uid);
    }

    trackByUid(_: number, item: UnifiedCollectionItem): string {
        return item.uid;
    }
}
