import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    inject,
    input,
    output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    CatalogGenreFacet,
    CatalogGenreKey,
    catalogGenreLabelKey,
} from '@iptvnator/portal/shared/util';

/**
 * Horizontal genre bar above a movie or series grid (#2560): "All" and each
 * genre of the current list with its item count, always visible so a TV
 * remote shows it without hover. Left/Right move focus along the bar.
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
    readonly selectedChange = output<CatalogGenreKey | null>();

    protected readonly labelKey = catalogGenreLabelKey;
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

    protected select(genre: CatalogGenreKey | null): void {
        // Choosing the selected genre again shows every item
        this.selectedChange.emit(genre === this.selected() ? null : genre);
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
