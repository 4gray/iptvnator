import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    OnInit,
    output,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    foldSearchText,
    isStalkerSeriesItem,
} from '@iptvnator/shared/interfaces';
import { SPINNER_DIAMETERS, StateViewComponent } from '@iptvnator/ui/state';
import { TranslatePipe } from '@ngx-translate/core';
import { CollectionItemActionsComponent } from '../collection-item-actions/collection-item-actions.component';
import { ContentCardComponent } from '../content-card/content-card.component';
import { createFavoriteVodListsView } from '../favorite-vod-lists/favorite-vod-lists-view';
import { createSourceLabel } from './collection-source-label';

@Component({
    selector: 'app-watched-history',
    host: { '[attr.aria-busy]': 'loading()' },
    templateUrl: './watched-history.component.html',
    styleUrl: './watched-history.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        CollectionItemActionsComponent,
        ContentCardComponent,
        MatButton,
        MatProgressSpinner,
        StateViewComponent,
        TranslatePipe,
    ],
})
export class WatchedHistoryComponent implements OnInit {
    readonly items = input.required<readonly UnifiedCollectionItem[]>();
    protected readonly sourceLabel = createSourceLabel(this.items);
    readonly searchTerm = input('');
    readonly loading = input(false);
    readonly hasMore = input(false);
    /** Favorite state and the favorite-first step for the poster menu. */
    readonly favoriteUids = input<ReadonlySet<string>>(new Set());
    readonly ensureFavorite = input<
        ((item: UnifiedCollectionItem) => Promise<boolean>) | null
    >(null);

    readonly itemSelected = output<UnifiedCollectionItem>();
    readonly loadMoreRequested = output<void>();
    readonly removeItem = output<UnifiedCollectionItem>();
    readonly favoriteToggled = output<UnifiedCollectionItem>();

    protected readonly SPINNER_DIAMETERS = SPINNER_DIAMETERS;
    /** "Add to list" in the poster menu, as on Recently viewed. */
    protected readonly lists = createFavoriteVodListsView({
        enabled: computed(() => true),
        rail: computed(() => false),
        contentType: computed(() => 'movie' as const),
        items: computed(() => [...this.items()]),
    });

    ngOnInit(): void {
        void this.lists.load();
    }

    protected readonly normalizedSearch = computed(() =>
        foldSearchText(this.searchTerm().trim())
    );
    protected readonly gridItems = computed(() => {
        const term = this.normalizedSearch();
        const items = this.items();
        return term
            ? items.filter((item) => foldSearchText(item.name).includes(term))
            : items;
    });

    protected displayType(
        item: UnifiedCollectionItem
    ): UnifiedCollectionItem['contentType'] {
        return item.sourceType === 'stalker' &&
            item.contentType === 'movie' &&
            isStalkerSeriesItem(
                item.stalkerItem as Parameters<typeof isStalkerSeriesItem>[0]
            )
            ? 'series'
            : item.contentType;
    }
}
