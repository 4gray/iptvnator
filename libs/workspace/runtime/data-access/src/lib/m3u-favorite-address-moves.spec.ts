import { TestBed } from '@angular/core/testing';
import { FavoriteChannelFoldersService } from '@iptvnator/portal/shared/data-access';
import { M3U_FAVORITE_ADDRESS_MOVES } from '@iptvnator/services/favorites-events';
import { m3uFavoriteAddressMovesFactory } from './favorites-sync.providers';

describe('M3U favorite address moves', () => {
    it('does nothing by default and reaches the favorite folders once provided', async () => {
        const moves = [
            { from: 'https://media.test/a', to: 'https://media.test/b' },
        ];
        await expect(
            TestBed.inject(M3U_FAVORITE_ADDRESS_MOVES)('source', moves)
        ).resolves.toBeUndefined();

        const moveM3uChannels = jest.fn(async () => undefined);
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: FavoriteChannelFoldersService,
                    useValue: { moveM3uChannels },
                },
                {
                    provide: M3U_FAVORITE_ADDRESS_MOVES,
                    useFactory: m3uFavoriteAddressMovesFactory,
                },
            ],
        });

        await TestBed.inject(M3U_FAVORITE_ADDRESS_MOVES)('source', moves);

        expect(moveM3uChannels).toHaveBeenCalledWith('source', moves);
    });
});
