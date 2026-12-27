import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
    type CatalogLabelFacets,
    type CatalogQuality,
    PORTAL_CATALOG_FACADE,
    type PortalCatalogLabels,
} from '@iptvnator/portal/shared/util';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CatalogLabelBarComponent } from './catalog-label-bar.component';

const FACETS: CatalogLabelFacets = {
    languages: [
        { key: 'fr', count: 30 },
        { key: 'en', count: 20 },
        { key: 'de', count: 10 },
    ],
    notStated: 5,
    qualities: [{ key: '4K', count: 7 }],
};

describe('CatalogLabelBarComponent', () => {
    let fixture: ComponentFixture<CatalogLabelBarComponent>;
    const language = signal<string | null>(null);
    const quality = signal<CatalogQuality | null>(null);
    const enabled = signal(true);
    const facets = signal(FACETS);
    const labels: PortalCatalogLabels = {
        enabled,
        ownLanguages: signal(['de', 'es', 'en']),
        facets,
        language,
        quality,
        setLanguage: (value) => language.set(value),
        setQuality: (value) => quality.set(value),
    };

    const ids = () =>
        Array.from<HTMLElement>(
            fixture.nativeElement.querySelectorAll('.label-chip')
        ).map((chip) => chip.dataset['testid']);
    const click = (id: string) => {
        fixture.nativeElement.querySelector(`[data-testid="${id}"]`).click();
        fixture.detectChanges();
    };

    function render(provided: PortalCatalogLabels | undefined = labels) {
        TestBed.configureTestingModule({
            imports: [CatalogLabelBarComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: PORTAL_CATALOG_FACADE,
                    useValue: { labels: provided },
                },
            ],
        });
        TestBed.inject(TranslateService).use('en');
        fixture = TestBed.createComponent(CatalogLabelBarComponent);
        fixture.detectChanges();
    }

    beforeEach(() => {
        language.set(null);
        quality.set(null);
        enabled.set(true);
        facets.set(FACETS);
    });

    it('shows the viewer’s languages in their order and hides the rest', () => {
        render();

        expect(ids()).toEqual([
            'label-chip-all',
            'label-chip-de',
            'label-chip-en',
            'label-chip-none',
            'label-chip-more',
            'quality-chip-4K',
        ]);
        expect(
            fixture.nativeElement
                .querySelector('[data-testid="label-chip-de"]')
                .textContent.replace(/\s+/g, ' ')
                .trim()
        ).toBe('German 10');
    });

    it('sets a filter and clears it on the second press', () => {
        render();

        click('label-chip-de');
        expect(language()).toBe('de');
        click('label-chip-de');
        expect(language()).toBeNull();
        click('label-chip-none');
        expect(language()).toBe('none');
        click('quality-chip-4K');
        expect(quality()).toBe('4K');
    });

    it('keeps a language picked from the menu in the bar', () => {
        language.set('fr');
        render();

        expect(ids()).toContain('label-chip-fr');
        expect(ids()).not.toContain('label-chip-more');
    });

    it('stays away without a choice to make', () => {
        facets.set({ ...FACETS, languages: [], qualities: [] });
        render();
        expect(ids()).toEqual([]);

        facets.set(FACETS);
        enabled.set(false);
        fixture.detectChanges();
        expect(ids()).toEqual([]);
    });
});
