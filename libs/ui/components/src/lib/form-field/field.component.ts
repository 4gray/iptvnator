import {
    booleanAttribute,
    ChangeDetectionStrategy,
    Component,
    computed,
    contentChild,
    effect,
    ElementRef,
    inject,
    input,
    ViewEncapsulation,
} from '@angular/core';
import { FieldControlDirective } from './field-control.directive';

let nextId = 0;

/**
 * The UI kit's compact form field: a label above, a projected
 * native `<input appFieldControl>` or `<textarea appFieldControl>`, and one
 * line under it for the hint or, once the control shows its error, the error.
 *
 * Slots: the control is the default content; an element with
 * `appFieldPrefix` or `appFieldSuffix` sits inside the box before or after
 * it (a password toggle, a clear or browse button).
 *
 * A `mat-select` can stand in for the native control: project its
 * `mat-form-field` and bind `[aria-labelledby]="field.labelId"` on the select
 * (`#field` on this component). The field restyles the select to its box and
 * a click on the label focuses it.
 *
 * Styles are not encapsulated (BEM `app-field__*`) because the control is
 * projected from the consumer's template.
 */
@Component({
    selector: 'app-field',
    exportAs: 'appField',
    templateUrl: './field.component.html',
    styleUrl: './field.component.scss',
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'app-field',
        '[class.app-field--invalid]': 'errorShown()',
    },
})
export class FieldComponent {
    readonly label = input.required<string>();
    /**
     * Keeps the label for assistive technology but hides it, where the
     * control's row already shows the same text (a Settings row title).
     */
    readonly labelHidden = input(false, { transform: booleanAttribute });
    readonly hint = input<string | null | undefined>();
    /** Shown instead of the hint while the control shows its error. */
    readonly error = input<string | null | undefined>();
    /** `data-test-id` of the error message, for E2E specs that read it. */
    readonly errorTestId = input<string | null>(null);

    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    protected readonly control = contentChild(FieldControlDirective);

    private readonly baseId = `app-field-${nextId++}`;
    readonly labelId = `${this.baseId}-label`;
    protected readonly hintId = `${this.baseId}-hint`;
    protected readonly errorId = `${this.baseId}-error`;

    protected readonly errorShown = computed(
        () => !!this.control()?.errorShown()
    );
    protected readonly message = computed(() => {
        const error = this.error();
        if (this.errorShown() && error)
            return { id: this.errorId, text: error, isError: true };
        const hint = this.hint();
        return hint ? { id: this.hintId, text: hint, isError: false } : null;
    });

    constructor() {
        effect(() => {
            this.control()?.fieldDescribedBy.set(this.message()?.id ?? null);
        });
    }

    /** A `<label for>` cannot point at a `mat-select`; focus it instead. */
    protected focusProjectedSelect(): void {
        if (this.control()) return;
        this.host.nativeElement
            .querySelector<HTMLElement>('.mat-mdc-select')
            ?.focus();
    }
}
