import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    input,
    model,
    output,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { NameSortMode } from '@iptvnator/shared/interfaces';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '../menu-item-radio/menu-item-radio.directive';

interface SortOption {
    readonly mode: NameSortMode;
    readonly labelKey: string;
    readonly icon: string;
}

/**
 * The header of a category rail: title, search, sort, manage and fold
 * actions, then the search field (or the divider while it is closed).
 * Shared by the M3U groups rail and the Xtream/Stalker categories rail so
 * both offer the same controls in the same places.
 */
@Component({
    selector: 'app-category-rail-header',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        TranslatePipe,
    ],
    templateUrl: './category-rail-header.component.html',
    styleUrl: './category-rail-header.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryRailHeaderComponent {
    readonly heading = input.required<string>();
    /** Search and sort are rendered but disabled, e.g. while loading. */
    readonly actionsDisabled = input(false);
    readonly showSearch = input(true);
    readonly searchLabelKey = input('WORKSPACE.CONTEXT.SEARCH');
    readonly searchPlaceholderKey = input(
        'WORKSPACE.CONTEXT.SEARCH_CATEGORIES'
    );
    readonly searchOpen = model(false);
    readonly searchTerm = model('');

    readonly showSort = input(true);
    readonly sortMode = input<NameSortMode>('server');
    /** Label and icon of the source order ("server" or "playlist"). */
    readonly serverSortLabelKey = input('WORKSPACE.SORT_SERVER');
    readonly serverSortIcon = input('dns');
    readonly sortModeChange = output<NameSortMode>();

    readonly showManage = input(false);
    readonly manageDisabled = input(false);
    readonly manageLabelKey = input('WORKSPACE.CONTEXT.MANAGE_CATEGORIES');
    readonly manageTestId = input('category-rail-manage');
    readonly manageRequested = output<void>();

    readonly showHide = input(false);
    readonly hideLabelKey = input('LAYOUT.HIDE_CATEGORIES');
    readonly hideTestId = input('category-rail-hide');
    readonly hideRequested = output<void>();

    private readonly searchInput =
        viewChild<ElementRef<HTMLInputElement>>('searchInput');
    private readonly firstAction = viewChild('firstAction', {
        read: ElementRef<HTMLElement>,
    });
    private readonly hideButton = viewChild('hideButton', {
        read: ElementRef<HTMLElement>,
    });

    readonly sortOptions = computed<readonly SortOption[]>(() => [
        {
            mode: 'server',
            labelKey: this.serverSortLabelKey(),
            icon: this.serverSortIcon(),
        },
        {
            mode: 'name-asc',
            labelKey: 'WORKSPACE.SORT_NAME_ASC',
            icon: 'sort_by_alpha',
        },
        {
            mode: 'name-desc',
            labelKey: 'WORKSPACE.SORT_NAME_DESC',
            icon: 'arrow_downward',
        },
    ]);
    readonly currentSortOption = computed(
        () =>
            this.sortOptions().find(
                (option) => option.mode === this.sortMode()
            ) ?? this.sortOptions()[0]
    );

    constructor() {
        effect(() => {
            if (this.searchOpen()) {
                queueMicrotask(() => this.searchInput()?.nativeElement.focus());
            }
        });
    }

    toggleSearch(): void {
        if (this.searchOpen()) {
            this.closeSearch();
        } else {
            this.searchOpen.set(true);
        }
    }

    /**
     * `returnFocus` hands focus back to the search toggle when the field
     * that held it goes away (Escape, the ✕), so the rail keeps a visible
     * place for keyboard users.
     */
    closeSearch(returnFocus = false): void {
        this.searchTerm.set('');
        this.searchOpen.set(false);
        if (returnFocus) {
            queueMicrotask(() => this.firstAction()?.nativeElement.focus());
        }
    }

    /**
     * Escape closes only the field: the popover or drawer around the rail
     * also closes on Escape and must not see this press.
     */
    onSearchEscape(event: Event): void {
        event.stopPropagation();
        this.closeSearch(true);
    }

    /** The field's ✕: clears a typed term first, then closes the field. */
    clearOrCloseSearch(): void {
        if (!this.searchTerm()) {
            this.closeSearch(true);
            return;
        }
        this.searchTerm.set('');
        this.searchInput()?.nativeElement.focus();
    }

    /**
     * Where focus goes once the rail unfolds: the fold chevron when it is
     * offered, else the first header action while it is enabled.
     */
    focusTarget(): HTMLElement | null {
        const first = this.firstAction()?.nativeElement;
        return (
            this.hideButton()?.nativeElement ??
            (first && !first.hasAttribute('disabled') ? first : null)
        );
    }
}
