import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ChannelEditorView,
    type EditorFilter,
} from '../state/channel-editor-view';
import type { QuickSelection } from '../state/channel-name-traits';

export interface EditorToolbarFilter {
    readonly id: EditorFilter;
    readonly labelKey: string;
    readonly count: number;
}

export interface EditorToolbarQuickSelection {
    readonly quick: QuickSelection;
    readonly count: number;
}

/**
 * The toolbar of a phone: the filter behind one button that names the
 * choice, everything else behind a menu whose rows are labelled. The rows of
 * icons they replace told a finger nothing, since a tooltip needs a pointer.
 */
@Component({
    selector: 'app-editor-toolbar-menus',
    imports: [
        MatButtonModule,
        MatDividerModule,
        MatIconModule,
        MatMenuModule,
        TranslatePipe,
    ],
    templateUrl: './editor-toolbar-menus.component.html',
    styleUrl: './editor-toolbar-menus.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorToolbarMenusComponent {
    protected readonly view = inject(ChannelEditorView);

    readonly filters = input.required<readonly EditorToolbarFilter[]>();
    readonly quickSelections =
        input.required<readonly EditorToolbarQuickSelection[]>();
    readonly foldAllKey = input.required<string>();
    readonly categoriesOpen = input.required<boolean>();
    readonly detailsOpen = input.required<boolean>();
    readonly categoriesToggled = output<void>();
    readonly detailsToggled = output<void>();
    readonly foldAllToggled = output<void>();

    protected readonly activeFilter = computed(
        () =>
            this.filters().find(({ id }) => id === this.view.filter()) ??
            this.filters()[0]
    );
}
