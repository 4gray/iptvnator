import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
    input,
    output,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ChannelEditorView,
    type EditorFilter,
} from '../state/channel-editor-view';
import { QUICK_SELECTIONS } from '../state/channel-name-traits';

/** Search, filter and layout of the editor. */
@Component({
    selector: 'app-editor-toolbar',
    imports: [
        MatButtonModule,
        MatButtonToggleModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './editor-toolbar.component.html',
    styleUrl: './editor-toolbar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorToolbarComponent {
    protected readonly view = inject(ChannelEditorView);
    private readonly searchInput =
        viewChild.required<ElementRef<HTMLInputElement>>('searchInput');

    readonly categoriesOpen = input.required<boolean>();
    readonly detailsOpen = input.required<boolean>();
    readonly categoriesToggled = output<void>();
    readonly detailsToggled = output<void>();
    readonly foldAllToggled = output<void>();
    /** Leaves the search field for the channels it found. */
    readonly searchLeft = output<void>();

    protected readonly filters = computed(() => {
        const counts = this.view.counts();
        const filters: { id: EditorFilter; labelKey: string; count: number }[] =
            [
                {
                    id: 'all',
                    labelKey: 'WORKSPACE.SOURCES.ALL',
                    count: counts.all,
                },
                {
                    id: 'visible',
                    labelKey: 'CHANNEL_VISIBILITY.FILTER_VISIBLE',
                    count: counts.visible,
                },
                {
                    id: 'hidden',
                    labelKey: 'CHANNEL_VISIBILITY.FILTER_HIDDEN',
                    count: counts.hidden,
                },
            ];
        // Offered while there is something new, or it is what is on screen.
        return counts.new > 0 || this.view.filter() === 'new'
            ? [
                  ...filters,
                  {
                      id: 'new' as const,
                      labelKey: 'CHANNEL_VISIBILITY.FILTER_NEW',
                      count: counts.new,
                  },
              ]
            : filters;
    });
    protected readonly quickSelections = computed(() =>
        QUICK_SELECTIONS.map((quick) => ({
            quick,
            count: this.view.countOf(quick),
        })).filter(({ count }) => count > 0)
    );

    protected readonly foldAllKey = computed(() =>
        this.view.allFolded()
            ? 'CHANNEL_VISIBILITY.EXPAND_ALL'
            : 'CHANNEL_VISIBILITY.COLLAPSE_ALL'
    );

    focusSearch(): void {
        this.searchInput().nativeElement.focus();
        this.searchInput().nativeElement.select();
    }

    protected onEscape(event: Event): void {
        event.stopPropagation();
        if (this.view.query()) this.view.search('');
        else this.searchLeft.emit();
    }

    protected clearSearch(): void {
        this.view.search('');
        this.searchInput().nativeElement.focus();
    }
}
