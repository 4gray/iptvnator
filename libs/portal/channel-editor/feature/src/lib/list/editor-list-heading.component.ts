import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EditorCategoryMenuComponent } from '../category-menu/editor-category-menu.component';
import {
    ChannelEditorView,
    type EditorColumn,
} from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';

/** A category of the list: folds its channels and has its menu. */
@Component({
    selector: 'app-editor-list-heading',
    imports: [EditorCategoryMenuComponent, MatIconModule, TranslatePipe],
    template: `
        <button
            type="button"
            class="editor-list-heading__fold"
            data-test-id="channel-editor-fold"
            [disabled]="view.isNarrowed()"
            [attr.aria-expanded]="!folded()"
            (click)="foldToggled.emit()"
        >
            <mat-icon
                class="editor-list-heading__chevron"
                [class.editor-list-heading__chevron--folded]="folded()"
                >expand_more</mat-icon
            >
            <span class="editor-list-heading__name">{{
                column().category.name
                    ? view.displayName(column().category.name)
                    : ('CHANNELS.UNGROUPED' | translate)
            }}</span>
            <span class="editor-list-heading__count">
                {{
                    'CHANNEL_VISIBILITY.VISIBLE_OF'
                        | translate
                            : {
                                  visible: column().visible,
                                  total: column().total,
                              }
                }}
                @if (onlySelected()) {
                    · {{ 'CHANNEL_VISIBILITY.NEW_CHANNELS_WAIT' | translate }}
                }
            </span>
        </button>
        <app-editor-category-menu [column]="column()" />
    `,
    styleUrl: './editor-list-heading.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { role: 'presentation' },
})
export class EditorListHeadingComponent {
    private readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly column = input.required<EditorColumn>();
    readonly foldToggled = output<void>();

    protected readonly folded = computed(() =>
        this.view.isFolded(this.column())
    );
    protected readonly onlySelected = computed(() =>
        this.store.isOnlySelected(this.column().category.key)
    );
}
