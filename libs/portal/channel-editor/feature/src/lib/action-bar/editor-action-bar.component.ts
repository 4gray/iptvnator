import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ChannelEditorView } from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';

/**
 * The strip under the channels: what can be done with the selection, else
 * with the search result, and the last change with its Undo. With none of
 * them it takes no room, but stays in the page for the change announcement.
 */
@Component({
    selector: 'app-editor-action-bar',
    imports: [MatButtonModule, MatIconModule, TranslatePipe],
    templateUrl: './editor-action-bar.component.html',
    styleUrl: './editor-action-bar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.editor-action-bar--idle]':
            '!hasActions() && !store.lastChange()',
    },
})
export class EditorActionBarComponent {
    protected readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly addToFolder = output<void>();
    readonly undone = output<void>();

    protected readonly hasActions = computed(
        () => this.view.selection().size > 0 || this.view.isNarrowed()
    );
    protected readonly found = computed(() => this.view.shown().length);
    /** A result that is hidden already can only be shown again. */
    protected readonly canHideFound = computed(() =>
        this.view.shown().some((channel) => !this.store.isHidden()(channel))
    );
    protected readonly isRuleSaved = computed(() => {
        const pattern = this.view.query().trim();
        return this.store.rules().some((rule) => rule.pattern === pattern);
    });

    /** The button can go with the last change, so the focus moves on. */
    protected undo(): void {
        this.store.undo();
        this.undone.emit();
    }

    protected setHidden(hidden: boolean): void {
        this.store.setHidden(this.view.selected(), hidden);
    }

    protected keepOnly(): void {
        this.store.keepOnly(this.view.selected());
        this.view.clearSelection();
    }
}
