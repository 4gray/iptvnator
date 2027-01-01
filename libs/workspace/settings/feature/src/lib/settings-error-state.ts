import type { Provider } from '@angular/core';
import { ErrorStateMatcher } from '@angular/material/core';

/**
 * Settings is one form: saving any section marks it submitted, and
 * Material's default matcher would then flag every untouched empty field,
 * such as the Connectivity server address. Errors follow the field instead.
 */
export const settingsErrorState: Provider = {
    provide: ErrorStateMatcher,
    useValue: {
        isErrorState: (control) =>
            !!control?.invalid && (control.touched || control.dirty),
    } satisfies ErrorStateMatcher,
};
