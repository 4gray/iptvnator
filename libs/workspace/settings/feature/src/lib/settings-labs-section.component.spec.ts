import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { LAB_DEFINITIONS } from '@iptvnator/shared/interfaces';
import { LabRequirementsComponent } from './lab-requirements.component';
import { SettingsLabsSectionComponent } from './settings-labs-section.component';
import { SettingsLabsFacade } from './settings-labs.facade';

describe('SettingsLabsSectionComponent', () => {
    function setup(enabled: boolean, saved = true) {
        const on = signal(enabled);
        const facade = {
            busy: signal(false),
            isEnabled: jest.fn(() => on()),
            setEnabled: jest.fn(async (_id: string, value: boolean) => {
                if (saved) on.set(value);
                return saved;
            }),
        };
        TestBed.configureTestingModule({
            imports: [
                SettingsLabsSectionComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [provideRouter([])],
        }).overrideComponent(SettingsLabsSectionComponent, {
            // The checklist has its own spec; here it is an inert element.
            remove: {
                imports: [LabRequirementsComponent],
                providers: [SettingsLabsFacade],
            },
            add: {
                schemas: [CUSTOM_ELEMENTS_SCHEMA],
                providers: [{ provide: SettingsLabsFacade, useValue: facade }],
            },
        });
        const fixture = TestBed.createComponent(SettingsLabsSectionComponent);
        fixture.detectChanges();
        return { fixture, facade, host: fixture.nativeElement as HTMLElement };
    }

    it('renders a card with a requirements checklist for every registered lab', () => {
        const { host } = setup(false);
        expect(host.querySelectorAll('.lab-card')).toHaveLength(
            LAB_DEFINITIONS.length
        );
        for (const lab of LAB_DEFINITIONS) {
            expect(
                host.querySelector(`[data-test-id="labs-${lab.id}"]`)
            ).not.toBeNull();
            // Off: no way in yet.
            expect(
                host.querySelector(`[data-test-id="labs-${lab.id}-open"]`)
            ).toBeNull();
        }
        expect(host.querySelectorAll('app-lab-requirements')).toHaveLength(
            LAB_DEFINITIONS.filter((lab) => lab.requirements.length).length
        );
    });

    it('links to the lab and its options page while the lab is on', () => {
        const { host } = setup(true);
        expect(
            host
                .querySelector('[data-test-id="labs-explore-open"]')
                ?.getAttribute('href')
        ).toBe('/workspace/explore');
        expect(
            host
                .querySelector('[data-test-id="labs-explore-options"]')
                ?.getAttribute('href')
        ).toBe('/workspace/settings/explore');
    });

    it('switches a lab at once and keeps the switch honest when saving fails', async () => {
        const { fixture, facade, host } = setup(false, false);
        const toggle = host.querySelector<HTMLButtonElement>(
            '[data-test-id="labs-explore-toggle"] button'
        );
        toggle?.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(facade.setEnabled).toHaveBeenCalledWith('explore', true);
        expect(toggle?.getAttribute('aria-checked')).toBe('false');
    });
});
