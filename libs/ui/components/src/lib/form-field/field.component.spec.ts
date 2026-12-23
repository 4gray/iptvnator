import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    FormControl,
    FormGroup,
    FormsModule,
    ReactiveFormsModule,
    Validators,
} from '@angular/forms';
import { ErrorStateMatcher } from '@angular/material/core';
import { FieldControlDirective } from './field-control.directive';
import { FieldComponent } from './field.component';

@Component({
    imports: [FieldComponent, FieldControlDirective, ReactiveFormsModule],
    template: `
        <form [formGroup]="form" (ngSubmit)="submitted = true">
            <app-field
                label="Server URL"
                hint="Address with port"
                error="Enter a valid address"
            >
                <input
                    appFieldControl
                    id="serverUrl"
                    formControlName="url"
                    aria-describedby="external-note"
                />
            </app-field>
            <app-field label="Notes">
                <textarea appFieldControl formControlName="notes"></textarea>
            </app-field>
            <button type="submit">Save</button>
        </form>
    `,
})
class ReactiveHost {
    submitted = false;
    readonly form = new FormGroup({
        url: new FormControl('', [
            Validators.required,
            Validators.pattern(/^https?:\/\//),
        ]),
        notes: new FormControl({ value: 'kept', disabled: true }),
    });
}

@Component({
    imports: [FieldComponent, FieldControlDirective, FormsModule],
    template: `
        <app-field label="Token" hint="Optional">
            <input
                appFieldControl
                type="password"
                [(ngModel)]="token"
                [readOnly]="busy"
            />
            <button type="button" appFieldSuffix>Show</button>
        </app-field>
    `,
})
class NgModelHost {
    token = '';
    busy = false;
}

@Component({
    imports: [FieldComponent, FieldControlDirective],
    template: `
        <app-field label="Search">
            <input appFieldControl id="plain" />
        </app-field>
        <app-field label="Audio track">
            <div class="mat-mdc-select" tabindex="0"></div>
        </app-field>
    `,
})
class UnboundHost {}

@Component({
    imports: [FieldComponent, FieldControlDirective, ReactiveFormsModule],
    template: `
        <app-field label="Address" error="Enter an address">
            <input appFieldControl [formControl]="control()" />
        </app-field>
    `,
})
class BoundControlHost {
    readonly control = signal(new FormControl('', Validators.required));
}

@Component({
    imports: [FieldComponent, FieldControlDirective, FormsModule],
    template: `
        <app-field label="Row title" labelHidden>
            <input appFieldControl [(ngModel)]="value" />
        </app-field>
    `,
})
class HiddenLabelHost {
    value = '';
}

@Component({
    imports: [FieldComponent, FieldControlDirective, FormsModule],
    template: `
        <app-field label="PIN" hint="4 to 8 digits" [error]="message()">
            <input
                appFieldControl
                required
                name="pin"
                [errorStateMatcher]="matcher"
                [(ngModel)]="pin"
            />
        </app-field>
    `,
})
class ControlMatcherHost {
    pin = '';
    readonly message = signal<string | null>(null);
    readonly matcher: ErrorStateMatcher = {
        isErrorState: () => this.message() !== null,
    };
}

function setup<T>(host: new () => T) {
    const fixture = TestBed.createComponent(host);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, root };
}

describe('FieldComponent', () => {
    it('hides a row-titled label visually but keeps it as the name', () => {
        const { root } = setup(HiddenLabelHost);
        const label = root.querySelector('label') as HTMLLabelElement;
        const input = root.querySelector('input') as HTMLInputElement;

        expect(label.classList).toContain('app-field__label--hidden');
        expect(label.getAttribute('for')).toBe(input.id);
        expect(label.textContent?.trim()).toBe('Row title');
    });

    it('links the label to the native control and marks it required', () => {
        const { root } = setup(ReactiveHost);
        const [label] = Array.from(root.querySelectorAll('label'));
        const input = root.querySelector('input') as HTMLInputElement;

        expect(label.getAttribute('for')).toBe('serverUrl');
        expect(input.id).toBe('serverUrl');
        // The asterisk is CSS-only: exact label lookups keep matching.
        expect(label.textContent?.trim()).toBe('Server URL');
        expect(
            label
                .querySelector('.app-field__required')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
        expect(input.getAttribute('aria-required')).toBe('true');
    });

    it('generates an id when the control has none', () => {
        const { root } = setup(ReactiveHost);
        const textarea = root.querySelector('textarea') as HTMLTextAreaElement;
        const label = root.querySelectorAll('label')[1];

        expect(textarea.id).toMatch(/^app-field-control-\d+$/);
        expect(label.getAttribute('for')).toBe(textarea.id);
        expect(label.querySelector('.app-field__required')).toBeNull();
    });

    it('describes the control by its hint, after its own description', () => {
        const { root } = setup(ReactiveHost);
        const input = root.querySelector('input') as HTMLInputElement;
        const hint = root.querySelector('.app-field__hint') as HTMLElement;

        expect(hint.textContent?.trim()).toBe('Address with port');
        expect(input.getAttribute('aria-describedby')).toBe(
            `external-note ${hint.id}`
        );
        expect(input.getAttribute('aria-invalid')).toBe('false');
    });

    it('keeps the error hidden until the control is touched', () => {
        const { fixture, root } = setup(ReactiveHost);
        const input = root.querySelector('input') as HTMLInputElement;

        input.value = 'not a url';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        expect(root.querySelector('.app-field__error')).toBeNull();

        input.dispatchEvent(new Event('blur'));
        fixture.detectChanges();

        const error = root.querySelector('.app-field__error') as HTMLElement;
        expect(error.textContent?.trim()).toBe('Enter a valid address');
        expect(root.querySelector('.app-field__hint')).toBeNull();
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(input.getAttribute('aria-describedby')).toBe(
            `external-note ${error.id}`
        );
        expect(
            root
                .querySelector('app-field')
                ?.classList.contains('app-field--invalid')
        ).toBe(true);
        // The message sits in a polite live region, as mat-form-field's does.
        const region = error.parentElement as HTMLElement;
        expect(region.getAttribute('aria-live')).toBe('polite');
        expect(region.getAttribute('aria-atomic')).toBe('true');
    });

    it('shows the error once the form is submitted, untouched', () => {
        const { fixture, root } = setup(ReactiveHost);

        (root.querySelector('button') as HTMLButtonElement).click();
        fixture.detectChanges();

        expect(fixture.componentInstance.submitted).toBe(true);
        expect(
            root.querySelector('.app-field__error')?.textContent?.trim()
        ).toBe('Enter a valid address');
    });

    it('follows an ErrorStateMatcher that the page provides', () => {
        // Settings shares one form across sections and shows errors per
        // field, so a save elsewhere must not flag this untouched input.
        TestBed.overrideComponent(ReactiveHost, {
            add: {
                providers: [
                    {
                        provide: ErrorStateMatcher,
                        useValue: {
                            isErrorState: (
                                control: {
                                    invalid: boolean;
                                    dirty: boolean;
                                } | null
                            ) => !!control?.invalid && control.dirty,
                        },
                    },
                ],
            },
        });
        const { fixture, root } = setup(ReactiveHost);
        const input = root.querySelector('input') as HTMLInputElement;

        (root.querySelector('button') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('false');
        expect(root.querySelector('.app-field__error')).toBeNull();

        input.value = 'nas';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(root.querySelector('.app-field__error')).not.toBeNull();
    });

    it('clears the error when the value becomes valid', () => {
        const { fixture, root } = setup(ReactiveHost);
        const control = fixture.componentInstance.form.controls.url;

        control.markAsTouched();
        fixture.detectChanges();
        expect(root.querySelector('.app-field__error')).not.toBeNull();

        control.setValue('http://library.example');
        fixture.detectChanges();
        expect(root.querySelector('.app-field__error')).toBeNull();
        expect(root.querySelector('input')?.getAttribute('aria-invalid')).toBe(
            'false'
        );
    });

    it('leaves a disabled control disabled and never invalid', () => {
        const { root } = setup(ReactiveHost);
        const textarea = root.querySelector('textarea') as HTMLTextAreaElement;

        expect(textarea.disabled).toBe(true);
        expect(textarea.value).toBe('kept');
        expect(textarea.getAttribute('aria-invalid')).toBe('false');
    });

    it('works with ngModel and read-only on the native element', async () => {
        const { fixture, root } = setup(NgModelHost);
        await fixture.whenStable();
        const input = root.querySelector('input') as HTMLInputElement;

        input.value = 'secret';
        input.dispatchEvent(new Event('input'));
        expect(fixture.componentInstance.token).toBe('secret');

        fixture.componentInstance.busy = true;
        fixture.changeDetectorRef.markForCheck();
        fixture.detectChanges();
        expect(input.readOnly).toBe(true);
        expect(input.hasAttribute('aria-required')).toBe(false);
    });

    it('projects a suffix action into the box after the control', () => {
        const { root } = setup(NgModelHost);
        const box = root.querySelector('.app-field__box') as HTMLElement;

        expect(Array.from(box.children).map((child) => child.tagName)).toEqual([
            'INPUT',
            'BUTTON',
        ]);
    });

    it('labels a control that no form directive binds', () => {
        const { root } = setup(UnboundHost);
        const input = root.querySelector('#plain') as HTMLInputElement;
        const label = root.querySelector('label') as HTMLLabelElement;

        label.click();
        expect(label.getAttribute('for')).toBe('plain');
        expect(input.getAttribute('aria-invalid')).toBe('false');
        expect(input.hasAttribute('aria-required')).toBe(false);
    });

    it('focuses a projected select from its label', () => {
        const { root } = setup(UnboundHost);
        const label = root.querySelectorAll('label')[1];
        const select = root.querySelector('.mat-mdc-select') as HTMLElement;

        expect(label.hasAttribute('for')).toBe(false);
        label.click();
        expect(document.activeElement).toBe(select);
    });

    it('re-reads a value set without events', () => {
        const { fixture, root } = setup(BoundControlHost);
        const input = root.querySelector('input') as HTMLInputElement;
        const control = fixture.componentInstance.control();
        control.markAsTouched();
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('true');

        control.setValue('nas.example.test', { emitEvent: false });
        fixture.changeDetectorRef.markForCheck();
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('false');
        expect(root.querySelector('.app-field__error')).toBeNull();
    });

    it('follows a replaced [formControl]', () => {
        const { fixture, root } = setup(BoundControlHost);
        const input = root.querySelector('input') as HTMLInputElement;
        const replacement = new FormControl('', Validators.required);
        replacement.markAsTouched();

        fixture.componentInstance.control.set(replacement);
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('true');

        replacement.setValue('nas.example.test');
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('false');
    });

    it('lets one control decide its error with [errorStateMatcher]', async () => {
        // A refused save sets the message; an empty required value alone
        // does not flag the field, as with matInput's own input.
        const { fixture, root } = setup(ControlMatcherHost);
        await fixture.whenStable();
        const input = root.querySelector('input') as HTMLInputElement;

        input.dispatchEvent(new Event('blur'));
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('false');
        expect(root.querySelector('.app-field__hint')).not.toBeNull();

        fixture.componentInstance.message.set('Wrong PIN');
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(root.querySelector('.app-field__error')?.textContent).toContain(
            'Wrong PIN'
        );
        expect(input.getAttribute('aria-describedby')).toBe(
            root.querySelector('.app-field__error')?.id
        );
    });
});
