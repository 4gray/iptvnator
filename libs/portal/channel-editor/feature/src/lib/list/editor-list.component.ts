import {
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
    CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import {
    afterNextRender,
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    Injector,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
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
import { EditorListHeadingComponent } from './editor-list-heading.component';

/** A category's heading, or one of its channels. */
interface ListEntry {
    readonly column: EditorColumn;
    readonly channel?: EditorChannel;
}

/** The same channels as the board, one foldable category under the other. */
@Component({
    selector: 'app-editor-list',
    imports: [
        CdkFixedSizeVirtualScroll,
        CdkVirtualForOf,
        CdkVirtualScrollViewport,
        EditorListHeadingComponent,
        EditorRowComponent,
    ],
    template: `
        <cdk-virtual-scroll-viewport
            class="editor-list app-scrollbar"
            role="presentation"
            tabindex="-1"
            data-test-id="channel-editor-list"
            [itemSize]="rowHeight"
            (scrolledIndexChange)="firstIndex.set($event)"
        >
            <ng-container
                *cdkVirtualFor="
                    let entry of entries();
                    trackBy: trackEntry;
                    let index = index
                "
            >
                @if (entry.channel; as channel) {
                    <app-editor-row [channel]="channel" />
                } @else {
                    <app-editor-list-heading
                        data-test-id="channel-editor-list-heading"
                        [class.editor-list__covered]="index === firstIndex()"
                        [column]="entry.column"
                        (foldToggled)="toggleFold(entry.column)"
                    />
                }
            </ng-container>
        </cdk-virtual-scroll-viewport>
        @if (pinned(); as column) {
            <app-editor-list-heading
                class="editor-list__pinned"
                data-test-id="channel-editor-list-pinned"
                [style.width.px]="contentWidth()"
                [column]="column"
                (foldToggled)="toggleFold(column)"
            />
        }
    `,
    styleUrl: './editor-list.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorListComponent {
    private readonly view = inject(ChannelEditorView);
    private readonly injector = inject(Injector);
    protected readonly rowHeight = EDITOR_ROW_HEIGHT;
    private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

    protected readonly entries = computed(() => {
        const entries: ListEntry[] = [];
        for (const column of this.view.columns()) {
            if (column.hidden || column.rows.length === 0) continue;
            entries.push({ column });
            for (const channel of this.view.rowsOf(column))
                entries.push({ column, channel });
        }
        return entries;
    });
    protected readonly firstIndex = signal(0);
    /** The category at the top stays named, however long it is. */
    protected readonly pinned = computed(() => {
        const entries = this.entries();
        const last = entries.length - 1;
        return entries[Math.min(this.firstIndex(), last)]?.column;
    });
    /** Leaves the scrollbar free. */
    protected readonly contentWidth = signal<number | null>(null);

    protected readonly trackEntry = (_: number, entry: ListEntry) =>
        entry.channel ?? entry.column.category.key;

    constructor() {
        afterRenderEffect(() => {
            // Only a new position scrolls: hiding a channel must not.
            const active = this.view.active();
            if (active) untracked(() => this.scrollTo(active));
        });
        afterRenderEffect(() => {
            this.entries();
            this.contentWidth.set(
                this.viewport().elementRef.nativeElement.clientWidth || null
            );
        });
    }

    /** Opens a category and scrolls to its heading. */
    reveal(category: string): void {
        this.view.setFolded([category], false);
        this.scrollToHeading(category);
    }

    /** Folds or opens every category and stays at the one on top. */
    toggleAllFolded(): void {
        const top = this.pinned();
        this.view.toggleAllFolded();
        if (top) this.scrollToHeading(top.category.key);
    }

    protected toggleFold(column: EditorColumn): void {
        const { key } = column.category;
        const fold = !this.view.isFolded(column);
        // Folded from far down, it would leave the reader somewhere else.
        const isOnTop = this.pinned()?.category.key === key;
        this.view.setFolded([key], fold);
        if (fold && isOnTop) this.scrollToHeading(key);
    }

    private scrollToHeading(category: string): void {
        const index = this.entries().findIndex(
            ({ column, channel }) =>
                !channel && column.category.key === category
        );
        if (index < 0) return;
        // Once the window has the length the fold gave it.
        afterNextRender(
            { write: () => this.viewport().scrollToIndex(index) },
            { injector: this.injector }
        );
    }

    private scrollTo(active: EditorChannel): void {
        const index = this.entries().findIndex(
            ({ channel }) => channel === active
        );
        if (index < 0) return;
        // The pinned heading covers the first row of the window.
        const target = scrollToReveal(
            this.viewport().measureScrollOffset() + EDITOR_ROW_HEIGHT,
            this.viewport().getViewportSize() - EDITOR_ROW_HEIGHT,
            index * EDITOR_ROW_HEIGHT,
            EDITOR_ROW_HEIGHT
        );
        if (target !== null)
            this.viewport().scrollToOffset(target - EDITOR_ROW_HEIGHT);
    }
}
