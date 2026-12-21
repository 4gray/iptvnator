import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormArray, FormControl, FormGroup, Validators } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsEpgSectionComponent } from './settings-epg-section.component';
import { SETTINGS_EPG_VIEW_MODE_OPTIONS } from './settings-options';

function createForm(offset = 0): FormGroup {
    return new FormGroup({
        epgEnabled: new FormControl(true),
        epgUrl: new FormArray<FormControl<string | null>>([]),
        epgViewMode: new FormControl('timeline'),
        epgOffsetMinutes: new FormControl<number>(offset, [
            Validators.required,
            Validators.min(-720),
            Validators.max(720),
        ]),
        preferUploadedEpgOverXtream: new FormControl(false),
        preferEpgChannelLogos: new FormControl(false),
    });
}

describe('SettingsEpgSectionComponent offset stepper', () => {
    let fixture: ComponentFixture<SettingsEpgSectionComponent>;

    function configure(form: FormGroup) {
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('epgUrl', form.get('epgUrl'));
        fixture.componentRef.setInput(
            'epgViewModeOptions',
            SETTINGS_EPG_VIEW_MODE_OPTIONS
        );
        fixture.detectChanges();
        return form;
    }

    const query = (selector: string) =>
        (fixture.nativeElement as HTMLElement).querySelector(selector);

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [SettingsEpgSectionComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsEpgSectionComponent);
    });

    it('hides guide controls while disabled and restores their saved values', () => {
        const form = configure(createForm(90));
        (form.get('epgUrl') as FormArray).push(
            new FormControl('https://example.org/guide.xml')
        );
        form.get('epgEnabled')?.setValue(false);
        fixture.detectChanges();
        expect(query('[data-test-id="toggle-epg-enabled"]')).not.toBeNull();
        expect(query('[data-test-id="epg-disabled-hint"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-view-mode"]')).toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).toBeNull();
        expect(form.get('epgOffsetMinutes')?.value).toBe(90);
        expect(form.get('epgUrl')?.value).toEqual([
            'https://example.org/guide.xml',
        ]);
        form.get('epgEnabled')?.setValue(true);
        fixture.detectChanges();
        expect(query('[data-setting-id="epg-view-mode"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).not.toBeNull();
    });

    it('moves the offset by one step and stages the change', () => {
        const form = configure(createForm(0));

        fixture.componentInstance.stepOffset(30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(30);
        expect(form.get('epgOffsetMinutes')?.dirty).toBe(true);
        expect(form.dirty).toBe(true);

        fixture.componentInstance.stepOffset(-30);
        fixture.componentInstance.stepOffset(-30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(-30);
    });

    it('clamps the buttons to the accepted range and recovers a bad value', () => {
        const form = configure(createForm(710));

        fixture.componentInstance.stepOffset(30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(720);

        form.get('epgOffsetMinutes')?.setValue(Number.NaN);
        fixture.componentInstance.stepOffset(-30);
        expect(form.get('epgOffsetMinutes')?.value).toBe(-30);
    });

    it('shows the range error under the stepper for a typed value out of range', () => {
        const form = configure(createForm(0));

        expect(query('.settings-field-error')).toBeNull();

        form.get('epgOffsetMinutes')?.setValue(900);
        fixture.detectChanges();

        expect(query('.settings-stepper--invalid')).not.toBeNull();
        expect(query('.settings-field-error')).not.toBeNull();
    });

    it('offers Add in the empty state and in the header once a source exists', () => {
        const form = configure(createForm());
        const addButtons = () =>
            Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    'button'
                )
            ).filter((button) =>
                button.textContent?.includes('SETTINGS.ADD_EPG_SOURCE')
            );

        expect(query('[data-test-id="epg-sources-empty"]')).not.toBeNull();
        expect(addButtons()).toHaveLength(1);
        expect(query('.settings-section__actions')).toBeNull();

        (form.get('epgUrl') as FormArray).push(new FormControl('https://x'));
        fixture.detectChanges();

        // The examples row under the field shows sample values already.
        expect(
            query('input.app-field__control')?.getAttribute('placeholder')
        ).toBeNull();
        expect(query('[data-test-id="epg-sources-empty"]')).toBeNull();
        expect(addButtons()).toHaveLength(1);
        expect(
            query('.settings-section__actions')?.contains(addButtons()[0])
        ).toBe(true);
        expect(query('.settings-section__count')?.textContent?.trim()).toBe(
            '1'
        );
    });

    it('renders only the display settings without XMLTV sources (browser PWA)', () => {
        const form = new FormGroup({
            epgEnabled: new FormControl(true),
            epgViewMode: new FormControl('timeline'),
            epgOffsetMinutes: new FormControl<number>(0),
        });
        fixture.componentRef.setInput('form', form);
        // The settings form has no `epgUrl` array without XMLTV sources.
        fixture.componentRef.setInput('epgUrl', null);
        fixture.componentRef.setInput('showsXmltvSources', false);
        fixture.componentRef.setInput(
            'epgViewModeOptions',
            SETTINGS_EPG_VIEW_MODE_OPTIONS
        );
        fixture.detectChanges();

        expect(query('[data-test-id="select-epg-view-mode"]')).not.toBeNull();
        expect(query('[data-test-id="epg-offset-minutes"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).toBeNull();
        expect(query('[data-setting-id="prefer-uploaded-epg"]')).toBeNull();
        expect(query('[data-setting-id="epg-clear-data"]')).toBeNull();
        expect(query('[data-setting-id="web-xtream-catchup"]')).toBeNull();
    });

    it('offers the experimental catch-up switch in the web version', () => {
        const form = new FormGroup({
            epgEnabled: new FormControl(true),
            epgViewMode: new FormControl('timeline'),
            epgOffsetMinutes: new FormControl<number>(0),
            webXtreamCatchUp: new FormControl(false),
        });
        fixture.componentRef.setInput('form', form);
        fixture.componentRef.setInput('epgUrl', null);
        fixture.componentRef.setInput('showsXmltvSources', false);
        fixture.componentRef.setInput('showsWebCatchUp', true);
        fixture.componentRef.setInput(
            'epgViewModeOptions',
            SETTINGS_EPG_VIEW_MODE_OPTIONS
        );
        fixture.detectChanges();

        const toggle = query(
            '[data-test-id="toggle-web-xtream-catchup"] button'
        ) as HTMLButtonElement;
        expect(query('[data-setting-id="web-xtream-catchup"]')).not.toBeNull();
        toggle.click();
        expect(form.get('webXtreamCatchUp')?.value).toBe(true);
    });

    it('keeps the XMLTV sources, preference and clear action by default (desktop)', () => {
        configure(createForm());

        expect(query('[data-setting-id="epg-view-mode"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-offset"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-sources"]')).not.toBeNull();
        expect(query('[data-setting-id="prefer-uploaded-epg"]')).not.toBeNull();
        expect(query('[data-setting-id="epg-clear-data"]')).not.toBeNull();
    });
});
