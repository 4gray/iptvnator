import {
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
    CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    untracked,
    viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { EditorChannel } from '../catalog/channel-editor-catalog.model';
import { EditorCategoryMenuComponent } from '../category-menu/editor-category-menu.component';
import {
    EDITOR_ROW_HEIGHT,
    EditorRowComponent,
} from '../row/editor-row.component';
import {
    ChannelEditorView,
    type EditorColumn,
} from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';
import { scrollToReveal } from './editor-board-window';

/** One category of the board with its channels. */
@Component({
    selector: 'app-editor-column',
    imports: [
        CdkFixedSizeVirtualScroll,
        CdkVirtualForOf,
        CdkVirtualScrollViewport,
        EditorCategoryMenuComponent,
        EditorRowComponent,
        TranslatePipe,
    ],
    templateUrl: './editor-column.component.html',
    styleUrl: './editor-column.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        role: 'group',
        '[attr.aria-label]': 'column().category.name',
        'data-test-id': 'channel-editor-column',
    },
})
export class EditorColumnComponent {
    private readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly column = input.required<EditorColumn>();

    protected readonly rowHeight = EDITOR_ROW_HEIGHT;
    protected readonly onlySelected = computed(() =>
        this.store.isOnlySelected(this.column().category.key)
    );
    private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

    constructor() {
        afterRenderEffect(() => {
            // Only a new position scrolls: hiding a channel must not.
            const active = this.view.active();
            const { rows } = untracked(this.column);
            const index = active ? rows.indexOf(active) : -1;
            if (index < 0) return;
            const viewport = this.viewport();
            const target = scrollToReveal(
                viewport.measureScrollOffset(),
                viewport.getViewportSize(),
                index * EDITOR_ROW_HEIGHT,
                EDITOR_ROW_HEIGHT
            );
            if (target !== null) viewport.scrollToOffset(target);
        });
    }

    protected readonly trackChannel = (_: number, channel: EditorChannel) =>
        channel;
}
