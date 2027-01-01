import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    inject,
    model,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import {
    DialogFooterDirective,
    DialogFooterStartDirective,
    DialogShellComponent,
} from '@iptvnator/ui/dialog';
import { StateViewComponent } from '@iptvnator/ui/state';
import { checkboxRange } from './checkbox-range';

export interface CategoryImportReview {
    sources: number;
    sections: number;
    linkedSections: number;
    verified: number;
    enabled: number;
    unavailable: number;
    unverifiedCurrent: number;
}

export interface CategoryEditorRow {
    readonly id: number | string;
    readonly providerId: number | string;
    readonly name: string;
    readonly selected: boolean;
    readonly lockedDraft: boolean;
    readonly censored?: boolean;
    readonly count?: number;
}

@Component({
    selector: 'app-category-editor',
    imports: [
        StateViewComponent,
        DialogFooterDirective,
        DialogFooterStartDirective,
        DialogShellComponent,
        MatButtonModule,
        MatCheckboxModule,
        MatIconModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './category-editor.component.html',
    styleUrl: './category-editor.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryEditorComponent<T extends CategoryEditorRow> {
    readonly categories = model.required<T[]>();
    readonly heading = input('XTREAM.CATEGORY_MANAGEMENT.TITLE');
    readonly subtitle = input.required<string>();
    readonly supportsVisibility = input(true);
    readonly showLocks = input(false);
    readonly showBulkLocks = input(false);
    readonly isLoading = input(false);
    readonly isSaving = input(false);
    readonly importExistingDefaults = input(false);
    readonly importReview = input<CategoryImportReview | null>(null);
    readonly importRequested = output<void>();
    /** The source whose channels the footer offers to edit one by one. */
    readonly editChannelsOf = input<string | null>(null);
    readonly saveRequested = output<void>();
    readonly cancelled = output<void>();

    private readonly router = inject(Router);
    readonly searchTerm = signal('');
    private lastToggled: T['id'] | null = null;

    readonly filteredCategories = computed(() => {
        const term = foldSearchText(this.searchTerm().trim());
        if (!term) return this.categories();
        return this.categories().filter((c) =>
            foldSearchText(c.name).includes(term)
        );
    });

    readonly selectedCount = computed(
        () => this.categories().filter((c) => c.selected).length
    );

    readonly totalCount = computed(() => this.categories().length);

    readonly filteredSelectedCount = computed(
        () => this.filteredCategories().filter((c) => c.selected).length
    );

    readonly allFilteredSelected = computed(
        () =>
            this.filteredCategories().length > 0 &&
            this.filteredSelectedCount() === this.filteredCategories().length
    );

    readonly lockedCount = computed(
        () =>
            this.categories().filter((category) => category.lockedDraft).length
    );
    readonly hasCensored = computed(() =>
        this.categories().some((category) => category.censored)
    );

    openChannelEditor(sourceId: string): void {
        this.cancelled.emit();
        void this.router.navigate(['/workspace/sources', sourceId, 'channels']);
    }

    clearSearch(): void {
        this.searchTerm.set('');
    }

    /** With Shift, every category since the last click takes the new state. */
    toggleCategory(category: T, event?: MouseEvent): void {
        const ids = new Set(
            checkboxRange(
                this.filteredCategories().map((c) => c.id),
                this.lastToggled,
                category.id,
                event?.shiftKey ?? false
            )
        );
        this.lastToggled = category.id;
        this.setSelection(ids, !category.selected);
    }

    toggleLock(category: T, event?: Event): void {
        event?.stopPropagation();
        this.categories.update((cats) =>
            cats.map((c) =>
                c.id === category.id ? { ...c, lockedDraft: !c.lockedDraft } : c
            )
        );
    }

    selectAll(): void {
        this.setFilteredSelection(true);
    }

    deselectAll(): void {
        this.setFilteredSelection(false);
    }

    private setFilteredSelection(selected: boolean): void {
        this.setSelection(
            new Set(this.filteredCategories().map((c) => c.id)),
            selected
        );
    }

    private setSelection(ids: ReadonlySet<T['id']>, selected: boolean): void {
        this.categories.update((cats) =>
            cats.map((c) => (ids.has(c.id) ? { ...c, selected } : c))
        );
    }

    lockCensored(): void {
        this.categories.update((rows) =>
            rows.map((row) =>
                row.censored ? { ...row, lockedDraft: true } : row
            )
        );
    }

    unlockAll(): void {
        this.categories.update((rows) =>
            rows.map((row) => ({ ...row, lockedDraft: false }))
        );
    }
}
