import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import {
    TmdbEnrichmentService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import { XtreamActorRouteComponent } from './xtream-actor-route.component';

/**
 * "This portal" scope: a credit is available when the loaded Xtream catalog
 * holds a title of the same kind (movie vs series) under that name.
 */
describe('XtreamActorRouteComponent — portal matches', () => {
    const navigate = jest.fn();
    const vodStreams = signal<unknown[]>([]);
    const serialStreams = signal<unknown[]>([]);
    let getPersonDetails: jest.Mock;

    const person = {
        id: 1,
        name: 'Ada Example',
        combined_credits: {
            cast: [
                {
                    id: 10,
                    media_type: 'movie',
                    title: 'Harbor Lights',
                    release_date: '2001-01-01',
                    character: 'Lead',
                },
                {
                    id: 11,
                    media_type: 'tv',
                    name: 'Quiet Valley',
                    first_air_date: '2010-01-01',
                    character: 'Host',
                },
                {
                    id: 12,
                    media_type: 'movie',
                    title: 'Not In Catalog',
                    release_date: '2005-01-01',
                    character: 'Cameo',
                },
            ],
            crew: [],
        },
    };

    async function createComponent(): Promise<XtreamActorRouteComponent> {
        const component = TestBed.runInInjectionContext(
            () => new XtreamActorRouteComponent()
        );
        TestBed.tick();
        await Promise.resolve();
        await Promise.resolve();
        TestBed.tick();
        return component;
    }

    beforeEach(() => {
        navigate.mockReset();
        getPersonDetails = jest.fn().mockResolvedValue(person);
        vodStreams.set([
            { name: 'Harbor Lights', stream_id: 5, category_id: 3 },
            // A series with a movie's name must not match a movie credit
            { name: 'Quiet Valley', stream_id: 6, category_id: 3 },
        ]);
        serialStreams.set([
            { name: 'Quiet Valley', series_id: 9, category_id: 4 },
        ]);
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: { navigate } },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({ personId: '1' }),
                        snapshot: {
                            params: { personId: '1' },
                            pathFromRoot: [],
                        },
                    },
                },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { back: jest.fn() },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        vodStreams,
                        serialStreams,
                        currentPlaylist: () => ({ id: 'pl-1' }),
                    },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        getPersonDetails: (...args: unknown[]) =>
                            getPersonDetails(...args),
                    },
                },
                {
                    provide: TmdbRuntimeService,
                    useValue: { language: () => 'en-US' },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: false,
                        matchTitles: jest.fn(),
                        visibleMatches: (matches: unknown[]) => matches,
                    },
                },
            ],
        });
    });

    it('marks the credits the loaded catalog holds, by media type', async () => {
        const component = await createComponent();

        const availability = Object.fromEntries(
            component.items().map((item) => [item.title, item.available])
        );
        expect(availability).toEqual({
            'Harbor Lights': true,
            'Quiet Valley': true,
            'Not In Catalog': false,
        });
        expect(component.showAvailabilityFilter()).toBe(true);
    });

    it('matches a catalog named in another language than the app', async () => {
        // A Cyrillic catalog: one file under its translated title, one
        // under the original title of a foreign film
        vodStreams.set([
            { name: 'Огни гавани (2001)', stream_id: 5, category_id: 3 },
            { name: 'Le Train de nuit', stream_id: 7, category_id: 3 },
            { name: 'Другой фильм', stream_id: 8, category_id: 3 },
        ]);
        serialStreams.set([]);
        getPersonDetails.mockImplementation(
            async (_id: number, language?: string) => ({
                ...person,
                combined_credits: {
                    cast: [
                        {
                            id: 10,
                            media_type: 'movie',
                            title:
                                language === 'ru-RU'
                                    ? 'Огни гавани'
                                    : 'Harbor Lights',
                            release_date: '2001-01-01',
                        },
                        {
                            id: 13,
                            media_type: 'movie',
                            title: 'Night Train',
                            original_title: 'Le Train de nuit',
                            release_date: '2003-01-01',
                        },
                    ],
                    crew: [],
                },
            })
        );

        const component = await createComponent();

        expect(getPersonDetails).toHaveBeenCalledWith(1, 'ru-RU');
        const availability = Object.fromEntries(
            component.items().map((item) => [item.title, item.available])
        );
        expect(availability).toEqual({
            'Harbor Lights': true,
            'Night Train': true,
        });
    });

    it('opens a matched series in the series section of this portal', async () => {
        const component = await createComponent();
        const series = component
            .items()
            .find((item) => item.title === 'Quiet Valley');

        expect(series).toBeDefined();
        component.openItem(series as NonNullable<typeof series>);

        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'pl-1',
            'series',
            '4',
            9,
        ]);
    });
});
