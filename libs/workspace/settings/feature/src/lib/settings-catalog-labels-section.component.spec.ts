import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { SettingsStore } from '@iptvnator/services';
import { normalizeLabsSettings } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { LabRequirementsComponent } from './lab-requirements.component';
import { SettingsCatalogLabelsSectionComponent } from './settings-catalog-labels-section.component';
import { SettingsLabsFacade } from './settings-labs.facade';

describe('SettingsCatalogLabelsSectionComponent', () => {
    function setup(languages: string[]) {
        const labs = signal(
            normalizeLabsSettings({
                catalogLabels: true,
                catalogLabelsOptions: { languages },
            })
        );
        const facade = {
            labs,
            busy: signal(false),
            setOptions: vi.fn(async () => true),
        };
        TestBed.configureTestingModule({
            imports: [
                SettingsCatalogLabelsSectionComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        language: signal('de'),
                        playerAudioLanguage: signal(''),
                    },
                },
            ],
        }).overrideComponent(SettingsCatalogLabelsSectionComponent, {
            remove: { imports: [LabRequirementsComponent] },
            add: {
                schemas: [CUSTOM_ELEMENTS_SCHEMA],
                providers: [{ provide: SettingsLabsFacade, useValue: facade }],
            },
        });
        const fixture = TestBed.createComponent(
            SettingsCatalogLabelsSectionComponent
        );
        fixture.detectChanges();
        return { fixture, component: fixture.componentInstance, facade };
    }

    it('shows the languages in use before any was chosen', () => {
        const { component } = setup([]);

        expect(component.languages()).toEqual(['de', 'en']);
        expect(component.languageNames()).toBe('Deutsch, Englisch');
    });

    it('keeps the picking order when a language joins', () => {
        const { component, facade } = setup(['tr', 'de']);

        component.setLanguages(['de', 'en', 'tr']);

        expect(facade.setOptions).toHaveBeenCalledWith('catalogLabels', {
            languages: ['tr', 'de', 'en'],
        });
    });

    it('writes the clean titles switch at once', () => {
        const { fixture, facade } = setup([]);

        fixture.nativeElement
            .querySelector('[data-test-id="labels-clean-titles"] button')
            .click();

        expect(facade.setOptions).toHaveBeenCalledWith('catalogLabels', {
            cleanTitles: false,
        });
    });
});
