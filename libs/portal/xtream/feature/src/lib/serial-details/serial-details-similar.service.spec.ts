import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { CrossPortalSimilarService } from '@iptvnator/services/cross-portal-similar';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { SerialDetailsSimilarService } from './serial-details-similar.service';

describe('SerialDetailsSimilarService', () => {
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
                SerialDetailsSimilarService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'browsed' }),
                        serialStreams: signal([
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
        const service = TestBed.inject(SerialDetailsSimilarService);
        service.bind({
            selectedItem: signal({
                series_id: 1,
                info: {
                    tmdb_recommendations: [
                        { id: 1, title: 'Harbor Lights', posterUrl: null },
                    ],
                },
            } as unknown as XtreamSerieDetailsView),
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
