import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { EMPTY } from 'rxjs';
import { SettingsStore } from '@iptvnator/services';
import {
    formatGridRating,
    GridListComponent,
    resolveGridRating,
} from './grid-list.component';

describe('grid list rating helpers', () => {
    it('rounds numeric ratings to a single decimal place', () => {
        expect(formatGridRating(7.243)).toBe('7.2');
        expect(formatGridRating('6.529')).toBe('6.5');
        expect(formatGridRating('6')).toBe('6.0');
    });

    it('prefers imdb ratings before generic ratings when both are present', () => {
        expect(
            resolveGridRating({
                rating: '6.529',
                rating_imdb: '7.243',
            })
        ).toBe('7.2');
    });

    it('shows no badge for a provider stand-in or an unrated zero', () => {
        for (const value of ['N/A', 'n/a', '-', '0', '0.0', 0]) {
            expect(formatGridRating(value)).toBeUndefined();
        }
    });

    it('falls back to the generic rating when imdb rating is a stand-in', () => {
        expect(
            resolveGridRating({
                rating: '6.5',
                rating_imdb: 'N/A',
            })
        ).toBe('6.5');
        expect(resolveGridRating({ rating: '0', rating_imdb: '-' })).toBe(
            undefined
        );
    });

    it('falls back to the generic rating when imdb rating is blank', () => {
        expect(
            resolveGridRating({
                rating: '5.67',
                rating_imdb: '  ',
            })
        ).toBe('5.7');
    });
});

describe('GridListComponent', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        instant: (key: string) => key,
                        onLangChange: EMPTY,
                    },
                },
            ],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
    });

    it('renders optional live programme metadata and keeps it hidden when EPG is off', () => {
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('showEpg', true);
        fixture.componentRef.setInput('items', [
            {
                id: '1',
                name: 'News',
                epgProgress: 40,
                epgProgram: {
                    start: '2026-11-02T19:00:00Z',
                    stop: '2026-11-02T20:00:00Z',
                    title: 'Evening bulletin',
                    channel: '1',
                    desc: null,
                    category: null,
                },
            },
        ]);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.grid-epg-title')?.textContent
        ).toContain('Evening bulletin');
        expect(
            fixture.nativeElement.querySelector('.grid-epg-progress-fill')
                ?.style.width
        ).toBe('40%');
        expect(
            fixture.nativeElement
                .querySelector('mat-card')
                .getAttribute('aria-label')
        ).toBeNull();
        fixture.componentRef.setInput('showEpg', false);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.grid-epg')).toBeNull();
    });

    it('reserves the programme block after the channel title while loading', () => {
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('showEpg', true);
        fixture.componentRef.setInput('isLoading', true);
        fixture.detectChanges();
        const skeleton = fixture.nativeElement.querySelector(
            '.grid-skeleton-card'
        ) as HTMLElement;
        expect(
            skeleton.querySelector('.grid-skeleton-title')?.nextElementSibling
                ?.className
        ).toBe('grid-skeleton-epg');
    });

    it('honours optional double-click playback while keyboard activation remains immediate', () => {
        const activate = jest.fn();
        fixture.componentInstance.itemClicked.subscribe(activate);
        fixture.componentRef.setInput('activateOnDoubleClick', true);
        fixture.componentRef.setInput('items', [{ id: '1', name: 'News' }]);
        fixture.detectChanges();
        const card = fixture.nativeElement.querySelector(
            'mat-card'
        ) as HTMLElement;
        card.dispatchEvent(new MouseEvent('click', { detail: 1 }));
        expect(activate).not.toHaveBeenCalled();
        card.click();
        expect(activate).toHaveBeenCalledTimes(1);
        card.dispatchEvent(new MouseEvent('dblclick'));
        card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(activate).toHaveBeenCalledTimes(3);
    });

    it.each([
        [{ rating: '7.5', rating_imdb: '8.2' }, 'XTREAM.IMDB_RATING'],
        [{ rating: '7.5' }, 'XTREAM.RATING'],
        [{ rating: '7.5', rating_imdb: '  ' }, 'XTREAM.RATING'],
    ])('labels a rating according to its available source: %j', (item, key) => {
        fixture.componentRef.setInput('items', [{ name: 'Movie', ...item }]);
        fixture.detectChanges();

        const rating = fixture.debugElement.query(By.css('.rating'));
        expect(rating.injector.get(MatTooltip).message).toBe(key);
    });

    it('puts year and rating in one line under the title, off the cover', () => {
        fixture.componentRef.setInput('items', [
            { name: 'Copper Rain', year: '2025', rating: '8.1' },
            { name: 'Night Shift' },
        ]);
        fixture.detectChanges();

        const cards = fixture.nativeElement.querySelectorAll('mat-card');
        const meta = cards[0].querySelector('.title + .card-meta');
        expect(meta.querySelector('span').textContent).toBe('2025');
        expect(meta.querySelector('.rating').textContent).toContain('8.1');
        expect(
            cards[0].querySelector('.card-thumbnail-container').textContent
        ).not.toContain('8.1');
        expect(cards[1].querySelector('.card-meta')).toBeNull();
    });

    it('leaves a rating off channel cards', () => {
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('items', [
            { name: 'Aurora News', rating: '7.2' },
        ]);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).not.toContain('7.2');
    });

    it('renders live logo cards with stream icons', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel',
                stream_icon: 'channel-logo.png',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const card = fixture.debugElement.query(By.css('mat-card'));
        const image = fixture.debugElement.query(By.css('.stream-icon'));

        expect(card.nativeElement.classList).toContain('grid-card--logo');
        expect(image.nativeElement.getAttribute('src')).toBe(
            'channel-logo.png'
        );
    });

    it('tries the next artwork field when provider values are not strings', () => {
        fixture.componentRef.setInput('items', [
            {
                title: 'Synthetic Movie',
                poster_url: 0,
                cover: false,
                stream_icon: '  /synthetic-poster.png  ',
            },
        ]);

        fixture.detectChanges();

        const image = fixture.debugElement.query(By.css('.stream-icon'));
        expect(image.nativeElement.getAttribute('src')).toBe(
            '/synthetic-poster.png'
        );
    });

    it.each(['live', 'vod', 'series'] as const)(
        'does not render a redundant %s type badge in homogeneous grids',
        (type) => {
            fixture.componentRef.setInput('items', [
                { name: 'Catalog item', stream_icon: 'catalog-item.png' },
            ]);
            fixture.componentRef.setInput('type', type);
            fixture.detectChanges();
            expect(
                fixture.debugElement.query(By.css('.type-badge'))
            ).toBeNull();
        }
    );

    it('renders the live placeholder for logo cards without artwork', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel Without Logo',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const image = fixture.debugElement.query(By.css('.stream-icon'));
        const placeholder = fixture.debugElement.query(
            By.css('.stream-icon-placeholder')
        );
        const placeholderIcon = fixture.debugElement.query(
            By.css('.stream-icon-placeholder mat-icon')
        );

        expect(image).toBeNull();
        expect(placeholder).not.toBeNull();
        expect(placeholderIcon.nativeElement.textContent.trim()).toBe(
            'live_tv'
        );
    });

    it('treats Xtream blank icon URLs as missing live artwork', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel With Blank Icon',
                stream_icon: 'http://example.test/cs/etc/blank-icon.png',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const image = fixture.debugElement.query(By.css('.stream-icon'));
        const placeholderIcon = fixture.debugElement.query(
            By.css('.stream-icon-placeholder mat-icon')
        );

        expect(image).toBeNull();
        expect(placeholderIcon.nativeElement.textContent.trim()).toBe(
            'live_tv'
        );
    });

    it('renders the live placeholder when logo artwork fails to load', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Live Channel',
                stream_icon: 'broken-channel-logo.png',
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const image = fixture.debugElement.query(By.css('.stream-icon'));

        image.nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        const imageAfterError = fixture.debugElement.query(
            By.css('.stream-icon')
        );
        const placeholderIcon = fixture.debugElement.query(
            By.css('.stream-icon-placeholder mat-icon')
        );

        expect(imageAfterError).toBeNull();
        expect(placeholderIcon.nativeElement.textContent.trim()).toBe(
            'live_tv'
        );
    });

    it('shows the catch-up badge on live cards with a playable archive', () => {
        fixture.componentRef.setInput('items', [
            {
                name: 'Archive Channel',
                stream_icon: 'channel-logo.png',
                tv_archive: 1,
                tv_archive_duration: 7,
            },
        ]);
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const badge = fixture.debugElement.query(
            By.css('[data-test-id="grid-catchup-badge"]')
        );
        expect(badge).not.toBeNull();
        expect(badge.nativeElement.textContent).toContain('history');

        // The icon is aria-hidden — the status must also exist as
        // visually-hidden text for assistive technology.
        const srText = badge.query(By.css('.visually-hidden'));
        expect(srText.nativeElement.textContent).toContain('CATCHUP_AVAILABLE');
    });

    it('says on a grouped card how many versions it stands for', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Red Harbor', versionCount: 3 },
            { title: 'Blue River' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
        expect(
            fixture.debugElement.queryAll(
                By.css('[data-test-id="grid-versions-badge"]')
            )
        ).toHaveLength(1);
    });

    it('lists the formats of a grouped card in the line below its title', () => {
        fixture.componentRef.setInput('items', [
            {
                title: 'Red Harbor',
                versionCount: 2,
                versionFormats: ['4K', 'HD'],
            },
            { title: 'Blue River', versionCount: 3, versionFormats: ['4K'] },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
        const texts = (id: string) =>
            fixture.debugElement
                .queryAll(By.css(`[data-test-id="${id}"]`))
                .map((element) => element.nativeElement.textContent.trim());
        expect(texts('grid-version-formats')).toEqual(['4K · HD', '4K']);
        expect(texts('grid-meta')).toEqual(['4K · HD', '4K']);
        // Only where the formats do not account for every version.
        expect(texts('grid-versions-badge')).toHaveLength(1);
    });

    it('names the languages behind a card below its title', () => {
        fixture.componentRef.setInput('items', [
            {
                title: 'Red Harbor',
                languages: [
                    { code: 'de', subtitles: false, preferred: true },
                    { code: 'ar', subtitles: true, preferred: false },
                    { code: 'fr', subtitles: false, preferred: false },
                ],
            },
            { title: 'Blue River', languages: [] },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();

        const lines = fixture.debugElement.queryAll(
            By.css('[data-test-id="grid-languages"] .languages')
        );
        expect(lines).toHaveLength(1);
        expect(
            Array.from<HTMLElement>(lines[0].nativeElement.children).map(
                (part) => [part.textContent, part.className]
            )
        ).toEqual([
            ['DE', 'own'],
            ['AR (PORTALS.LABELS.SUBTITLED)', ''],
            ['+1', 'rest'],
            // Takes the place of the second code on a narrow card
            ['+2', 'rest rest--narrow'],
        ]);
    });

    it('hides the catch-up badge for live cards without a playable archive', () => {
        fixture.componentRef.setInput('items', [
            { name: 'Flag Only', tv_archive: 1, tv_archive_duration: 0 },
            { name: 'No Archive', tv_archive: 0, tv_archive_duration: 7 },
            { name: 'Legacy Row' },
        ]);
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        expect(
            fixture.debugElement.queryAll(
                By.css('[data-test-id="grid-catchup-badge"]')
            )
        ).toHaveLength(0);
    });

    it('never shows the catch-up badge on VOD grids', () => {
        fixture.componentRef.setInput('items', [
            {
                title: 'Some Movie',
                tv_archive: 1,
                tv_archive_duration: 7,
            },
        ]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(
            fixture.debugElement.query(
                By.css('[data-test-id="grid-catchup-badge"]')
            )
        ).toBeNull();
    });

    it('renders raw titles while prefix stripping is disabled', () => {
        fixture.componentRef.setInput('items', [{ name: 'US | CNN' }]);
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        const title = fixture.debugElement.query(By.css('.title'));
        expect(title.nativeElement.textContent.trim()).toBe('US | CNN');
    });

    it('falls back to a placeholder title for items without a name', () => {
        fixture.componentRef.setInput('items', [{}]);

        fixture.detectChanges();

        const title = fixture.debugElement.query(By.css('.title'));
        expect(title.nativeElement.textContent.trim()).toBe('PORTALS.UNTITLED');
    });
});

describe('GridListComponent with strip country prefix enabled', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { stripCountryPrefix: signal(true) },
                },
            ],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
    });

    const renderedTitle = () =>
        fixture.debugElement
            .query(By.css('.title'))
            .nativeElement.textContent.trim();

    it('strips prefixes from live grid titles', () => {
        fixture.componentRef.setInput('items', [{ name: 'US | CNN' }]);
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        expect(renderedTitle()).toBe('CNN');
    });

    it('keeps VOD titles untouched', () => {
        fixture.componentRef.setInput('items', [{ title: 'US | Some Movie' }]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(renderedTitle()).toBe('US | Some Movie');
    });
});

describe('GridListComponent posters-only wall', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let showCoverTitles: ReturnType<typeof signal<boolean>>;

    beforeEach(async () => {
        showCoverTitles = signal(false);
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { showCoverTitles },
                },
            ],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
    });

    const overlay = () =>
        fixture.debugElement.query(By.css('.cover-title-overlay'));

    it('replaces the title row with a hover overlay on VOD covers', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).toContain(
            'grid-list--posters-only'
        );
        expect(fixture.debugElement.query(By.css('.title'))).toBeNull();
        expect(overlay().nativeElement.textContent.trim()).toBe('Blade Runner');
        expect(overlay().nativeElement.classList).not.toContain(
            'cover-title-overlay--pinned'
        );
    });

    it('moves the rating into the overlay and keeps it readable', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Copper Rain', poster_url: 'rain.jpg', rating: '8.1' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();

        expect(overlay().nativeElement.textContent).toContain('8.1');
        expect(
            fixture.debugElement.query(By.css('mat-card > .visually-hidden'))
                .nativeElement.textContent
        ).toBe('8.1');
    });

    it('names the formats of a grouped card on the cover and in the overlay', () => {
        fixture.componentRef.setInput('items', [
            {
                title: 'Red Harbor',
                poster_url: 'red-harbor.jpg',
                rating: '8',
                versionCount: 2,
                versionFormats: ['4K', 'HD'],
            },
            {
                title: 'Blue River',
                poster_url: 'blue-river.jpg',
                versionCount: 3,
                versionFormats: ['4K'],
            },
            { title: 'Green Hill', poster_url: 'green-hill.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();

        const texts = (selector: string) =>
            fixture.debugElement
                .queryAll(By.css(selector))
                .map((element) =>
                    element.nativeElement.textContent
                        .replace(/\s+/g, ' ')
                        .trim()
                );
        expect(texts('[data-test-id="grid-versions-badge"]')).toEqual([
            '4K · HD',
            'PORTALS.MULTI_SOURCE.VERSIONS',
        ]);
        const meta = texts('.cover-title-overlay__meta');
        expect(meta).toHaveLength(2);
        expect(meta[0]).toMatch(/8\.0.*4K · HD$/);
        expect(meta[1]).toMatch(/^4K.*VERSIONS$/);
    });

    it('pins the overlay open when the item has no cover to identify it', () => {
        fixture.componentRef.setInput('items', [{ title: 'No Poster Film' }]);
        fixture.componentRef.setInput('type', 'vod');

        fixture.detectChanges();

        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );
    });

    it('pins the overlay once the cover fails to load', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Broken Poster Film', poster_url: 'broken.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
        expect(overlay().nativeElement.classList).not.toContain(
            'cover-title-overlay--pinned'
        );

        fixture.debugElement
            .query(By.css('.stream-icon'))
            .nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        // The template re-renders the default poster, and the overlay
        // stays open because that poster identifies nothing.
        expect(
            fixture.debugElement
                .query(By.css('.stream-icon'))
                .nativeElement.getAttribute('src')
        ).toContain('default-poster.png');
        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );
    });

    it('keeps the title row on live channel grids regardless of the setting', () => {
        fixture.componentRef.setInput('items', [
            { name: 'CNN', stream_icon: 'cnn.png' },
        ]);
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).not.toContain(
            'grid-list--posters-only'
        );
        expect(
            fixture.debugElement.query(By.css('.title')).nativeElement
                .textContent
        ).toContain('CNN');
        expect(overlay()).toBeNull();
    });

    it('keeps the title row while an in-section search filters the grid', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.componentRef.setInput('searchTerm', 'blade');

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).not.toContain(
            'grid-list--posters-only'
        );
        expect(
            fixture.debugElement.query(By.css('.title')).nativeElement
                .textContent
        ).toContain('Blade Runner');
        expect(overlay()).toBeNull();

        fixture.componentRef.setInput('searchTerm', '   ');
        fixture.detectChanges();

        expect(fixture.debugElement.query(By.css('.title'))).toBeNull();
        expect(overlay()).not.toBeNull();
    });

    it('names a card by its cover while the title is not rendered', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
            { title: 'No Cover' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();

        const covers = fixture.debugElement.queryAll(By.css('.stream-icon'));
        expect(
            covers.map((cover) => cover.nativeElement.getAttribute('alt'))
        ).toEqual(['Blade Runner', 'No Cover']);
    });

    it('restores the title row as soon as the setting is switched back on', () => {
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
        expect(fixture.debugElement.query(By.css('.title'))).toBeNull();

        showCoverTitles.set(true);
        fixture.detectChanges();

        expect(
            fixture.debugElement.query(By.css('.title')).nativeElement
                .textContent
        ).toContain('Blade Runner');
        expect(overlay()).toBeNull();
    });
});

describe('GridListComponent keyboard access', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: [{ provide: SettingsStore, useValue: {} }],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
        fixture.componentRef.setInput('items', [
            { title: 'Blade Runner', poster_url: 'blade-runner.jpg' },
        ]);
        fixture.componentRef.setInput('type', 'vod');
        fixture.detectChanges();
    });

    it('exposes each card as a focusable button named after the item', () => {
        const card = fixture.debugElement.query(By.css('mat-card'))
            .nativeElement as HTMLElement;

        expect(card.getAttribute('role')).toBe('button');
        expect(card.getAttribute('tabindex')).toBe('0');
        // Named by its content: the title is on the card, so the cover must
        // not repeat it.
        expect(card.hasAttribute('aria-label')).toBe(false);
        expect(card.querySelector('.title')?.textContent).toBe('Blade Runner');
        expect(card.querySelector('.stream-icon')?.getAttribute('alt')).toBe(
            ''
        );
    });

    it('activates a card with Enter and Space without scrolling the grid', () => {
        const clicked = jest.fn();
        fixture.componentInstance.itemClicked.subscribe(clicked);
        const card = fixture.debugElement.query(By.css('mat-card'));

        card.triggerEventHandler('keydown.enter', new KeyboardEvent('keydown'));
        const space = new KeyboardEvent('keydown', {
            key: ' ',
            cancelable: true,
        });
        card.triggerEventHandler('keydown.space', space);

        expect(clicked).toHaveBeenCalledTimes(2);
        expect(space.defaultPrevented).toBe(true);
    });
    it('distinguishes paused partial results from exhausted filtered results and emits recovery actions', () => {
        fixture.componentRef.setInput('items', []);
        fixture.componentRef.setInput('refinementActive', true);
        fixture.componentRef.setInput('sourceHasMore', true);
        fixture.componentRef.setInput('loadMorePaused', true);
        const resume = jest.fn();
        const clear = jest.fn();
        fixture.componentInstance.continueLoading.subscribe(resume);
        fixture.componentInstance.clearRefinement.subscribe(clear);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'WORKSPACE.REFINE_HIDE_WATCHED_PARTIAL'
        );
        fixture.nativeElement.querySelector('.grid-list__tail button').click();
        fixture.nativeElement
            .querySelector('.grid-filter-clear button')
            .click();
        expect(resume).toHaveBeenCalledTimes(1);
        expect(clear).toHaveBeenCalledTimes(1);
        fixture.componentRef.setInput('sourceHasMore', false);
        fixture.componentRef.setInput('loadMorePaused', false);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'WORKSPACE.REFINE_HIDE_WATCHED_EMPTY'
        );
        expect(
            fixture.nativeElement.querySelector('.grid-list__tail')
        ).toBeNull();
    });
});
