import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { DownloadItem } from '@iptvnator/services/downloads';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from './download-library.viewmodel';
import { DownloadLibraryComponent } from './download-library.component';

const TRANSLATIONS = {
    DOWNLOADS: {
        ARTWORK_UNAVAILABLE: 'Artwork unavailable',
        COPY_URL: 'Copy download URL',
        EPISODE: 'Episode',
        EPISODE_COUNT_ONE: '1 episode',
        EPISODE_COUNT_OTHER: '{{count}} episodes',
        MORE_ACTIONS: 'More actions',
        MOVIE: 'Movie',
        OFFLINE: 'Offline',
        OPEN_ARTWORK: 'Open details: {{title}} artwork',
        OPEN_DETAILS: 'Open details',
        OPEN_EPISODES: 'Open downloaded episodes',
        PLAY: 'Play',
        READY_TO_WATCH: 'Ready to watch',
        REMOVE_FROM_MANAGER: 'Remove from manager',
        REVEAL: 'Show in folder',
        SEASON: 'Season {{season}}',
        SEASON_RANGE: 'Seasons {{first}}–{{last}}',
        SERIES: 'Series',
    },
    PORTALS: {
        MULTI_SOURCE: {
            SOURCE: 'Source',
        },
    },
};

function item(overrides: Partial<DownloadItem>): DownloadItem {
    return {
        id: 1,
        playlistId: 'playlist-a',
        xtreamId: 101,
        contentType: 'vod',
        title: 'Download',
        url: 'https://media.example.test/download',
        status: 'completed',
        bytesDownloaded: 2_500_000,
        ...overrides,
    };
}

const MOVIE = item({
    id: 9,
    title: 'Moonrise',
    posterUrl: 'https://media.example.test/moonrise.jpg',
});
const SERIES_MEMBERS = [
    item({
        id: 11,
        xtreamId: 201,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 1,
        episodeNumber: 2,
        title: 'Northwind - S01E02 - Harbour',
    }),
    item({
        id: 12,
        xtreamId: 202,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 1,
        episodeNumber: 5,
        title: 'Northwind - S01E05 - Crossing',
    }),
    item({
        id: 13,
        xtreamId: 203,
        contentType: 'episode',
        seriesXtreamId: 77,
        seasonNumber: 2,
        episodeNumber: 1,
        title: 'Northwind - S02E01 - Return',
    }),
] as const;
const SERIES: DownloadSeriesCardViewModel = {
    kind: 'series',
    key: 'series:playlist-a:77',
    representative: SERIES_MEMBERS[2],
    members: SERIES_MEMBERS,
    seriesXtreamId: 77,
    title: 'Northwind',
    posterUrl: 'https://media.example.test/northwind.jpg',
    newestTimestamp: 3,
    sourceName: 'Living room',
    trackedBytes: 7_500_000,
    firstSeason: 1,
    lastSeason: 2,
};
const FALLBACK_EPISODE = item({
    id: 21,
    xtreamId: 301,
    contentType: 'episode',
    seriesXtreamId: undefined,
    seasonNumber: 2,
    episodeNumber: 4,
    title: 'Legacy episode',
    posterUrl: 'https://media.example.test/broken.jpg',
});
const ENTITIES: readonly DownloadLibraryEntity[] = [
    {
        kind: 'movie',
        key: 'movie:9',
        item: MOVIE,
        newestTimestamp: 4,
        sourceName: 'Cinema',
        trackedBytes: 2_500_000,
    },
    SERIES,
    {
        kind: 'episode',
        key: 'episode:21',
        item: FALLBACK_EPISODE,
        newestTimestamp: 2,
        sourceName: 'Archive',
        trackedBytes: 2_500_000,
        episodeLabel: 'S02E04',
    },
];

describe('DownloadLibraryComponent', () => {
    let fixture: ComponentFixture<DownloadLibraryComponent>;
    let component: DownloadLibraryComponent;

    it('plays an archive card locally instead of opening provider details', async () => {
        const archive = item({
            contentType: 'catchup',
            catchup: {
                channelName: 'News TV',
                startTimestamp: 1788800000,
                stopTimestamp: 1788803600,
            },
        });
        fixture.componentRef.setInput('entities', [
            {
                kind: 'catchup',
                key: 'catchup:1',
                item: archive,
                newestTimestamp: 0,
                sourceName: 'Source',
                trackedBytes: 0,
            },
        ]);
        await fixture.whenStable();
        const actions = vi.fn(),
            open = vi.fn();
        component.itemAction.subscribe(actions);
        component.openRequested.subscribe(open);
        fixture.nativeElement
            .querySelector('.download-library__title-button')
            .click();
        expect(actions).toHaveBeenCalledWith({ type: 'play', item: archive });
        expect(open).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain('News TV');
    });

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                DownloadLibraryComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        TestBed.inject(TranslateService).setTranslation('en', TRANSLATIONS);
        TestBed.inject(TranslateService).use('en');
        fixture = TestBed.createComponent(DownloadLibraryComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('entities', ENTITIES);
        await fixture.whenStable();
    });

    afterEach(() => {
        document
            .querySelectorAll('.cdk-overlay-container')
            .forEach((element) => element.remove());
    });

    function byTestId(testId: string): HTMLElement {
        const element = fixture.nativeElement.querySelector(
            `[data-test-id="${testId}"]`
        ) as HTMLElement | null;
        if (!element) {
            throw new Error(`Missing element: ${testId}`);
        }
        return element;
    }

    function button(container: ParentNode, label: string): HTMLButtonElement {
        const element = Array.from(container.querySelectorAll('button')).find(
            (candidate) => candidate.getAttribute('aria-label') === label
        );
        if (!element) {
            throw new Error(`Missing button: ${label}`);
        }
        return element as HTMLButtonElement;
    }

    async function click(element: HTMLElement): Promise<void> {
        element.click();
        await fixture.whenStable();
    }

    async function clickMenuAction(
        card: HTMLElement,
        triggerLabel: string,
        actionLabel: string
    ): Promise<void> {
        await click(button(card, triggerLabel));
        await click(button(document, actionLabel));
    }

    it('renders movie, grouped-series, and fallback-episode identities', () => {
        const section = byTestId('downloads-library-section');
        expect(section.getAttribute('aria-labelledby')).toBe(
            'downloads-library-heading'
        );
        expect(
            section.querySelector('#downloads-library-heading')?.textContent
        ).toContain('Ready to watch');
        const movieCard = byTestId('download-library-movie-9');
        const seriesCard = byTestId('download-library-series-playlist-a-77');
        const fallbackEpisodeCard = byTestId('download-library-episode-21');

        expect(movieCard.getAttribute('data-test-id')).toBe(
            'download-library-movie-9'
        );
        expect(movieCard.textContent).toContain('Moonrise');
        expect(seriesCard.textContent).toContain('3 episodes');
        expect(seriesCard.textContent).toContain('Seasons 1–2');
        expect(fallbackEpisodeCard.textContent).toContain('S02E04');
        expect(fallbackEpisodeCard.textContent).toContain('Episode');
    });

    it('keeps ready cards free of size, source, and toolbar chrome', () => {
        const section = byTestId('downloads-library-section');
        const movieCard = byTestId('download-library-movie-9');
        const seriesCard = byTestId('download-library-series-playlist-a-77');
        const episodeCard = byTestId('download-library-episode-21');

        expect(section.textContent).not.toContain('Offline');
        expect(movieCard.textContent).not.toContain('Cinema');
        expect(seriesCard.textContent).not.toContain('Living room');
        expect(episodeCard.textContent).not.toContain('Archive');
        expect(movieCard.textContent).not.toContain('2.4 MB');
        expect(
            movieCard.querySelector('.download-library__actions')
        ).toBeNull();
        expect(
            Array.from(movieCard.querySelectorAll('button')).find(
                (candidate) =>
                    candidate.getAttribute('aria-label') === 'Play: Moonrise'
            )
        ).toBeUndefined();
    });

    it('renders the section heading with a presentational count badge', () => {
        const heading = fixture.nativeElement.querySelector(
            '#downloads-library-heading'
        ) as HTMLElement;
        const badge = heading.querySelector('.app-count-badge');

        expect(heading.textContent).toContain('Ready to watch');
        expect(badge?.textContent?.trim()).toBe('3');
        expect(badge?.getAttribute('aria-hidden')).toBe('true');
    });

    it('puts the movie source ahead of its ordered overflow commands', async () => {
        const card = byTestId('download-library-movie-9');

        await click(button(card, 'More actions: Moonrise'));

        const header = document.querySelector<HTMLElement>(
            '.download-source-menu-header'
        );
        const play = button(document, 'Play: Moonrise');
        const reveal = button(document, 'Show in folder: Moonrise');
        const copy = button(document, 'Copy download URL: Moonrise');
        const remove = button(document, 'Remove from manager: Moonrise');
        expect(header?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Source Cinema'
        );
        expect(
            header &&
                header.compareDocumentPosition(play) &
                    Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            play.compareDocumentPosition(reveal) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            reveal.compareDocumentPosition(copy) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            copy.compareDocumentPosition(remove) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it('opens downloaded episodes from the series overflow without a file action', async () => {
        const card = byTestId('download-library-series-playlist-a-77');
        const episodeGroups: DownloadSeriesCardViewModel[] = [];
        const actions: unknown[] = [];
        component.episodesOpened.subscribe((group) =>
            episodeGroups.push(group)
        );
        component.itemAction.subscribe((action) => actions.push(action));

        await click(button(card, 'More actions: Northwind'));

        const header = document.querySelector<HTMLElement>(
            '.download-source-menu-header'
        );
        expect(header?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Source Living room'
        );
        await click(button(document, 'Open downloaded episodes: Northwind'));

        expect(episodeGroups).toEqual([SERIES]);
        expect(actions).toEqual([]);
    });

    it('omits the named library section when no completed entity is visible', async () => {
        fixture.componentRef.setInput('entities', []);
        await fixture.whenStable();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="downloads-library-section"]'
            )
        ).toBeNull();
    });

    it('uses a singular episode count for a one-file series group', async () => {
        fixture.componentRef.setInput('entities', [
            {
                ...SERIES,
                members: [SERIES_MEMBERS[0]],
                representative: SERIES_MEMBERS[0],
            },
        ]);
        await fixture.whenStable();

        expect(
            byTestId('download-library-series-playlist-a-77').textContent
        ).toContain('1 episode');
    });

    it('opens movie details from artwork and title without playing locally', async () => {
        const card = byTestId('download-library-movie-9');
        const opened: DownloadItem[] = [];
        const actions: unknown[] = [];
        component.openRequested.subscribe((selected) => opened.push(selected));
        component.itemAction.subscribe((action) => actions.push(action));

        await click(button(card, 'Open details: Moonrise artwork'));
        await click(button(card, 'Open details: Moonrise'));

        expect(opened).toEqual([MOVIE, MOVIE]);
        expect(actions).toEqual([]);
    });

    it('opens orphaned movie details without source-dependent disabled semantics', async () => {
        const card = byTestId('download-library-movie-9');
        const artwork = button(card, 'Open details: Moonrise artwork');
        const title = button(card, 'Open details: Moonrise');
        const opened: DownloadItem[] = [];
        component.openRequested.subscribe((item) => opened.push(item));

        expect(artwork.disabled).toBe(false);
        expect(title.disabled).toBe(false);
        expect(artwork.getAttribute('aria-disabled')).toBeNull();
        expect(title.getAttribute('aria-disabled')).toBeNull();

        await click(artwork);
        await click(title);
        expect(opened).toEqual([MOVIE, MOVIE]);
    });

    it('keeps every movie file command local behind the overflow menu', async () => {
        const card = byTestId('download-library-movie-9');
        const actions: unknown[] = [];
        component.itemAction.subscribe((action) => actions.push(action));

        await clickMenuAction(card, 'More actions: Moonrise', 'Play: Moonrise');
        await clickMenuAction(
            card,
            'More actions: Moonrise',
            'Show in folder: Moonrise'
        );
        await clickMenuAction(
            card,
            'More actions: Moonrise',
            'Copy download URL: Moonrise'
        );
        await clickMenuAction(
            card,
            'More actions: Moonrise',
            'Remove from manager: Moonrise'
        );

        expect(actions).toEqual([
            { type: 'play', item: MOVIE },
            { type: 'reveal', item: MOVIE },
            { type: 'copy-url', item: MOVIE },
            { type: 'remove', item: MOVIE },
        ]);
    });

    it('opens grouped-series details from both real navigation buttons', async () => {
        const card = byTestId('download-library-series-playlist-a-77');
        const opened: DownloadItem[] = [];
        component.openRequested.subscribe((selected) => opened.push(selected));

        const artwork = button(card, 'Open details: Northwind artwork');
        const title = button(card, 'Open details: Northwind');
        expect(artwork.tagName).toBe('BUTTON');
        expect(title.tagName).toBe('BUTTON');

        artwork.focus();
        expect(document.activeElement).toBe(artwork);
        await click(artwork);
        await click(title);

        expect(opened).toEqual([SERIES.representative, SERIES.representative]);
    });

    it('disables pending grouped-series navigation without blocking local episodes', async () => {
        fixture.componentRef.setInput(
            'pendingIds',
            new Set([SERIES.representative.id])
        );
        await fixture.whenStable();
        const card = byTestId('download-library-series-playlist-a-77');
        const artwork = button(card, 'Open details: Northwind artwork');
        const title = button(card, 'Open details: Northwind');
        const episodes = button(card, 'Open downloaded episodes: Northwind');
        const opened: DownloadItem[] = [];
        const episodeGroups: DownloadSeriesCardViewModel[] = [];
        component.openRequested.subscribe((item) => opened.push(item));
        component.episodesOpened.subscribe((group) =>
            episodeGroups.push(group)
        );

        expect(artwork.disabled).toBe(true);
        expect(title.disabled).toBe(true);
        expect(episodes.disabled).toBe(false);

        artwork.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        title.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await fixture.whenStable();
        expect(opened).toEqual([]);

        await click(
            button(
                byTestId('download-library-movie-9'),
                'Open details: Moonrise artwork'
            )
        );
        expect(opened).toEqual([MOVIE]);

        await click(episodes);
        expect(episodeGroups).toEqual([SERIES]);
    });

    it('opens orphaned series navigation while keeping episodes local', async () => {
        const card = byTestId('download-library-series-playlist-a-77');
        const artwork = button(card, 'Open details: Northwind artwork');
        const title = button(card, 'Open details: Northwind');
        const episodes = button(card, 'Open downloaded episodes: Northwind');
        const opened: DownloadItem[] = [];
        component.openRequested.subscribe((item) => opened.push(item));

        expect(artwork.disabled).toBe(false);
        expect(title.disabled).toBe(false);
        expect(artwork.getAttribute('aria-disabled')).toBeNull();
        expect(title.getAttribute('aria-disabled')).toBeNull();
        expect(episodes.disabled).toBe(false);

        artwork.focus();
        expect(document.activeElement).toBe(artwork);

        await click(artwork);
        await click(title);
        expect(opened).toEqual([SERIES.representative, SERIES.representative]);
    });

    it('opens the downloaded episode group from its count control', async () => {
        const opened: DownloadSeriesCardViewModel[] = [];
        component.episodesOpened.subscribe((group) => opened.push(group));

        await click(
            button(
                byTestId('download-library-series-playlist-a-77'),
                'Open downloaded episodes: Northwind'
            )
        );

        expect(opened).toEqual([SERIES]);
    });

    it('opens a fallback-episode detail from artwork and title, playing only via the menu', async () => {
        const card = byTestId('download-library-episode-21');
        const itemActions: unknown[] = [];
        const opened: DownloadItem[] = [];
        component.itemAction.subscribe((action) => itemActions.push(action));
        component.openRequested.subscribe((selected) => opened.push(selected));

        expect(
            card.querySelector('[data-test-id="download-library-series-open"]')
        ).toBeNull();
        const artwork = card.querySelector(
            '.download-library__artwork-button'
        ) as HTMLButtonElement;
        const title = card.querySelector(
            '.download-library__title-button'
        ) as HTMLButtonElement;

        expect(artwork.getAttribute('aria-label')).toBe(
            'Open details: Legacy episode artwork'
        );
        expect(title.getAttribute('aria-label')).toBe(
            'Open details: Legacy episode'
        );
        await click(artwork);
        await click(title);
        expect(opened).toEqual([FALLBACK_EPISODE, FALLBACK_EPISODE]);
        expect(itemActions).toEqual([]);

        await clickMenuAction(
            card,
            'More actions: Legacy episode',
            'Play: Legacy episode'
        );
        expect(itemActions).toEqual([{ type: 'play', item: FALLBACK_EPISODE }]);
    });

    it('disables every local command while the concrete item is pending', async () => {
        fixture.componentRef.setInput('pendingIds', new Set([9, 21]));
        await fixture.whenStable();

        for (const [testId, title] of [
            ['download-library-movie-9', MOVIE.title],
            ['download-library-episode-21', FALLBACK_EPISODE.title],
        ]) {
            const buttons = Array.from(
                byTestId(testId).querySelectorAll('button')
            );
            expect(buttons.map((el) => el.getAttribute('aria-label'))).toEqual(
                expect.arrayContaining([
                    `Open details: ${title} artwork`,
                    `Open details: ${title}`,
                    `More actions: ${title}`,
                ])
            );
            for (const button of buttons) {
                expect(button.disabled).toBe(true);
            }
        }
    });

    it('shows cached offline posters for movies and grouped series', async () => {
        const cachedMovie = `iptvnator-artwork://image/${'a'.repeat(64)}`;
        const cachedSeries = `iptvnator-artwork://image/${'b'.repeat(64)}`;
        fixture.componentRef.setInput('entities', [
            {
                ...ENTITIES[0],
                item: {
                    ...MOVIE,
                    offlineArtwork: { [MOVIE.posterUrl ?? '']: cachedMovie },
                },
            },
            {
                ...SERIES,
                members: [
                    SERIES_MEMBERS[0],
                    {
                        ...SERIES_MEMBERS[1],
                        offlineArtwork: {
                            [SERIES.posterUrl ?? '']: cachedSeries,
                        },
                    },
                ],
            },
            ENTITIES[2],
        ]);
        await fixture.whenStable();

        const source = (testId: string) =>
            (byTestId(testId).querySelector('img') as HTMLImageElement).src;
        expect(source('download-library-movie-9')).toBe(cachedMovie);
        expect(source('download-library-series-playlist-a-77')).toBe(
            cachedSeries
        );
        expect(source('download-library-episode-21')).toBe(
            FALLBACK_EPISODE.posterUrl
        );
    });

    it('replaces broken artwork with one semantic placeholder', async () => {
        const card = byTestId('download-library-episode-21');
        const image = card.querySelector('img') as HTMLImageElement;

        image.dispatchEvent(new Event('error'));
        await fixture.whenStable();

        expect(card.querySelector('img')).toBeNull();
        const placeholders = card.querySelectorAll(
            '[role="img"][aria-label="Artwork unavailable: Legacy episode"]'
        );
        expect(placeholders).toHaveLength(1);
    });

    it('shows the cached poster after the remote poster failed', async () => {
        const card = () => byTestId('download-library-episode-21');
        (card().querySelector('img') as HTMLImageElement).dispatchEvent(
            new Event('error')
        );
        await fixture.whenStable();
        expect(card().querySelector('img')).toBeNull();

        const cached = `iptvnator-artwork://image/${'f'.repeat(64)}`;
        fixture.componentRef.setInput('entities', [
            ENTITIES[0],
            ENTITIES[1],
            {
                ...ENTITIES[2],
                item: {
                    ...FALLBACK_EPISODE,
                    offlineArtwork: {
                        [FALLBACK_EPISODE.posterUrl ?? '']: cached,
                    },
                },
            },
        ]);
        await fixture.whenStable();

        expect((card().querySelector('img') as HTMLImageElement).src).toBe(
            cached
        );
    });

    it('shows a repaired cached poster again at the same URL', async () => {
        const card = () => byTestId('download-library-episode-21');
        const cached = `iptvnator-artwork://image/${'9'.repeat(64)}`;
        const withEpisode = (episode: DownloadItem) => [
            ENTITIES[0],
            ENTITIES[1],
            { ...ENTITIES[2], item: episode },
        ];
        const cachedEpisode: DownloadItem = {
            ...FALLBACK_EPISODE,
            offlineArtwork: { [FALLBACK_EPISODE.posterUrl ?? '']: cached },
        };

        fixture.componentRef.setInput('entities', withEpisode(cachedEpisode));
        await fixture.whenStable();
        (card().querySelector('img') as HTMLImageElement).dispatchEvent(
            new Event('error')
        );
        await fixture.whenStable();
        expect(card().querySelector('img')).toBeNull();

        // The deleted file is dropped from the cache: the remote URL returns.
        fixture.componentRef.setInput(
            'entities',
            withEpisode(FALLBACK_EPISODE)
        );
        await fixture.whenStable();
        // The refetched file is reported again under the same local URL.
        fixture.componentRef.setInput('entities', withEpisode(cachedEpisode));
        await fixture.whenStable();

        expect((card().querySelector('img') as HTMLImageElement).src).toBe(
            cached
        );
    });

    it('uses the shared cover-grid sizing contract', () => {
        const styles = readFileSync(
            join(__dirname, 'download-library.component.scss'),
            'utf8'
        );

        expect(styles).toContain('var(--cover-grid-min-width, 148px)');
        expect(styles).toContain('var(--cover-gap, 16px)');
        expect(styles).not.toContain(
            'grid-template-columns: repeat(2, minmax(0, 1fr))'
        );
    });

    it('uses native disabled states for ready-card action styling', () => {
        const styles = readFileSync(
            join(__dirname, 'download-library.component.scss'),
            'utf8'
        );
        const disabledRule =
            styles.match(/button:disabled\s*\{([^}]*)\}/)?.[1] ?? '';

        // Dashboard rail card language: the card lifts, the artwork never
        // zooms.
        expect(styles).not.toContain('scale(');
        expect(styles).not.toContain("[aria-disabled='true']");
        expect(styles).not.toContain('&--disabled');
        expect(disabledRule).toContain('cursor: default');
        expect(disabledRule).toContain('opacity: 0.48');
    });
});
