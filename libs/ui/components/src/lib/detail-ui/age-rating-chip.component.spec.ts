import { AgeRatingPresentationService } from '@iptvnator/services/age-rating';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import { AgeRatingChipComponent } from './age-rating-chip.component';

describe('AgeRatingChipComponent', () => {
    it('changes classification locally and hides without one', async () => {
        const country = signal('DE');
        await TestBed.configureTestingModule({
            imports: [AgeRatingChipComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: AgeRatingPresentationService,
                    useValue: { country, countryName: (code: string) => code },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: {
                DETAIL: {
                    AGE_RATING_PROVIDER: 'Provider',
                    AGE_RATING_DESCRIPTION:
                        'Age classification: {{rating}}. Source: {{source}}.',
                    AGE_RATING_COUNTRY_FALLBACK:
                        'No classification for {{country}}; showing {{fallback}}.',
                    AGE_RATING_MULTIPLE:
                        'Classifications differ between releases.',
                },
            },
        });
        translate.use('en');
        const fixture = TestBed.createComponent(AgeRatingChipComponent);
        fixture.componentRef.setInput('certifications', [
            { value: '12', countryCode: 'DE', source: 'tmdb' },
            { value: 'PG-13', countryCode: 'US', source: 'tmdb' },
        ]);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('12 · DE');
        country.set('FR');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('PG-13 · US');
        const control = fixture.nativeElement.querySelector(
            'button'
        ) as HTMLButtonElement;
        expect(control.getAttribute('aria-label')).toContain(
            'No classification for FR'
        );
        expect(control.getAttribute('aria-label')).toContain('TMDB');
        fixture.componentRef.setInput('certifications', []);
        fixture.detectChanges();
        // The host leaves the layout too; jsdom skips component styles, so
        // age-ratings.e2e.ts measures the gap itself.
        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('button')).toBeNull();
        expect(host.textContent?.trim()).toBe('');
        expect(host.hidden).toBe(true);

        fixture.componentRef.setInput('certifications', [
            { value: '16', countryCode: 'FR', source: 'tmdb' },
        ]);
        fixture.detectChanges();
        expect(host.textContent).toContain('16 · FR');
        expect(host.hidden).toBe(false);
    });

    it('names the provider when a rating has no country, and nothing without one', async () => {
        await TestBed.configureTestingModule({
            imports: [AgeRatingChipComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: AgeRatingPresentationService,
                    useValue: {
                        country: signal('DE'),
                        countryName: (code: string) => code,
                    },
                },
            ],
        }).compileComponents();
        TestBed.inject(TranslateService).setTranslation('en', {
            PORTALS: { DETAIL: { AGE_RATING_PROVIDER: 'Provider' } },
        });
        TestBed.inject(TranslateService).use('en');
        const fixture = TestBed.createComponent(AgeRatingChipComponent);
        const chip = fixture.componentInstance;

        fixture.componentRef.setInput('certifications', undefined);
        expect(chip.label()).toBe('');
        expect(chip.description()).toBe('');

        fixture.componentRef.setInput('certifications', [
            { value: '12', source: 'provider' },
        ]);
        expect(chip.label()).toBe('12 · Provider');
    });
});
