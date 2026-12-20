import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    HostListener,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import type { ExploreNode } from '@iptvnator/shared/tmdb-runtime';

/** Keystrokes settle this long before a query goes out. */
export const EXPLORE_SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

/**
 * Explore's "jump to" box: a combobox over TMDB titles and people. Pure
 * view: it reports the settled query and the picked node, the route
 * searches. Arrow keys move through the results, Enter picks, Escape
 * closes.
 */
@Component({
    selector: 'app-explore-search',
    imports: [MatIconModule, MatProgressSpinnerModule, TranslatePipe],
    templateUrl: './explore-search.component.html',
    styleUrl: './explore-search.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExploreSearchComponent {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private static nextId = 0;
    readonly listId = `explore-search-${ExploreSearchComponent.nextId++}`;

    readonly results = input<readonly ExploreNode[]>([]);
    readonly searching = input(false);

    readonly queryChanged = output<string>();
    readonly picked = output<ExploreNode>();

    private readonly field =
        viewChild.required<ElementRef<HTMLInputElement>>('field');
    readonly query = signal('');
    readonly open = signal(false);
    readonly active = signal(0);
    private timer: ReturnType<typeof setTimeout> | undefined;

    readonly canSearch = computed(
        () => this.query().trim().length >= MIN_QUERY_LENGTH
    );
    readonly showList = computed(() => this.open() && this.canSearch());
    readonly activeId = computed(() =>
        this.showList() && this.results()[this.active()]
            ? `${this.listId}-${this.active()}`
            : null
    );

    constructor() {
        // New results start at the top.
        effect(() => {
            this.results();
            this.active.set(0);
        });
        inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    }

    onInput(value: string): void {
        this.query.set(value);
        this.open.set(true);
        clearTimeout(this.timer);
        this.timer = setTimeout(
            () => this.queryChanged.emit(value.trim()),
            EXPLORE_SEARCH_DEBOUNCE_MS
        );
    }

    onKeydown(event: KeyboardEvent): void {
        const count = this.results().length;
        if (event.key === 'Escape') {
            if (!this.open()) return;
            // Closing the list is this key's whole job here.
            event.stopPropagation();
            this.open.set(false);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            this.open.set(true);
            if (count === 0) return;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            this.active.update((index) => (index + step + count) % count);
        } else if (event.key === 'Enter' && this.showList()) {
            const node = this.results()[this.active()];
            if (node) {
                event.preventDefault();
                this.pick(node);
            }
        }
    }

    pick(node: ExploreNode): void {
        clearTimeout(this.timer);
        this.query.set('');
        this.open.set(false);
        this.field().nativeElement.value = '';
        this.queryChanged.emit('');
        this.picked.emit(node);
    }

    kindKey(node: ExploreNode): string {
        return `EXPLORE.KIND.${node.kind.toUpperCase()}`;
    }

    @HostListener('document:pointerdown', ['$event'])
    onDocumentPointerDown(event: Event): void {
        if (!this.host.nativeElement.contains(event.target as Node))
            this.open.set(false);
    }
}
