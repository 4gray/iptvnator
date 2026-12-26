import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import type {
    CatalogGenreFacet,
    CatalogGenreKey,
    CatalogGenreLookup,
} from '@iptvnator/portal/shared/util';
import { CatalogGenreBarComponent } from './catalog-genre-bar.component';

describe('CatalogGenreBarComponent', () => {
    let fixture: ComponentFixture<CatalogGenreBarComponent>;
    const emitted: (CatalogGenreKey | null)[] = [];

    const chips = () =>
        Array.from(
            fixture.nativeElement.querySelectorAll('.genre-chip')
        ) as HTMLButtonElement[];

    function render(
        facets: CatalogGenreFacet[],
        selected: CatalogGenreKey | null = null
    ) {
        fixture.componentRef.setInput('facets', facets);
        fixture.componentRef.setInput('selected', selected);
        fixture.detectChanges();
    }

    beforeEach(() => {
        emitted.length = 0;
        TestBed.configureTestingModule({
            imports: [CatalogGenreBarComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(),
                        onTranslationChange: of(),
                        onDefaultLangChange: of(),
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(CatalogGenreBarComponent);
        fixture.componentInstance.selectedChange.subscribe((genre) =>
            emitted.push(genre)
        );
    });

    it('shows All and each genre with its count', () => {
        render([
            { key: 'drama', count: 94 },
            { key: 'comedy', count: 3 },
        ]);

        expect(
            chips().map((chip) => chip.textContent?.replace(/\s+/g, ' ').trim())
        ).toEqual([
            'PORTALS.GENRES.ALL',
            'PORTALS.GENRES.DRAMA 94',
            'PORTALS.GENRES.COMEDY 3',
        ]);
        expect(chips()[0].getAttribute('aria-pressed')).toBe('true');
    });

    it('selects a genre, and choosing it again shows every item', () => {
        const facets: CatalogGenreFacet[] = [
            { key: 'drama', count: 2 },
            { key: 'war', count: 1 },
        ];
        render(facets);
        chips()[1].click();
        render(facets, 'drama');
        expect(chips()[1].getAttribute('aria-pressed')).toBe('true');
        chips()[1].click();
        chips()[0].click();

        expect(emitted).toEqual(['drama', null, null]);
    });

    it('moves focus along the bar with the arrow keys', () => {
        render([
            { key: 'drama', count: 2 },
            { key: 'war', count: 1 },
        ]);
        fixture.nativeElement.ownerDocument.body.append(fixture.nativeElement);
        HTMLElement.prototype.scrollIntoView ??= () => undefined;
        chips()[1].focus();

        chips()[1].dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
        expect(document.activeElement).toBe(chips()[2]);

        chips()[2].dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
        expect(document.activeElement).toBe(chips()[2]);

        chips()[2].dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
        );
        expect(document.activeElement).toBe(chips()[1]);

        // Any other key is the page's, and focus stays.
        const down = new KeyboardEvent('keydown', {
            key: 'ArrowDown',
            bubbles: true,
            cancelable: true,
        });
        chips()[1].dispatchEvent(down);
        expect(down.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(chips()[1]);
    });

    it('scrolls a bar wider than its window with the mouse wheel', () => {
        render([{ key: 'drama', count: 2 }], 'drama');
        const bar = fixture.nativeElement.querySelector(
            '.genre-bar'
        ) as HTMLElement;
        const wheel = (init: WheelEventInit) => {
            const event = new WheelEvent('wheel', {
                cancelable: true,
                ...init,
            });
            bar.dispatchEvent(event);
            return event.defaultPrevented;
        };

        expect(wheel({ deltaY: 40 })).toBe(true);
        expect(bar.scrollLeft).toBe(40);
        // Sideways movement stays with the browser.
        expect(wheel({ deltaX: 40, deltaY: 5 })).toBe(false);
        expect(bar.scrollLeft).toBe(40);

        // At the end of the bar the page scrolls on.
        Object.defineProperty(bar, 'scrollLeft', {
            get: () => 40,
            set: () => undefined,
        });
        expect(wheel({ deltaY: 40 })).toBe(false);
    });

    describe('missing genres', () => {
        const actions: string[] = [];
        const text = () =>
            fixture.nativeElement
                .querySelector('[data-testid="genre-lookup"]')
                ?.textContent.replace(/\s+/g, ' ')
                .trim();
        const press = (id: string) =>
            fixture.nativeElement
                .querySelector(`[data-testid="${id}"]`)
                .click();
        const lookup = (state: CatalogGenreLookup['state']) => {
            fixture.componentRef.setInput('facets', []);
            fixture.componentRef.setInput('lookup', {
                state,
                done: 1,
                total: 9,
                minutes: 2,
            });
            fixture.detectChanges();
        };

        beforeEach(() => {
            actions.length = 0;
            fixture.componentInstance.lookupStart.subscribe(() =>
                actions.push('start')
            );
            fixture.componentInstance.lookupStop.subscribe(() =>
                actions.push('stop')
            );
        });

        it('offers, stops and repeats a lookup, without chips to choose', () => {
            lookup('offer');
            expect(chips()).toEqual([]);
            expect(text()).toBe(
                'PORTALS.GENRES.LOOKUP_MISSING PORTALS.GENRES.LOOKUP_START'
            );
            press('genre-lookup-start');

            lookup('running');
            expect(text()).toBe(
                'PORTALS.GENRES.LOOKUP_RUNNING PORTALS.GENRES.LOOKUP_STOP'
            );
            press('genre-lookup-stop');

            lookup('failed');
            expect(text()).toBe(
                'PORTALS.GENRES.LOOKUP_FAILED PORTALS.GENRES.LOOKUP_RETRY'
            );
            press('genre-lookup-start');
            expect(actions).toEqual(['start', 'stop', 'start']);
        });

        it('only tells about a source that must be refreshed', () => {
            lookup('refresh');
            expect(text()).toBe('PORTALS.GENRES.LOOKUP_REFRESH');
            expect(
                fixture.nativeElement.querySelectorAll('button')
            ).toHaveLength(0);
        });
    });
});
