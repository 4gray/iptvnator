import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access/workspace-back';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import {
    TmdbEnrichmentService,
    TmdbRuntimeService,
} from '@iptvnator/shared/tmdb-runtime';
import { createActorRouteState } from './actor-route.state';

function person(id: number, name: string) {
    return {
        id,
        name,
        combined_credits: {
            cast: [
                {
                    id: id * 10,
                    media_type: 'movie',
                    title: `${name} movie`,
                    release_date: '2001-01-01',
                    character: 'Lead',
                },
            ],
            crew: [],
        },
    };
}

describe('createActorRouteState', () => {
    const params = new BehaviorSubject<Record<string, string>>({
        personId: '1',
    });
    const back = vi.fn();
    let getPersonDetails: Mock;
    let matchTitles: Mock;
    let catalogMatchAvailable: boolean;
    const appLanguage = signal('en-US');
    const pending = new Map<number, (value: unknown) => void>();

    function create(catalogTitles?: () => readonly string[]) {
        const state = TestBed.runInInjectionContext(() =>
            createActorRouteState({
                portal: 'stalker',
                playlistId: () => 'pl-1',
                catalogTitles,
            })
        );
        TestBed.tick();
        return state;
    }

    async function settle(): Promise<void> {
        await Promise.resolve();
        await Promise.resolve();
        TestBed.tick();
    }

    beforeEach(() => {
        params.next({ personId: '1' });
        back.mockReset();
        pending.clear();
        getPersonDetails = vi.fn(
            (id: number) => new Promise((resolve) => pending.set(id, resolve))
        );
        matchTitles = vi.fn().mockResolvedValue([]);
        catalogMatchAvailable = false;
        appLanguage.set('en-US');
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: { navigate: vi.fn() } },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params,
                        snapshot: { params: params.value, pathFromRoot: [] },
                    },
                },
                { provide: WorkspaceBackNavigationService, useValue: { back } },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        getPersonDetails: (...args: unknown[]) =>
                            getPersonDetails(...args),
                    },
                },
                {
                    provide: TmdbRuntimeService,
                    useValue: { language: () => appLanguage() },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        get isAvailable() {
                            return catalogMatchAvailable;
                        },
                        matchTitles: (titles: string[]) => matchTitles(titles),
                        visibleMatches: (matches: unknown[]) => matches,
                    },
                },
            ],
        });
    });

    it('loads the person from the route and lists the filmography', async () => {
        const state = create();
        expect(getPersonDetails).toHaveBeenCalledWith(1);
        expect(state.isLoading()).toBe(true);

        pending.get(1)?.(person(1, 'Ada'));
        await settle();

        expect(state.isLoading()).toBe(false);
        expect(state.profile()?.name).toBe('Ada');
        expect(state.items().map((item) => item.title)).toEqual(['Ada movie']);
    });

    it('also matches the original title and the title in the catalog language', async () => {
        catalogMatchAvailable = true;
        getPersonDetails.mockImplementation(
            async (id: number, language?: string) => ({
                id,
                name: 'Ada',
                combined_credits: {
                    cast: [
                        {
                            id: 10,
                            media_type: 'movie',
                            title:
                                language === 'ru-RU'
                                    ? 'Ночной поезд'
                                    : 'Night Train',
                            original_title: 'Le Train de nuit',
                            release_date: '2001-01-01',
                        },
                    ],
                    crew: [],
                },
            })
        );
        // An English app over a largely Cyrillic catalog
        const state = create(() => ['Первый фильм', 'Второй фильм', 'Third']);
        await settle();

        expect(getPersonDetails).toHaveBeenCalledWith(1);
        expect(getPersonDetails).toHaveBeenCalledWith(1, 'ru-RU');

        state.onScopeChanged('global');
        await settle();
        expect(matchTitles).toHaveBeenCalledWith([
            'Night Train',
            'Le Train de nuit',
            'Ночной поезд',
        ]);
    });

    it('keeps the newest load when the catalog arrives during an older one', async () => {
        const calls: {
            language?: string;
            resolve: (value: unknown) => void;
        }[] = [];
        getPersonDetails.mockImplementation(
            (_id: number, language?: string) =>
                new Promise((resolve) => calls.push({ language, resolve }))
        );
        const titleFor = (language?: string) =>
            language === 'ru-RU' ? 'Ночной поезд' : 'Night Train';
        const answer = (language?: string) => ({
            id: 1,
            name: 'Ada',
            combined_credits: {
                cast: [
                    {
                        id: 10,
                        media_type: 'movie',
                        title: titleFor(language),
                        release_date: '2001-01-01',
                    },
                ],
                crew: [],
            },
        });
        const catalog = signal<readonly string[]>([]);
        const state = create(() => catalog());
        expect(calls.map((call) => call.language)).toEqual([undefined]);

        // The catalog loads while the first request is pending
        catalog.set(['Первый фильм', 'Второй фильм']);
        TestBed.tick();
        expect(calls.map((call) => call.language)).toEqual([
            undefined,
            undefined,
            'ru-RU',
        ]);

        // The newer load answers first, the older one last
        calls[1].resolve(answer());
        calls[2].resolve(answer('ru-RU'));
        await settle();
        calls[0].resolve(answer());
        await settle();

        expect(state.items()[0].translatedTitles).toEqual(['Ночной поезд']);
    });

    it('reloads the person when the app language changes', async () => {
        getPersonDetails.mockResolvedValue(person(1, 'Ada'));
        // A Latin catalog: German and French apps both add only English
        create(() => ['Night Train']);
        appLanguage.set('de-DE');
        TestBed.tick();
        await settle();
        const before = getPersonDetails.mock.calls.length;

        appLanguage.set('fr-FR');
        TestBed.tick();
        expect(getPersonDetails.mock.calls.length).toBeGreaterThan(before);
    });

    it('drops a slow answer for the previous person', async () => {
        const state = create();
        params.next({ personId: '2' });
        TestBed.tick();

        pending.get(1)?.(person(1, 'Ada'));
        await settle();
        expect(state.profile()).toBeNull();

        pending.get(2)?.(person(2, 'Bo'));
        await settle();
        expect(state.profile()?.name).toBe('Bo');
    });

    it('ignores a route without a valid person id', () => {
        params.next({ personId: 'nope' });
        create();
        expect(getPersonDetails).not.toHaveBeenCalled();
    });

    it('goes back to the portal default section', () => {
        const state = create();
        state.goBack();
        expect(back).toHaveBeenCalledWith(expect.any(Function));
    });
});
