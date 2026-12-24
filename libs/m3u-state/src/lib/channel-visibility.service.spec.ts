import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { PlaylistsService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    emptyChannelVisibility,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';
import { of, throwError } from 'rxjs';
import { PlaylistActions } from './actions';
import {
    ChannelVisibilityService,
    injectChannelVisibility,
} from './channel-visibility.service';

describe('ChannelVisibilityService', () => {
    const channel = { key: '17', name: 'News One', category: '40' };
    let stored: ChannelVisibilityState;
    const dispatch = jest.fn();
    const entities = signal<Record<string, unknown>>({});
    const notifications = { info: jest.fn(), error: jest.fn() };
    const playlists = {
        updateChannelVisibility: jest.fn(
            (
                _id: string,
                edit: (state: ChannelVisibilityState) => ChannelVisibilityState
            ) => {
                stored = edit(stored);
                return of(stored);
            }
        ),
    };

    beforeEach(() => {
        jest.clearAllMocks();
        stored = emptyChannelVisibility();
        entities.set({});
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Store,
                    useValue: { dispatch, selectSignal: () => entities },
                },
                { provide: NotificationService, useValue: notifications },
                { provide: PlaylistsService, useValue: playlists },
            ],
        });
    });

    it('saves, projects and offers to undo a hidden channel', async () => {
        await TestBed.inject(ChannelVisibilityService).hideChannel(
            'source-1',
            channel
        );

        expect(stored.entries['17']).toMatchObject({ hidden: true });
        expect(dispatch).toHaveBeenLastCalledWith(
            PlaylistActions.channelVisibilitySaved({
                playlistId: 'source-1',
                channelVisibility: stored,
            })
        );
        const [key, params, options] = notifications.info.mock.calls[0];
        expect(key).toBe('CHANNEL_VISIBILITY.CHANNEL_HIDDEN');
        expect(params).toEqual({ name: 'News One' });

        options.action.run();
        await Promise.resolve();
        expect(stored.entries['17']?.hidden ?? false).toBe(false);
    });

    it('shows a hidden channel again and offers to undo that', async () => {
        const service = TestBed.inject(ChannelVisibilityService);
        await service.hideChannel('source-1', channel);
        notifications.info.mockClear();

        await service.setChannelHidden('source-1', channel, false);

        expect(stored.entries['17']?.hidden ?? false).toBe(false);
        const [key, params, options] = notifications.info.mock.calls[0];
        expect(key).toBe('CHANNEL_VISIBILITY.CHANNEL_SHOWN');
        expect(params).toEqual({ name: 'News One' });

        options.action.run();
        await Promise.resolve();
        expect(stored.entries['17']).toMatchObject({ hidden: true });
    });

    it('leaves a channel to its rule again when showing it is undone', async () => {
        stored = {
            ...stored,
            rules: [{ id: 'rule-1', pattern: 'News*' }],
        };
        await TestBed.inject(ChannelVisibilityService).setChannelHidden(
            'source-1',
            channel,
            false
        );
        expect(stored.entries['17']).toMatchObject({ hidden: false });

        notifications.info.mock.calls[0][2].action.run();
        await Promise.resolve();

        expect(stored.entries['17']).toBeUndefined();
    });

    it('says so when the choice was not saved', async () => {
        playlists.updateChannelVisibility.mockReturnValueOnce(
            throwError(() => new Error('Synthetic storage failure'))
        );
        await TestBed.inject(ChannelVisibilityService).hideChannel(
            'source-1',
            channel
        );
        expect(dispatch).not.toHaveBeenCalled();
        expect(notifications.info).not.toHaveBeenCalled();
        expect(notifications.error).toHaveBeenCalledWith(
            'CHANNEL_VISIBILITY.SAVE_FAILED'
        );
    });

    it('reads the state of the source on screen', () => {
        const id = signal<string | null>(null);
        const state = TestBed.runInInjectionContext(() =>
            injectChannelVisibility(id)
        );
        entities.set({ 'source-1': { channelVisibility: stored } });
        expect(state()).toBeUndefined();
        id.set('source-1');
        expect(state()).toBe(stored);
    });
});
