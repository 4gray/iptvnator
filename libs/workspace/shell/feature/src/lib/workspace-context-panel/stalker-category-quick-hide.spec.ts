import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { of, throwError } from 'rxjs';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { PlaylistsService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { StalkerCategoryQuickHide } from './stalker-category-quick-hide';
import { CategoryActionTarget } from './category-quick-hide-handler';

describe('StalkerCategoryQuickHide', () => {
    let handler: StalkerCategoryQuickHide;

    const playlists = {
        getPlaylistById: jest.fn(),
        updateStalkerCategoryVisibility: jest.fn(),
    };

    const store = {
        dispatch: jest.fn(),
    };

    const notifications = {
        error: jest.fn(),
    };

    const target: CategoryActionTarget = {
        provider: 'stalker',
        playlistId: 'test-playlist',
        section: 'itv',
        item: {
            category_id: '42',
            category_name: 'Sports',
        },
    };

    const playlist = {
        _id: 'test-playlist',
        macAddress: '00:00:00:00:00:01',
        hiddenStalkerCategories: {},
    };

    beforeEach(() => {
        jest.resetAllMocks();

        playlists.getPlaylistById.mockReturnValue(of(playlist));

        TestBed.configureTestingModule({
            providers: [
                StalkerCategoryQuickHide,
                { provide: PlaylistsService, useValue: playlists },
                { provide: Store, useValue: store },
                { provide: NotificationService, useValue: notifications },
            ],
        });

        handler = TestBed.inject(StalkerCategoryQuickHide);
    });

    it('persists a hidden category and dispatches the saved visibility', async () => {
        const hiddenStalkerCategories = { itv: ['42'] };

        playlists.updateStalkerCategoryVisibility.mockReturnValue(
            of({ ...playlist, hiddenStalkerCategories })
        );

        expect(await handler.hide(target)).toBe(true);

        expect(
            playlists.updateStalkerCategoryVisibility
        ).toHaveBeenCalledWith('test-playlist', {
            itv: { hide: ['42'] },
        });

        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.stalkerCategoryVisibilitySaved({
                playlistId: 'test-playlist',
                hiddenStalkerCategories,
            })
        );
    });

    it('restores a hidden category', async () => {
        playlists.getPlaylistById.mockReturnValue(
            of({
                ...playlist,
                hiddenStalkerCategories: { itv: ['42'] },
            })
        );

        playlists.updateStalkerCategoryVisibility.mockReturnValue(
            of(playlist)
        );

        expect(await handler.restore(target)).toBe(true);

        expect(
            playlists.updateStalkerCategoryVisibility
        ).toHaveBeenCalledWith('test-playlist', {
            itv: { show: ['42'] },
        });
    });

    it('refuses to hide the synthetic All category', async () => {
        expect(
            await handler.hide({
                ...target,
                item: { category_id: '*' },
            })
        ).toBe(false);

        expect(
            playlists.updateStalkerCategoryVisibility
        ).not.toHaveBeenCalled();
    });

    it('does not hide an already hidden category', async () => {
        playlists.getPlaylistById.mockReturnValue(
            of({
                ...playlist,
                hiddenStalkerCategories: { itv: ['42'] },
            })
        );

        expect(await handler.hide(target)).toBe(false);

        expect(
            playlists.updateStalkerCategoryVisibility
        ).not.toHaveBeenCalled();
    });

    it('does not restore a category that is already visible', async () => {
        expect(await handler.restore(target)).toBe(false);

        expect(
            playlists.updateStalkerCategoryVisibility
        ).not.toHaveBeenCalled();
    });

    it('reports persistence failures without dispatching an update', async () => {
        playlists.updateStalkerCategoryVisibility.mockReturnValue(
            throwError(() => new Error('Synthetic write failure'))
        );

        expect(await handler.hide(target)).toBe(false);

        expect(notifications.error).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
        );

        expect(store.dispatch).not.toHaveBeenCalled();
    });
});
