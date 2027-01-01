import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { resolveStalkerCollectionDetailMode } from './stalker-collection-detail-mode';

describe('resolveStalkerCollectionDetailMode', () => {
    it('fetches seasons for a saved scalar series marker', () => {
        const item = {
            uid: 'stalker::portal-1::vod:42',
            name: 'Synthetic series',
            contentType: 'series',
            sourceType: 'stalker',
            playlistId: 'portal-1',
            playlistName: 'Synthetic portal',
            stalkerId: '42',
        } satisfies UnifiedCollectionItem;

        expect(
            resolveStalkerCollectionDetailMode(item, {
                id: '42',
                category_id: 'vod',
                series: 1,
            })
        ).toEqual({
            category: 'vod',
            selectedContentType: 'vod',
            hasEmbeddedSeries: false,
            needsSeriesFetch: true,
        });
    });
});
