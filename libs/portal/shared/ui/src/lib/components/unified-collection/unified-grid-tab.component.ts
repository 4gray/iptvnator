import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    OnInit,
    output,
} from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    CollectionContentType,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { ContentCardComponent } from '../content-card/content-card.component';
import {
    foldSearchText,
    isCatalogUnavailable,
} from '@iptvnator/shared/interfaces';
import { StateViewComponent } from '@iptvnator/ui/state';
import { createFavoriteVodListsView } from '../favorite-vod-lists/favorite-vod-lists-view';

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
        ContentCardComponent,
        MatButton,
        MatDivider,
        MatIconButton,
        MatIconModule,
        MatMenuModule,
        MatTooltip,
        TranslatePipe,
    ],
})
export class UnifiedGridTabComponent implements OnInit {
    readonly items = input.required<UnifiedCollectionItem[]>();
    readonly mode = input<'favorites' | 'recent'>('favorites');
    readonly contentType = input<CollectionContentType>('movie');
    readonly searchTerm = input('');
    /** Lists of favorite movies and series (global Favorites only). */
    readonly enableLists = input(false);

    readonly removeItem = output<UnifiedCollectionItem>();
    readonly itemSelected = output<UnifiedCollectionItem>();

    protected readonly listsView = createFavoriteVodListsView({
        enabled: this.enableLists,
        contentType: this.contentType,
        items: this.items,
    });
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

    trackByUid(_: number, item: UnifiedCollectionItem): string {
        return item.uid;
    }
}
