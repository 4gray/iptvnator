import {
    afterNextRender,
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    signal,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ChannelEditorView } from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';
import {
    boardWindow,
    COLUMN_WIDTH,
    columnOffset,
    scrollToReveal,
    SPINE_WIDTH,
} from './editor-board-window';
import { EditorColumnComponent } from './editor-column.component';

/** The categories side by side. */
@Component({
    selector: 'app-editor-board',
    imports: [EditorColumnComponent, MatIconModule, TranslatePipe],
    templateUrl: './editor-board.component.html',
    styleUrl: './editor-board.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorBoardComponent {
    private readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);
    private readonly scroller =
        viewChild.required<ElementRef<HTMLElement>>('scroller');
    private readonly scrollLeft = signal(0);
    private readonly viewportWidth = signal(0);

    /** A phone shows one column and the edge of the next. */
    private readonly columnWidth = computed(() => {
        const available = this.viewportWidth();
        return available > 0
            ? Math.min(COLUMN_WIDTH, Math.round(available * 0.86))
            : COLUMN_WIDTH;
    });
    private readonly columns = computed(() =>
        this.view
            .columns()
            .filter((column) =>
                column.hidden
                    ? this.view.showsHiddenCategories()
                    : column.rows.length > 0 || !this.view.isNarrowed()
            )
            .map((column) => ({
                column,
                width: column.hidden ? SPINE_WIDTH : this.columnWidth(),
            }))
    );
    private readonly widths = computed(() =>
        this.columns().map(({ width }) => width)
    );
    protected readonly range = computed(() =>
        boardWindow(this.widths(), this.scrollLeft(), this.viewportWidth())
    );
    protected readonly rendered = computed(() =>
        this.columns().slice(this.range().from, this.range().to)
    );

    constructor() {
        const destroyRef = inject(DestroyRef);
        afterNextRender(() => {
            const element = this.scroller().nativeElement;
            const observer = new ResizeObserver(() =>
                this.viewportWidth.set(element.clientWidth)
            );
            observer.observe(element);
            destroyRef.onDestroy(() => observer.disconnect());
        });
        afterRenderEffect(() => {
            const category = this.view.active()?.category;
            if (category !== undefined) this.reveal(category);
        });
    }

    /** Scrolls a category's column into view. */
    reveal(category: string): void {
        const index = this.columns().findIndex(
            ({ column }) => column.category.key === category
        );
        if (index < 0) return;
        const element = this.scroller().nativeElement;
        const target = scrollToReveal(
            element.scrollLeft,
            this.viewportWidth(),
            columnOffset(this.widths(), index),
            this.widths()[index]
        );
        if (target !== null) element.scrollLeft = target;
    }

    protected onScroll(): void {
        this.scrollLeft.set(this.scroller().nativeElement.scrollLeft);
    }

    /** A mouse wheel over the headers moves the board sideways. */
    protected onWheel(event: WheelEvent): void {
        const target = event.target as HTMLElement;
        if (
            Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
            target.closest('cdk-virtual-scroll-viewport')
        )
            return;
        event.preventDefault();
        this.scroller().nativeElement.scrollLeft += event.deltaY;
    }

    protected showCategory(key: string): void {
        this.store.setCategoriesHidden([key], false);
    }
}
