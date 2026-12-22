import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { isCouchModeActive } from '@iptvnator/shared/interfaces';
import { SETTINGS_RESTART_CONTROLS } from './settings-change-tracking';

/**
 * Values of the restart-only settings the running app started with. Root
 * provided on purpose: the settings page (and its form facade) is recreated
 * every time it opens, but what the app launched with does not change until
 * it restarts, so the restart notice must compare against one app-lifetime
 * record.
 */
@Injectable({ providedIn: 'root' })
export class SettingsLaunchValuesService {
    private readonly document = inject(DOCUMENT);
    private values: Record<string, unknown> | null = null;
    /** Saved values whose restart reminder the user dismissed with Later. */
    private dismissed: Record<string, unknown> = {};

    /** Records the stored values once, on the first settings open. */
    captureOnce(read: (control: string) => unknown): void {
        if (this.values) return;
        const values: Record<string, unknown> = {};
        for (const control of Object.keys(SETTINGS_RESTART_CONTROLS)) {
            values[control] = read(control);
        }
        this.values = values;
    }

    /**
     * What the running app actually uses when that differs from the stored
     * value (an Embedded MPV engine choice the launch could not honour).
     * `undefined` drops the control from the record: no saved value needs a
     * restart while changing it cannot change what the app runs.
     */
    set(control: string, value: unknown): void {
        if (!(control in SETTINGS_RESTART_CONTROLS)) return;
        const values = { ...(this.values ?? {}), [control]: value };
        if (value === undefined) delete values[control];
        this.values = values;
    }

    get(): Readonly<Record<string, unknown>> {
        return this.values ?? {};
    }

    /**
     * What to compare the saved settings with. The couch mode switches on
     * without a restart, so only switching a running one off waits for it.
     */
    current(
        saved: Readonly<Record<string, unknown>>
    ): Readonly<Record<string, unknown>> {
        return {
            ...this.get(),
            couchMode: isCouchModeActive(this.document) || saved['couchMode'],
        };
    }

    /** Later: this saved value needs no further reminder this app run. */
    dismiss(control: string, savedValue: unknown): void {
        this.dismissed = { ...this.dismissed, [control]: savedValue };
    }

    /** A dismissed reminder returns only once the saved value changes. */
    isDismissed(control: string, savedValue: unknown): boolean {
        return (
            control in this.dismissed && this.dismissed[control] === savedValue
        );
    }
}
