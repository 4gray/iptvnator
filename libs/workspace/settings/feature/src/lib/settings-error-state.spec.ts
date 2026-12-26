import { FormControl, Validators } from '@angular/forms';
import type { ErrorStateMatcher } from '@angular/material/core';
import { settingsErrorState } from './settings-error-state';

describe('settingsErrorState', () => {
    const matcher = (settingsErrorState as { useValue: ErrorStateMatcher })
        .useValue;
    const submittedForm = { submitted: true } as never;

    it('keeps an untouched empty field quiet after another section saved', () => {
        const control = new FormControl('', Validators.required);
        expect(matcher.isErrorState(control, submittedForm)).toBe(false);
    });

    it('flags the field once it was touched or typed in', () => {
        const touched = new FormControl('', Validators.required);
        touched.markAsTouched();
        const dirty = new FormControl('', Validators.required);
        dirty.markAsDirty();
        expect(matcher.isErrorState(touched, null)).toBe(true);
        expect(matcher.isErrorState(dirty, null)).toBe(true);
    });
});
