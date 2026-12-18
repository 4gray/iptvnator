import {
    ChangeDetectorRef,
    computed,
    DestroyRef,
    Directive,
    HostAttributeToken,
    inject,
    OnInit,
    signal,
} from '@angular/core';
import {
    FormGroupDirective,
    NgControl,
    NgForm,
    Validators,
} from '@angular/forms';
import { merge } from 'rxjs';

let nextId = 0;

/**
 * Marks the native `<input>` or `<textarea>` of an `app-field`. Angular's
 * own value accessors bind `formControlName`, `[formControl]` and `ngModel`
 * on the element, so the field needs no ControlValueAccessor.
 *
 * It does what `matInput` did for accessibility: an id for the label's
 * `for`, `aria-describedby` with the field's hint or error, `aria-invalid`
 * and `aria-required`. The error shows when Material's default
 * `ErrorStateMatcher` would show it: the control is invalid and touched, or
 * its form was submitted.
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
export class FieldControlDirective implements OnInit {
    private readonly ngControl = inject(NgControl, {
        self: true,
        optional: true,
    });
    private readonly form =
        inject(FormGroupDirective, { optional: true }) ??
        inject(NgForm, { optional: true });
    private readonly ownDescribedBy = inject(
        new HostAttributeToken('aria-describedby'),
        { optional: true }
    );
    private readonly requiredAttribute =
        inject(new HostAttributeToken('required'), { optional: true }) !== null;
    private readonly destroyRef = inject(DestroyRef);
    private readonly changeDetector = inject(ChangeDetectorRef);

    /** Bumped on every control or form event, so the computeds re-read it. */
    private readonly revision = signal(0);

    readonly id =
        inject(new HostAttributeToken('id'), { optional: true }) ??
        `app-field-control-${nextId++}`;

    /** The ids of the field's hint or error, set by the owning `app-field`. */
    readonly fieldDescribedBy = signal<string | null>(null);

    readonly describedBy = computed(
        () =>
            [this.ownDescribedBy, this.fieldDescribedBy()]
                .filter(Boolean)
                .join(' ') || null
    );

    readonly errorShown = computed(() => {
        this.revision();
        const control = this.ngControl?.control;
        return (
            !!control &&
            control.invalid &&
            (control.touched || !!this.form?.submitted)
        );
    });

    readonly required = computed(() => {
        this.revision();
        return (
            this.requiredAttribute ||
            !!this.ngControl?.control?.hasValidator(Validators.required)
        );
    });

    ngOnInit(): void {
        // `formControlName` resolves its control only after its own init.
        const control = this.ngControl?.control;
        if (!control) return;
        const subscription = merge(
            control.events,
            this.form?.ngSubmit ?? []
        ).subscribe(() => {
            this.revision.update((value) => value + 1);
            // As mat-form-field does on its control's state changes: an
            // OnPush host that reads the control in a getter refreshes too.
            this.changeDetector.markForCheck();
        });
        this.revision.update((value) => value + 1);
        this.destroyRef.onDestroy(() => subscription.unsubscribe());
    }
}
