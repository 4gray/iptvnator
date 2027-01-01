import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    labsForRuntime,
    type LabDefinition,
} from '@iptvnator/shared/interfaces';
import type {
    LabRequirementState,
    LabRequirementStatus,
} from '@iptvnator/workspace/shell/util';
import { LabRequirementsComponent } from './lab-requirements.component';
import {
    LAB_REQUIREMENT_READER,
    SettingsLabsSectionComponent,
} from './settings-labs-section.component';
import { SettingsLabsFacade } from './settings-labs.facade';

describe('SettingsLabsSectionComponent', () => {
    /** Explore's TMDB is not set up; Sports runs only in the desktop app. */
    const STATUS: Record<string, LabRequirementStatus> = {
        tmdb: 'missing',
        'sports-runtime': 'unavailable',
    };
    const readRequirements = (lab: LabDefinition) =>
        signal<LabRequirementState[]>(
            lab.requirements.map((definition) => ({
                definition,
                status: STATUS[definition.check] ?? 'ok',
            }))
        );

    function setup(enabled: boolean, saved = true, isPwa = false) {
        const on = signal(enabled);
        const facade = {
            busy: signal(false),
            isEnabled: vi.fn(() => on()),
            setEnabled: vi.fn(async (_id: string, value: boolean) => {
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
            providers: [
                provideRouter([]),
                { provide: LAB_REQUIREMENT_READER, useValue: readRequirements },
                { provide: RuntimeCapabilitiesService, useValue: { isPwa } },
            ],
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

    it('renders one compact row per lab of the runtime, details closed', () => {
        const { host } = setup(false);
        const labs = labsForRuntime(false);
        expect(host.querySelectorAll('.lab-card')).toHaveLength(labs.length);
        for (const lab of labs) {
            expect(
                host.querySelector(`[data-test-id="labs-${lab.id}"]`)
            ).not.toBeNull();
            // Off: no way in yet.
            expect(
                host.querySelector(`[data-test-id="labs-${lab.id}-open"]`)
            ).toBeNull();
            // Only a lab that needs something has details to open.
            expect(
                host.querySelector(
                    `[data-test-id="labs-${lab.id}-details-toggle"]`
                ) !== null
            ).toBe(lab.requirements.length > 0);
        }
        expect(host.querySelectorAll('app-lab-requirements')).toHaveLength(0);
    });

    it('offers the web catch-up lab only in the web version', () => {
        const desktop = setup(false).host;
        expect(
            desktop.querySelector('[data-test-id="labs-webCatchUp"]')
        ).toBeNull();
        TestBed.resetTestingModule();
        const web = setup(false, true, true).host;
        expect(
            web.querySelector('[data-test-id="labs-webCatchUp"]')
        ).not.toBeNull();
    });

    it('keeps the count of ready requirements on the closed row', () => {
        const { host } = setup(false, true, true);
        const readiness = host.querySelector(
            '[data-test-id="labs-explore-readiness"]'
        );
        expect(readiness).not.toBeNull();
        // TMDB is required and not set up.
        expect(
            readiness?.classList.contains('lab-item__readiness--blocked')
        ).toBe(true);
        expect(
            host.querySelector('[data-test-id="labs-webCatchUp-readiness"]')
        ).toBeNull();
    });

    it('says on the closed row why a lab cannot be switched on here', () => {
        const { host } = setup(false);
        const text = (id: string) =>
            host
                .querySelector(`[data-test-id="labs-${id}-readiness"]`)
                ?.textContent?.trim();
        expect(text('sports')).toBe(
            'SETTINGS.LABS.REQUIREMENTS.STATUS_UNAVAILABLE'
        );
        expect(text('explore')).toBe('SETTINGS.LABS.REQUIREMENTS.SUMMARY');
    });

    it('opens and closes the requirements of one lab with its disclosure button', () => {
        const { fixture, host } = setup(false);
        const button = host.querySelector<HTMLButtonElement>(
            '[data-test-id="labs-sports-details-toggle"]'
        );
        expect(button?.getAttribute('aria-expanded')).toBe('false');

        button?.click();
        fixture.detectChanges();

        expect(button?.getAttribute('aria-expanded')).toBe('true');
        expect(host.querySelectorAll('app-lab-requirements')).toHaveLength(1);
        expect(
            host.querySelector(`#${button?.getAttribute('aria-controls')}`)
        ).not.toBeNull();

        button?.click();
        fixture.detectChanges();

        expect(button?.getAttribute('aria-expanded')).toBe('false');
        expect(host.querySelectorAll('app-lab-requirements')).toHaveLength(0);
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

    it('names what blocks a lab that is on, without opening its details', () => {
        const { host } = setup(true, true, true);
        expect(
            host.querySelector('[data-test-id="labs-explore-blocker"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-test-id="labs-webCatchUp-blocker"]')
        ).toBeNull();
        expect(
            setupOff().querySelector('[data-test-id="labs-explore-blocker"]')
        ).toBeNull();
    });

    it('does not offer to switch on a lab this runtime cannot run, but lets it be switched off', () => {
        const toggle = (host: HTMLElement, id: string) =>
            host.querySelector<HTMLButtonElement>(
                `[data-test-id="labs-${id}-toggle"] button`
            );
        const off = setupOff();
        expect(toggle(off, 'sports')?.getAttribute('aria-disabled')).toBe(
            'true'
        );
        expect(toggle(off, 'explore')?.getAttribute('aria-disabled')).not.toBe(
            'true'
        );
        TestBed.resetTestingModule();
        const { host } = setup(true);
        expect(toggle(host, 'sports')?.getAttribute('aria-disabled')).not.toBe(
            'true'
        );
    });

    function setupOff(): HTMLElement {
        TestBed.resetTestingModule();
        return setup(false).host;
    }
});
