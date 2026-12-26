import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type CrossPortalSimilarItem,
    CrossPortalSimilarService,
} from '@iptvnator/services/cross-portal-similar';
import type { TmdbRecommendation } from '@iptvnator/shared/interfaces';
import { createSimilarInSources } from './similar-in-sources.state';
import { SourceChoiceService } from './source-choice.service';
import { SourceStatusService } from './source-status.service';

function recommendation(title: string): TmdbRecommendation {
    return { title, posterUrl: null, year: null } as TmdbRecommendation;
}

function item(title: string): CrossPortalSimilarItem {
    const match = {
        queryTitle: title,
        playlistId: 'nova',
        playlistName: 'Nova TV',
        categoryId: 1,
        xtreamId: 10,
        type: 'movie' as const,
        trailingYear: null,
    };
    return { title, posterUrl: null, year: null, match, candidates: [match] };
}

describe('createSimilarInSources', () => {
    const recommendations = signal<TmdbRecommendation[] | undefined>(undefined);
    const nova = { _id: 'nova', title: 'Nova TV', url: 'http://nova.test' };
    const matchRecommendations = jest.fn();
    const ensureChecked = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        recommendations.set([recommendation('Night Ferry')]);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: true,
                        matchRecommendations,
                        visible: <T>(items: T[]) => items,
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: {
                        supportsStatusFilter: true,
                        tracks: () => true,
                        ensureChecked,
                    },
                },
                {
                    provide: SourceChoiceService,
                    useValue: {
                        rankOf: () => () => ({ group: 1, order: 0 }),
                        sources: () =>
                            new Map([
                                [
                                    'nova',
                                    {
                                        playlist: nova,
                                        status: { reachability: 'unknown' },
                                    },
                                ],
                            ]),
                    },
                },
            ],
        });
    });

    const create = () =>
        TestBed.runInInjectionContext(() =>
            createSimilarInSources({
                type: 'movie',
                recommendations,
                excludePlaylistId: () => 'browsed',
            })
        );

    async function settle(): Promise<void> {
        TestBed.tick();
        await Promise.resolve();
        await Promise.resolve();
        TestBed.tick();
    }

    it('matches the other sources and checks the ones it would open', async () => {
        matchRecommendations.mockResolvedValue([item('Night Ferry')]);
        const similar = create();
        await settle();
        expect(matchRecommendations).toHaveBeenCalledWith(
            recommendations(),
            'movie',
            { excludePlaylistId: 'browsed' }
        );
        expect(similar().map(({ title }) => title)).toEqual(['Night Ferry']);
        expect(ensureChecked).toHaveBeenCalledWith(nova, expect.anything());
    });

    it('drops the late answer for a title the user has left', async () => {
        let answerFirst: (items: CrossPortalSimilarItem[]) => void = () =>
            undefined;
        matchRecommendations
            .mockReturnValueOnce(
                new Promise((resolve) => (answerFirst = resolve))
            )
            .mockResolvedValueOnce([item('Glass Coast')]);
        const similar = create();
        TestBed.tick();
        recommendations.set([recommendation('Glass Coast')]);
        await settle();
        answerFirst([item('Night Ferry')]);
        await settle();
        expect(similar().map(({ title }) => title)).toEqual(['Glass Coast']);

        recommendations.set(undefined);
        await settle();
        expect(similar()).toEqual([]);
    });

    it('keeps the rail through item writes that carry the same recommendations', async () => {
        const list = [recommendation('Night Ferry')];
        const page = signal({ season: 1, recommendations: list });
        const playlist = signal({ id: 'browsed', revision: 1 });
        matchRecommendations.mockResolvedValue([item('Night Ferry')]);
        const similar = TestBed.runInInjectionContext(() =>
            createSimilarInSources({
                type: 'series',
                recommendations: () => page().recommendations,
                excludePlaylistId: () => playlist().id,
            })
        );
        await settle();
        expect(similar()).toHaveLength(1);

        page.set({ season: 2, recommendations: list });
        playlist.set({ id: 'browsed', revision: 2 });
        TestBed.tick();
        expect(similar()).toHaveLength(1);
        await settle();
        expect(similar()).toHaveLength(1);
        expect(matchRecommendations).toHaveBeenCalledTimes(1);

        page.set({
            season: 2,
            recommendations: [recommendation('Glass Coast')],
        });
        await settle();
        expect(matchRecommendations).toHaveBeenCalledTimes(2);
        expect(matchRecommendations).toHaveBeenLastCalledWith(
            page().recommendations,
            'series',
            { excludePlaylistId: 'browsed' }
        );

        playlist.set({ id: 'another', revision: 1 });
        await settle();
        expect(matchRecommendations).toHaveBeenCalledTimes(3);
        expect(matchRecommendations).toHaveBeenLastCalledWith(
            page().recommendations,
            'series',
            { excludePlaylistId: 'another' }
        );
    });
});
