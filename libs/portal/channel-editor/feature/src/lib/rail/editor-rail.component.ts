import {
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
    CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import { CategoryRailHeaderComponent } from '@iptvnator/ui/components';
import {
    ChannelEditorView,
    type EditorColumn,
} from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';

/** Which categories the source shows, and what applies to the whole source. */
@Component({
    selector: 'app-editor-rail',
    imports: [
        CategoryRailHeaderComponent,
        CdkFixedSizeVirtualScroll,
        CdkVirtualForOf,
        CdkVirtualScrollViewport,
        MatButtonModule,
        MatCheckboxModule,
        MatIconModule,
        MatSlideToggleModule,
        TranslatePipe,
    ],
    templateUrl: './editor-rail.component.html',
    styleUrl: './editor-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorRailComponent {
    protected readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);
    protected readonly search = signal('');

    /** The category whose column should come into view. */
    readonly categoryOpened = output<string>();

    protected readonly rows = computed(() => {
        const term = foldSearchText(this.search().trim());
        return term
            ? this.view
                  .columns()
                  .filter(({ category }) =>
                      foldSearchText(category.name).includes(term)
                  )
            : this.view.columns();
    });
    protected readonly canShowAll = computed(() =>
        this.rows().some((row) => row.hidden)
    );
    protected readonly canHideAll = computed(() =>
        this.rows().some((row) => !row.hidden)
    );

    protected readonly trackRow = (_: number, row: EditorColumn) =>
        row.category.key;

    protected toggle(row: EditorColumn): void {
        this.store.setCategoriesHidden([row.category.key], !row.hidden);
    }

    /** Every category, or the ones the search in the header found. */
    protected setAllHidden(hidden: boolean): void {
        this.store.setCategoriesHidden(
            this.rows().map((row) => row.category.key),
            hidden
        );
    }
}
