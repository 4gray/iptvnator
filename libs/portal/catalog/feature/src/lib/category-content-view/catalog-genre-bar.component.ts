import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
    input,
    output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    CatalogGenreFacet,
    CatalogGenreKey,
    CatalogGenreLookup,
    catalogGenreLabelKey,
} from '@iptvnator/portal/shared/util';

/**
 * Horizontal genre bar above a movie or series grid (#2560): "All" and each
 * genre of the current list with its item count, always visible so a TV
 * remote shows it without hover. Left/Right move focus along the bar, and a
 * mouse wheel over a bar wider than its window scrolls it sideways.
 */
@Component({
    selector: 'app-catalog-genre-bar',
    templateUrl: './catalog-genre-bar.component.html',
    styleUrl: './catalog-genre-bar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslatePipe],
})
export class CatalogGenreBarComponent {
    readonly facets = input.required<readonly CatalogGenreFacet[]>();
    readonly selected = input<CatalogGenreKey | null>(null);
    /** Genres that are still missing and how their lookup goes. */
    readonly lookup = input<CatalogGenreLookup | null>(null);
    readonly selectedChange = output<CatalogGenreKey | null>();
    readonly lookupStart = output<void>();
    readonly lookupStop = output<void>();

    /** One genre is no choice; a selected genre stays visible to clear it. */
    protected readonly hasChips = computed(
        () => this.facets().length > 1 || this.selected() !== null
    );

    protected readonly labelKey = catalogGenreLabelKey;
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

    protected select(genre: CatalogGenreKey | null): void {
        // Choosing the selected genre again shows every item
        this.selectedChange.emit(genre === this.selected() ? null : genre);
    }

    protected onWheel(event: WheelEvent): void {
        const bar = event.currentTarget as HTMLElement;
        // A trackpad already scrolls sideways; at either end the page scrolls.
        if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) {
            return;
        }
        const before = bar.scrollLeft;
        bar.scrollLeft += event.deltaY;
        if (bar.scrollLeft !== before) event.preventDefault();
    }

    protected onKeydown(event: KeyboardEvent): void {
        const step =
            event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        const chips = Array.from(
            this.host.nativeElement.querySelectorAll<HTMLButtonElement>(
                '.genre-chip'
            )
        );
        const index = chips.indexOf(event.target as HTMLButtonElement);
        const next = chips[index + step];
        if (index < 0 || !next) return;
        event.preventDefault();
        next.focus();
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
}
