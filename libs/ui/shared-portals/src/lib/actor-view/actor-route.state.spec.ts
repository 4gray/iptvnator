import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { CatalogTitleMatchService } from '@iptvnator/services';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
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
    const back = jest.fn();
    let getPersonDetails: jest.Mock;
    const pending = new Map<number, (value: unknown) => void>();

    function create() {
        const state = TestBed.runInInjectionContext(() =>
            createActorRouteState({
                portal: 'stalker',
                playlistId: () => 'pl-1',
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
        getPersonDetails = jest.fn(
            (id: number) => new Promise((resolve) => pending.set(id, resolve))
        );
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: { navigate: jest.fn() } },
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
                    useValue: { getPersonDetails },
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
