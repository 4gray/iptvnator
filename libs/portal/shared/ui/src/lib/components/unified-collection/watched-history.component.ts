import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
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
import { ContentCardComponent } from '../content-card/content-card.component';

@Component({
    selector: 'app-watched-history',
    host: { '[attr.aria-busy]': 'loading()' },
    templateUrl: './watched-history.component.html',
    styleUrl: './watched-history.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        ContentCardComponent,
        MatButton,
        MatProgressSpinner,
        StateViewComponent,
        TranslatePipe,
    ],
})
export class WatchedHistoryComponent {
    readonly items = input.required<readonly UnifiedCollectionItem[]>();
    readonly searchTerm = input('');
    readonly loading = input(false);
    readonly hasMore = input(false);

    readonly itemSelected = output<UnifiedCollectionItem>();
    readonly loadMoreRequested = output<void>();

    protected readonly SPINNER_DIAMETERS = SPINNER_DIAMETERS;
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
