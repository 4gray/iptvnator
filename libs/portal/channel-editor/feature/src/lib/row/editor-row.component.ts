import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    linkedSignal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { EditorChannel } from '../catalog/channel-editor-catalog.model';
import { ChannelEditorView } from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';

/** Row height in the board and the list; both windows are measured in it. */
export const EDITOR_ROW_HEIGHT = 44;

/** The listbox names the active row to assistive technology by this id. */
export const ACTIVE_ROW_ID = 'channel-editor-active-row';

/**
 * One channel in the editor. Not the shared channel row: this one is picked,
 * not played, and carries no guide, favorite or playback state.
 *
 * The keyboard works on the listbox around the rows (H hides, Space picks),
 * so the two buttons in here are pointer shortcuts and stay out of the tab
 * order and the accessibility tree.
 */
@Component({
    selector: 'app-editor-row',
    imports: [MatIconModule, TranslatePipe],
    templateUrl: './editor-row.component.html',
    styleUrl: './editor-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        role: 'option',
        '[attr.id]': 'rowId()',
        '[attr.aria-selected]': 'selected()',
        '[class.editor-row--selected]': 'selected()',
        '[class.editor-row--active]': 'active()',
        '[class.editor-row--hidden]': 'hidden()',
        'data-test-id': 'channel-editor-row',
        '(click)': 'onClick($event)',
    },
})
export class EditorRowComponent {
    protected readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly channel = input.required<EditorChannel>();

    protected readonly hidden = computed(() =>
        this.store.isHidden()(this.channel())
    );
    protected readonly selected = computed(() =>
        this.view.selection().has(this.channel().key)
    );
    protected readonly active = computed(
        () => this.view.active() === this.channel()
    );
    protected readonly rowId = computed(() =>
        this.active() ? ACTIVE_ROW_ID : null
    );
    /** Rows are recycled while scrolling, so a failure belongs to its logo. */
    protected readonly logo = linkedSignal(() => this.channel().logo);

    protected onClick(event: MouseEvent): void {
        this.view.pick(
            this.channel(),
            event.shiftKey
                ? 'range'
                : event.metaKey || event.ctrlKey
                  ? 'toggle'
                  : 'only'
        );
    }

    protected onLogoClick(event: MouseEvent): void {
        event.stopPropagation();
        this.view.pick(this.channel(), event.shiftKey ? 'add-range' : 'toggle');
    }

    protected onVisibilityClick(event: MouseEvent): void {
        event.stopPropagation();
        this.store.setHidden([this.channel()], !this.hidden());
    }
}
