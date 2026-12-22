import {
    AfterContentChecked,
    ChangeDetectorRef,
    computed,
    DestroyRef,
    Directive,
    HostAttributeToken,
    inject,
    input,
    signal,
} from '@angular/core';
import {
    AbstractControl,
    FormGroupDirective,
    NgControl,
    NgForm,
    Validators,
} from '@angular/forms';
import { ErrorStateMatcher } from '@angular/material/core';
import { merge, Subscription } from 'rxjs';

let nextId = 0;

/**
 * Marks the native `<input>` or `<textarea>` of an `app-field`. Angular's
 * own value accessors bind `formControlName`, `[formControl]` and `ngModel`
 * on the element, so the field needs no ControlValueAccessor.
 *
 * It does what `matInput` did for accessibility: an id for the label's
 * `for`, `aria-describedby` with the field's hint or error, `aria-invalid`
 * and `aria-required`. The error shows when the injected Material
 * `ErrorStateMatcher` says so, as in `mat-form-field`: by default an invalid
 * control that is touched or whose form was submitted, and a scoped policy
 * where a page provides one (Settings shows errors per field). Like
 * `matInput`, `[errorStateMatcher]` overrides it for one control, such as a
 * dialog whose error comes from a save rather than a validator.
 */
@Directive({
    selector: 'input[appFieldControl], textarea[appFieldControl]',
    exportAs: 'appFieldControl',
    host: {
        class: 'app-field__control',
        '[id]': 'id',
        '[attr.aria-describedby]': 'describedBy()',
        '[attr.aria-invalid]': 'errorShown()',
        '[attr.aria-required]': 'required() ? "true" : null',
    },
})
export class FieldControlDirective implements AfterContentChecked {
    private readonly ngControl = inject(NgControl, {
        self: true,
        optional: true,
    });
    private readonly form =
        inject(FormGroupDirective, { optional: true }) ??
        inject(NgForm, { optional: true });
    private readonly defaultErrorStateMatcher = inject(ErrorStateMatcher);
    private readonly ownDescribedBy = inject(
        new HostAttributeToken('aria-describedby'),
        { optional: true }
    );
    private readonly requiredAttribute =
        inject(new HostAttributeToken('required'), { optional: true }) !== null;
    private readonly destroyRef = inject(DestroyRef);
    private readonly changeDetector = inject(ChangeDetectorRef);

    private subscribedControl: AbstractControl | null = null;
    private subscription: Subscription | null = null;

    readonly id =
        inject(new HostAttributeToken('id'), { optional: true }) ??
        `app-field-control-${nextId++}`;

    /** Decides this control's error instead of the injected matcher. */
    readonly errorStateMatcher = input<ErrorStateMatcher | null>(null);

    /** The ids of the field's hint or error, set by the owning `app-field`. */
    readonly fieldDescribedBy = signal<string | null>(null);

    readonly describedBy = computed(
        () =>
            [this.ownDescribedBy, this.fieldDescribedBy()]
                .filter(Boolean)
                .join(' ') || null
    );

    /** Whether the error shows; recomputed on every check, as `matInput` does. */
    readonly errorShown = signal(false);
    readonly required = signal(this.requiredAttribute);

    constructor() {
        this.destroyRef.onDestroy(() => this.subscription?.unsubscribe());
    }

    /**
     * Like `matInput`, re-read the error state on every check, so a value
     * set with `emitEvent: false` or a replaced `[formControl]` shows at
     * once. After content, not in `ngDoCheck`: a replaced `[formControl]` is
     * bound by then, and the host bindings and `app-field` read the result
     * later in the same pass. Control and submit events mark an OnPush host
     * for check, so the check runs there too.
     */
    ngAfterContentChecked(): void {
        const control = this.ngControl?.control ?? null;
        if (control !== this.subscribedControl) this.listen(control);
        const matcher =
            this.errorStateMatcher() ?? this.defaultErrorStateMatcher;
        const error = matcher.isErrorState(control, this.form);
        if (error !== this.errorShown()) this.errorShown.set(error);
        const required =
            this.requiredAttribute ||
            !!control?.hasValidator(Validators.required);
        if (required !== this.required()) this.required.set(required);
    }

    private listen(control: AbstractControl | null): void {
        this.subscription?.unsubscribe();
        this.subscribedControl = control;
        this.subscription = control
            ? merge(control.events, this.form?.ngSubmit ?? []).subscribe(() =>
                  // As mat-form-field does on its control's state changes:
                  // an OnPush host that reads the control refreshes too.
                  this.changeDetector.markForCheck()
              )
            : null;
    }
}
