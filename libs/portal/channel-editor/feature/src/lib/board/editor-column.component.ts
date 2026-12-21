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
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import type { EditorChannel } from '../catalog/channel-editor-catalog.model';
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
        EditorRowComponent,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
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
    protected readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly column = input.required<EditorColumn>();

    protected readonly rowHeight = EDITOR_ROW_HEIGHT;
    protected readonly onlySelected = computed(() =>
        this.store.isOnlySelected(this.column().category.key)
    );
    private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

    constructor() {
        afterRenderEffect(() => {
            const active = this.view.active();
            const index = active ? this.column().rows.indexOf(active) : -1;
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
