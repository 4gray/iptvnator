import { TestBed } from '@angular/core/testing';
import { SettingsLaunchValuesService } from './settings-launch-values.service';

describe('SettingsLaunchValuesService', () => {
    let service: SettingsLaunchValuesService;

    beforeEach(() => {
        service = TestBed.inject(SettingsLaunchValuesService);
    });

    it('records a running value before and after the first capture', () => {
        service.set('embeddedMpvNativeView', true);
        expect(service.get()).toEqual({ embeddedMpvNativeView: true });

        service.set('embeddedMpvNativeView', false);
        expect(service.get()['embeddedMpvNativeView']).toBe(false);
    });

    it('drops a control whose value cannot change what the app runs', () => {
        service.captureOnce(() => false);
        expect('embeddedMpvNativeView' in service.get()).toBe(true);

        service.set('embeddedMpvNativeView', undefined);
        expect('embeddedMpvNativeView' in service.get()).toBe(false);

        // Dropping before anything was recorded leaves an empty record.
        const fresh = TestBed.runInInjectionContext(
            () => new SettingsLaunchValuesService()
        );
        fresh.set('embeddedMpvNativeView', undefined);
        expect(fresh.get()).toEqual({});
    });

    it('ignores controls that need no restart', () => {
        service.set('theme', 'dark');
        expect(service.get()).toEqual({});
    });
});
