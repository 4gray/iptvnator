import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ChannelEditorView,
    type EditorColumn,
} from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';

/** The ⋯ menu of a category, on the board and in the list. */
@Component({
    selector: 'app-editor-category-menu',
    imports: [MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe],
    templateUrl: './editor-category-menu.component.html',
    styleUrl: './editor-category-menu.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorCategoryMenuComponent {
    protected readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly column = input.required<EditorColumn>();

    protected readonly onlySelected = computed(() =>
        this.store.isOnlySelected(this.column().category.key)
    );

    /** The whole category, or what a search left of it. */
    protected setHidden(hidden: boolean): void {
        this.store.setHidden(this.column().rows, hidden);
    }

    protected toggleOnlySelected(): void {
        this.store.setOnlySelected(
            this.column().category.key,
            !this.onlySelected()
        );
    }

    protected hideCategory(): void {
        this.store.setCategoriesHidden([this.column().category.key], true);
    }
}
