import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { CrossPortalSimilarService } from '@iptvnator/services/cross-portal-similar';
import type { XtreamVodInfo } from '@iptvnator/shared/interfaces';
import { VodDetailsSimilarService } from './vod-details-similar.service';

describe('VodDetailsSimilarService', () => {
    const opensHere = signal(true);
    const elsewhere = {
        title: 'Harbor Lights',
        posterUrl: null,
        year: null,
        match: { playlistId: 'other', playlistName: 'Other' },
        candidates: [],
    };

    it('gives a title to another source once the browsed one stops answering', async () => {
        TestBed.configureTestingModule({
            providers: [
                VodDetailsSimilarService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'browsed' }),
                        vodStreamsPlaylistId: signal('browsed'),
                        vodStreams: signal([
                            {
                                xtream_id: 7,
                                category_id: 1,
                                title: 'Harbor Lights',
                            },
                        ]),
                    },
                },
                {
                    provide: SourceChoiceService,
                    useValue: {
                        opensIn: () => opensHere(),
                        rankOf: () => () => ({ group: 1, order: 0 }),
                        sources: () => new Map(),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: true,
                        matchRecommendations: async () => [elsewhere],
                        visible: <T>(items: T[]) => items,
                    },
                },
            ],
        });
        const service = TestBed.inject(VodDetailsSimilarService);
        service.bind({
            vodInfo: signal({
                tmdb_recommendations: [
                    { id: 1, title: 'Harbor Lights', posterUrl: null },
                ],
            } as unknown as XtreamVodInfo),
            routeContentId: signal(1),
        });
        TestBed.tick();
        await Promise.resolve();
        await Promise.resolve();

        expect(service.similarItems()).toHaveLength(1);
        expect(service.similarInPortals()).toEqual([]);

        opensHere.set(false);
        expect(service.similarItems()).toEqual([]);
        expect(service.similarInPortals()).toEqual([elsewhere]);
    });
});
