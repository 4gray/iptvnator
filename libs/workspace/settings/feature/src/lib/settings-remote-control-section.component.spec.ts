import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { settingsErrorState } from './settings-error-state';
import { SettingsRemoteControlSectionComponent } from './settings-remote-control-section.component';

function setup() {
    TestBed.configureTestingModule({
        imports: [
            SettingsRemoteControlSectionComponent,
            TranslateModule.forRoot(),
        ],
        providers: [settingsErrorState],
    });
    const form = new FormGroup({
        remoteControl: new FormControl(true),
        remoteControlPort: new FormControl<number | string>(8765, [
            Validators.required,
            Validators.min(1),
            Validators.max(65535),
            Validators.pattern(/^\d+$/),
        ]),
    });
    const fixture = TestBed.createComponent(
        SettingsRemoteControlSectionComponent
    );
    fixture.componentRef.setInput('form', form);
    fixture.componentRef.setInput('localIpAddresses', []);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const port = root.querySelector('#remoteControlPort') as HTMLInputElement;
    return { fixture, form, root, port };
}

describe('SettingsRemoteControlSectionComponent', () => {
    it('names the port field after its row and shows the range as a hint', () => {
        const { root, port } = setup();
        const label = root.querySelector(`label[for="remoteControlPort"]`);

        // Named by the row title; the range shows as the hint.
        expect(label?.textContent?.trim()).toBe('SETTINGS.REMOTE_CONTROL_PORT');
        expect(
            root.querySelector(`#${port.getAttribute('aria-describedby')}`)
                ?.textContent
        ).toContain('SETTINGS.PORT_RANGE_LABEL');
        expect(port.getAttribute('aria-invalid')).toBe('false');
        expect(root.querySelector('.app-field__error')).toBeNull();
    });

    it.each([
        ['', 'SETTINGS.PORT_REQUIRED'],
        [0, 'SETTINGS.PORT_MIN'],
        [70000, 'SETTINGS.PORT_MAX'],
    ])('shows one message for the edited port %p', (value, message) => {
        const { fixture, form, root, port } = setup();
        const control = form.controls.remoteControlPort;
        control.setValue(value);
        control.markAsDirty();
        fixture.detectChanges();

        expect(port.getAttribute('aria-invalid')).toBe('true');
        expect(
            root.querySelector('.app-field__error')?.textContent?.trim()
        ).toBe(message);
    });
});
