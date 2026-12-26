import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import {
    SourceChoiceService,
    SourceStatusService,
    type SourceChoiceOptions,
} from '@iptvnator/portal/shared/data-access';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    createTitleScopeState,
    type PortalTitleMatch,
    type ScopedTitle,
} from './title-scope.state';

interface Title extends ScopedTitle {
    originalTitle?: string;
}

const heat: Title = { mediaType: 'movie', title: 'Heat', year: 1995 };
const fargo: Title = {
    mediaType: 'tv',
    title: 'Fargo TV',
    originalTitle: 'Fargo',
    year: 2014,
};

function match(
    title: string,
    overrides: Partial<CatalogTitleMatch> = {}
): CatalogTitleMatch {
    return {
        queryTitle: title,
        playlistId: 'xt-2',
        playlistName: 'Second',
        type: 'movie',
        categoryId: 7,
        xtreamId: 70,
        trailingYear: null,
        ...overrides,
    };
}

describe('createTitleScopeState', () => {
    const navigate = vi.fn();
    const rankOf = vi.fn(
        (options: SourceChoiceOptions) =>
            ({ playlistId }: CatalogTitleMatch) => ({
                group: playlistId === options.currentPlaylistId ? 0 : 1,
                order: 0,
            })
    );
    let matchTitles: Mock;
    const titles = signal<readonly Title[]>([]);
    const subject = signal<unknown>('a');

    function create(
        portalMatchFor?: (title: Title) => PortalTitleMatch | null,
        playlistId: string | null = 'pl-1'
    ) {
        return TestBed.runInInjectionContext(() =>
            createTitleScopeState<Title>({
                portal: 'stalker',
                playlistId: () => playlistId,
                titles,
                subject,
                namesOf: (title) =>
                    title.originalTitle
                        ? [title.title, title.originalTitle]
                        : [title.title],
                portalMatchFor,
            })
        );
    }

    beforeEach(() => {
        navigate.mockReset();
        matchTitles = vi.fn().mockResolvedValue([match('Heat')]);
        titles.set([heat, fargo]);
        subject.set('a');
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SourceStatusService,
                    useValue: { supportsStatusFilter: false },
                },
                {
                    provide: SourceChoiceService,
                    useValue: { sources: () => new Map(), rankOf },
                },
                {
                    provide: Router,
                    useValue: { navigate, url: '/workspace/person/7' },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: true,
                        matchTitles,
                        visibleMatches: (matches: CatalogTitleMatch[]) =>
                            matches,
                    },
                },
            ],
        });
    });

    it('marks nothing available in the portal scope without a portal matcher', () => {
        const state = create();
        expect(state.items().map((item) => item.available)).toEqual([
            false,
            false,
        ]);
        expect(state.showAvailabilityFilter()).toBe(false);
    });

    it('opens a portal match as a detail page and the rest as search', () => {
        const state = create((title) =>
            title.title === 'Heat' ? { categoryId: 3, id: 30 } : null
        );
        expect(state.items().map((item) => item.available)).toEqual([
            true,
            false,
        ]);
        expect(state.showAvailabilityFilter()).toBe(true);

        state.openItem(heat);
        expect(navigate).toHaveBeenLastCalledWith([
            '/workspace',
            'stalker',
            'pl-1',
            'vod',
            3,
            30,
        ]);

        state.openItem(fargo);
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace', 'stalker', 'pl-1', 'search'],
            { queryParams: { q: 'Fargo TV' } }
        );
    });

    it('does nothing for a search without a playlist id', () => {
        const state = create(undefined, null);
        state.openItem(heat);
        expect(navigate).not.toHaveBeenCalled();
    });

    it('matches every name in all portals and navigates to the Xtream hit', async () => {
        const state = create();
        state.onScopeChanged('global');
        expect(state.isMatchingGlobal()).toBe(true);
        await Promise.resolve();
        await Promise.resolve();

        expect(matchTitles).toHaveBeenCalledWith(
            ['Heat', 'Fargo TV', 'Fargo'],
            { includeStalker: true }
        );
        expect(state.isMatchingGlobal()).toBe(false);
        expect(state.items()[0]).toEqual(
            expect.objectContaining({ available: true, availableIn: 'Second' })
        );
        expect(state.items()[1].available).toBe(false);
        expect(state.showAvailabilityFilter()).toBe(true);

        state.openItem(heat);
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace/xtreams', 'xt-2', 'vod', '7', '70'],
            { state: undefined }
        );
        // No local hit: the global search, which also asks Stalker portals
        state.openItem(fargo);
        expect(navigate).toHaveBeenLastCalledWith(['/workspace/search'], {
            queryParams: { q: 'Fargo TV' },
        });

        // Back in this portal the same title opens the portal's own search
        state.onScopeChanged('portal');
        state.openItem(fargo);
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace', 'stalker', 'pl-1', 'search'],
            { queryParams: { q: 'Fargo TV' } }
        );
    });

    it('opens a title found in a Stalker local copy by handing its row over', async () => {
        const row = { id: '42', name: 'Heat', category_id: '9' };
        matchTitles.mockResolvedValue([
            match('Heat', {
                playlistId: 'st-3',
                playlistName: 'Third',
                categoryId: 0,
                xtreamId: 0,
                stalker: {
                    section: 'vod',
                    providerId: '42',
                    categoryId: '9',
                    item: row,
                },
            }),
        ]);
        const state = create();
        state.onScopeChanged('global');
        await Promise.resolve();
        await Promise.resolve();

        expect(state.items()[0]).toEqual(
            expect.objectContaining({ available: true, availableIn: 'Third' })
        );
        state.openItem(heat);
        expect(navigate).toHaveBeenLastCalledWith(
            ['/workspace', 'stalker', 'st-3', 'vod', '9'],
            {
                state: {
                    openStalkerItem: row,
                    stalkerReturnTo: '/workspace/person/7',
                },
            }
        );
    });

    it('opens the copy of the browsed source, and lists silent sources last', async () => {
        matchTitles.mockResolvedValue([
            match('Heat', { trailingYear: 1995 }),
            match('Heat', { playlistId: 'pl-1', playlistName: 'Browsed' }),
        ]);
        const state = create();
        state.onScopeChanged('global');
        await Promise.resolve();
        await Promise.resolve();

        expect(state.items()[0].availableIn).toBe('Browsed');
        expect(rankOf).toHaveBeenCalledWith({
            currentPlaylistId: 'pl-1',
            allowUnreachable: true,
        });
    });

    it('sends every first name before any alternate name', async () => {
        // The match service caps a call: alternates must be what it cuts
        titles.set([fargo, heat]);
        const state = create();
        state.onScopeChanged('global');
        await Promise.resolve();

        expect(matchTitles).toHaveBeenCalledWith(
            ['Fargo TV', 'Heat', 'Fargo'],
            { includeStalker: true }
        );
    });

    it('drops matches that arrive for an older subject', async () => {
        let resolve: (matches: CatalogTitleMatch[]) => void = () => undefined;
        matchTitles.mockReturnValue(
            new Promise<CatalogTitleMatch[]>((done) => (resolve = done))
        );
        const state = create();
        state.onScopeChanged('global');
        subject.set('b');
        resolve([match('Heat')]);
        await Promise.resolve();
        await Promise.resolve();

        expect(state.items()[0].available).toBe(false);
        expect(state.isMatchingGlobal()).toBe(false);
    });

    it('re-matches loaded titles only while all portals is shown', async () => {
        const state = create();
        state.titlesLoaded();
        expect(matchTitles).not.toHaveBeenCalled();

        state.onScopeChanged('global');
        expect(matchTitles).toHaveBeenCalledTimes(1);
        await Promise.resolve();
        await Promise.resolve();
        // Already matched: switching back and forth does not ask again
        state.onScopeChanged('portal');
        state.onScopeChanged('global');
        expect(matchTitles).toHaveBeenCalledTimes(1);

        state.resetMatches();
        state.titlesLoaded();
        expect(matchTitles).toHaveBeenCalledTimes(2);
    });
});
