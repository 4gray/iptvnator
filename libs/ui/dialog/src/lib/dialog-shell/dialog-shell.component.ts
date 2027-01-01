import {
    ChangeDetectionStrategy,
    Component,
    computed,
    contentChild,
    input,
    signal,
    ViewEncapsulation,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    DialogFooterDirective,
    DialogFooterStartDirective,
} from './dialog-shell.directives';

export type DialogIconTone = 'default' | 'warn';
/**
 * How the body lays out its content. `block` is a normal flow; `column`
 * makes the body a flex column, so a child can take the height left under
 * the dialog's cap and own the scrolling (a picker whose search and bulk
 * actions stay put while its list scrolls).
 */
export type DialogBodyLayout = 'block' | 'column';
/**
 * The header and footer the shell draws.
 * - `standard`: the icon tile, the heading over its subtitle, and a footer
 *   only when actions are projected. Forms, confirmations, settings.
 * - `browse`: a full-height browsing dialog (a picker with a toolbar, a side
 *   list and a scrolling list): the heading alone on one line, an
 *   edge-to-edge body whose content owns its paddings, and a slim footer
 *   that always shows the subtitle as a quiet hint at its start.
 */
export type DialogVariant = 'standard' | 'browse';

/**
 * The UI kit's dialog shell: a header with an icon tile, the heading
 * (`mat-dialog-title`, so the container is named by it), a one-line subtitle
 * that says what the dialog is for, and a close button; the body; and a
 * footer that renders only when actions are projected into it.
 *
 * A `browse` dialog (see `DialogVariant`) moves the subtitle to the
 * footer's start and drops the icon tile.
 *
 * Slots: the body is the default content; an element with
 * `appDialogFooter` wraps the decision buttons, `appDialogFooterStart` the
 * content at the footer's start, `appDialogHeaderEnd` the content before the
 * close button. Conditional buttons go inside the wrapper: a control-flow
 * block at the top level of the content is projected into the body.
 *
 * The close button is the last element in the DOM and positioned into the
 * header, so Material's `first-tabbable` autofocus lands in the body and Tab
 * reaches the close button after the footer. It is named "Close dialog", so a
 * footer "Close" stays the only button of that name.
 */
@Component({
    selector: 'app-dialog-shell',
    imports: [MatButtonModule, MatDialogModule, MatIconModule, TranslatePipe],
    templateUrl: './dialog-shell.component.html',
    styleUrl: './dialog-shell.component.scss',
    // The footer buttons and the header-end content are projected from the
    // dialog's own template; the rules below reach them through the
    // `app-dialog__*` classes.
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    // A footer-less dialog keeps its body as the scroll owner in a short
    // window (see the stylesheet): its header close is its only in-dialog
    // dismissal and must stay in place.
    host: {
        '[class.app-dialog--footerless]': '!hasFooter()',
        '[class.app-dialog--browse]': "variant() === 'browse'",
    },
})
export class DialogShellComponent {
    /** The translated heading; it names the dialog for assistive tech. */
    readonly heading = input.required<string>();
    /**
     * One short phrase under the heading that says what the dialog is for,
     * or the data that explains it best (a source name, a version). Every
     * dialog has one, so the heading block always has two lines to centre
     * against the icon tile; `dialog-subtitle-guard.spec.ts` covers the
     * dialogs outside the shell too.
     */
    readonly subtitle = input.required<string>();
    readonly variant = input<DialogVariant>('standard');
    /**
     * A Material icon name for the 40px tile before the heading. A `browse`
     * dialog has no tile.
     */
    readonly icon = input<string>();
    readonly iconTone = input<DialogIconTone>('default');
    /**
     * A picture for the icon tile (a channel logo). The tile keeps its size
     * and place; `icon` shows while there is no picture or it fails to load.
     */
    readonly iconImage = input<string | null>();
    private readonly failedIconImage = signal<string | null>(null);
    protected readonly tileImage = computed(() => {
        const image = this.iconImage();
        return image && image !== this.failedIconImage() ? image : null;
    });
    /**
     * The header close button. It closes with no result, as Escape and the
     * backdrop do, so a caller that reads the result sees a cancel. A dialog
     * that must not be dismissed while it works (a save or a deletion in
     * flight) hides it meanwhile, since `mat-dialog-close` ignores
     * `disableClose`.
     */
    readonly showClose = input(true);
    readonly bodyLayout = input<DialogBodyLayout>('block');
    /** Read-only, scrolling content needs a keyboard stop of its own. */
    readonly bodyFocusable = input(false);

    private readonly footer = contentChild(DialogFooterDirective);
    private readonly footerStart = contentChild(DialogFooterStartDirective);

    protected onIconImageError(image: string): void {
        this.failedIconImage.set(image);
    }

    protected readonly hasFooter = computed(
        () =>
            this.variant() === 'browse' ||
            this.footer() !== undefined ||
            this.footerStart() !== undefined
    );
}
