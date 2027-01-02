import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    input,
    output,
    signal,
    Signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import {
    PHONE_VIEWPORT_QUERY,
    viewportMediaQuery,
} from '@iptvnator/ui/breakpoints';

export interface SearchFilterMenuItem {
    readonly key: string;
    readonly labelKey: string;
    readonly checked: boolean;
}

export interface SearchFilterMenuChange {
    readonly key: string;
    readonly value: boolean;
}

/** Whether the window is phone wide; follows rotation and resizing. */
export function injectPhoneViewport(): Signal<boolean> {
    const query = viewportMediaQuery(PHONE_VIEWPORT_QUERY);
    const matches = signal(query?.matches ?? false);
    if (query) {
        const onChange = () => matches.set(query.matches);
        query.addEventListener('change', onChange);
        inject(DestroyRef).onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }
    return matches.asReadonly();
}

/**
 * The search filters of a phone: the content types behind one button that
 * names the choice, the rarely changed options behind an icon. The row of
 * checkboxes they replace took a third of the screen.
 */
@Component({
    selector: 'app-search-filter-menus',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule, MatIcon, MatMenuModule, TranslatePipe],
    templateUrl: './search-filter-menus.component.html',
    styleUrl: './search-filter-menus.component.scss',
})
export class SearchFilterMenusComponent {
    readonly types = input.required<readonly SearchFilterMenuItem[]>();
    readonly options = input.required<readonly SearchFilterMenuItem[]>();
    readonly typeChange = output<SearchFilterMenuChange>();
    readonly optionChange = output<SearchFilterMenuChange>();

    protected readonly checkedTypes = computed(() =>
        this.types().filter((type) => type.checked)
    );
    protected readonly allTypes = computed(
        () => this.checkedTypes().length === this.types().length
    );

    /** The last checked type stays: a search of nothing finds nothing. */
    protected isLastChecked(type: SearchFilterMenuItem): boolean {
        return type.checked && this.checkedTypes().length === 1;
    }

    protected toggle(
        item: SearchFilterMenuItem,
        target: 'type' | 'option'
    ): void {
        const change = { key: item.key, value: !item.checked };
        (target === 'type' ? this.typeChange : this.optionChange).emit(change);
    }
}
