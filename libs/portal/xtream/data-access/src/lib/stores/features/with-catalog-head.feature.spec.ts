import { signal } from '@angular/core';
import {
    categoryHeadOwnerStamp,
    categorySelectionClientFor,
} from '@iptvnator/services/category-selection';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { withCatalogHead } from './with-catalog-head.feature';
import type { ContentState } from './with-content.state';
import {
    initialSelectionState,
    type SelectionState,
} from './with-selection.models';

jest.mock('@iptvnator/services/category-selection', () => ({
    categorySelectionClientFor: jest.fn(),
    categoryHeadOwnerStamp: jest.fn(),
}));

const FIRST_PAGE = [
    { id: 2, xtream_id: 20, title: 'Synthetic Film 2', category_id: 5 },
    { id: 1, xtream_id: 10, title: 'Synthetic Film 1', category_id: 5 },
] as unknown as NonNullable<ContentState['catalogHead']>['items'];

type HeadState = Pick<ContentState, 'catalogHead' | 'contentLoadStateByType'> &
    SelectionState & { currentPlaylist: { id: string } | null };

const TestStore = signalStore(
    withState<HeadState>({
        ...initialSelectionState,
        currentPlaylist: { id: 'synthetic-source' },
        catalogHead: {
            playlistId: 'synthetic-source',
            type: 'vod',
            items: FIRST_PAGE,
        },
        contentLoadStateByType: {
            live: 'ready',
            vod: 'loading',
            series: 'loading',
        },
    }),
    withMethods((store) => ({
        set(state: Partial<HeadState>): void {
            patchState(store, state);
        },
    })),
    withCatalogHead()
);

describe('withCatalogHead', () => {
    let store: InstanceType<typeof TestStore>;

    beforeEach(() => {
        jest.mocked(categorySelectionClientFor).mockReturnValue(undefined);
        TestBed.configureTestingModule({ providers: [TestStore] });
        store = TestBed.inject(TestStore);
    });

    it('stands in for the selected list while that list is being read', () => {
        expect(store.catalogHeadItems()).toEqual(FIRST_PAGE);
    });

    it.each<[string, Partial<HeadState>]>([
        [
            'the list is here',
            {
                contentLoadStateByType: {
                    live: 'ready',
                    vod: 'ready',
                    series: 'loading',
                },
            },
        ],
        [
            'the list failed',
            {
                contentLoadStateByType: {
                    live: 'ready',
                    vod: 'error',
                    series: 'loading',
                },
            },
        ],
        ['no page was read', { catalogHead: null }],
        ['another section is selected', { selectedContentType: 'series' }],
        [
            'another source is open',
            { currentPlaylist: { id: 'synthetic-other-source' } },
        ],
        ['no source is open', { currentPlaylist: null }],
        ['a category is selected', { selectedCategoryId: 5 }],
        ['a search narrows the list', { categorySearchTerm: 'film' }],
        ['another order is chosen', { contentSortMode: 'name-asc' }],
        ['a rating filter is set', { minRating: 7 }],
        ['a genre is chosen', { genreFilter: 'drama' }],
        ['a watch filter is set', { watchStateFilter: 'unwatched' }],
    ])('steps aside when %s', (_case, state) => {
        store.set(state);

        expect(store.catalogHeadItems()).toBeNull();
    });

    it('retires a standalone or linked head when the selected category revision changes', () => {
        const linked = signal(false);
        const stamp = signal<string | null>('revision-a');
        jest.mocked(categorySelectionClientFor).mockReturnValue({
            observe: () => {
                linked();
                stamp();
            },
            supports: () => linked(),
            mayRequireSelection: () => linked(),
            catalogHeadStamp: () => stamp(),
        } as unknown as NonNullable<
            ReturnType<typeof categorySelectionClientFor>
        >);
        expect(store.catalogHeadItems()).toEqual(FIRST_PAGE);
        linked.set(true);
        expect(store.catalogHeadItems()).toBeNull();
        store.set({
            catalogHead: {
                ...store.catalogHead()!,
                categorySelectionStamp: 'revision-a',
            },
        });
        expect(store.catalogHeadItems()).toEqual(FIRST_PAGE);
        stamp.set('revision-b');
        expect(store.catalogHeadItems()).toBeNull();
        stamp.set(null);
        expect(store.catalogHeadItems()).toBeNull();
        linked.set(false);
        expect(store.catalogHeadItems()).toBeNull();
    });

    it('retires an unscoped head across server verification or profile generation changes', () => {
        const owner = signal('owner-a');
        jest.mocked(categoryHeadOwnerStamp).mockImplementation(() => owner());
        store.set({
            catalogHead: {
                ...store.catalogHead()!,
                categorySelectionOwnerStamp: 'owner-a',
            },
        });
        expect(store.catalogHeadItems()).toEqual(FIRST_PAGE);
        owner.set('owner-b');
        expect(store.catalogHeadItems()).toBeNull();
    });

    it('retires local heads when category discovery becomes unknown', () => {
        const blocked = signal(false);
        jest.mocked(categorySelectionClientFor).mockReturnValue({
            observe: () => blocked(),
            supports: () => false,
            mayRequireSelection: () => blocked(),
        } as unknown as NonNullable<
            ReturnType<typeof categorySelectionClientFor>
        >);
        expect(store.catalogHeadItems()).toEqual(FIRST_PAGE);
        blocked.set(true);
        expect(store.catalogHeadItems()).toBeNull();
    });

    it('steps aside for a saved scroll position of the same list', () => {
        store.set({
            savedCatalogScrolls: [
                {
                    contentType: 'vod',
                    categoryId: null,
                    searchTerm: '',
                    sortMode: 'date-desc',
                    minRating: null,
                    genre: null,
                    watchStateFilter: null,
                    visibleCount: 150,
                    scrollTop: 4200,
                },
            ],
        });

        expect(store.catalogHeadItems()).toBeNull();
    });

    it('stays for a saved scroll position of another list and for filters that filter nothing', () => {
        store.set({
            categorySearchTerm: '  ',
            minRating: 0,
            savedCatalogScrolls: [
                {
                    contentType: 'series',
                    categoryId: null,
                    searchTerm: '',
                    sortMode: 'date-desc',
                    minRating: null,
                    genre: null,
                    watchStateFilter: null,
                    visibleCount: 150,
                    scrollTop: 4200,
                },
            ],
        });

        expect(store.catalogHeadItems()).toEqual(FIRST_PAGE);
    });
});
