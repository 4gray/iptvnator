import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of } from 'rxjs';
import { SettingsStore } from '@iptvnator/services';
import { ContentCardComponent } from './content-card.component';

describe('ContentCardComponent', () => {
    let fixture: ComponentFixture<ContentCardComponent>;
    let showCoverTitles: ReturnType<typeof signal<boolean>>;

    beforeEach(async () => {
        showCoverTitles = signal(false);
        await TestBed.configureTestingModule({
            imports: [ContentCardComponent],
            providers: [
                { provide: SettingsStore, useValue: { showCoverTitles } },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: of(),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ContentCardComponent);
        fixture.componentRef.setInput('title', 'Blade Runner');
        fixture.componentRef.setInput('posterUrl', 'blade-runner.jpg');
        fixture.componentRef.setInput('type', 'movie');
    });

    const overlay = () =>
        fixture.debugElement.query(By.css('.cover-title-overlay'));
    const info = () => fixture.debugElement.query(By.css('.card-info'));

    it('joins the posters-only wall by default: overlay instead of the info row', () => {
        fixture.detectChanges();

        expect(fixture.nativeElement.classList).toContain(
            'content-card--posters-only'
        );
        expect(info()).toBeNull();
        expect(overlay().nativeElement.textContent.trim()).toBe('Blade Runner');
    });

    it('names the source on the card, its overlay and for screen readers', () => {
        fixture.componentRef.setInput('sourceLabel', 'Harbor Xtream');
        fixture.detectChanges();
        expect(overlay().nativeElement.textContent).toContain('Harbor Xtream');
        expect(
            fixture.nativeElement
                .querySelector('[role="button"]')
                .getAttribute('aria-label')
        ).toBe('Blade Runner, Harbor Xtream');

        showCoverTitles.set(true);
        fixture.componentRef.setInput('date', '2026-12-24T10:00:00Z');
        fixture.detectChanges();
        const parts = info().nativeElement.querySelectorAll('.date-info span');
        expect(parts.length).toBe(2);
        expect(parts[0].textContent).toBe('Harbor Xtream');

        // A status takes the date's place, not the source's.
        fixture.componentRef.setInput('statusLabel', 'Not in the catalog');
        fixture.detectChanges();
        expect(
            Array.from(
                info().nativeElement.querySelectorAll('.date-info span'),
                (part) => (part as HTMLElement).textContent
            )
        ).toEqual(['Harbor Xtream', 'Not in the catalog']);
    });

    it('draws watch progress and marks like the catalog grid', () => {
        fixture.componentRef.setInput('progress', 40);
        fixture.componentRef.setInput('watchState', 'in-progress');
        fixture.detectChanges();

        expect(
            fixture.debugElement.query(By.css('app-progress-capsule'))
        ).not.toBeNull();
        expect(
            fixture.debugElement.query(By.css('app-watched-badge'))
        ).toBeNull();

        fixture.componentRef.setInput('progress', 100);
        fixture.componentRef.setInput('watchState', 'watched');
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.watched-badge')?.textContent
        ).toContain('check_circle');

        // A started series has no percent: the eye says it was touched.
        fixture.componentRef.setInput('progress', undefined);
        fixture.componentRef.setInput('watchState', 'in-progress');
        fixture.detectChanges();
        expect(
            fixture.debugElement.query(By.css('app-progress-capsule'))
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.watched-badge')?.textContent
        ).toContain('remove_red_eye');
    });

    it('keeps the info row when the host opts the card out (search results)', () => {
        fixture.componentRef.setInput('allowPostersOnly', false);

        fixture.detectChanges();

        expect(info().nativeElement.textContent).toContain('Blade Runner');
        expect(overlay()).toBeNull();
    });

    it.each(['live', 'radio'])(
        'keeps the info row for %s cards whose logos rarely identify them',
        (type) => {
            fixture.componentRef.setInput('type', type);

            fixture.detectChanges();

            expect(info()).not.toBeNull();
            expect(overlay()).toBeNull();
        }
    );

    it('pins the overlay open for a missing or broken cover', () => {
        fixture.componentRef.setInput('posterUrl', undefined);
        fixture.componentRef.setInput('showPlaceholder', false);
        fixture.detectChanges();
        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );

        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        expect(overlay().nativeElement.classList).not.toContain(
            'cover-title-overlay--pinned'
        );

        fixture.debugElement
            .query(By.css('.poster'))
            .nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(
            fixture.debugElement
                .query(By.css('.poster'))
                .nativeElement.getAttribute('src')
        ).toContain('default-poster.png');
        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );
    });

    it('gives a new poster URL a fresh chance after a failed one', () => {
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        fixture.debugElement
            .query(By.css('.poster'))
            .nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        fixture.componentRef.setInput('posterUrl', 'fixed.jpg');
        fixture.detectChanges();

        expect(
            fixture.debugElement
                .query(By.css('.poster'))
                .nativeElement.getAttribute('src')
        ).toBe('fixed.jpg');
    });

    it('renders the info row while titles are enabled', () => {
        showCoverTitles.set(true);

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).not.toContain(
            'content-card--posters-only'
        );
        expect(info().nativeElement.textContent).toContain('Blade Runner');
        expect(overlay()).toBeNull();
    });

    it('is a keyboard-activatable button named after the item', () => {
        fixture.detectChanges();
        const clicked = jest.fn();
        fixture.componentInstance.cardClick.subscribe(clicked);
        const card = fixture.debugElement.query(
            By.css('.content-card__activation')
        );

        expect(card.nativeElement.getAttribute('role')).toBe('button');
        expect(card.nativeElement.getAttribute('tabindex')).toBe('0');
        expect(card.nativeElement.getAttribute('aria-label')).toBe(
            'Blade Runner'
        );

        const cardElement = card.nativeElement as HTMLElement;
        cardElement.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        const space = new KeyboardEvent('keydown', {
            key: ' ',
            bubbles: true,
            cancelable: true,
        });
        cardElement.dispatchEvent(space);

        expect(clicked).toHaveBeenCalledTimes(2);
        expect(space.defaultPrevented).toBe(true);
    });

    it('keeps the Remove control outside the card button so its keys never open the item', () => {
        fixture.componentRef.setInput('showRemoveButton', true);
        fixture.componentRef.setInput('removeTooltip', 'Remove from favorites');
        fixture.detectChanges();
        const clicked = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.cardClick.subscribe(clicked);
        fixture.componentInstance.remove.subscribe(removed);
        const removeButton = fixture.debugElement.query(
            By.css('.remove-button')
        ).nativeElement as HTMLElement;

        // No interactive control nested inside a role="button".
        expect(removeButton.closest('[role="button"]')).toBeNull();
        expect(removeButton.getAttribute('aria-label')).toBe(
            'Remove from favorites'
        );

        removeButton.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        const space = new KeyboardEvent('keydown', {
            key: ' ',
            bubbles: true,
            cancelable: true,
        });
        removeButton.dispatchEvent(space);
        removeButton.click();

        // The button's own activation removes the item; the card must
        // neither open it nor swallow the Space the button relies on.
        expect(clicked).not.toHaveBeenCalled();
        expect(space.defaultPrevented).toBe(false);
        expect(removed).toHaveBeenCalledTimes(1);
    });
});
