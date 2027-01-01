import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';

interface StalkerSeriesFavoriteContext {
    service: UnifiedFavoritesDataService;
    playlistsService: { addPortalFavorite: jest.Mock };
}

const addStalkerSeriesFavorite = (
    service: UnifiedFavoritesDataService,
    id: string,
    series?: unknown
) =>
    service.addFavorite({
        uid: `stalker::stalker-1::${id}`,
        name: 'Synthetic Series',
        contentType: 'series',
        sourceType: 'stalker',
        playlistId: 'stalker-1',
        playlistName: 'Stalker List',
        stalkerId: id,
        categoryId: '7',
        stalkerItem: {
            id,
            title: 'Synthetic Series',
            category_id: '7',
            ...(series === undefined ? {} : { series }),
        },
    } satisfies UnifiedCollectionItem);

export function stalkerSeriesFavoriteCatalogCases(
    context: () => StalkerSeriesFavoriteContext
): void {
    it.each([true, 1, '1', 'true'] as const)(
        'keeps scalar series=%p favorites in the VOD catalog',
        async (series) => {
            const { service, playlistsService } = context();
            await addStalkerSeriesFavorite(service, '303', series);
            expect(playlistsService.addPortalFavorite).toHaveBeenCalledWith(
                'stalker-1',
                expect.objectContaining({ favoriteContentType: 'vod' })
            );
        }
    );

    it('keeps regular Stalker series favorites in the series catalog', async () => {
        const { service, playlistsService } = context();
        await addStalkerSeriesFavorite(service, '404');
        expect(playlistsService.addPortalFavorite).toHaveBeenCalledWith(
            'stalker-1',
            expect.objectContaining({ favoriteContentType: 'series' })
        );
    });
}
