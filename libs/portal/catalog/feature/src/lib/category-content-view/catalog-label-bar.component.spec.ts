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

    const button = (id: string) =>
        fixture.nativeElement.querySelector(
            `[data-testid="${id}"]`
        ) as HTMLElement | null;
    /** Opens the menu of a button and lists its rows. */
    const open = (id: string) => {
        button(id)?.click();
        fixture.detectChanges();
        return Array.from(
            document.querySelectorAll<HTMLElement>('[mat-menu-item]')
        );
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

    it('lists the viewer’s languages first and "Not stated" last', () => {
        render();

        const rows = open('label-language');
        expect(rows.map((row) => row.dataset['testid'])).toEqual([
            'label-language-all',
            'label-language-de',
            'label-language-en',
            'label-language-fr',
            'label-language-none',
        ]);
        expect(rows[1].textContent).toMatch(/German\s*10/);
        expect(document.querySelectorAll('mat-divider')).toHaveLength(1);
    });

    it('names the choice on the button and clears it from the menu', () => {
        render();
        const german = open('label-language')[1];
        german.click();
        fixture.detectChanges();

        expect(language()).toBe('de');
        expect(button('label-language')?.textContent).toContain('German');
        expect(button('label-language')?.className).toContain('--active');

        language.set('none');
        fixture.detectChanges();
        expect(button('label-language')?.textContent).toContain('NOT_STATED');
        german.parentElement
            ?.querySelector<HTMLElement>('[data-testid="label-language-all"]')
            ?.click();
        expect(language()).toBeNull();
    });

    it('offers the qualities only where titles state one', () => {
        render();
        const [any, best] = open('label-quality');
        best.click();
        fixture.detectChanges();
        expect(quality()).toBe('4K');
        expect(button('label-quality')?.textContent).toContain('4K');
        any.click();
        expect(quality()).toBeNull();

        facets.set({ ...FACETS, qualities: [] });
        fixture.detectChanges();
        expect(button('label-quality')).toBeNull();
        expect(button('label-language')).not.toBeNull();
    });

    it('offers no language where every title has the same one', () => {
        facets.set({
            ...FACETS,
            languages: [{ key: 'de', count: 10 }],
            notStated: 0,
        });
        render();
        expect(button('label-language')).toBeNull();
        expect(button('label-quality')).not.toBeNull();

        facets.set({ ...facets(), notStated: 2 });
        fixture.detectChanges();
        expect(button('label-language')).not.toBeNull();
    });

    it('stays away without a choice to make', () => {
        facets.set({ ...FACETS, languages: [], qualities: [] });
        render();
        expect(button('label-language')).toBeNull();

        facets.set(FACETS);
        enabled.set(false);
        fixture.detectChanges();
        expect(button('label-language')).toBeNull();
    });
});
