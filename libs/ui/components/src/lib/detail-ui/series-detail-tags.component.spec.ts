import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { AgeRatingPresentationService } from '@iptvnator/services/age-rating';
import type { DiscoverFacetNavigation } from '@iptvnator/portal/shared/util';
import { SeriesDetailTagsComponent } from './series-detail-tags.component';

const GENRE = { id: 18, name: 'Drama' };
const COUNTRY = { code: 'DE', name: 'Germany' };

function createHero() {
    return {
        seasonChip: signal<string | null>('2'),
        statusLabel: signal<string | null>('Ended'),
        year: signal<string | null>('2001'),
        genreChips: signal([
            { label: 'Drama', facet: GENRE },
            { label: 'Local', facet: null },
        ]),
        countryChips: signal([
            { label: 'Germany', facet: COUNTRY },
            { label: 'Nowhere', facet: null },
        ]),
    };
}

function createDiscover(canOpenYear: boolean): DiscoverFacetNavigation {
    return {
        yearLabel: jest.fn(),
        canOpenYear: jest.fn(() => canOpenYear),
        openYear: jest.fn(),
        openGenre: jest.fn(),
        openCountry: jest.fn(),
    };
}

describe('SeriesDetailTagsComponent', () => {
    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [SeriesDetailTagsComponent, TranslateModule.forRoot()],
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
    });

    function render(inputs: Record<string, unknown>): HTMLElement {
        const fixture = TestBed.createComponent(SeriesDetailTagsComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    function chipTexts(root: HTMLElement): string[] {
        return [...root.querySelectorAll(':scope > app-meta-chip')].map(
            (chip) => chip.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        );
    }

    it('renders the chips in hero order with the optional ratings', () => {
        const root = render({
            hero: createHero(),
            discover: createDiscover(true),
            releaseDate: '2001-05-01',
            runTimeMinutes: 42,
            rating: '8.1',
            kinopoiskRating: '7.9',
        });

        expect(chipTexts(root)).toEqual([
            'PORTALS.SEASON_TAB',
            'Ended',
            '2001',
            'Drama · Local',
            'XTREAM.EPISODE_RUN_TIME_MINUTES',
            'Germany',
            'Nowhere',
            '★ 8.1',
            'KP 7.9',
        ]);
        expect(
            root.querySelector('[data-test-id="series-season-chip"]')
        ).not.toBeNull();
        expect(root.querySelector('app-age-rating-chip')).not.toBeNull();
    });

    it('sends year, genre and country facets to Discover', () => {
        const discover = createDiscover(true);
        const root = render({
            hero: createHero(),
            discover,
            releaseDate: '2001-05-01',
        });
        const facets = [
            ...root.querySelectorAll<HTMLButtonElement>(
                ':scope > app-meta-chip .meta-chip__facet'
            ),
        ];

        expect(facets.map((button) => button.textContent?.trim())).toEqual([
            '2001',
            'Drama',
            'Germany',
        ]);
        facets.forEach((button) => button.click());
        expect(discover.openYear).toHaveBeenCalledWith('2001-05-01');
        expect(discover.openGenre).toHaveBeenCalledWith(GENRE);
        expect(discover.openCountry).toHaveBeenCalledWith(COUNTRY);
    });

    it('keeps plain chips when nothing can be opened or shown', () => {
        const hero = createHero();
        hero.seasonChip.set(null);
        hero.statusLabel.set(null);
        hero.genreChips.set([]);
        hero.countryChips.set([]);
        const root = render({
            hero,
            discover: createDiscover(false),
            releaseDate: '2001-05-01',
        });

        expect(chipTexts(root)).toEqual(['2001']);
        expect(
            root.querySelector(':scope > app-meta-chip .meta-chip__facet')
        ).toBeNull();
    });
});
