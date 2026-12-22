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
    input,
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
import { followActiveRow } from './follow-active-row';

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
        followActiveRow(this.viewport, (channel) =>
            this.column().rows.indexOf(channel)
        );
    }

    protected readonly trackChannel = (_: number, channel: EditorChannel) =>
        channel;
}
