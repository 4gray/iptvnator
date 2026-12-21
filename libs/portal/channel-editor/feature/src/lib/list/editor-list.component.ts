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
    viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { scrollToReveal } from '../board/editor-board-window';
import type { EditorChannel } from '../catalog/channel-editor-catalog.model';
import {
    EDITOR_ROW_HEIGHT,
    EditorRowComponent,
} from '../row/editor-row.component';
import {
    ChannelEditorView,
    type EditorColumn,
} from '../state/channel-editor-view';

type ListEntry =
    | { readonly heading: EditorColumn; readonly channel?: undefined }
    | { readonly heading?: undefined; readonly channel: EditorChannel };

/** The same channels as the board, one category under the other. */
@Component({
    selector: 'app-editor-list',
    imports: [
        CdkFixedSizeVirtualScroll,
        CdkVirtualForOf,
        CdkVirtualScrollViewport,
        EditorRowComponent,
        TranslatePipe,
    ],
    template: `
        <cdk-virtual-scroll-viewport
            class="editor-list app-scrollbar"
            role="presentation"
            tabindex="-1"
            data-test-id="channel-editor-list"
            [itemSize]="rowHeight"
        >
            <ng-container *cdkVirtualFor="let entry of entries()">
                @if (entry.channel; as channel) {
                    <app-editor-row [channel]="channel" />
                } @else if (entry.heading; as column) {
                    <div class="editor-list__heading" role="presentation">
                        <span class="editor-list__name">{{
                            column.category.name
                                ? view.displayName(column.category.name)
                                : ('CHANNELS.UNGROUPED' | translate)
                        }}</span>
                        <span class="editor-list__count">{{
                            'CHANNEL_VISIBILITY.VISIBLE_OF'
                                | translate
                                    : {
                                          visible: column.visible,
                                          total: column.total,
                                      }
                        }}</span>
                    </div>
                }
            </ng-container>
        </cdk-virtual-scroll-viewport>
    `,
    styleUrl: './editor-list.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorListComponent {
    protected readonly view = inject(ChannelEditorView);
    protected readonly rowHeight = EDITOR_ROW_HEIGHT;
    private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

    protected readonly entries = computed(() => {
        const entries: ListEntry[] = [];
        for (const column of this.view.columns()) {
            if (column.hidden || column.rows.length === 0) continue;
            entries.push({ heading: column });
            for (const channel of column.rows) entries.push({ channel });
        }
        return entries;
    });

    constructor() {
        afterRenderEffect(() => {
            const active = this.view.active();
            if (active) this.scrollTo((entry) => entry.channel === active);
        });
    }

    /** Scrolls to a category's heading. */
    reveal(category: string): void {
        const index = this.entries().findIndex(
            (entry) => entry.heading?.category.key === category
        );
        if (index >= 0) this.viewport().scrollToIndex(index);
    }

    private scrollTo(matches: (entry: ListEntry) => boolean): void {
        const index = this.entries().findIndex((entry) => matches(entry));
        if (index < 0) return;
        const target = scrollToReveal(
            this.viewport().measureScrollOffset(),
            this.viewport().getViewportSize(),
            index * EDITOR_ROW_HEIGHT,
            EDITOR_ROW_HEIGHT
        );
        if (target !== null) this.viewport().scrollToOffset(target);
    }
}
