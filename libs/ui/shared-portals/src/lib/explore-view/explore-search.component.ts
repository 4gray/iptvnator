import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import type { ExploreNode } from '@iptvnator/services';

/** Typing pause before a search is asked for. */
const SEARCH_DEBOUNCE_MS = 280;
export const EXPLORE_SEARCH_MIN_LENGTH = 2;

/**
 * Explore's search box: any movie, series or person on TMDB becomes the
 * map's centre. A combobox: arrows move through the results, Enter picks,
 * Escape closes. The host runs the search; this only asks and shows.
 */
@Component({
    selector: 'app-explore-search',
    imports: [MatIconModule, MatProgressSpinnerModule, TranslatePipe],
    templateUrl: './explore-search.component.html',
    styleUrl: './explore-search.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '(document:keydown)': 'onDocumentKey($event)' },
})
export class ExploreSearchComponent {
    readonly results = input<readonly ExploreNode[]>([]);
    readonly searching = input(false);

    /** The debounced query; empty when the box is cleared or too short. */
    readonly queryChanged = output<string>();
    readonly picked = output<ExploreNode>();

    private readonly field =
        viewChild.required<ElementRef<HTMLInputElement>>('field');
    readonly query = signal('');
    readonly open = signal(false);
    readonly active = signal(0);
    private timer: ReturnType<typeof setTimeout> | null = null;
    private static nextId = 0;
    readonly listId = `explore-search-${ExploreSearchComponent.nextId++}`;

    readonly longEnough = computed(
        () => this.query().trim().length >= EXPLORE_SEARCH_MIN_LENGTH
    );
    readonly showPopup = computed(() => this.open() && this.longEnough());

    constructor() {
        inject(DestroyRef).onDestroy(() => this.cancelTimer());
    }

    onInput(value: string): void {
        this.query.set(value);
        this.open.set(true);
        this.active.set(0);
        this.cancelTimer();
        const term = value.trim();
        if (term.length < EXPLORE_SEARCH_MIN_LENGTH) {
            this.queryChanged.emit('');
            return;
        }
        this.timer = setTimeout(
            () => this.queryChanged.emit(term),
            SEARCH_DEBOUNCE_MS
        );
    }

    onKey(event: KeyboardEvent): void {
        const count = this.results().length;
        if (event.key === 'Escape') {
            if (this.open()) {
                event.stopPropagation();
                this.open.set(false);
            }
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            this.open.set(true);
            if (!count) return;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            this.active.update((index) => (index + step + count) % count);
            return;
        }
        if (event.key === 'Enter' && this.showPopup() && count) {
            event.preventDefault();
            this.pick(this.results()[Math.min(this.active(), count - 1)]);
        }
    }

    /** "/" focuses the search from anywhere outside a text field. */
    onDocumentKey(event: KeyboardEvent): void {
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey)
            return;
        const target = event.target as HTMLElement | null;
        if (
            target?.isContentEditable ||
            ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
        )
            return;
        event.preventDefault();
        this.field().nativeElement.focus();
    }

    pick(node: ExploreNode): void {
        this.cancelTimer();
        this.query.set('');
        this.open.set(false);
        this.queryChanged.emit('');
        this.picked.emit(node);
    }

    clear(): void {
        this.onInput('');
        this.field().nativeElement.focus();
    }

    /** Lets a click on a result land before the popup closes. */
    onBlur(): void {
        setTimeout(() => this.open.set(false), 150);
    }

    kindKey(node: ExploreNode): string {
        return `EXPLORE.KIND.${node.kind.toUpperCase()}`;
    }

    private cancelTimer(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
    }
}
